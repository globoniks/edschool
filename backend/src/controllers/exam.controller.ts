import { Response, NextFunction } from 'express';
import { AppError } from '../middleware/errorHandler.js';
import { recordAudit } from '../utils/auditLog.js';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { appUrl, APP_ROUTES } from '../utils/appUrl.js';
import type { Prisma } from '@prisma/client';
import { getParentAccessibleClasses, getTeacherAccessibleSubjects } from '../utils/permissions.js';
import { assertInSchool, requireStudent, studentScope, teacherIdOf } from '../utils/accessScope.js';
import { queryString, zDate, zText } from '../utils/validation.js';
import { sendPushToUsers } from '../utils/pushNotification.js';

const createExamSchema = z
  .object({
    name: z.string().trim().min(1),
    classId: zText,
    startDate: zDate,
    endDate: zDate,
    passingMarks: z.number().min(0).max(100).optional(),
  })
  .refine((e) => e.endDate >= e.startDate, {
    message: 'End date must be on or after the start date',
    path: ['endDate'],
  });

const createExamMarkSchema = z
  .object({
    examId: z.string(),
    studentId: z.string(),
    subjectId: z.string(),
    marksObtained: z.number().min(0),
    maxMarks: z.number().positive(),
    grade: zText,
    remarks: zText,
  })
  .refine((m) => m.marksObtained <= m.maxMarks, {
    message: 'Marks obtained cannot be more than the maximum',
    path: ['marksObtained'],
  });

export const createExam = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = createExamSchema.parse(req.body);
    const schoolId = req.user!.schoolId;
    await assertInSchool(schoolId, { classId: data.classId });

    const exam = await prisma.exam.create({
      data: {
        ...data,
        schoolId,
        passingMarks: data.passingMarks ?? 33.0,
      },
      include: {
        _count: {
          select: {
            marks: true,
          },
        },
      },
    });

    res.status(201).json(exam);
  } catch (error) {
    next(error);
  }
};

export const getExams = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const schoolId = req.user!.schoolId;
    const { classId } = req.query;

    const where: any = { schoolId, isActive: true };

    // Parents can only see exams for their children's classes
    if (req.user!.role === 'PARENT') {
      const parent = await prisma.parent.findFirst({
        where: { userId: req.user!.id },
        select: { id: true },
      });
      if (parent) {
        const accessibleClassIds = await getParentAccessibleClasses(parent.id);
        if (accessibleClassIds.length === 0) {
          // No children, return empty array
          return res.json([]);
        }
        // If classId is specified, verify parent has access to it
        if (classId) {
          if (!accessibleClassIds.includes(classId as string)) {
            return res.json([]); // Return empty instead of error
          }
          where.classId = classId as string;
        } else {
          // Filter to only show exams for classes where parent has children
          where.OR = [
            { classId: { in: accessibleClassIds } },
            { classId: null }, // School-wide exams (if any)
          ];
        }
      } else {
        return res.json([]); // No access
      }
    } else if (classId) {
      where.classId = classId as string;
    }

    const exams = await prisma.exam.findMany({
      where,
      include: {
        _count: {
          select: {
            marks: true,
          },
        },
      },
      orderBy: { startDate: 'desc' },
    });

    res.json(exams);
  } catch (error) {
    next(error);
  }
};

