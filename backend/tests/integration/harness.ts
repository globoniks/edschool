import { spawn, type ChildProcess } from 'child_process';
import { createRequire } from 'module';
import { createServer } from 'net';
import path from 'path';
import { pathToFileURL } from 'url';
import bcrypt from 'bcryptjs';
import { PrismaClient, type UserRole } from '@prisma/client';
import { schoolNow } from '../../src/utils/schoolTime.js';

/**
 * Boots the real server against a real Postgres and drives it over HTTP.
 *
 * Requires TEST_DATABASE_URL (a migrated, throwaway database). Every run makes
 * its own two schools with a random suffix and deletes them afterwards.
 */
export const TEST_DB = process.env.TEST_DATABASE_URL;

export const PASSWORD = 'Integration@123';

export type Api = <T = any>(
  method: string,
  url: string,
  opts?: { as?: string; body?: unknown; form?: FormData }
) => Promise<{ status: number; body: T; text: string; headers: Headers }>;

const freePort = () =>
  new Promise<number>((resolve) => {
    const s = createServer();
    s.listen(0, () => {
      const { port } = s.address() as { port: number };
      s.close(() => resolve(port));
    });
  });

export async function startServer(env: Record<string, string> = {}) {
  const port = await freePort();
  // tsx as a loader, not its CLI: the CLI runs the server in a grandchild that
  // killing `child` would leave behind on Windows.
  const tsx = pathToFileURL(createRequire(import.meta.url).resolve('tsx')).href;
  const child: ChildProcess = spawn(process.execPath, ['--import', tsx, path.resolve('src/index.ts')], {
    env: {
      ...process.env,
      DATABASE_URL: TEST_DB,
      PORT: String(port),
      NODE_ENV: 'test',
      JWT_SECRET: 'integration-test-secret-that-is-long-enough-1234',
      VAPID_PUBLIC_KEY: '',
      VAPID_PRIVATE_KEY: '',
      ...env,
    },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let log = '';
  child.stdout?.on('data', (d) => (log += d));
  child.stderr?.on('data', (d) => (log += d));

  const base = `http://127.0.0.1:${port}`;
  for (let i = 0; ; i++) {
    try {
      if ((await fetch(`${base}/health`)).ok) break;
    } catch {
      /* not up yet */
    }
    if (i > 150) throw new Error(`server did not start:\n${log.slice(-3000)}`);
    await new Promise((r) => setTimeout(r, 200));
  }

  const api: Api = async (method, url, { as, body, form } = {}) => {
    const res = await fetch(`${base}/api${url}`, {
      method,
      headers: {
        ...(as ? { Authorization: `Bearer ${as}` } : {}),
        ...(body !== undefined ? { 'Content-Type': 'application/json' } : {}),
      },
      body: form ?? (body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body)),
    });
    const text = await res.text();
    let parsed: any = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      /* CSV or empty */
    }
    return { status: res.status, body: parsed, text, headers: res.headers };
  };
  return { api, base, stop: () => child.kill(), log: () => log };
}

export const prisma = TEST_DB
  ? new PrismaClient({ datasources: { db: { url: TEST_DB } } })
  : (null as unknown as PrismaClient);

