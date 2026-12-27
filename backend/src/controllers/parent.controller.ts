import { Response, NextFunction } from 'express';
import type { Prisma } from '@prisma/client';
import { AppError } from '../middleware/errorHandler.js';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { assertInSchool } from '../utils/accessScope.js';
import { createLogin } from '../utils/account.js';
import { recordAudit } from '../utils/auditLog.js';
import { ensureSubmissions, subjectNames } from '../utils/homeworkSubmissions.js';
import { daysUntil, schoolNow } from '../utils/schoolTime.js';
import { zOptionalEmail, zText } from '../utils/validation.js';

const createParentSchema = z.object({
  studentId: z.string().min(1),
  firstName: z.string().trim().min(1),
  lastName: z.string().trim().min(1),
  phone: z.string().trim().min(5).max(20),
  email: zOptionalEmail,
  occupation: zText,
  address: zText,
  relationship: zText,
  isPrimary: z.boolean().optional(),
  /** Also create a login for the parent, using their email address. */
  createLogin: z.boolean().optional(),
});

const linkSchema = z.object({
  parentId: z.string().min(1),
  studentId: z.string().min(1),
  relationship: zText,
  isPrimary: z.boolean().optional(),
});

/** Older rows may have no school of their own; those belong to the school of their login or children. */
const parentInSchool = (schoolId: string): Prisma.ParentWhereInput => ({
  OR: [{ schoolId }, { user: { schoolId } }, { students: { some: { student: { schoolId } } } }],
});

/**
 * POST /api/parents - add a parent to a student, optionally with a login.
 *
 * A phone number identifies one parent, so using the number of someone already
 * at this school links that same parent to the new child instead of failing.
 */
export const createParent = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { studentId, relationship, isPrimary, createLogin: wantsLogin, ...data } = createParentSchema.parse(req.body);
    const schoolId = req.user!.schoolId;
    await assertInSchool(schoolId, { studentId });

    const existing = await prisma.parent.findFirst({ where: { AND: [{ phone: data.phone }, parentInSchool(schoolId)] } });

    const { parent, credentials } = await prisma.$transaction(async (tx) => {
      const row = existing ?? (await tx.parent.create({ data: { ...data, schoolId } }));
      await tx.parentStudent.upsert({
        where: { parentId_studentId: { parentId: row.id, studentId } },
        create: { parentId: row.id, studentId, relationship: relationship || 'Parent', isPrimary: isPrimary ?? false },
        update: { ...(relationship && { relationship }), ...(isPrimary !== undefined && { isPrimary }) },
      });

      let credentials: { loginEmail: string; temporaryPassword: string } | null = null;
      if (wantsLogin && !row.userId) {
        const email = data.email || row.email;
        if (!email) throw new AppError('An email address is needed to create a login', 400);
        const { userId, ...made } = await createLogin(tx, {
          email, role: 'PARENT', schoolId, firstName: row.firstName, lastName: row.lastName, phone: row.phone,
        });
        await tx.parent.update({ where: { id: row.id }, data: { userId, email } });
        credentials = made;
      }

      const parent = await tx.parent.findUniqueOrThrow({
        where: { id: row.id },
        include: {
          user: { select: { id: true, email: true, isActive: true } },
          students: { where: { student: { schoolId } }, include: { student: { include: { class: true } } } },
        },
      });
      return { parent, credentials };
    });

    await recordAudit(req, {
      action: existing ? 'parent.linked' : 'parent.created',
      entity: 'Parent',
      entityId: parent.id,
      summary: `${existing ? 'Linked' : 'Added'} parent ${parent.firstName} ${parent.lastName}`,
      metadata: { studentId, loginCreated: credentials !== null },
    });

    res.status(existing ? 200 : 201).json({ ...parent, alreadyExisted: !!existing, ...credentials });
  } catch (error) {
    next(error);
  }
};