export const createExamMark = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = createExamMarkSchema.parse(req.body);

    const { schoolId } = req.user!;
    await assertInSchool(schoolId, { examId: data.examId, subjectId: data.subjectId });
    const student = await requireStudent(req, data.studentId);

    const exam = await prisma.exam.findFirst({ where: { id: data.examId, schoolId } });
    if (exam?.classId && exam.classId !== student.classId) {
      throw new AppError('This exam is for a different class', 400);
    }

    // A teacher enters marks for a subject only in the classes where they teach
    // it; a head of department enters them across the school.
    if (req.user!.role === 'TEACHER' && !req.user!.permissions?.includes('hodEnterExamMarks')) {
      const teacherId = await teacherIdOf(req);
      const teaches =
        teacherId &&
        student.classId &&
        (await prisma.classSubject.findFirst({
          where: { teacherId, subjectId: data.subjectId, classId: student.classId },
        }));
      if (!teaches) {
        throw new AppError('You do not teach this subject to this student', 403);
      }
    }

    // Check if mark already exists
    const existing = await prisma.examMark.findUnique({
      where: {
        examId_studentId_subjectId: {
          examId: data.examId,
          studentId: data.studentId,
          subjectId: data.subjectId,
        },
      },
    });

    if (existing) {
      const updated = await prisma.examMark.update({
        where: { id: existing.id },
        data,
      });

      await recordAudit(req, {
        action: 'exam_mark.updated',
        entity: 'ExamMark',
        entityId: updated.id,
        summary: `Changed marks from ${existing.marksObtained} to ${updated.marksObtained} (of ${updated.maxMarks})`,
        metadata: {
          examId: data.examId,
          studentId: data.studentId,
          subjectId: data.subjectId,
          previousMarks: existing.marksObtained,
          newMarks: updated.marksObtained,
        },
      });

      return res.json(updated);
    }

    const mark = await prisma.examMark.create({
      data,
      include: {
        exam: true,
        student: true,
        subject: true,
      },
    });

    await recordAudit(req, {
      action: 'exam_mark.created',
      entity: 'ExamMark',
      entityId: mark.id,
      summary:
        `Entered ${mark.marksObtained}/${mark.maxMarks} for ` +
        `${mark.student?.firstName ?? ''} ${mark.student?.lastName ?? ''}`.trim() +
        ` in ${mark.subject?.name ?? 'subject'} (${mark.exam?.name ?? 'exam'})`,
      metadata: {
        examId: data.examId,
        studentId: data.studentId,
        subjectId: data.subjectId,
        marksObtained: mark.marksObtained,
      },
    });

    // Fire-and-forget push to parents of this student
    try {
      const parents = await prisma.parentStudent.findMany({
        where: { studentId: data.studentId },
        include: { parent: { select: { userId: true } } },
      });
      const userIds = parents.map((p) => p.parent.userId).filter((id): id is string => id != null);
      if (userIds.length > 0) {
        const examName = mark.exam?.name ?? 'Exam';
        const subjName = mark.subject?.name ?? 'Subject';
        sendPushToUsers(userIds, {
          title: 'New Exam Result',
          body: `${examName} – ${subjName} result is available.`,
          url: appUrl(APP_ROUTES.parentAlerts),
        });
      }
    } catch (_) {}

    res.status(201).json(mark);
  } catch (error) {
    next(error);
  }
};

export const getExamMarks = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const examId = queryString(req.query.examId);
    const studentId = queryString(req.query.studentId);
    const classId = queryString(req.query.classId);

    const where: Prisma.ExamMarkWhereInput = {
      student: { AND: [await studentScope(req), classId ? { classId } : {}] },
      ...(examId && { examId }),
      ...(studentId && { studentId }),
    };

    // Teachers see marks only for the subjects they teach.
    if (req.user!.role === 'TEACHER') {
      const teacherId = await teacherIdOf(req);
      where.subjectId = { in: teacherId ? await getTeacherAccessibleSubjects(teacherId) : [] };
    }

    const marks = await prisma.examMark.findMany({
      where,
      include: {
        exam: true,
        student: true,
        subject: true,
      },
      orderBy: { createdAt: 'desc' },
    });

    res.json(marks);
  } catch (error) {
    next(error);
  }
};

export const getReportCard = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { studentId, examId } = req.params;

    await requireStudent(req, studentId);

    const marks = await prisma.examMark.findMany({
      where: {
        studentId,
        examId,
      },
      include: {
        subject: true,
        exam: true,
      },
    });

    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId: req.user!.schoolId },
    });

    if (!exam) {
      throw new AppError('Exam not found', 404);
    }

    const totalMarks = marks.reduce((sum, m) => sum + m.maxMarks, 0);
    const obtainedMarks = marks.reduce((sum, m) => sum + m.marksObtained, 0);
    const percentage = totalMarks > 0 ? (obtainedMarks / totalMarks) * 100 : 0;
    const isPass = percentage >= exam.passingMarks;

    res.json({
      exam,
      marks,
      summary: {
        totalMarks,
        obtainedMarks,
        percentage: percentage.toFixed(2),
        isPass,
      },
    });
  } catch (error) {
    next(error);
  }
};

