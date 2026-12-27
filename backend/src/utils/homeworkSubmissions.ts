import { prisma } from '../lib/prisma.js';

/**
 * Gives every student a submission row for each active homework of their class.
 *
 * Parents' homework lists and alerts are built from these rows. Creating them
 * only when homework is set would miss pupils who join the class later, so
 * readers call this first; it writes nothing when all rows exist.
 */
export async function ensureSubmissions(
  students: { id: string; classId: string | null; createdAt: Date }[],
  homeworkId?: string
): Promise<void> {
  const classIds = [...new Set(students.map((s) => s.classId).filter((c): c is string => !!c))];
  if (classIds.length === 0) return;

  const studentIds = students.map((s) => s.id);
  const homeworks = await prisma.homework.findMany({
    where: { classId: { in: classIds }, status: 'ACTIVE', ...(homeworkId && { id: homeworkId }) },
    select: {
      id: true,
      classId: true,
      dueDate: true,
      submissions: { where: { studentId: { in: studentIds } }, select: { studentId: true } },
    },
  });

  const missing = homeworks.flatMap((hw) => {
    const have = new Set(hw.submissions.map((s) => s.studentId));
    return students
      // Homework already due before the pupil was admitted was never theirs to do.
      .filter((s) => s.classId === hw.classId && !have.has(s.id) && s.createdAt <= new Date(hw.dueDate.getTime() + 86_400_000))
      .map((s) => ({ homeworkId: hw.id, studentId: s.id }));
  });
  if (missing.length > 0) {
    await prisma.homeworkSubmission.createMany({ data: missing, skipDuplicates: true });
  }
}

/** Homework stores a bare subject id with no relation, so names are looked up separately. */
export async function subjectNames(ids: (string | null)[]): Promise<Map<string, string>> {
  const wanted = [...new Set(ids.filter((id): id is string => !!id))];
  if (wanted.length === 0) return new Map();
  const subjects = await prisma.subject.findMany({
    where: { id: { in: wanted } },
    select: { id: true, name: true },
  });
  return new Map(subjects.map((s) => [s.id, s.name]));
}
