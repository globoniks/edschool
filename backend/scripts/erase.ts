/**
 * Permanently erases a person or a school. This is how requests made under the
 * privacy policy and at the end of a contract are carried out; "Delete" in the
 * app only hides a student.
 *
 *   npm run erase -- student <schoolCode> <admissionNumber>
 *   npm run erase -- user <email>
 *   npm run erase -- school <schoolCode>
 *
 * Shows what would go. Add --confirm to do it. There is no undo except a backup,
 * and older backups still hold the data until they expire.
 */
import '../src/utils/loadEnv.js';
import fs from 'fs';
import path from 'path';
import { Prisma, PrismaClient } from '@prisma/client';

const prisma = new PrismaClient();
const uploadsDir = path.resolve(process.env.UPLOAD_DIR || 'uploads');
const confirmed = process.argv.includes('--confirm');
const [kind, ...args] = process.argv.slice(2).filter((a) => a !== '--confirm');

type Tx = Prisma.TransactionClient;
type Job = { what: string[]; run: (tx: Tx) => Promise<unknown>; files: string[] };

/** The file behind a stored "/uploads/..." link; anything outside the folder is ignored. */
const fileOf = (url: string | null | undefined): string[] => {
  if (!url?.startsWith('/uploads/')) return [];
  const file = path.resolve(uploadsDir, url.slice('/uploads/'.length));
  return file.startsWith(uploadsDir + path.sep) ? [file] : [];
};

/** The audit trail keeps that something happened, not to whom. */
const scrubAudit = async (tx: Tx, ids: string[], schoolId: string, entity: string) => {
  await tx.auditLog.updateMany({
    where: { schoolId, entityId: { in: ids } },
    data: { summary: 'Details erased on request', metadata: Prisma.DbNull },
  });
  await tx.auditLog.create({
    data: { schoolId, actorEmail: 'erase script', actorRole: 'SYSTEM', action: 'data.erased', entity, summary: `Erased a ${entity.toLowerCase()} on request` },
  });
};

async function eraseLogin(tx: Tx, user: { id: string }) {
  await tx.message.deleteMany({ where: { OR: [{ senderId: user.id }, { receiverId: user.id }] } });
  await tx.auditLog.updateMany({ where: { actorId: user.id }, data: { actorEmail: 'erased', ip: null } });
  await tx.user.delete({ where: { id: user.id } });
}

const messagesOf = (userIds: string[]) => ({ OR: [{ senderId: { in: userIds } }, { receiverId: { in: userIds } }] });

async function student(code: string, admissionNumber: string): Promise<Job> {
  const s = await prisma.student.findFirst({
    where: { admissionNumber, school: { code } },
    include: {
      homeworkSubmissions: { select: { attachments: true } },
      feePayments: { select: { id: true } },
      parents: { include: { parent: { include: { students: true, user: { include: { profile: true } } } } } },
      _count: { select: { attendances: true, examMarks: true, certificates: true } },
    },
  });
  if (!s) throw new Error(`No student ${admissionNumber} in school ${code}`);
  // A parent with another child at the school stays.
  const parents = s.parents.map((p) => p.parent).filter((p) => p.students.length === 1);
  const logins = parents.flatMap((p) => p.user ?? []);
  const messages = await prisma.message.findMany({ where: messagesOf(logins.map((u) => u.id)), select: { attachments: true } });
  return {
    what: [
      `student ${s.firstName} ${s.lastName}`,
      `${s._count.attendances} attendance, ${s._count.examMarks} marks, ${s.feePayments.length} fee and ${s._count.certificates} certificate records`,
      ...parents.map((p) => `parent ${p.firstName} ${p.lastName}${p.user ? `, login ${p.user.email} and its messages` : ''}`),
    ],
    files: [
      ...fileOf(s.photo),
      ...[...s.homeworkSubmissions, ...messages].flatMap((x) => x.attachments.flatMap(fileOf)),
      ...logins.flatMap((u) => fileOf(u.profile?.photo)),
    ],
    run: async (tx) => {
      await tx.outboundMessage.deleteMany({ where: { studentId: s.id } });
      await tx.certificate.deleteMany({ where: { studentId: s.id } });
      await tx.admissionEnquiry.deleteMany({ where: { studentId: s.id } });
      await tx.student.delete({ where: { id: s.id } });
      for (const p of parents) await tx.parent.delete({ where: { id: p.id } });
      for (const u of logins) await eraseLogin(tx, u);
      await scrubAudit(tx, [s.id, ...s.feePayments.map((f) => f.id), ...parents.map((p) => p.id), ...logins.map((u) => u.id)], s.schoolId, 'Student');
    },
  };
}