/** One complete school: a user of every role, a class, two pupils, fees, an exam, transport. */
export async function makeSchool(tag: string) {
  const password = await bcrypt.hash(PASSWORD, 4);
  const id = `${tag}-${Math.random().toString(36).slice(2, 9)}`;
  const school = await prisma.school.create({ data: { name: `School ${id}`, code: id } });
  const schoolId = school.id;

  const user = (name: string, role: UserRole) =>
    prisma.user.create({
      data: {
        email: `${name}@${id}.test`,
        password,
        role,
        schoolId,
        profile: { create: { firstName: name, lastName: tag } },
      },
    });

  const admin = await user('admin', 'SCHOOL_ADMIN');
  const teacherUser = await user('teacher', 'TEACHER');
  const parentUser = await user('parent', 'PARENT');
  const otherParentUser = await user('parent2', 'PARENT');
  const driverUser = await user('driver', 'DRIVER');
  const hrUser = await user('hr', 'SUB_ADMIN');
  const hrTag = await prisma.tag.create({
    data: { name: 'HR', slug: `HR_${id}`.toUpperCase(), type: 'SUB_ADMIN', schoolId, permissions: ['manageHR'] },
  });
  await prisma.userTag.create({ data: { userId: hrUser.id, tagId: hrTag.id } });

  const teacher = await prisma.teacher.create({
    data: { schoolId, userId: teacherUser.id, employeeId: `T-${id}`, firstName: 'Tess', lastName: tag },
  });
  const cls = await prisma.class.create({ data: { schoolId, name: `Class ${id}`, section: 'A', academicYear: '2026' } });
  const otherClass = await prisma.class.create({ data: { schoolId, name: `Class ${id}`, section: 'B', academicYear: '2026' } });
  const subject = await prisma.subject.create({ data: { schoolId, name: 'Maths' } });
  await prisma.classSubject.create({ data: { classId: cls.id, subjectId: subject.id, teacherId: teacher.id } });

  const pupil = (n: number, classId: string) =>
    prisma.student.create({
      data: {
        schoolId,
        classId,
        admissionNumber: `S${n}-${id}`,
        firstName: `Pupil${n}`,
        lastName: tag,
        dateOfBirth: new Date('2015-01-01'),
        gender: 'Female',
      },
    });
  const student = await pupil(1, cls.id);
  const classmate = await pupil(2, cls.id);
  const outsider = await pupil(3, otherClass.id); // not taught by `teacher`

  const parent = await prisma.parent.create({
    data: {
      userId: parentUser.id, firstName: 'Pat', lastName: tag, phone: `1-${id}`,
      students: { create: { studentId: student.id } },
    },
  });
  await prisma.parent.create({
    data: {
      userId: otherParentUser.id, firstName: 'Paul', lastName: tag, phone: `2-${id}`,
      students: { create: { studentId: classmate.id } },
    },
  });

  const feeStructure = await prisma.feeStructure.create({
    data: { schoolId, name: 'Tuition', type: 'TUITION', amount: 1000, billingCycle: 'MONTHLY', dueDate: 5 },
  });
  const payment = await prisma.feePayment.create({
    data: {
      studentId: classmate.id, feeStructureId: feeStructure.id, amount: 1000, finalAmount: 1000,
      status: 'PENDING', dueDate: schoolNow().today, receiptNumber: `R-${id}`,
    },
  });
  const exam = await prisma.exam.create({
    data: { schoolId, name: 'Midterm', classId: cls.id, startDate: new Date(), endDate: new Date() },
  });
  await prisma.examMark.create({
    data: { examId: exam.id, studentId: classmate.id, subjectId: subject.id, marksObtained: 91, maxMarks: 100 },
  });
  const timetable = await prisma.timetable.create({
    data: {
      schoolId, classId: cls.id, subjectId: subject.id, teacherId: teacher.id,
      dayOfWeek: 1, startTime: '09:00', endTime: '10:00', academicYear: '2026',
    },
  });
  const bus = await prisma.bus.create({
    data: { schoolId, busNumber: `B-${id}`, driverName: 'Dee', driverId: driverUser.id },
  });
  const route = await prisma.route.create({
    data: {
      schoolId, busId: bus.id, routeNumber: 'R1', pickupPoint: 'Gate', dropPoint: 'Park',
      stops: { create: { name: 'Gate', latitude: 12.97, longitude: 77.59 } },
    },
  });

  return {
    id, schoolId, admin, teacherUser, parentUser, otherParentUser, driverUser, hrUser,
    teacher, cls, otherClass, subject, student, classmate, outsider, parent,
    feeStructure, payment, exam, timetable, bus, route,
  };
}

export type School = Awaited<ReturnType<typeof makeSchool>>;

export async function login(api: Api, email: string, password = PASSWORD): Promise<string> {
  const res = await api('POST', '/auth/login', { body: { email, password } });
  if (res.status !== 200) throw new Error(`login ${email}: ${res.status} ${res.text}`);
  return res.body.token;
}

export async function destroySchool(s: School) {
  await prisma.message.deleteMany({ where: { senderId: { in: [s.admin.id, s.teacherUser.id, s.parentUser.id] } } });
  await prisma.parent.deleteMany({
    where: { OR: [{ phone: { endsWith: s.id } }, { students: { some: { student: { schoolId: s.schoolId } } } }] },
  });
  await prisma.school.delete({ where: { id: s.schoolId } });
}
