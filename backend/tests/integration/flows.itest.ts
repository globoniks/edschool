import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { io as connect, type Socket } from 'socket.io-client';
import {
  TEST_DB, destroySchool, login, makeSchool, prisma, startServer, type Api, type School,
} from './harness.js';

/** The jobs a school does every day, end to end through the API. */
describe.skipIf(!TEST_DB)('daily flows', () => {
  let api: Api;
  let base: string;
  let stop: () => void;
  let a: School;
  let b: School;
  let admin: string, teacher: string, parent: string, driver: string, hr: string;

  beforeAll(async () => {
    [a, b] = await Promise.all([makeSchool('fa'), makeSchool('fb')]);
    ({ api, base, stop } = await startServer());
    [admin, teacher, parent, driver, hr] = await Promise.all(
      [a.admin, a.teacherUser, a.parentUser, a.driverUser, a.hrUser].map((u) => login(api, u.email))
    );
  }, 60_000);

  afterAll(async () => {
    stop?.();
    await destroySchool(a);
    await destroySchool(b);
    await prisma.$disconnect();
  });

  it('fees: charge, part payment, full payment, statistics and export agree', async () => {
    const charge = await api('POST', '/fees/payments', {
      as: admin,
      body: { studentId: a.student.id, feeStructureId: a.feeStructure.id, amount: 1000, discount: 100, dueDate: '2026-01-10' },
    });
    expect(charge.status).toBe(201);
    expect(charge.body).toMatchObject({ finalAmount: 900, amountPaid: 0, status: 'PENDING' });
    const pay = (body: object) => api('PATCH', `/fees/payments/${charge.body.id}`, { as: admin, body });

    expect((await api('GET', `/fees/dues/${a.student.id}`, { as: parent })).body.totalDue).toBe(900);
    expect((await pay({ receive: 300.5, paymentMethod: 'UPI' })).body).toMatchObject({ amountPaid: 300.5, status: 'PARTIAL' });
    expect((await api('GET', `/fees/dues/${a.student.id}`, { as: parent })).body.totalDue).toBe(599.5);
    expect((await pay({ receive: 600 })).status).toBe(400);
    expect((await pay({ receive: -5 })).status).toBe(400);
    expect((await pay({ receive: 599.5 })).body).toMatchObject({ amountPaid: 900, status: 'PAID' });

    const csv = await api('GET', `/export/fees?studentId=${a.student.id}`, { as: admin });
    expect(csv.status).toBe(200);
    expect(csv.text).toContain('900,900,0,PAID');
    expect((await api('POST', '/fees/payments', {
      as: admin,
      body: { studentId: a.student.id, feeStructureId: a.feeStructure.id, amount: 10, discount: 11, dueDate: '2026-01-10' },
    })).status).toBe(400);
  });

  it('fees: two receipts recorded at once are both counted or one is refused', async () => {
    const pay = () => api('PATCH', `/fees/payments/${a.payment.id}`, { as: admin, body: { receive: 100 } });
    const results = await Promise.all([pay(), pay(), pay()]);
    const accepted = results.filter((r) => r.status === 200).length;
    expect(accepted).toBeGreaterThan(0);
    const row = await prisma.feePayment.findUniqueOrThrow({ where: { id: a.payment.id } });
    expect(row.amountPaid).toBe(accepted * 100);
  });

  it('teachers: create with a login, sign in, assign, deactivate, lose access', async () => {
    const email = `new.teacher@${a.id}.test`;
    const made = await api('POST', '/teachers', {
      as: hr,
      body: {
        firstName: 'Nina', lastName: 'Rao', employeeId: `NT-${a.id}`, email, createLogin: true,
        assignments: [{ classId: a.otherClass.id, subjectId: a.subject.id }, { classId: '', subjectId: '' }],
      },
    });
    expect(made.status).toBe(201);
    expect(made.body.assignments).toHaveLength(1);

    const first = await api('POST', '/auth/login', { body: { email, password: made.body.temporaryPassword } });
    expect(first.status).toBe(200);
    expect(first.body.user.mustChangePassword).toBe(true);
    const own = await api('GET', '/students', { as: first.body.token });
    expect(own.body.students.map((s: any) => s.id)).toContain(a.outsider.id);

    expect((await api('PATCH', `/teachers/${made.body.id}`, { as: hr, body: { assignments: [{ classId: b.cls.id, subjectId: a.subject.id }] } })).status).toBe(404);
    expect((await api('DELETE', `/teachers/${made.body.id}`, { as: hr })).status).toBe(200);
    expect((await api('GET', '/students', { as: first.body.token })).status).toBe(401);
    expect(await prisma.teacher.findUnique({ where: { id: made.body.id } })).toMatchObject({ isActive: false });
  });

  it('parents: added with a login, linked to a sibling by phone, unlinked', async () => {
    const phone = `9-${a.id}`;
    const body = { studentId: a.outsider.id, firstName: 'Mira', lastName: 'Das', phone, email: `mira@${a.id}.test`, createLogin: true };
    const made = await api('POST', '/parents', { as: admin, body });
    expect(made.status).toBe(201);
    const token = await login(api, `mira@${a.id}.test`, made.body.temporaryPassword);
    expect((await api('GET', '/parents/dashboard', { as: token })).body.children).toHaveLength(1);

    const sibling = await api('POST', '/parents', { as: admin, body: { ...body, studentId: a.classmate.id } });
    expect(sibling.status).toBe(200);
    expect(sibling.body.temporaryPassword).toBeUndefined();
    expect((await api('GET', '/parents/dashboard', { as: token })).body.children).toHaveLength(2);

    // Another school must not be able to pull this parent in by guessing the number.
    const other = await login(api, b.admin.email);
    const elsewhere = await api('POST', '/parents', {
      as: other, body: { ...body, firstName: 'Other', email: '', createLogin: false, studentId: b.student.id },
    });
    // They get a record of their own; Mira and Mira's login stay out of it.
    expect(elsewhere.status).toBe(201);
    expect(elsewhere.body.id).not.toBe(made.body.id);
    expect(elsewhere.body).toMatchObject({ firstName: 'Other', userId: null });
    expect((await api('GET', '/parents/dashboard', { as: token })).body.children).toHaveLength(2);
    // The same email cannot open a second login.
    expect((await api('POST', '/parents', { as: other, body: { ...body, studentId: b.classmate.id, phone: `8-${a.id}` } })).status).toBe(409);

    expect((await api('DELETE', '/parents/link-student', { as: admin, body: { parentId: made.body.id, studentId: a.classmate.id } })).status).toBe(204);
    expect((await api('GET', '/parents/dashboard', { as: token })).body.children).toHaveLength(1);
  });

  it('homework: reaches parents, is marked by its teacher, and shows the result', async () => {
    const due = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const hw = await api('POST', '/homework', { as: teacher, body: { classId: a.cls.id, subjectId: a.subject.id, title: 'Fractions', dueDate: due } });
    expect(hw.status).toBe(201);
    expect(hw.body._count.submissions).toBe(0);

    const seen = await api('GET', '/parents/homework', { as: parent });
    expect(seen.body).toEqual([expect.objectContaining({ title: 'Fractions', subject: 'Maths', status: 'PENDING' })]);
    expect((await api('GET', '/alerts', { as: parent })).text).toContain('Fractions');

    const subs = await api('GET', `/homework/${hw.body.id}/submissions`, { as: teacher });
    expect(subs.body).toHaveLength(2);
    const mine = subs.body.find((s: any) => s.studentId === a.student.id);
    expect((await api('PATCH', `/homework/submissions/${mine.id}`, { as: teacher, body: { marks: 8, remarks: 'Good' } })).status).toBe(200);
    expect((await api('GET', '/parents/homework', { as: parent })).body[0]).toMatchObject({ status: 'EVALUATED', marks: 8 });
  });

  it('attendance: re-saving a class keeps one row per pupil', async () => {
    const save = (status: string) =>
      api('POST', '/attendance/bulk', {
        as: teacher,
        body: { classId: a.cls.id, date: '2026-02-03', attendances: [{ studentId: a.student.id, status }] },
      });
    expect((await Promise.all([save('ABSENT'), save('ABSENT')])).map((r) => r.status)).toEqual([201, 201]);
    await save('LATE');
    const rows = await prisma.attendance.findMany({ where: { studentId: a.student.id, date: new Date('2026-02-03') } });
    expect(rows.map((r) => r.status)).toEqual(['LATE']);
  });

  it('syllabus: a teacher ticks a chapter and the parent sees progress', async () => {
    const c = await api('POST', '/curriculum', { as: admin, body: { classId: a.cls.id, subjectId: a.subject.id, academicYear: '2026' } });
    const chapters = await Promise.all(
      ['One', 'Two'].map((title, order) => api('POST', '/curriculum/chapters', { as: admin, body: { curriculumId: c.body.id, title, order } }))
    );
    expect((await api('PATCH', `/curriculum/chapters/${chapters[0].body.id}/completion`, { as: teacher, body: { completed: true } })).status).toBe(200);
    expect((await api('GET', '/syllabus/tracking', { as: parent })).body.subjects[0]).toMatchObject({ completedChapters: 1, completionPercentage: 50 });
  });

  it('password change: ends the old session, and signing in at once works', async () => {
    const old = await login(api, b.parentUser.email);
    const newPassword = 'Changed@12345';
    const changed = await api('POST', '/auth/change-password', { as: old, body: { currentPassword: 'Integration@123', newPassword } });
    expect(changed.status).toBe(200);
    expect((await api('GET', '/alerts', { as: old })).status).toBe(401);
    const fresh = await login(api, b.parentUser.email, newPassword);
    expect((await api('GET', '/alerts', { as: fresh })).status).toBe(200);
  });

  it('dashboard: totals are for this school only, and for office staff only', async () => {
    const res = await api('GET', '/dashboard/overview', { as: admin });
    expect(res.status).toBe(200);
    const [students, teachers] = await Promise.all([
      prisma.student.count({ where: { schoolId: a.schoolId, isActive: true } }),
      prisma.teacher.count({ where: { schoolId: a.schoolId, isActive: true } }),
    ]);
    expect(res.body).toMatchObject({ students, teachers });
    expect(res.body.attendance).toHaveLength(7);
    expect(res.body.fees).toHaveLength(6);
    expect((await api('GET', '/dashboard/overview', { as: hr })).body.fees).toBeNull();
    expect((await api('GET', '/dashboard/overview', { as: teacher })).status).toBe(403);
    expect((await api('GET', '/dashboard/overview', { as: parent })).status).toBe(403);
  });

  it('alerts: nothing is dropped, and a read fee reminder comes back once overdue', async () => {
    const as = await login(api, b.otherParentUser.email);
    const studentId = b.classmate.id;
    const today = Date.parse(new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date()));
    const day = (n: number) => new Date(today + n * 86_400_000);
    const alerts = async () => (await api('GET', '/alerts', { as })).body as { id: string; title: string; read: boolean }[];
    const titled = async (title: string) => (await alerts()).filter((x) => x.title === title);

    // Absent, then back at school the next day: the absence still shows.
    await prisma.attendance.createMany({
      data: ([[-2, 'ABSENT'], [-1, 'PRESENT']] as const).map(([n, status]) => ({
        schoolId: b.schoolId, classId: b.cls.id, studentId, date: day(n), status,
      })),
    });
    expect(await titled('Absence Recorded')).toHaveLength(1);

    // Seven subjects marked at once, plus the one the school starts with.
    for (let i = 0; i < 7; i++) {
      const subject = await prisma.subject.create({ data: { schoolId: b.schoolId, name: `Subject ${i}` } });
      await prisma.examMark.create({
        data: { examId: b.exam.id, studentId, subjectId: subject.id, marksObtained: 50, maxMarks: 100 },
      });
    }
    expect(await titled('New Exam Result')).toHaveLength(8);

    // A backlog of homework does not hide what is due tomorrow.
    await prisma.homework.createMany({
      data: Array.from({ length: 12 }, (_, i) => ({
        schoolId: b.schoolId, classId: b.cls.id, teacherId: b.teacher.id, title: `H${i}`, description: 'x', dueDate: day(i < 11 ? -1 : 1),
      })),
    });
    await prisma.student.update({ where: { id: studentId }, data: { createdAt: day(-30) } });
    expect(await titled('Homework Due Soon')).toHaveLength(1);

    const due = (n: number) => prisma.feePayment.update({ where: { id: b.payment.id }, data: { dueDate: day(n) } });
    await due(2);
    expect((await api('PATCH', '/alerts/read-all', { as })).status).toBe(200);
    expect((await alerts()).every((x) => x.read)).toBe(true);
    await due(-1);
    expect(await titled('Fee Overdue')).toEqual([expect.objectContaining({ read: false })]);
  });

  it('announcements: shown through the expiry day, gone the day after', async () => {
    const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Kolkata' }).format(new Date());
    const yesterday = new Date(Date.parse(today) - 86_400_000).toISOString().slice(0, 10);
    for (const [title, expiresAt] of [['last day', today], ['over', yesterday]]) {
      const made = await api('POST', '/announcements', {
        as: admin, body: { title, content: 'x', targetAudience: ['PARENTS'], expiresAt },
      });
      expect(made.status).toBe(201);
    }
    const seen = (await api('GET', '/announcements', { as: parent })).body.map((n: any) => n.title);
    expect(seen).toContain('last day');
    expect(seen).not.toContain('over');
  });

  it('CSV import: quoted commas, day-first dates and bad rows', async () => {
    const csv = [
      'Admission Number,First Name,Last Name,Date of Birth,Gender',
      `"C1-${a.id}","Anne, Marie",Roy,05/08/2014,Female`,
      `C2-${a.id},Bo,Roy,31/02/2014,Male`,
    ].join('\n');
    const res = await api('POST', '/students/import', { as: admin, body: { classId: a.cls.id, csv } });
    expect(res.body).toMatchObject({ created: 1, errors: [{ row: 3 }] });
    const row = await prisma.student.findUniqueOrThrow({ where: { schoolId_admissionNumber: { schoolId: a.schoolId, admissionNumber: `C1-${a.id}` } } });
    expect(row.firstName).toBe('Anne, Marie');
    expect(row.dateOfBirth.toISOString().slice(0, 10)).toBe('2014-08-05');
  });

  it('CSV export: a name cannot become a spreadsheet formula', async () => {
    await prisma.student.update({ where: { id: a.outsider.id }, data: { lastName: '=HYPERLINK("http://x")', phone: '+91 98765 43210' } });
    const { text } = await api('GET', '/export/students', { as: admin });
    expect(text).toContain(`"'=HYPERLINK(""http://x"")"`);
    expect(text).toContain(',+91 98765 43210,');
  });

  it('drivers: added with a one-time password, not a shared default', async () => {
    const made = await api('POST', '/drivers', {
      as: admin,
      body: { employeeId: `D-${a.id}`, firstName: 'Dev', lastName: 'K', phone: '1', licenseNumber: 'L', licenseType: 'HMV', licenseExpiry: '2030-01-01', email: '' },
    });
    expect(made.status).toBe(201);
    expect((await api('POST', '/auth/login', { body: { email: made.body.loginEmail, password: 'driver123' } })).status).toBe(401);
    expect((await api('POST', '/auth/login', { body: { email: made.body.loginEmail, password: made.body.temporaryPassword } })).status).toBe(200);
  });

  it('uploads: a real image is stored and served inert', async () => {
    const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
    const form = new FormData();
    form.append('file', new Blob([png], { type: 'image/png' }), 'x.html');
    const up = await api('POST', '/upload/single', { as: teacher, form });
    expect(up.body.url).toMatch(/\/[0-9a-f-]{36}\.png$/);
    const file = await fetch(base + up.body.url);
    expect(file.headers.get('content-type')).toBe('image/png');
    expect(file.headers.get('content-security-policy')).toContain('sandbox');
    const name = up.body.url.split('/').pop();
    expect((await api('DELETE', `/upload/${name}`, { as: parent })).status).toBe(403);
    expect((await api('DELETE', `/upload/${name}`, { as: admin })).status).toBe(200);
  });

  it('the standard HR tag opens the HR pages', async () => {
    const tag = await prisma.tag.create({
      data: { name: 'HR2', slug: `HR2_${a.id}`.toUpperCase(), type: 'SUB_ADMIN', schoolId: a.schoolId, permissions: ['manageTeachers', 'manageStaff'] },
    });
    await prisma.userTag.deleteMany({ where: { userId: a.hrUser.id } });
    await prisma.userTag.create({ data: { userId: a.hrUser.id, tagId: tag.id } });
    expect((await api('GET', '/leave', { as: hr })).status).toBe(200);
    expect((await api('GET', '/transport/buses', { as: hr })).status).toBe(403);
  });

  describe('bus tracking', () => {
    const sockets: Socket[] = [];
    const open = (token: string) =>
      new Promise<Socket>((resolve, reject) => {
        const s = connect(base, { auth: { token }, transports: ['websocket'], reconnection: false });
        sockets.push(s);
        s.on('connect', () => resolve(s));
        s.on('connect_error', reject);
      });
    const nextEvent = (s: Socket, event: string, ms: number) =>
      new Promise<any>((resolve) => {
        const timer = setTimeout(() => resolve(null), ms);
        s.once(event, (d) => { clearTimeout(timer); resolve(d ?? true); });
      });
    afterAll(() => sockets.forEach((s) => s.disconnect()));

    it('shows a bus to its riders only, while its driver is on a trip', async () => {
      await prisma.studentTransport.create({ data: { studentId: a.student.id, transportMode: 'BUS', routeId: a.route.id } });
      const outsider = await login(api, a.otherParentUser.email);
      const [d, rider, stranger] = await Promise.all([open(driver), open(parent), open(outsider)]);
      rider.emit('subscribe:bus', a.bus.id);
      stranger.emit('subscribe:bus', a.bus.id);
      await new Promise((r) => setTimeout(r, 400));

      const at = { busId: a.bus.id, latitude: 12.97, longitude: 77.59 };
      // No trip in progress: ignored, and must not crash the server.
      d.emit('driver:location-update', { ...at, tripId: 'made-up' });
      d.emit('driver:location-update', null);
      expect(await nextEvent(rider, 'bus:location', 500)).toBeNull();

      const trip = await api('POST', '/trips/start', { as: driver, body: { busId: a.bus.id, routeId: a.route.id } });
      expect(trip.status).toBe(201);
      const [seen, near, leaked] = [
        nextEvent(rider, 'bus:location', 3000), nextEvent(rider, 'bus:near-stop', 3000), nextEvent(stranger, 'bus:location', 1500),
      ];
      d.emit('driver:location-update', { ...at, tripId: trip.body.id, speed: 20 });
      expect(await seen).toMatchObject({ latitude: 12.97 });
      expect(await near).toMatchObject({ stopName: 'Gate' });
      expect(await leaked).toBeNull();
      expect((await api('GET', `/trips/live/${a.bus.id}`, { as: parent })).body.online).toBe(true);
      expect((await api('GET', `/trips/live/${a.bus.id}`, { as: outsider })).status).toBe(404);

      const offline = nextEvent(rider, 'bus:offline', 3000);
      expect((await api('PATCH', `/trips/${trip.body.id}/end`, { as: driver })).status).toBe(200);
      expect(await offline).toMatchObject({ busId: a.bus.id });
      d.emit('driver:location-update', { ...at, tripId: trip.body.id });
      expect(await nextEvent(rider, 'bus:location', 500)).toBeNull();
      expect((await api('GET', `/trips/live/${a.bus.id}`, { as: parent })).body.online).toBe(false);
    });

    it('accepts positions from the driver app over HTTP, only for a trip in progress', async () => {
      const at = { busId: a.bus.id, latitude: 28.61, longitude: 77.2 };
      const send = (as: string, body: object) => api('POST', '/trips/location', { as, body });
      expect((await send(driver, { ...at, tripId: 'made-up' })).status).toBe(409);

      const trip = await api('POST', '/trips/start', { as: driver, body: { busId: a.bus.id, routeId: a.route.id } });
      const onTrip = { ...at, tripId: trip.body.id };
      expect((await send(parent, onTrip)).status).toBe(403);
      expect((await send(driver, { ...onTrip, latitude: 200 })).status).toBe(409);
      expect((await send(driver, onTrip)).status).toBe(204);
      expect((await api('GET', `/trips/live/${a.bus.id}`, { as: parent })).body.online).toBe(true);

      // The app's web socket drops in the background; the bus must stay on the map.
      const d = await open(driver);
      d.disconnect();
      await new Promise((r) => setTimeout(r, 300));
      expect((await api('GET', `/trips/live/${a.bus.id}`, { as: parent })).body.online).toBe(true);

      await api('PATCH', `/trips/${trip.body.id}/end`, { as: driver });
      expect((await send(driver, onTrip)).status).toBe(409);
      expect((await api('GET', `/trips/live/${a.bus.id}`, { as: parent })).body.online).toBe(false);
    });

    it('tells a viewer who reconnects after the trip that the bus is offline', async () => {
      const rider = await open(parent);
      const offline = nextEvent(rider, 'bus:offline', 3000);
      rider.emit('subscribe:bus', a.bus.id);
      expect(await offline).toMatchObject({ busId: a.bus.id });
    });

    it('closes a forgotten trip, hands a bus over, and keeps a bus on the road from being deleted', async () => {
      const start = (as: string) => api('POST', '/trips/start', { as, body: { busId: a.bus.id, routeId: a.route.id } });
      const send = (as: string, tripId: string) =>
        api('POST', '/trips/location', { as, body: { busId: a.bus.id, tripId, latitude: 12.97, longitude: 77.59 } });

      const old = (await start(driver)).body;
      const yesterday = new Date(Date.now() - 20 * 3_600_000);
      await prisma.trip.update({ where: { id: old.id }, data: { startedAt: yesterday } });
      expect((await send(driver, old.id)).status).toBe(409);
      expect((await api('GET', '/trips/active', { as: driver })).body).toBeNull();
      expect(await prisma.trip.findUnique({ where: { id: old.id } })).toMatchObject({ status: 'COMPLETED', endedAt: yesterday });

      const first = (await start(driver)).body;
      expect((await send(driver, first.id)).status).toBe(204);
      expect((await api('DELETE', `/transport/buses/${a.bus.id}`, { as: admin })).status).toBe(400);
      expect((await api('DELETE', `/transport/routes/${a.route.id}`, { as: admin })).status).toBe(400);
      // Beside the stop, then well past it, at walking pace.
      await api('POST', '/trips/location', { as: driver, body: { busId: a.bus.id, tripId: first.id, latitude: 13.07, longitude: 77.59, speed: 2 } });
      const eta = (await api('GET', `/trips/eta/${a.bus.id}`, { as: parent })).body.stops[0];
      expect(eta).toMatchObject({ name: 'Gate', passed: true });
      expect(eta.etaMinutes).toBeLessThan(30);

      const relief = await prisma.user.create({
        data: { email: `relief@${a.id}.test`, password: a.driverUser.password, role: 'DRIVER', schoolId: a.schoolId },
      });
      await prisma.bus.update({ where: { id: a.bus.id }, data: { driverId: relief.id } });
      const reliefToken = await login(api, relief.email);
      const second = await start(reliefToken);
      expect(second.status).toBe(201);
      expect((await send(driver, first.id)).status).toBe(409);
      expect((await send(reliefToken, second.body.id)).status).toBe(204);
      await api('PATCH', `/trips/${second.body.id}/end`, { as: reliefToken });
      await prisma.bus.update({ where: { id: a.bus.id }, data: { driverId: a.driverUser.id } });
    });

    it('refuses a socket whose account has been switched off', async () => {
      await prisma.user.update({ where: { id: a.otherParentUser.id }, data: { isActive: false } });
      const { default: jwt } = await import('jsonwebtoken');
      const token = jwt.sign({ id: a.otherParentUser.id }, 'integration-test-secret-that-is-long-enough-1234');
      await expect(open(token)).rejects.toThrow();
    });
  });
});
