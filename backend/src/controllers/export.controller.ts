import { Response, NextFunction } from 'express';
import type { Prisma } from '@prisma/client';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import { AppError } from '../middleware/errorHandler.js';
import { feeStudentScope, hasAnyPermission, studentScope, teacherIdOf } from '../utils/accessScope.js';
import { recordAudit } from '../utils/auditLog.js';
import { getTeacherAccessibleSubjects } from '../utils/permissions.js';
import { queryDateRange, queryString } from '../utils/validation.js';

type Row = Record<string, string | number | null | undefined>;

/**
 * One CSV cell. Text starting with = + - or @ runs as a formula when the file is
 * opened in Excel, and names here come from users, so it is quoted with an
 * apostrophe. Plain numbers and phone numbers are left alone.
 */
export const csvCell = (value: Row[string]): string => {
  if (value === null || value === undefined) return '';
  let text = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(text) && !/^[+-]?[\d\s().-]+$/.test(text)) {
    text = `'${text}`;
  }
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
};

/** The BOM makes Excel read names with accents or in Indian scripts correctly. */
const toCSV = (headers: string[], rows: Row[]): string =>
  '\uFEFF' + [headers, ...rows.map((r) => headers.map((h) => csvCell(r[h])))].map((r) => r.join(',')).join('\r\n');

const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : '');

const MAX_ROWS = 5000;

/** Sends the file, and records who took a copy of what. */
async function sendCSV(req: AuthRequest, res: Response, name: string, headers: string[], rows: Row[], total: number) {
  if (total > rows.length) {
    res.setHeader('X-Export-Truncated', 'true');
    res.setHeader('X-Export-Total', String(total));
    res.setHeader('X-Export-Limit', String(MAX_ROWS));
    rows = [{ [headers[0]]: `(Export limited to ${rows.length} of ${total} records. Use a filter for a smaller export.)` }, ...rows];
  }
  await recordAudit(req, {
    action: 'data.exported',
    entity: name,
    summary: `Exported ${Math.min(total, MAX_ROWS)} ${name} record(s)`,
  });
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${name.replace(/[^\w-]+/g, '_')}_${Date.now()}.csv"`);
  res.send(toCSV(headers, rows));
}

function requireCSV(req: AuthRequest) {
  if ((req.query.format ?? 'csv') !== 'csv') throw new AppError('Unsupported format. Use csv', 400);
}

/** `?id=a&id=b` or `?id=a`. */
const idList = (value: unknown): string[] =>
  (Array.isArray(value) ? value : [value]).filter((v): v is string => typeof v === 'string' && v !== '');

export const exportStudents = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    requireCSV(req);
    const ids = idList(req.query.studentId);
    const classId = queryString(req.query.classId);
    const gender = queryString(req.query.gender);
    const status = queryString(req.query.status);
    const search = queryString(req.query.search);

    const where: Prisma.StudentWhereInput = {
      AND: [
        await studentScope(req),
        {
          ...(ids.length > 0 && { id: { in: ids } }),
          ...(classId && { classId }),
          ...(gender && { gender }),
          ...((status === 'active' || status === 'inactive') && { isActive: status === 'active' }),
          ...(search && {
            OR: [
              { firstName: { contains: search, mode: 'insensitive' } },
              { lastName: { contains: search, mode: 'insensitive' } },
              { admissionNumber: { contains: search, mode: 'insensitive' } },
            ],
          }),
        },
      ],
    };

    const [students, total] = await Promise.all([
      prisma.student.findMany({ where, include: { class: true }, orderBy: { createdAt: 'desc' }, take: MAX_ROWS }),
      prisma.student.count({ where }),
    ]);

    await sendCSV(
      req, res, 'students',
      ['Admission Number', 'First Name', 'Last Name', 'Class', 'Section', 'Date of Birth', 'Gender', 'Email', 'Phone', 'Status', 'Admission Date'],
      students.map((s) => ({
        'Admission Number': s.admissionNumber,
        'First Name': s.firstName,
        'Last Name': s.lastName,
        'Class': s.class?.name,
        'Section': s.class?.section,
        'Date of Birth': day(s.dateOfBirth),
        'Gender': s.gender,
        'Email': s.email,
        'Phone': s.phone,
        'Status': s.isActive ? 'Active' : 'Inactive',
        'Admission Date': day(s.admissionDate),
      })),
      total
    );
  } catch (error) {
    next(error);
  }
};