export const getParent = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = req.user!.id;

    const parent = await prisma.parent.findFirst({
      where: { userId },
      include: {
        user: {
          include: {
            profile: true,
          },
        },
        students: {
          include: {
            student: {
              include: {
                class: true,
                attendances: {
                  take: 30,
                  orderBy: { date: 'desc' },
                },
                examMarks: {
                  include: {
                    exam: true,
                    subject: true,
                  },
                  take: 10,
                  orderBy: { createdAt: 'desc' },
                },
                feePayments: {
                  where: {
                    status: {
                      in: ['PENDING', 'PARTIAL'],
                    },
                  },
                  include: {
                    feeStructure: true,
                  },
                },
              },
            },
          },
        },
      },
    });

    if (!parent) {
      throw new AppError('Parent not found', 404);
    }

    // Additional check: ensure parent has children
    if (!parent.students || parent.students.length === 0) {
      throw new AppError('Access denied: No children linked to your account. Please contact the school administrator.', 403);
    }

    res.json(parent);
  } catch (error) {
    next(error);
  }
};

/** Loads the parent and student of a link after checking both are the caller's. */
async function requireLinkable(req: AuthRequest, parentId: string, studentId: string) {
  const schoolId = req.user!.schoolId;
  const parent = await prisma.parent.findFirst({
    where: { AND: [{ id: parentId }, parentInSchool(schoolId)] },
  });
  if (!parent) throw new AppError('Parent not found', 404);
  await assertInSchool(schoolId, { studentId });
  return parent;
}

export const linkStudentToParent = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { parentId, studentId, relationship, isPrimary } = linkSchema.parse(req.body);
    const parent = await requireLinkable(req, parentId, studentId);

    const link = await prisma.parentStudent.upsert({
      where: { parentId_studentId: { parentId, studentId } },
      create: { parentId, studentId, relationship: relationship || 'Parent', isPrimary: isPrimary ?? false },
      update: { ...(relationship && { relationship }), ...(isPrimary !== undefined && { isPrimary }) },
      include: { parent: true, student: true },
    });

    await recordAudit(req, {
      action: 'parent.linked',
      entity: 'Parent',
      entityId: parentId,
      summary: `Linked parent ${parent.firstName} ${parent.lastName} to a student`,
      metadata: { studentId },
    });

    res.status(201).json(link);
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/parents/link-student - undo a link, so the parent stops seeing that child. */
export const unlinkStudentFromParent = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { parentId, studentId } = linkSchema.parse(req.body);
    const parent = await requireLinkable(req, parentId, studentId);
    await prisma.parentStudent.deleteMany({ where: { parentId, studentId } });
    await recordAudit(req, {
      action: 'parent.unlinked',
      entity: 'Parent',
      entityId: parentId,
      summary: `Unlinked parent ${parent.firstName} ${parent.lastName} from a student`,
      metadata: { studentId },
    });
    res.status(204).send();
  } catch (error) {
    next(error);
  }
};

/** The signed-in parent's children, with a homework row for everything set for their class. */
async function childrenWithHomework(userId: string): Promise<void> {
  const students = await prisma.student.findMany({
    where: { parents: { some: { parent: { userId } } } },
    select: { id: true, classId: true, createdAt: true },
  });
  await ensureSubmissions(students);
}

