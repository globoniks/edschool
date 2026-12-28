import { Response, NextFunction } from 'express';
import type { Prisma } from '@prisma/client';
import { AppError } from '../middleware/errorHandler.js';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { getTeacherAccessibleClasses } from '../utils/permissions.js';
import { assertInSchool, hasAnyPermission } from '../utils/accessScope.js';
import { createLogin } from '../utils/account.js';
import { recordAudit } from '../utils/auditLog.js';
import { schoolNow } from '../utils/schoolTime.js';
import { queryString, zOptionalDate, zOptionalEmail, zText } from '../utils/validation.js';

const teacherFields = z.object({
  firstName: z.string().trim().min(1),
  lastName: z.string().trim().min(1),
  employeeId: z.string().trim().min(1),
  dateOfBirth: zOptionalDate,
  gender: zText,
  phone: zText,
  email: zOptionalEmail,
  qualification: zText,
  experience: z.number().int().min(0).max(70).optional(),
  photo: zText,
  address: zText,
  /** The class/subject pairs this teacher takes. Replaces the current set when sent. */
  assignments: z.array(z.object({ classId: z.string(), subjectId: z.string() })).max(200).optional(),
  /** Also create a login for the teacher, using their email address. */
  createLogin: z.boolean().optional(),
});

const updateTeacherSchema = teacherFields.partial().extend({ isActive: z.boolean().optional() });

const detail = {
  user: { select: { id: true, email: true, isActive: true, lastLogin: true } },
  classSubjects: {
    include: {
      class: { select: { id: true, name: true, section: true } },
      subject: { select: { id: true, name: true } },
    },
  },
} satisfies Prisma.TeacherInclude;

type TeacherDetail = Prisma.TeacherGetPayload<{ include: typeof detail }>;

const present = ({ classSubjects, ...teacher }: TeacherDetail) => ({
  ...teacher,
  assignments: classSubjects.map((cs) => ({
    classId: cs.classId,
    subjectId: cs.subjectId,
    class: cs.class,
    subject: cs.subject,
  })),
});

/** What colleagues and parents may see: no contact details, address or date of birth. */
const directoryEntry = {
  id: true,
  firstName: true,
  lastName: true,
  employeeId: true,
  photo: true,
  qualification: true,
  isActive: true,
} satisfies Prisma.TeacherSelect;

const canSeeStaffRecords = (req: AuthRequest) =>
  hasAnyPermission(req, 'manageHR', 'manageTeachers', 'manageStaff');

/** Makes `assignments` the teacher's whole set. Half-filled rows from the form are ignored. */
async function setAssignments(
  tx: Prisma.TransactionClient,
  schoolId: string,
  teacherId: string,
  assignments: { classId: string; subjectId: string }[]
) {
  const wanted = assignments.filter((a) => a.classId && a.subjectId);
  await Promise.all(wanted.map((a) => assertInSchool(schoolId, a)));
  await tx.classSubject.updateMany({
    where: { teacherId, NOT: wanted.map((a) => ({ classId: a.classId, subjectId: a.subjectId })) },
    data: { teacherId: null },
  });
  for (const { classId, subjectId } of wanted) {
    await tx.classSubject.upsert({
      where: { classId_subjectId: { classId, subjectId } },
      create: { classId, subjectId, teacherId },
      update: { teacherId },
    });
  }
}

/** Signs the teacher up for a login if asked, and returns what the admin has to pass on. */
async function maybeCreateLogin(
  tx: Prisma.TransactionClient,
  teacher: { id: string; schoolId: string; userId: string | null; email: string | null; firstName: string; lastName: string; phone: string | null },
  wanted: boolean | undefined
) {
  if (!wanted) return null;
  if (teacher.userId) throw new AppError('This teacher already has a login', 400);
  if (!teacher.email) throw new AppError('An email address is needed to create a login', 400);
  const { userId, ...credentials } = await createLogin(tx, {
    email: teacher.email,
    role: 'TEACHER',
    schoolId: teacher.schoolId,
    firstName: teacher.firstName,
    lastName: teacher.lastName,
    phone: teacher.phone,
  });
  await tx.teacher.update({ where: { id: teacher.id }, data: { userId } });
  return credentials;
}

export const createTeacher = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { assignments, createLogin: wantsLogin, ...data } = teacherFields.parse(req.body);
    // Always the caller's own school; a schoolId in the body is ignored.
    const schoolId = req.user!.schoolId;

    if (await prisma.teacher.findUnique({ where: { schoolId_employeeId: { schoolId, employeeId: data.employeeId } }, select: { id: true } })) {
      throw new AppError('Employee ID already exists', 400);
    }

    const { teacher, credentials } = await prisma.$transaction(async (tx) => {
      const created = await tx.teacher.create({ data: { ...data, schoolId } });
      if (assignments) await setAssignments(tx, schoolId, created.id, assignments);
      const credentials = await maybeCreateLogin(tx, created, wantsLogin);
      const teacher = await tx.teacher.findUniqueOrThrow({ where: { id: created.id }, include: detail });
      return { teacher, credentials };
    });

    await recordAudit(req, {
      action: 'teacher.created',
      entity: 'Teacher',
      entityId: teacher.id,
      summary: `Added teacher ${teacher.firstName} ${teacher.lastName} (${teacher.employeeId})`,
      metadata: { loginCreated: credentials !== null },
    });

    res.status(201).json({ ...present(teacher), ...credentials });
  } catch (error) {
    next(error);
  }
};

