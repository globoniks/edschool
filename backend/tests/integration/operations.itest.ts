import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  TEST_DB, destroySchool, login, makeSchool, prisma, startServer, type Api, type School,
} from './harness.js';
import { schoolNow } from '../../src/utils/schoolTime.js';

const DAY = 86_400_000;
const iso = (d: Date) => d.toISOString().slice(0, 10);

/** A Monday comfortably in the future: the harness timetable is a Monday 09:00-10:00 period. */
const nextMonday = () => {
  const d = new Date(Date.now() + 7 * DAY);
  while (d.getUTCDay() !== 1) d.setTime(d.getTime() + DAY);
  return iso(d);
};

/** Admissions, certificates, substitutions, library, front desk and fee reminders. */
describe.skipIf(!TEST_DB)('school operations', () => {
  let api: Api;
  let stop: () => void;
  let a: School;
  let b: School;
  let admin: string, otherAdmin: string, teacher: string, parent: string, driver: string, hr: string, otherTeacher: string;

  beforeAll(async () => {
    [a, b] = await Promise.all([makeSchool('oa'), makeSchool('ob')]);
    ({ api, stop } = await startServer());
    [admin, otherAdmin, teacher, parent, driver, hr, otherTeacher] = await Promise.all(
      [a.admin, b.admin, a.teacherUser, a.parentUser, a.driverUser, a.hrUser, b.teacherUser].map((u) => login(api, u.email))
    );
  }, 60_000);

  afterAll(async () => {
    stop?.();
    await destroySchool(a);
    await destroySchool(b);
    await prisma.$disconnect();
  });

  it('is closed to teachers, parents and drivers, and to the wrong sub-admin', async () => {
    const urls = ['/admissions', '/certificates', '/substitutions', '/library/books', '/library/loans',
      '/front-desk/visitors', '/front-desk/gate-passes', '/fee-reminders'];
    for (const url of urls) {
      for (const as of [teacher, parent, driver]) {
        expect((await api('GET', url, { as })).status, url).toBe(403);
      }
      expect((await api('GET', url)).status, url).toBe(401);
      expect((await api('GET', url, { as: admin })).status, url).toBe(200);
    }
    expect((await api('GET', '/library/books', { as: hr })).status).toBe(403);
    expect((await api('GET', '/fee-reminders', { as: hr })).status).toBe(403);
    expect((await api('GET', '/admissions', { as: hr })).status).toBe(200);
  });

  describe('admissions', () => {
    const child = { firstName: 'Asha', lastName: 'Rao', gradeSought: 'Class 1', guardianName: 'Meera Rao', phone: '98450', email: '' };

    it('goes from enquiry to student exactly once', async () => {
      const made = await api('POST', '/admissions', { as: admin, body: { ...child, followUpOn: '2020-01-01' } });
      expect(made.status).toBe(201);
      const url = `/admissions/${made.body.id}`;

      const due = await api('GET', '/admissions?due=true', { as: admin });
      expect(due.body.enquiries.map((e: any) => e.id)).toEqual([made.body.id]);
      expect(due.body).toMatchObject({ dueCount: 1, counts: { NEW: 1, ADMITTED: 0 } });

      expect((await api('POST', `${url}/notes`, { as: admin, body: { content: 'Called back' } })).body.authorName).toBe('admin oa');
      expect((await api('PATCH', url, { as: admin, body: { stage: 'ADMITTED' } })).status).toBe(400);
      expect((await api('PATCH', url, { as: admin, body: { stage: 'LOST' } })).status).toBe(400);
      expect((await api('PATCH', url, { as: admin, body: { stage: 'VISITED' } })).body.stage).toBe('VISITED');

      const admit = (admissionNumber: string, classId = a.cls.id) =>
        api('POST', `${url}/admit`, { as: admin, body: { admissionNumber, classId, dateOfBirth: '2019-05-01', gender: 'Female' } });
      expect((await admit(`X-${a.id}`, b.cls.id)).status).toBe(404);
      // A taken number must leave the enquiry open, not half admitted.
      expect((await admit(a.student.admissionNumber)).status).toBe(409);
      expect((await prisma.admissionEnquiry.findUnique({ where: { id: made.body.id } }))?.stage).toBe('VISITED');

      const results = await Promise.all([admit(`N1-${a.id}`), admit(`N2-${a.id}`)]);
      expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
      expect(await prisma.student.count({ where: { schoolId: a.schoolId, firstName: 'Asha' } })).toBe(1);
      expect((await api('PATCH', url, { as: admin, body: { stage: 'NEW' } })).status).toBe(400);
    });

    it('stays inside the school', async () => {
      const made = await api('POST', '/admissions', { as: admin, body: child });
      const url = `/admissions/${made.body.id}`;
      expect((await api('PATCH', url, { as: otherAdmin, body: { stage: 'CONTACTED' } })).status).toBe(404);
      expect((await api('POST', `${url}/notes`, { as: otherAdmin, body: { content: 'hi' } })).status).toBe(404);
      expect((await api('GET', '/admissions', { as: otherAdmin })).body.enquiries).toEqual([]);
    });
  });

  describe('certificates', () => {
    it('are numbered without gaps or duplicates when issued together', async () => {
      const issue = () => api('POST', '/certificates', { as: admin, body: { studentId: a.student.id, type: 'BONAFIDE', purpose: 'Passport' } });
      const made = await Promise.all([issue(), issue(), issue(), issue()]);
      expect(made.map((r) => r.status)).toEqual([201, 201, 201, 201]);
      expect(made.map((r) => r.body.number).sort()).toEqual([1, 2, 3, 4]);
      expect(made[0].body.serial).toMatch(/^BC\/\d{4}\/000\d$/);
    });

    it('a transfer closes the student record; cancelling reopens it', async () => {
      const body = { studentId: a.classmate.id, type: 'TRANSFER', reason: 'Relocation', leavingDate: iso(new Date()) };
      expect((await api('POST', '/certificates', { as: admin, body: { ...body, reason: '' } })).status).toBe(400);
      const tc = await api('POST', '/certificates', { as: admin, body });
      expect(tc.status).toBe(201);
      expect(tc.body.details).toMatchObject({ duesCleared: false, reason: 'Relocation', guardians: [{ name: 'Paul oa' }] });
      const active = async () => (await prisma.student.findUnique({ where: { id: a.classmate.id } }))?.isActive;
      expect(await active()).toBe(false);
      expect((await api('POST', '/certificates', { as: admin, body })).status).toBe(409);

      const cancel = (as: string) => api('POST', `/certificates/${tc.body.id}/cancel`, { as, body: { reason: 'Stayed' } });
      expect((await cancel(otherAdmin)).status).toBe(404);
      expect((await cancel(admin)).status).toBe(200);
      expect((await cancel(admin)).status).toBe(409);
      expect(await active()).toBe(true);
      const again = await api('POST', '/certificates', { as: admin, body });
      expect(again.body.number).toBe(2); // a cancelled number is never reused
      await api('POST', `/certificates/${again.body.id}/cancel`, { as: admin, body: { reason: 'Test' } });
    });

    it("cannot be issued for another school's student", async () => {
      expect((await api('POST', '/certificates', { as: admin, body: { studentId: b.student.id, type: 'CHARACTER' } })).status).toBe(404);
    });
  });

  it('substitutions: offers only free teachers and refuses clashes', async () => {
    const date = nextMonday();
    const newTeacher = (n: string) =>
      prisma.teacher.create({ data: { schoolId: a.schoolId, employeeId: `${n}-${a.id}`, firstName: n, lastName: 'oa' } });
    const [free, busy, away] = await Promise.all([newTeacher('Free'), newTeacher('Busy'), newTeacher('Away')]);
    const period = (teacherId: string, startTime: string, endTime: string) =>
      prisma.timetable.create({
        data: { schoolId: a.schoolId, classId: a.otherClass.id, subjectId: a.subject.id, teacherId, dayOfWeek: 1, startTime, endTime, academicYear: '2026' },
      });
    await period(busy.id, '09:30', '10:30');
    const awaySlot = await period(away.id, '09:15', '09:45');
    const leave = (teacherId: string, status: 'APPROVED' | 'PENDING') =>
      prisma.leave.create({ data: { schoolId: a.schoolId, teacherId, type: 'SICK', status, startDate: new Date(date), endDate: new Date(date) } });
    const own = await leave(a.teacher.id, 'PENDING');

    const plan = () => api('GET', `/substitutions?date=${date}`, { as: admin });
    expect((await plan()).body.periods).toEqual([]); // leave not approved yet
    await prisma.leave.update({ where: { id: own.id }, data: { status: 'APPROVED' } });
    await leave(away.id, 'APPROVED');

    const day = (await plan()).body;
    expect(day.periods).toHaveLength(2);
    const slot = day.periods.find((p: any) => p.timetableId === a.timetable.id);
    expect(slot.candidates.map((c: any) => c.id)).toEqual([free.id]);

    const assign = (timetableId: string, substituteTeacherId: string, on = date, as = admin) =>
      api('POST', '/substitutions', { as, body: { timetableId, substituteTeacherId, date: on } });
    expect((await assign(a.timetable.id, busy.id)).status).toBe(409);
    expect((await assign(a.timetable.id, away.id)).status).toBe(400);
    expect((await assign(a.timetable.id, b.teacher.id)).status).toBe(404);
    expect((await assign(a.timetable.id, free.id, '2020-01-06')).status).toBe(400);
    expect((await assign(a.timetable.id, free.id, date, otherAdmin)).status).toBe(404);

    // The same free teacher for two overlapping periods, at once: one wins.
    const race = await Promise.all([assign(a.timetable.id, free.id), assign(awaySlot.id, free.id)]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    const covered = (await plan()).body.periods.filter((p: any) => p.cover);
    expect(covered).toHaveLength(1);
    expect((await api('DELETE', `/substitutions/${covered[0].cover.id}`, { as: otherAdmin })).status).toBe(404);
    expect((await api('DELETE', `/substitutions/${covered[0].cover.id}`, { as: admin })).status).toBe(200);

    // A duty shows up for the teacher who has to do it.
    await prisma.substitution.create({
      data: { schoolId: a.schoolId, timetableId: awaySlot.id, date: new Date(date), absentTeacherId: away.id, substituteTeacherId: a.teacher.id },
    });
    expect((await api('GET', '/substitutions/mine', { as: teacher })).body).toHaveLength(1);
  });

  it('timetable: warns about clashes, clears fields, and shows teachers their own week', async () => {
    const slot = (extra: object) => ({
      classId: b.cls.id, subjectId: b.subject.id, teacherId: null, dayOfWeek: 1, startTime: '09:30', endTime: '10:15', academicYear: '2026', ...extra,
    });
    const add = (extra: object) => api('POST', '/timetables', { as: otherAdmin, body: slot(extra) });
    const edit = (id: string, body: object) => api('PATCH', `/timetables/${id}`, { as: otherAdmin, body });
    await prisma.classSubject.create({ data: { classId: b.otherClass.id, subjectId: b.subject.id } });

    // The harness lesson is Monday 09:00-10:00, class A, with this teacher.
    const sameClass = await add({});
    expect(sameClass.status).toBe(409);
    expect(sameClass.body.error).toContain('already has Maths from 09:00 to 10:00');
    const sameTeacher = await add({ classId: b.otherClass.id, teacherId: b.teacher.id });
    expect(sameTeacher.status).toBe(409);
    expect(sameTeacher.body.error).toContain('Tess ob already teaches');
    expect((await add({ startTime: '10:00', endTime: '10:45' })).status).toBe(201); // back to back
    const parallel = await add({ allowClash: true, teacherId: b.teacher.id });
    expect(parallel.status).toBe(201);
    // Taking the teacher off can't cause a clash, so the accepted overlap isn't questioned again.
    expect((await edit(parallel.body.id, { teacherId: null })).status).toBe(200);

    const other = (await add({ classId: b.otherClass.id, teacherId: b.teacher.id, dayOfWeek: 2, room: 'R1' })).body;
    expect((await edit(other.id, { dayOfWeek: 1 })).status).toBe(409);
    expect((await edit(other.id, { endTime: '09:00' })).status).toBe(400);
    const mine = () => api('GET', '/timetables?teacherId=me', { as: otherTeacher }).then((r) => r.body.map((t: any) => t.id).sort());
    expect(await mine()).toEqual([b.timetable.id, other.id].sort());

    // Moving a lesson drops the cover arranged for it.
    const substitute = await prisma.teacher.create({ data: { schoolId: b.schoolId, employeeId: `C-${b.id}`, firstName: 'Cover', lastName: 'ob' } });
    await prisma.substitution.create({
      data: { schoolId: b.schoolId, timetableId: other.id, date: new Date(nextMonday()), absentTeacherId: b.teacher.id, substituteTeacherId: substitute.id },
    });
    expect((await edit(other.id, { room: 'R2' })).status).toBe(200);
    expect(await prisma.substitution.count({ where: { timetableId: other.id } })).toBe(1);
    expect((await edit(other.id, { teacherId: null, room: null })).body).toMatchObject({ teacher: null, room: null });
    expect(await prisma.substitution.count({ where: { timetableId: other.id } })).toBe(0);
    expect(await mine()).toEqual([b.timetable.id]);
  });

  it('teacher dashboard: includes cover duties, and nothing on a holiday', async () => {
    const { today, dayOfWeek } = schoolNow();
    const colleague = await prisma.teacher.create({ data: { schoolId: b.schoolId, employeeId: `D-${b.id}`, firstName: 'Dora', lastName: 'ob' } });
    const lesson = await prisma.timetable.create({
      data: { schoolId: b.schoolId, classId: b.otherClass.id, subjectId: b.subject.id, teacherId: colleague.id, dayOfWeek, startTime: '15:00', endTime: '15:40', academicYear: '2026' },
    });
    await prisma.substitution.create({
      data: { schoolId: b.schoolId, timetableId: lesson.id, date: today, absentTeacherId: colleague.id, substituteTeacherId: b.teacher.id },
    });
    await prisma.student.update({ where: { id: b.classmate.id }, data: { isActive: false } });
    const dashboard = () => api('GET', '/teachers/dashboard', { as: otherTeacher }).then((r) => r.body);
    const day = await dashboard();
    expect(day.todaysClasses.find((c: any) => c.id === lesson.id)).toMatchObject({ coveringFor: 'Dora ob' });
    expect(day.classes.find((c: any) => c.id === b.cls.id).studentCount).toBe(1);
    await prisma.holiday.create({ data: { schoolId: b.schoolId, title: 'Founders day', date: today, type: 'HOLIDAY' } });
    expect(await dashboard()).toMatchObject({ holiday: 'Founders day', todaysClasses: [] });
  });

  it('library: never lends more copies than it has', async () => {
    const book = (await api('POST', '/library/books', { as: admin, body: { title: 'Malgudi Days', author: '', totalCopies: 1 } })).body;
    const dueDate = iso(new Date(Date.now() + 14 * DAY));
    const issue = (who: object, as = admin) => api('POST', '/library/loans', { as, body: { bookId: book.id, dueDate, ...who } });

    expect((await issue({ studentId: a.student.id, teacherId: a.teacher.id })).status).toBe(400);
    expect((await issue({})).status).toBe(400);
    expect((await issue({ studentId: b.student.id })).status).toBe(404);
    expect((await issue({ studentId: b.student.id }, otherAdmin)).status).toBe(404);
    const race = await Promise.all([issue({ studentId: a.student.id }), issue({ teacherId: a.teacher.id })]);
    expect(race.map((r) => r.status).sort()).toEqual([201, 409]);
    expect((await api('GET', '/library/books?search=malgudi', { as: admin })).body.books[0].available).toBe(0);
    expect((await api('DELETE', `/library/books/${book.id}`, { as: admin })).status).toBe(400);

    const loan = race.find((r) => r.status === 201)!.body;
    await prisma.libraryLoan.update({ where: { id: loan.id }, data: { dueDate: new Date(Date.now() - 3 * DAY) } });
    expect((await api('GET', '/library/loans?status=overdue', { as: admin })).body).toMatchObject({ counts: { open: 1, overdue: 1 } });
    const giveBack = (as: string) => api('POST', `/library/loans/${loan.id}/return`, { as, body: { fine: 6 } });
    expect((await giveBack(otherAdmin)).status).toBe(404);
    expect((await giveBack(admin)).body.fine).toBe(6);
    expect((await giveBack(admin)).status).toBe(409);
    expect((await api('DELETE', `/library/books/${book.id}`, { as: admin })).status).toBe(200);
    expect((await api('GET', '/library/books', { as: admin })).body.books).toEqual([]);
  });

  it('front desk: visitors and early departures', async () => {
    const visitor = await api('POST', '/front-desk/visitors', { as: hr, body: { name: 'Ravi', phone: '1', purpose: 'Delivery' } });
    expect(visitor.status).toBe(201);
    expect((await api('GET', '/front-desk/visitors', { as: hr })).body).toHaveLength(1);
    // Someone who never signed out is still listed the next day.
    await prisma.visitor.update({ where: { id: visitor.body.id }, data: { checkedInAt: new Date(Date.now() - 2 * DAY) } });
    expect((await api('GET', '/front-desk/visitors', { as: hr })).body).toHaveLength(1);
    const out = (as: string) => api('POST', `/front-desk/visitors/${visitor.body.id}/checkout`, { as });
    expect((await out(otherAdmin)).status).toBe(404);
    expect((await out(hr)).status).toBe(200);
    expect((await out(hr)).status).toBe(409);
    expect((await api('GET', '/front-desk/visitors', { as: hr })).body).toHaveLength(0);
    expect((await api('GET', '/front-desk/visitors?date=junk', { as: hr })).status).toBe(400);

    const pass = (body: object) => api('POST', '/front-desk/gate-passes', { as: hr, body: { studentId: a.student.id, reason: 'Unwell', ...body } });
    expect((await pass({ parentId: a.parent.id })).body).toMatchObject({ collectedBy: 'Pat oa', knownGuardian: true });
    expect((await pass({ parentId: b.parent.id })).status).toBe(400);
    expect((await pass({ collectedBy: 'Uncle' })).status).toBe(400);
    expect((await pass({ collectedBy: 'Sam', relationship: 'Uncle', collectorPhone: '2' })).body.knownGuardian).toBe(false);
    expect((await pass({ studentId: b.student.id, parentId: b.parent.id })).status).toBe(404);
    expect((await api('GET', '/front-desk/gate-passes', { as: hr })).body).toHaveLength(2);
  });

  it('fee reminders: reach the right parents, once', async () => {
    const overdue = (studentId: string) =>
      prisma.feePayment.create({
        data: {
          studentId, feeStructureId: a.feeStructure.id, amount: 1000, finalAmount: 1000, amountPaid: 400.5,
          status: 'PARTIAL', dueDate: new Date(Date.now() - 10 * DAY), receiptNumber: `OD-${studentId}`,
        },
      });
    await overdue(a.student.id);
    await overdue(a.outsider.id); // has no parent account

    const list = (await api('GET', '/fee-reminders', { as: admin })).body;
    expect(list.map((d: any) => [d.id, d.outstanding, d.reachable]).sort()).toEqual(
      [[a.student.id, 599.5, true], [a.outsider.id, 599.5, false]].sort()
    );
    expect(list[0].daysOverdue).toBeGreaterThanOrEqual(9);

    const send = () => api('POST', '/fee-reminders', { as: admin, body: { studentIds: [a.student.id, a.outsider.id, b.student.id] } });
    const race = await Promise.all([send(), send()]);
    expect(race.map((r) => r.body.sent).sort()).toEqual([0, 1]);
    expect(race.find((r) => r.body.sent === 1)!.body).toMatchObject({ sent: 1, recentlyReminded: 0, unreachable: 1 });
    const inbox = await prisma.message.findMany({ where: { receiverId: a.parentUser.id, subject: 'Fee reminder' } });
    expect(inbox).toHaveLength(1);
    expect(inbox[0].content).toContain('₹599.5');
  });
});
