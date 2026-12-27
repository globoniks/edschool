import type { Prisma } from '@prisma/client';
import type { AuthRequest } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../lib/prisma.js';
import { getParentAccessibleStudents, getTeacherAccessibleClasses } from './permissions.js';

/**
 * Which records the caller may see, in one place.
 *
 * These return Prisma filters. Combine them with request filters through `AND`
 * — never by assigning over the same key. Several handlers used to do
 * `where.classId = req.query.classId` after setting a role restriction on
 * `classId`, which let any caller lift their own restriction with a query string.
 *
 * Roles are listed explicitly and anything unlisted sees nothing, so a new role
 * starts with no access rather than all of it.
 */

const NOBODY = { id: { in: [] as string[] } };

const FINANCE = ['manageFees', 'manageFinance', 'viewReports'];

const isAdmin = (role: string) => role === 'SUPER_ADMIN' || role === 'SCHOOL_ADMIN';

export const hasAnyPermission = (req: AuthRequest, ...keys: string[]): boolean =>
  isAdmin(req.user!.role) || keys.some((k) => req.user!.permissions?.includes(k));

/** The Teacher row behind the signed-in account, or null. */
export const teacherIdOf = async (req: AuthRequest): Promise<string | null> => {
  const teacher = await prisma.teacher.findFirst({
    where: { userId: req.user!.id, schoolId: req.user!.schoolId },
    select: { id: true },
  });
  return teacher?.id ?? null;
};

const childIdsOf = async (req: AuthRequest): Promise<string[]> => {
  const parent = await prisma.parent.findFirst({
    where: { userId: req.user!.id },
    select: { id: true },
  });
  return parent ? getParentAccessibleStudents(parent.id) : [];
};

/** Classes the signed-in teacher teaches. */
export const taughtClassIds = async (req: AuthRequest): Promise<string[]> => {
  const teacherId = await teacherIdOf(req);
  return teacherId ? getTeacherAccessibleClasses(teacherId) : [];
};

/** Students the caller may see. */
export async function studentScope(req: AuthRequest): Promise<Prisma.StudentWhereInput> {
  const { role, schoolId } = req.user!;
  switch (role) {
    case 'SUPER_ADMIN':
    case 'SCHOOL_ADMIN':
    case 'SUB_ADMIN':
      return { schoolId };
    case 'TEACHER':
      return { schoolId, classId: { in: await taughtClassIds(req) } };
    case 'PARENT':
      return { schoolId, id: { in: await childIdsOf(req) } };
    default:
      return NOBODY;
  }
}

/** Students whose fees the caller may see: finance staff, and parents for their own children. */
export async function feeStudentScope(req: AuthRequest): Promise<Prisma.StudentWhereInput> {
  if (req.user!.role === 'PARENT') return studentScope(req);
  if (hasAnyPermission(req, ...FINANCE)) return { schoolId: req.user!.schoolId };
  throw new AppError('Insufficient permissions', 403);
}

/** Loads a student the caller may see, or throws 404 without revealing that the id exists. */
export async function requireStudent(req: AuthRequest, studentId: string) {
  const student = await prisma.student.findFirst({
    where: { AND: [await studentScope(req), { id: studentId }] },
  });
  if (!student) throw new AppError('Student not found', 404);
  return student;
}

type SchoolRefs = {
  classId?: string | null;
  subjectId?: string | null;
  teacherId?: string | null;
  studentId?: string | null;
  examId?: string | null;
  routeId?: string | null;
  busId?: string | null;
  feeStructureId?: string | null;
};

/**
 * Checks that every id a caller supplied belongs to their school before it is
 * written as a foreign key. Postgres only checks that the row exists, not whose
 * it is. Blank and null ids are skipped.
 */
export async function assertInSchool(schoolId: string, refs: SchoolRefs): Promise<void> {
  const mine = (id: string) => ({ where: { id, schoolId }, select: { id: true } });
  const checks: [string, string | null | undefined, (id: string) => Promise<unknown>][] = [
    ['Class', refs.classId, (id) => prisma.class.findFirst(mine(id))],
    ['Subject', refs.subjectId, (id) => prisma.subject.findFirst(mine(id))],
    ['Teacher', refs.teacherId, (id) => prisma.teacher.findFirst(mine(id))],
    ['Student', refs.studentId, (id) => prisma.student.findFirst(mine(id))],
    ['Exam', refs.examId, (id) => prisma.exam.findFirst(mine(id))],
    ['Route', refs.routeId, (id) => prisma.route.findFirst(mine(id))],
    ['Bus', refs.busId, (id) => prisma.bus.findFirst(mine(id))],
    ['Fee structure', refs.feeStructureId, (id) => prisma.feeStructure.findFirst(mine(id))],
  ];
  await Promise.all(
    checks.map(async ([name, id, find]) => {
      if (id && !(await find(id))) throw new AppError(`${name} not found`, 404);
    })
  );
}

type BusViewer = { id: string; role: string; schoolId: string; permissions?: string[] };

/**
 * Whether someone may follow a bus: transport staff at its school, its driver,
 * and parents whose child rides it. A child's daily route is not for anyone else.
 */
export async function canFollowBus(user: BusViewer, busId: string): Promise<boolean> {
  const staff =
    isAdmin(user.role) ||
    (user.role === 'SUB_ADMIN' &&
      ['manageTransport', 'viewBusTracking'].some((p) => user.permissions?.includes(p)));
  const mine: Prisma.BusWhereInput | null = staff
    ? {}
    : user.role === 'DRIVER'
      ? { driverId: user.id }
      : user.role === 'PARENT'
        ? {
            routes: {
              some: {
                studentTransports: {
                  some: { student: { parents: { some: { parent: { userId: user.id } } } } },
                },
              },
            },
          }
        : null;
  if (!mine) return false;
  const bus = await prisma.bus.findFirst({
    where: { AND: [{ id: busId, schoolId: user.schoolId }, mine] },
    select: { id: true },
  });
  return bus !== null;
}