export const getParentDashboard = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = req.user!.id;
    const { today } = schoolNow();
    const monthStart = new Date(Date.UTC(today.getUTCFullYear(), today.getUTCMonth(), 1));
    const weekAgo = new Date(today.getTime() - 6 * 86_400_000);
    await childrenWithHomework(userId);

    const parent = await prisma.parent.findFirst({
      where: { userId },
      include: {
        students: {
          include: {
            student: {
              include: {
                class: true,
                attendances: {
                  // The month's percentage, plus a last-7-days strip that can reach into the previous month.
                  where: { date: { gte: monthStart < weekAgo ? monthStart : weekAgo } },
                  orderBy: { date: 'desc' },
                },
                examMarks: {
                  include: {
                    exam: true,
                    subject: true,
                  },
                  orderBy: { createdAt: 'desc' },
                  take: 10,
                },
                feePayments: {
                  where: {
                    status: {
                      in: ['PENDING', 'PARTIAL'],
                    },
                  },
                  include: {
                    feeStructure: true,
                  },
                  orderBy: { dueDate: 'asc' },
                },
                homeworkSubmissions: {
                  include: {
                    homework: {
                      include: {
                        class: true,
                        teacher: {
                          select: {
                            firstName: true,
                            lastName: true,
                          },
                        },
                      },
                    },
                  },
                  orderBy: { createdAt: 'desc' },
                  take: 50, // Get more to filter later
                },
              },
            },
          },
        },
      },
    });

    if (!parent) {
      throw new AppError('Parent not found', 404);
    }

    // Additional check: ensure parent has children
    if (!parent.students || parent.students.length === 0) {
      throw new AppError('Access denied: No children linked to your account. Please contact the school administrator.', 403);
    }

    const subjects = await subjectNames(
      parent.students.flatMap((ps) => ps.student.homeworkSubmissions.map((s) => s.homework.subjectId))
    );

    // Calculate attendance statistics for each child
    const childrenData = parent.students
      .filter((ps) => ps.student !== null) // Filter out any null students
      .map((ps) => {
        try {
          const student = ps.student!;
          if (!student || !student.id) {
            console.warn('Invalid student data:', ps);
            return null;
          }
          const attendances = student.attendances || [];
      const monthAttendances = attendances.filter((att) => att.date >= monthStart);

      const presentCount = monthAttendances.filter((att) => att.status === 'PRESENT' || att.status === 'LATE').length;
      const totalCount = monthAttendances.length;
      const attendancePercentage = totalCount > 0 ? (presentCount / totalCount) * 100 : 0;

      // Get recent attendance (last 7 days)
      const recentAttendances = attendances
        .filter((att) => att.date >= weekAgo)
        .slice(0, 7)
        .reverse();

      // Count pending fees
      const pendingFees = student.feePayments || [];
      const totalPending = pendingFees.reduce((sum, fee) => {
        return sum + Math.max(0, fee.finalAmount - fee.amountPaid);
      }, 0);

      // Get upcoming homework - filter for active homework with due date in future
      const upcomingHomework = (student.homeworkSubmissions || [])
        .filter((sub) => {
          const homework = sub.homework;
          if (!homework) return false;
          return (
            homework.status === 'ACTIVE' &&
            daysUntil(homework.dueDate) >= 0 &&
            sub.status !== 'SUBMITTED' &&
            sub.status !== 'EVALUATED'
          );
        })
        .sort((a, b) => {
          const dateA = new Date(a.homework.dueDate).getTime();
          const dateB = new Date(b.homework.dueDate).getTime();
          return dateA - dateB;
        })
        .slice(0, 5);

      return {
        studentId: student.id,
        admissionNumber: student.admissionNumber,
        firstName: student.firstName,
        lastName: student.lastName,
        class: student.class ? {
          id: student.class.id,
          name: student.class.name,
          section: student.class.section,
        } : null,
        attendance: {
          percentage: Math.round(attendancePercentage),
          presentCount,
          totalCount,
          recent: recentAttendances.map((att) => ({
            date: att.date,
            status: att.status,
          })),
        },
        fees: {
          pendingCount: pendingFees.length,
          totalPending,
          dues: pendingFees.map((fee) => {
            const paid = fee.amountPaid;
            const due = fee.finalAmount - paid;
            return {
              id: fee.id,
              feeStructureName: fee.feeStructure?.name || 'Unknown',
              amount: fee.finalAmount,
              paid: paid,
              due: Math.max(0, due),
              dueDate: fee.dueDate,
              status: fee.status,
            };
          }),
        },
        exams: {
          recent: (student.examMarks || [])
            .filter((mark) => mark.exam && mark.subject) // Filter out any null exams or subjects
            .slice(0, 5)
            .map((mark) => ({
              examName: mark.exam?.name || 'Unknown',
              subject: mark.subject?.name || 'Unknown',
              marksObtained: mark.marksObtained,
              maxMarks: mark.maxMarks,
              grade: mark.grade,
              date: mark.createdAt,
            })),
        },
        homework: {
          upcoming: upcomingHomework.map((sub) => ({
            id: sub.homework.id,
            title: sub.homework.title,
            subject: subjects.get(sub.homework.subjectId ?? '') ?? 'General',
            dueDate: sub.homework.dueDate,
            status: sub.status,
            submitted: sub.status === 'SUBMITTED' || sub.status === 'EVALUATED',
          })),
        },
      };
        } catch (err) {
          console.error('Error processing student data:', err, 'Student ID:', ps.student?.id);
          return null;
        }
      })
      .filter((child) => child !== null) as any[]; // Remove any null entries

    res.json({
      parent: {
        id: parent.id,
        firstName: parent.firstName,
        lastName: parent.lastName,
        phone: parent.phone,
        email: parent.email,
      },
      children: childrenData,
    });
  } catch (error) {
    console.error('Error in getParentDashboard:', error);
    next(error);
  }
};