export const exportTeachers = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    if (!hasAnyPermission(req, 'manageHR', 'manageTeachers', 'manageStaff')) {
      throw new AppError('Insufficient permissions', 403);
    }
    requireCSV(req);
    const ids = idList(req.query.teacherId);
    const qualification = queryString(req.query.qualification);
    const status = queryString(req.query.status);
    const search = queryString(req.query.search);

    const where: Prisma.TeacherWhereInput = {
      schoolId: req.user!.schoolId,
      ...(ids.length > 0 && { id: { in: ids } }),
      ...(qualification && { qualification: { contains: qualification, mode: 'insensitive' } }),
      ...((status === 'active' || status === 'inactive') && { isActive: status === 'active' }),
      ...(search && {
        OR: [
          { firstName: { contains: search, mode: 'insensitive' } },
          { lastName: { contains: search, mode: 'insensitive' } },
          { employeeId: { contains: search, mode: 'insensitive' } },
        ],
      }),
    };

    const [teachers, total] = await Promise.all([
      prisma.teacher.findMany({ where, orderBy: { createdAt: 'desc' }, take: MAX_ROWS }),
      prisma.teacher.count({ where }),
    ]);

    await sendCSV(
      req, res, 'teachers',
      ['Employee ID', 'First Name', 'Last Name', 'Email', 'Phone', 'Qualification', 'Experience (years)', 'Status'],
      teachers.map((t) => ({
        'Employee ID': t.employeeId,
        'First Name': t.firstName,
        'Last Name': t.lastName,
        'Email': t.email,
        'Phone': t.phone,
        'Qualification': t.qualification,
        'Experience (years)': t.experience ?? 0,
        'Status': t.isActive ? 'Active' : 'Inactive',
      })),
      total
    );
  } catch (error) {
    next(error);
  }
};

export const exportExams = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    if (req.user!.role === 'PARENT' || req.user!.role === 'DRIVER') {
      throw new AppError('Insufficient permissions', 403);
    }
    requireCSV(req);
    const examId = queryString(req.query.examId);
    if (!examId) {
      throw new AppError('Exam ID is required', 400);
    }

    const exam = await prisma.exam.findFirst({
      where: { id: examId, schoolId: req.user!.schoolId },
    });
    if (!exam) {
      throw new AppError('Exam not found', 404);
    }

    // Teachers export what they can see on screen: their classes, their subjects.
    const teacherId = req.user!.role === 'TEACHER' ? await teacherIdOf(req) : null;
    const where: Prisma.ExamMarkWhereInput = {
      examId,
      student: await studentScope(req),
      ...(req.user!.role === 'TEACHER' && {
        subjectId: { in: teacherId ? await getTeacherAccessibleSubjects(teacherId) : [] },
      }),
    };
    const [marks, total] = await Promise.all([
      prisma.examMark.findMany({
        where,
        include: { student: true, subject: true },
        orderBy: [{ student: { admissionNumber: 'asc' } }, { subject: { name: 'asc' } }],
        take: MAX_ROWS,
      }),
      prisma.examMark.count({ where }),
    ]);

    await sendCSV(
      req, res, `exam ${exam.name}`,
      ['Student Name', 'Admission Number', 'Subject', 'Marks Obtained', 'Total Marks', 'Percentage', 'Grade'],
      marks.map((m) => ({
        'Student Name': `${m.student.firstName} ${m.student.lastName}`,
        'Admission Number': m.student.admissionNumber,
        'Subject': m.subject.name,
        'Marks Obtained': m.marksObtained,
        'Total Marks': m.maxMarks,
        'Percentage': m.maxMarks > 0 ? ((m.marksObtained / m.maxMarks) * 100).toFixed(2) : '',
        'Grade': m.grade,
      })),
      total
    );
  } catch (error) {
    next(error);
  }
};

export const exportFees = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    requireCSV(req);
    const studentId = queryString(req.query.studentId);
    const dueDate = queryDateRange(req.query.startDate, req.query.endDate);

    const where: Prisma.FeePaymentWhereInput = {
      student: { AND: [await feeStudentScope(req), studentId ? { id: studentId } : {}] },
      ...(dueDate && { dueDate }),
    };

    const [payments, total] = await Promise.all([
      prisma.feePayment.findMany({
        where,
        include: { student: true, feeStructure: true },
        orderBy: { createdAt: 'desc' },
        take: MAX_ROWS,
      }),
      prisma.feePayment.count({ where }),
    ]);

    await sendCSV(
      req, res, 'fee_payments',
      ['Receipt Number', 'Student Name', 'Admission Number', 'Fee', 'Fee Type', 'Amount', 'Discount', 'Scholarship', 'Payable', 'Paid', 'Balance', 'Status', 'Due Date', 'Payment Method', 'Transaction ID', 'Payment Date'],
      payments.map((p) => ({
        'Receipt Number': p.receiptNumber,
        'Student Name': `${p.student.firstName} ${p.student.lastName}`,
        'Admission Number': p.student.admissionNumber,
        'Fee': p.feeStructure.name,
        'Fee Type': p.feeStructure.type,
        'Amount': p.amount,
        'Discount': p.discount,
        'Scholarship': p.scholarship,
        'Payable': p.finalAmount,
        'Paid': p.amountPaid,
        'Balance': Math.max(0, Math.round((p.finalAmount - p.amountPaid) * 100) / 100),
        'Status': p.status,
        'Due Date': day(p.dueDate),
        'Payment Method': p.paymentMethod,
        'Transaction ID': p.transactionId,
        'Payment Date': day(p.paymentDate),
      })),
      total
    );
  } catch (error) {
    next(error);
  }
};