export const getTeachers = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { page = '1', limit = '50' } = req.query;
    const search = queryString(req.query.search);
    const qualification = queryString(req.query.qualification);
    const status = queryString(req.query.status);
    const isActive = queryString(req.query.isActive);
    const full = canSeeStaffRecords(req);

    const where: Prisma.TeacherWhereInput = {
      schoolId: req.user!.schoolId,
      ...(qualification && { qualification: { contains: qualification, mode: 'insensitive' } }),
      ...(isActive && { isActive: isActive === 'true' }),
      ...((status === 'active' || status === 'inactive') && { isActive: status === 'active' }),
      ...(search && {
        OR: [
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } },
          { employeeId: { contains: search, mode: 'insensitive' } },
          // Searching by email would confirm addresses to people who can't see them.
          ...(full ? [{ email: { contains: search, mode: 'insensitive' as const } }] : []),
        ],
      }),
    };

    const MAX_LIST_LIMIT = 600; // safe cap for 5k-student schools
    const pageNum = Math.max(1, parseInt(page as string, 10) || 1);
    const limitNum = Math.min(Math.max(1, parseInt(limit as string, 10) || 50), MAX_LIST_LIMIT);
    const paging = { where, skip: (pageNum - 1) * limitNum, take: limitNum, orderBy: { createdAt: 'desc' as const } };

    const [teachers, total] = await Promise.all([
      full
        ? prisma.teacher.findMany({ ...paging, include: detail }).then((rows) => rows.map(present))
        : prisma.teacher.findMany({ ...paging, select: directoryEntry }),
      prisma.teacher.count({ where }),
    ]);

    res.json({
      teachers,
      pagination: { page: pageNum, limit: limitNum, total, pages: Math.ceil(total / limitNum) },
    });
  } catch (error) {
    next(error);
  }
};

export const getTeacher = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    // Scoped to the caller's school: findUnique by id alone exposes another
    // school's staff records.
    const teacher = await prisma.teacher.findFirst({
      where: {
        id: req.params.id,
        ...(req.user!.role !== 'SUPER_ADMIN' ? { schoolId: req.user!.schoolId } : {}),
      },
      include: detail,
    });

    if (!teacher) {
      throw new AppError('Teacher not found', 404);
    }

    if (canSeeStaffRecords(req) || teacher.userId === req.user!.id) {
      return res.json(present(teacher));
    }
    const { id, firstName, lastName, employeeId, photo, qualification, isActive } = teacher;
    res.json({
      id, firstName, lastName, employeeId, photo, qualification, isActive,
      assignments: present(teacher).assignments,
    });
  } catch (error) {
    next(error);
  }
};

/** Finds a teacher the caller manages, or throws 404. */
async function requireTeacher(req: AuthRequest) {
  const teacher = await prisma.teacher.findFirst({
    where: {
      id: req.params.id,
      ...(req.user!.role !== 'SUPER_ADMIN' ? { schoolId: req.user!.schoolId } : {}),
    },
  });
  if (!teacher) throw new AppError('Teacher not found', 404);
  return teacher;
}

export const updateTeacher = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { assignments, createLogin: wantsLogin, ...data } = updateTeacherSchema.parse(req.body);
    const teacher = await requireTeacher(req);

    const { updated, credentials } = await prisma.$transaction(async (tx) => {
      const saved = await tx.teacher.update({ where: { id: teacher.id }, data });
      if (assignments) await setAssignments(tx, teacher.schoolId, teacher.id, assignments);
      // Someone who has left must not keep a working login, and vice versa.
      if (data.isActive !== undefined && teacher.userId) {
        await tx.user.update({ where: { id: teacher.userId }, data: { isActive: data.isActive } });
      }
      const credentials = await maybeCreateLogin(tx, saved, wantsLogin);
      const updated = await tx.teacher.findUniqueOrThrow({ where: { id: teacher.id }, include: detail });
      return { updated, credentials };
    });

    await recordAudit(req, {
      action: 'teacher.updated',
      entity: 'Teacher',
      entityId: updated.id,
      summary: `Updated teacher ${updated.firstName} ${updated.lastName} (${updated.employeeId})`,
      metadata: { changedFields: Object.keys(req.body), loginCreated: credentials !== null },
      schoolId: updated.schoolId,
    });

    res.json({ ...present(updated), ...credentials });
  } catch (error) {
    next(error);
  }
};