export const getParentHomework = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = req.user!.id;
    const { studentId } = req.query;
    await childrenWithHomework(userId);

    const parent = await prisma.parent.findFirst({
      where: { userId },
      include: {
        students: {
          include: {
            student: {
              include: {
                class: true,
                homeworkSubmissions: {
                  include: {
                    homework: {
                      include: {
                        class: true,
                        teacher: {
                          select: {
                            firstName: true,
                            lastName: true,
                          },
                        },
                      },
                    },
                  },
                  orderBy: { createdAt: 'desc' },
                },
              },
            },
          },
        },
      },
    });

    if (!parent) {
      throw new AppError('Parent not found', 404);
    }

    const subjects = await subjectNames(
      parent.students.flatMap((ps) => ps.student.homeworkSubmissions.map((s) => s.homework.subjectId))
    );

    // Get all homework submissions for all children or specific child
    const allHomework: any[] = [];
    
    parent.students.forEach((ps) => {
      const student = ps.student;
      if (!student) return;
      
      // Filter by studentId if provided
      if (studentId && student.id !== studentId) return;

      student.homeworkSubmissions?.forEach((sub) => {
        const homework = sub.homework;
        if (!homework) return;

        allHomework.push({
          id: sub.id,
          homeworkId: homework.id,
          title: homework.title,
          description: homework.description,
          subjectId: homework.subjectId,
          subject: subjects.get(homework.subjectId ?? '') ?? 'General',
          dueDate: homework.dueDate,
          createdAt: homework.createdAt,
          status: sub.status,
          submitted: sub.status === 'SUBMITTED' || sub.status === 'EVALUATED',
          submittedAt: sub.submittedAt,
          marks: sub.marks,
          remarks: sub.remarks,
          attachments: sub.attachments || [],
          student: {
            id: student.id,
            firstName: student.firstName,
            lastName: student.lastName,
            admissionNumber: student.admissionNumber,
            class: student.class ? {
              name: student.class.name,
              section: student.class.section,
            } : null,
          },
          teacher: {
            firstName: homework.teacher?.firstName || '',
            lastName: homework.teacher?.lastName || '',
          },
          class: homework.class ? {
            name: homework.class.name,
            section: homework.class.section,
          } : null,
        });
      });
    });

    // Sort by due date (ascending - earliest first)
    allHomework.sort((a, b) => new Date(a.dueDate).getTime() - new Date(b.dueDate).getTime());

    res.json(allHomework);
  } catch (error) {
    next(error);
  }
};