async function user(email: string): Promise<Job> {
  const u = await prisma.user.findUnique({
    where: { email: email.toLowerCase() },
    include: { profile: true, parent: true, teacher: true },
  });
  if (!u) throw new Error(`No login ${email}`);
  const { parent, teacher } = u;
  const driver = await prisma.driver.findUnique({ where: { userId: u.id } });
  const messages = await prisma.message.findMany({ where: messagesOf([u.id]), select: { attachments: true } });
  return {
    what: [
      `login ${u.email} (${u.role}), its profile and ${messages.length} messages`,
      ...(parent ? ['the parent record'] : []),
      ...(teacher ? ['personal details on the teacher record; their homework, marks and timetable stay, under "Former teacher"'] : []),
      ...(driver ? ['the driver record'] : []),
    ],
    files: [
      ...[u.profile?.photo, teacher?.photo, driver?.photo].flatMap(fileOf),
      ...messages.flatMap((m) => m.attachments.flatMap(fileOf)),
    ],
    run: async (tx) => {
      if (parent) await tx.parent.delete({ where: { id: parent.id } });
      if (driver) {
        await tx.bus.updateMany({ where: { driverId: u.id }, data: { driverName: 'Not assigned', driverPhone: null } });
        await tx.driver.delete({ where: { id: driver.id } });
      }
      if (teacher) {
        // Deleting the row would take the class's homework with it.
        await tx.teacher.update({
          where: { id: teacher.id },
          data: {
            firstName: 'Former', lastName: 'teacher', employeeId: `erased-${teacher.id}`, isActive: false,
            dateOfBirth: null, gender: null, phone: null, email: null, qualification: null, experience: null, photo: null, address: null,
          },
        });
      }
      await eraseLogin(tx, u);
      const ids = [u.id, parent?.id, teacher?.id, driver?.id].filter((id): id is string => !!id);
      await scrubAudit(tx, ids, u.schoolId, 'User');
    },
  };
}

async function school(code: string): Promise<Job> {
  const s = await prisma.school.findUnique({
    where: { code },
    include: { users: { select: { id: true, role: true } }, _count: { select: { students: true } } },
  });
  if (!s) throw new Error(`No school ${code}`);
  if (s.users.some((u) => u.role === 'SUPER_ADMIN')) {
    throw new Error('A super admin belongs to this school, and erasing it would lock you out of the platform.');
  }
  const ids = s.users.map((u) => u.id);
  return {
    what: [`school ${s.name}: ${s._count.students} students, ${ids.length} logins, every record and every uploaded file`],
    files: [path.join(uploadsDir, s.id)],
    run: async (tx) => {
      // Messages, and parents saved without a school, are not tied to the school row.
      await tx.message.deleteMany({ where: messagesOf(ids) });
      await tx.parent.deleteMany({
        where: { schoolId: null, OR: [{ userId: { in: ids } }, { students: { some: { student: { schoolId: s.id } } } }] },
      });
      await tx.school.delete({ where: { id: s.id } });
    },
  };
}

async function main() {
  const job =
    kind === 'student' && args.length === 2 ? await student(args[0], args[1])
    : kind === 'user' && args.length === 1 ? await user(args[0])
    : kind === 'school' && args.length === 1 ? await school(args[0])
    : null;
  if (!job) throw new Error('Usage: erase student <schoolCode> <admissionNumber> | user <email> | school <schoolCode>  [--confirm]');

  console.log(`${confirmed ? 'Erasing' : 'Would erase'}:\n${[...job.what, `${job.files.length} uploaded files or folders`].map((w) => `  - ${w}`).join('\n')}`);
  if (!confirmed) {
    console.log('Nothing was changed. Run again with --confirm to erase for good.');
    return;
  }
  await prisma.$transaction(job.run, { timeout: 120_000 });
  for (const file of job.files) fs.rmSync(file, { recursive: true, force: true });
  console.log('Erased.');
}

main()
  .catch((error) => {
    console.error(error instanceof Error ? error.message : error);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());