/**
 * Deactivates rather than deletes: removing the row would cascade to the
 * teacher's homework, attendance and leave history, and leave their login working.
 */
export const deleteTeacher = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const teacher = await requireTeacher(req);
    if (teacher.userId === req.user!.id) {
      throw new AppError('You cannot deactivate your own account', 400);
    }

    await prisma.$transaction([
      prisma.teacher.update({ where: { id: teacher.id }, data: { isActive: false } }),
      prisma.user.updateMany({ where: { teacher: { id: teacher.id } }, data: { isActive: false } }),
    ]);

    await recordAudit(req, {
      action: 'teacher.deactivated',
      entity: 'Teacher',
      entityId: teacher.id,
      summary: `Deactivated teacher ${teacher.firstName} ${teacher.lastName} (${teacher.employeeId})`,
      schoolId: teacher.schoolId,
    });

    res.json({ message: 'Teacher deactivated successfully' });
  } catch (error) {
    next(error);
  }
};

export const getTeacherDashboard = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = req.user!.id;
    const schoolId = req.user!.schoolId;

    // Get teacher record
    const teacher = await prisma.teacher.findFirst({
      where: { userId },
      include: {
        user: {
          include: {
            profile: true,
          },
        },
      },
    });

    if (!teacher) {
      throw new AppError('Teacher not found', 404);
    }

    // Get accessible classes
    const accessibleClassIds = await getTeacherAccessibleClasses(teacher.id);
    
    const classes = await prisma.class.findMany({
      where: {
        id: { in: accessibleClassIds },
        schoolId,
      },
      include: {
        _count: {
          select: {
            students: { where: { isActive: true } },
          },
        },
      },
    });

    const byName = new Intl.Collator('en', { numeric: true });
    classes.sort((a, b) => byName.compare(a.name, b.name) || byName.compare(a.section ?? '', b.section ?? ''));

    // Get today's classes from timetable
    const { today, dayOfWeek, time: currentTime } = schoolNow();

    const slotInclude = { class: true, subject: true };
    const [ownLessons, covering, holiday] = await Promise.all([
      prisma.timetable.findMany({ where: { teacherId: teacher.id, dayOfWeek, schoolId }, include: slotInclude }),
      prisma.substitution.findMany({
        where: { schoolId, substituteTeacherId: teacher.id, date: today },
        include: { timetable: { include: slotInclude }, absentTeacher: { select: { firstName: true, lastName: true } } },
      }),
      prisma.holiday.findFirst({
        where: { schoolId, type: 'HOLIDAY', isFullDay: true, date: { gte: today, lt: new Date(today.getTime() + 86_400_000) } },
        select: { title: true },
      }),
    ]);
    const todaysTimetable = holiday
      ? []
      : [
          ...ownLessons.map((slot) => ({ ...slot, coveringFor: null as string | null })),
          ...covering.map((s) => ({ ...s.timetable, coveringFor: `${s.absentTeacher.firstName} ${s.absentTeacher.lastName}` })),
        ].sort((a, b) => a.startTime.localeCompare(b.startTime));

    const todaysClasses = todaysTimetable.map((tt) => {
      const isUpcoming = tt.startTime > currentTime;
      const isOngoing = tt.startTime <= currentTime && tt.endTime >= currentTime;
      
      return {
        id: tt.id,
        class: {
          id: tt.class.id,
          name: tt.class.name,
          section: tt.class.section,
        },
        subject: {
          id: tt.subject.id,
          name: tt.subject.name,
        },
        startTime: tt.startTime,
        endTime: tt.endTime,
        room: tt.room,
        coveringFor: tt.coveringFor,
        status: isOngoing ? 'ongoing' : isUpcoming ? 'upcoming' : 'completed',
      };
    });

    // Get pending homework count
    const pendingHomeworkCount = await prisma.homework.count({
      where: {
        teacherId: teacher.id,
        status: 'ACTIVE',
        dueDate: {
          gte: today,
        },
      },
    });

    // Get today's attendance status (if marked)
    const todayAttendance = await prisma.attendance.findMany({
      where: {
        classId: { in: accessibleClassIds },
        date: today,
      },
      select: {
        classId: true,
      },
      distinct: ['classId'],
    });

    const classesWithAttendance = todayAttendance.map((att) => att.classId);

    res.json({
      teacher: {
        id: teacher.id,
        firstName: teacher.firstName,
        lastName: teacher.lastName,
        employeeId: teacher.employeeId,
      },
      classes: classes.map((cls) => ({
        id: cls.id,
        name: cls.name,
        section: cls.section,
        studentCount: cls._count.students,
      })),
      todaysClasses,
      holiday: holiday?.title ?? null,
      stats: {
        totalClasses: classes.length,
        todaysClassesCount: todaysClasses.length,
        pendingHomework: pendingHomeworkCount,
        attendanceMarked: classesWithAttendance.length,
      },
    });
  } catch (error) {
    next(error);
  }
};
