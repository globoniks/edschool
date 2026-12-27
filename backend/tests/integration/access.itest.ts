import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  TEST_DB, destroySchool, login, makeSchool, prisma, startServer, type Api, type School,
} from './harness.js';

describe.skipIf(!TEST_DB)('who can see and change what', () => {
  let api: Api;
  let stop: () => void;
  let a: School;
  let b: School;
  let admin: string, teacher: string, parent: string, driver: string, hr: string;

  beforeAll(async () => {
    [a, b] = [await makeSchool('a'), await makeSchool('b')];
    ({ api, stop } = await startServer());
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

  it('never sends a password hash', async () => {
    for (const [who, url] of [
      [admin, '/teachers'], [parent, '/teachers'], [admin, `/teachers/${a.teacher.id}`],
      [parent, '/parents/profile'], [admin, '/users'],
    ]) {
      const res = await api('GET', url, { as: who });
      expect(res.text, url).not.toMatch(/\$2[aby]\$/);
    }
    const assigned = await api('PATCH', `/trips/buses/${a.bus.id}/driver`, { as: admin, body: { driverId: a.driverUser.id } });
    expect(assigned.status).toBe(200);
    expect(assigned.text).not.toMatch(/\$2[aby]\$/);
  });

  it('keeps staff contact details from parents', async () => {
    await prisma.teacher.update({ where: { id: a.teacher.id }, data: { address: 'secret-home-address' } });
    expect((await api('GET', '/teachers', { as: parent })).text).not.toContain('secret-home-address');
    expect((await api('GET', `/teachers/${a.teacher.id}`, { as: parent })).text).not.toContain('secret-home-address');
    expect((await api('GET', '/teachers', { as: admin })).text).toContain('secret-home-address');
  });

  describe('fees', () => {
    it.each(['teacher', 'driver'])('are closed to a %s', async (role) => {
      const as = role === 'teacher' ? teacher : driver;
      expect((await api('GET', '/fees/payments', { as })).status).toBe(403);
      expect((await api('GET', `/fees/dues/${a.classmate.id}`, { as })).status).toBe(403);
      expect((await api('GET', '/export/fees', { as })).status).toBe(403);
    });
    it('are closed to a sub-admin without a finance permission', async () => {
      expect((await api('GET', '/fees/payments', { as: hr })).status).toBe(403);
    });
    it('show a parent only their own child', async () => {
      const list = await api('GET', `/fees/payments?studentId=${a.classmate.id}`, { as: parent });
      expect(list.text).not.toContain(a.payment.id);
      expect((await api('GET', `/fees/dues/${a.classmate.id}`, { as: parent })).status).toBeGreaterThanOrEqual(403);
    });
    it('cannot cross schools', async () => {
      expect((await api('GET', '/fees/payments', { as: admin })).text).not.toContain(b.payment.id);
      expect((await api('GET', `/fees/dues/${b.classmate.id}`, { as: admin })).status).toBe(404);
      const body = { amount: 10, dueDate: '2026-01-01' };
      expect((await api('POST', '/fees/payments', { as: admin, body: { ...body, studentId: b.student.id, feeStructureId: a.feeStructure.id } })).status).toBe(404);
      expect((await api('POST', '/fees/payments', { as: admin, body: { ...body, studentId: a.student.id, feeStructureId: b.feeStructure.id } })).status).toBe(404);
    });
  });

  describe('students', () => {
    it('hide other children from a parent, by id and by class filter', async () => {
      expect((await api('GET', `/students/${a.classmate.id}`, { as: parent })).status).toBe(404);
      expect((await api('GET', `/students/${a.student.id}`, { as: parent })).status).toBe(200);
      const list = await api('GET', `/students?classId=${a.cls.id}`, { as: parent });
      expect(list.body.students.map((s: any) => s.id)).toEqual([a.student.id]);
    });
    it('limit a teacher to the classes they teach', async () => {
      expect((await api('GET', `/students?classId=${a.otherClass.id}`, { as: teacher })).body.students).toEqual([]);
      expect((await api('GET', `/students/${a.outsider.id}`, { as: teacher })).status).toBe(404);
      expect((await api('GET', `/export/students?classId=${a.otherClass.id}`, { as: teacher })).text).not.toContain(a.outsider.admissionNumber);
      const own = await api('GET', `/students/${a.classmate.id}`, { as: teacher });
      expect(own.status).toBe(200);
      expect(own.text).not.toContain(a.payment.id);
    });
    it('are closed to a driver', async () => {
      expect((await api('GET', '/students', { as: driver })).body.students ?? []).toEqual([]);
      expect((await api('GET', `/students/${a.student.id}`, { as: driver })).status).toBe(404);
    });
    it("cannot be put in another school's class", async () => {
      expect((await api('PATCH', `/students/${a.student.id}`, { as: admin, body: { classId: b.cls.id } })).status).toBe(404);
    });
  });

  describe('exam marks', () => {
    it('do not leak through the class filter', async () => {
      const res = await api('GET', `/exams/marks?classId=${a.cls.id}`, { as: parent });
      expect(res.body).toEqual([]);
      expect((await api('GET', `/exams/marks?classId=${b.cls.id}`, { as: admin })).body).toEqual([]);
      expect((await api('GET', `/exams/marks?examId=${b.exam.id}`, { as: admin })).body).toEqual([]);
      expect((await api('GET', '/exams/marks', { as: driver })).text).not.toContain(a.exam.id);
    });
    it('cannot be entered across schools, for untaught pupils, or above the maximum', async () => {
      const mark = { examId: a.exam.id, studentId: a.student.id, subjectId: a.subject.id, marksObtained: 5, maxMarks: 10 };
      expect((await api('POST', '/exams/marks', { as: admin, body: { ...mark, studentId: b.student.id } })).status).toBe(404);
      expect((await api('POST', '/exams/marks', { as: admin, body: { ...mark, examId: b.exam.id } })).status).toBe(404);
      expect((await api('POST', '/exams/marks', { as: teacher, body: { ...mark, studentId: a.outsider.id } })).status).toBeGreaterThanOrEqual(403);
      expect((await api('POST', '/exams/marks', { as: teacher, body: { ...mark, marksObtained: 11 } })).status).toBe(400);
      expect((await api('POST', '/exams/marks', { as: teacher, body: mark })).status).toBe(201);
    });
    it('report cards stay inside the school', async () => {
      expect((await api('GET', `/exams/report-card/${b.classmate.id}/${b.exam.id}`, { as: admin })).status).toBe(404);
      expect((await api('GET', `/exams/report-card/${a.classmate.id}/${a.exam.id}`, { as: driver })).status).toBeGreaterThanOrEqual(403);
    });
    it('cannot be exported by parents', async () => {
      expect((await api('GET', `/export/exams?examId=${a.exam.id}`, { as: parent })).status).toBe(403);
      expect((await api('GET', '/export/teachers', { as: parent })).status).toBe(403);
    });
  });

  describe('attendance', () => {
    const date = '2026-03-02';
    it("cannot be marked for another school or a class the teacher doesn't teach", async () => {
      const att = (studentId: string) => [{ studentId, status: 'PRESENT' }];
      expect((await api('POST', '/attendance/bulk', { as: admin, body: { classId: b.cls.id, date, attendances: att(b.student.id) } })).status).toBe(404);
      expect((await api('POST', '/attendance/bulk', { as: admin, body: { classId: a.cls.id, date, attendances: att(b.student.id) } })).status).toBe(400);
      expect((await api('POST', '/attendance/bulk', { as: teacher, body: { classId: a.otherClass.id, date, attendances: att(a.outsider.id) } })).status).toBe(403);
    });
    it('filters by the requested day', async () => {
      const mark = (d: string, status: string) =>
        api('POST', '/attendance/bulk', { as: teacher, body: { classId: a.cls.id, date: d, attendances: [{ studentId: a.student.id, status }] } });
      expect((await mark('2026-03-03', 'ABSENT')).status).toBe(201);
      expect((await mark('2026-03-04', 'PRESENT')).status).toBe(201);
      const day = await api('GET', `/attendance?classId=${a.cls.id}&date=2026-03-04`, { as: teacher });
      expect(day.body.map((r: any) => r.status)).toEqual(['PRESENT']);
    });
    it('counts the last day of the month', async () => {
      await api('POST', '/attendance/bulk', { as: teacher, body: { classId: a.cls.id, date: '2026-01-31', attendances: [{ studentId: a.student.id, status: 'PRESENT' }] } });
      expect((await api('GET', `/attendance/stats?month=1&year=2026&classId=${a.cls.id}`, { as: admin })).body.total).toBe(1);
    });
    it('is closed to drivers', async () => {
      expect((await api('GET', '/attendance', { as: driver })).text).not.toContain(a.student.id);
    });
  });

  describe('school setup', () => {
    it("cannot touch another school's timetable, classes or people", async () => {
      expect((await api('PATCH', `/timetables/${b.timetable.id}`, { as: admin, body: { room: 'X' } })).status).toBe(404);
      expect((await api('DELETE', `/timetables/${b.timetable.id}`, { as: admin })).status).toBe(404);
      expect((await api('GET', `/academic/classes/${b.cls.id}/subjects`, { as: admin })).status).toBe(404);
      expect((await api('POST', '/academic/class-subjects', { as: admin, body: { classId: b.cls.id, subjectId: b.subject.id, teacherId: a.teacher.id } })).status).toBe(404);
      expect((await api('POST', '/parents/link-student', { as: admin, body: { parentId: a.parent.id, studentId: b.student.id } })).status).toBe(404);
      expect((await api('GET', `/trips/routes/${b.route.id}/stops`, { as: admin })).status).toBe(404);
      expect((await api('GET', `/trips/live/${b.bus.id}`, { as: admin })).status).toBe(404);
      expect((await api('GET', `/trips/eta/${b.bus.id}`, { as: parent })).status).toBe(404);
    });
    it('creates teachers in the caller\'s school whatever the body says', async () => {
      const res = await api('POST', '/teachers', {
        as: admin,
        body: { firstName: 'New', lastName: 'Teacher', employeeId: `N-${a.id}`, email: '', phone: '', schoolId: b.schoolId },
      });
      expect(res.status).toBe(201);
      const row = await prisma.teacher.findUniqueOrThrow({ where: { schoolId_employeeId: { schoolId: a.schoolId, employeeId: `N-${a.id}` } } });
      expect(row.schoolId).toBe(a.schoolId);
    });
    it('will not let a school admin edit a tag every school shares', async () => {
      const tag = await prisma.tag.create({ data: { name: 'Shared', slug: `SHARED_${a.id}`.toUpperCase(), type: 'TEACHER', permissions: [] } });
      const res = await api('PATCH', `/tags/${tag.id}`, { as: admin, body: { permissions: ['manageFees'] } });
      expect(res.status).toBe(403);
      await prisma.tag.delete({ where: { id: tag.id } });
    });
  });

  describe('homework', () => {
    it('stays with the teacher who set it and inside the school', async () => {
      const hw = await prisma.homework.create({
        data: { schoolId: a.schoolId, classId: a.otherClass.id, teacherId: a.teacher.id, title: 'Hidden', dueDate: new Date() },
      });
      expect((await api('GET', `/homework?classId=${a.otherClass.id}`, { as: parent })).body).toEqual([]);
      await prisma.homework.delete({ where: { id: hw.id } });
    });
  });

  describe('messages', () => {
    it('cannot be sent outside the school', async () => {
      expect((await api('POST', '/messages', { as: admin, body: { receiverId: b.parentUser.id, content: 'hi' } })).status).toBe(404);
    });
    it('do not expose other families to a parent', async () => {
      const list = await api('GET', '/messages/recipients', { as: parent });
      expect(list.text).not.toContain(a.otherParentUser.id);
      expect(list.text).toContain(a.teacherUser.id);
      expect((await api('POST', '/messages', { as: parent, body: { receiverId: a.otherParentUser.id, content: 'hi' } })).status).toBe(404);
      expect((await api('POST', '/messages/send-to-class', { as: parent, body: { classId: a.cls.id, content: 'spam' } })).status).toBe(403);
    });
  });

  describe('uploads', () => {
    it('take their extension from the verified type, not the client', async () => {
      const form = new FormData();
      form.append('file', new Blob(['<script>alert(1)</script>'], { type: 'image/png' }), 'evil.html');
      const res = await api('POST', '/upload/single', { as: teacher, form });
      expect(res.status === 400 || !/\.html/.test(res.body.url)).toBe(true);
    });
  });

  describe('bad input', () => {
    it('is a 400, not a 500', async () => {
      expect((await api('POST', '/auth/login', { body: '{bad json' })).status).toBe(400);
      expect((await api('POST', '/holidays', { as: admin, body: { title: 'x', date: 'not-a-date' } })).status).toBe(400);
      expect((await api('GET', '/fees/payments?status=NOPE', { as: admin })).status).toBe(400);
      expect((await api('GET', '/attendance?startDate=zzz&endDate=zzz', { as: admin })).status).toBe(400);
      expect((await api('POST', '/exams', { as: admin, body: { name: 'E', startDate: '2026-02-02', endDate: '2026-01-01' } })).status).toBe(400);
    });
    it('blank optional fields are treated as absent', async () => {
      const res = await api('POST', '/students', {
        as: admin,
        body: {
          admissionNumber: `BLANK-${a.id}`, firstName: 'No', lastName: 'Email', dateOfBirth: '2016-01-01', gender: 'Male',
          email: '', phone: '', address: '', bloodGroup: '', classId: '',
        },
      });
      expect(res.status).toBe(201);
      expect(res.body.email).toBeNull();
    });
    it('a wrong current password does not look like an expired session', async () => {
      expect((await api('POST', '/auth/change-password', { as: teacher, body: { currentPassword: 'nope', newPassword: 'whatever123' } })).status).toBe(400);
    });
    it('email is case-insensitive at login', async () => {
      expect((await api('POST', '/auth/login', { body: { email: a.teacherUser.email.toUpperCase(), password: 'Integration@123' } })).status).toBe(200);
    });
  });
});
