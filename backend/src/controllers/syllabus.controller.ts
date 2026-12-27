import { Response, NextFunction } from 'express';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';

/** GET /api/syllabus/tracking - syllabus progress per subject (from real Curriculum + chapters) */
export const getSyllabusTracking = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const userId = req.user!.id;
    const schoolId = req.user!.schoolId;

    const parent = await prisma.parent.findFirst({
      where: { userId },
      include: {
        students: {
          include: {
            student: {
              include: {
                class: true,
              },
            },
          },
        },
      },
    });

    if (!parent || !parent.students.length) {
      throw new AppError('No children found', 404);
    }

    // ?studentId picks a child; without it, the first.
    const children = parent.students.map((ps) => ps.student);
    const student = req.query.studentId
      ? children.find((c) => c.id === req.query.studentId)
      : children[0];
    if (!student) {
      throw new AppError('Student not found', 404);
    }
    const students = children.map((c) => ({
      id: c.id,
      name: `${c.firstName} ${c.lastName}`,
    }));
    const { classId } = student;
    if (!classId || !student.class) {
      return res.json({ studentId: student.id, students, subjects: [] });
    }

    const curricula = await prisma.curriculum.findMany({
      where: { classId, schoolId, academicYear: student.class.academicYear },
      include: {
        subject: { select: { id: true, name: true } },
        chapters: {
          orderBy: { order: 'asc' },
          select: { id: true, title: true, completedAt: true },
        },
      },
      orderBy: { subject: { name: 'asc' } },
    });

    const subjects = curricula.map((c) => {
      const completed = c.chapters.filter((ch) => ch.completedAt).length;
      return {
        id: c.subjectId,
        name: c.subject.name,
        totalChapters: c.chapters.length,
        completedChapters: completed,
        completionPercentage: c.chapters.length ? Math.round((completed / c.chapters.length) * 100) : 0,
        chapters: c.chapters,
      };
    });

    res.json({ studentId: student.id, students, subjects });
  } catch (error) {
    next(error);
  }
};

