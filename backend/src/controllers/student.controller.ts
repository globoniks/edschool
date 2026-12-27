import { Request, Response, NextFunction } from 'express';
import { AppError } from '../middleware/errorHandler.js';
import { recordAudit } from '../utils/auditLog.js';
import { z } from 'zod';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { prisma } from '../lib/prisma.js';
import type { Prisma } from '@prisma/client';
import { assertInSchool, feeStudentScope, studentScope } from '../utils/accessScope.js';
import { queryString, zDate, zOptionalDate, zOptionalEmail, zText } from '../utils/validation.js';

const createStudentSchema = z.object({
  admissionNumber: z.string().trim().min(1),
  firstName: z.string().trim().min(1),
  lastName: z.string().trim().min(1),
  dateOfBirth: zDate,
  gender: z.string().trim().min(1),
  bloodGroup: zText,
  photo: zText,
  address: zText,
  phone: zText,
  email: zOptionalEmail,
  admissionDate: zOptionalDate,
  classId: zText,
});

/** `isActive: true` readmits a student who was deactivated. */
const updateStudentSchema = createStudentSchema.partial().extend({ isActive: z.boolean().optional() });

const bulkStudentItemSchema = z.object({
  admissionNumber: z.string().min(1),
  firstName: z.string().min(1),
  lastName: z.string().min(1),
  dateOfBirth: z.string(),
  gender: z.string().min(1),
  bloodGroup: z.string().optional(),
  phone: z.string().optional(),
  email: zOptionalEmail,
});

const bulkCreateSchema = z.object({
  classId: z.string().min(1),
  students: z.array(bulkStudentItemSchema).min(1).max(500),
});

const bulkClassSchema = z.object({
  classId: z.string().min(1),
  studentIds: z.array(z.string()).min(1).max(500),
});

export const createStudent = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = createStudentSchema.parse(req.body);
    const schoolId = req.user!.schoolId;

    // Check if admission number exists
    const existing = await prisma.student.findUnique({
      where: { schoolId_admissionNumber: { schoolId, admissionNumber: data.admissionNumber } },
    });

    if (existing) {
      throw new AppError('Admission number already exists', 400);
    }

    await assertInSchool(schoolId, { classId: data.classId });

    const student = await prisma.student.create({
      data: {
        ...data,
        schoolId,
        admissionDate: data.admissionDate || new Date(),
      },
      include: {
        class: true,
        parents: {
          include: {
            parent: true,
          },
        },
      },
    });

    await recordAudit(req, {
      action: 'student.created',
      entity: 'Student',
      entityId: student.id,
      summary: `Admitted student ${student.firstName} ${student.lastName} (${student.admissionNumber})`,
      metadata: { classId: student.classId },
    });

    res.status(201).json(student);
  } catch (error) {
    next(error);
  }
};

export const getStudents = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { page = '1', limit = '20' } = req.query;
    const classId = queryString(req.query.classId);
    const search = queryString(req.query.search);
    const gender = queryString(req.query.gender);
    const status = queryString(req.query.status);

    const MAX_LIST_LIMIT = 6000; // safe cap for 5k-student schools
    const limitNum = Math.min(Math.max(1, Math.trunc(Number(limit)) || 20), MAX_LIST_LIMIT);
    const pageNum = Math.max(1, Math.trunc(Number(page)) || 1);

    const where: Prisma.StudentWhereInput = {
      AND: [
        await studentScope(req),
        {
          ...(classId && { classId }),
          ...(gender && { gender }),
          ...(status === 'active' && { isActive: true }),
          ...(status === 'inactive' && { isActive: false }),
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
      prisma.student.findMany({
        where,
        include: {
          class: true,
          parents: {
            include: {
              parent: true,
            },
          },
        },
        skip: (pageNum - 1) * limitNum,
        take: limitNum,
        orderBy: { createdAt: 'desc' },
      }),
      prisma.student.count({ where }),
    ]);

    res.json({
      students,
      pagination: {
        page: pageNum,
        limit: limitNum,
        total,
        pages: Math.ceil(total / limitNum),
      },
    });
  } catch (error) {
    next(error);
  }
};

export const getStudent = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { id } = req.params;
    const where: Prisma.StudentWhereInput = { AND: [await studentScope(req), { id }] };
    // A teacher or HR sub-admin may open the record, but not the family's fees.
    const canSeeFees = await feeStudentScope(req).then(() => true, () => false);

    const student = await prisma.student.findFirst({
      where,
      include: {
        class: true,
        parents: {
          include: {
            parent: true,
          },
        },
        attendances: {
          take: 30,
          orderBy: { date: 'desc' },
        },
        examMarks: {
          include: {
            exam: true,
            subject: true,
          },
          orderBy: { createdAt: 'desc' },
        },
        feePayments: {
          where: canSeeFees ? {} : { id: { in: [] } },
          include: {
            feeStructure: true,
          },
          orderBy: { createdAt: 'desc' },
        },
      },
    });

    if (!student) {
      throw new AppError('Student not found', 404);
    }

    res.json(student);
  } catch (error) {
    next(error);
  }
};

export const updateStudent = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { id } = req.params;
    const schoolId = req.user!.schoolId;
    const { admissionDate, ...rest } = updateStudentSchema.parse(req.body);
    const data = { ...rest, ...(admissionDate && { admissionDate }) };

    const student = await prisma.student.findFirst({
      where: { id, schoolId },
    });

    if (!student) {
      throw new AppError('Student not found', 404);
    }

    await assertInSchool(schoolId, { classId: data.classId });

    const updated = await prisma.student.update({
      where: { id },
      data,
      include: {
        class: true,
        parents: {
          include: {
            parent: true,
          },
        },
      },
    });

    await recordAudit(req, {
      action: 'student.updated',
      entity: 'Student',
      entityId: updated.id,
      summary: `Updated student ${updated.firstName} ${updated.lastName} (${updated.admissionNumber})`,
      metadata: { changedFields: Object.keys(data) },
    });

    res.json(updated);
  } catch (error) {
    next(error);
  }
};

export const deleteStudent = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const { id } = req.params;
    const schoolId = req.user!.schoolId;

    const student = await prisma.student.findFirst({
      where: { id, schoolId },
    });

    if (!student) {
      throw new AppError('Student not found', 404);
    }

    await prisma.student.update({
      where: { id },
      data: { isActive: false },
    });

    await recordAudit(req, {
      action: 'student.deleted',
      entity: 'Student',
      entityId: student.id,
      summary: `Deactivated student ${student.firstName} ${student.lastName} (${student.admissionNumber})`,
    });

    res.json({ message: 'Student deactivated successfully' });
  } catch (error) {
    next(error);
  }
};

/** A row's failure in words an admin can act on; Prisma's own message quotes the query. */
const rowError = (err: unknown): string => {
  if ((err as { code?: string })?.code === 'P2002') return 'Admission number already exists';
  console.error('[students] row failed', err);
  return 'Could not be saved. Check the values in this row';
};

/** POST /api/students/bulk - create multiple students and assign to a class */
export const bulkCreateStudents = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = bulkCreateSchema.parse(req.body);
    const schoolId = req.user!.schoolId;

    const classExists = await prisma.class.findFirst({
      where: { id: data.classId, schoolId },
    });
    if (!classExists) {
      throw new AppError('Class not found', 404);
    }

    const existingAdmissionNumbers = await prisma.student.findMany({
      where: {
        schoolId,
        admissionNumber: { in: data.students.map((s) => s.admissionNumber) },
      },
      select: { admissionNumber: true },
    });
    const existingSet = new Set(existingAdmissionNumbers.map((r) => r.admissionNumber));

    const toCreate = data.students.filter((s) => !existingSet.has(s.admissionNumber));
    const errors: { admissionNumber: string; message: string }[] = data.students
      .filter((s) => existingSet.has(s.admissionNumber))
      .map((s) => ({ admissionNumber: s.admissionNumber, message: 'Admission number already exists' }));

    const created: any[] = [];
    for (const s of toCreate) {
      try {
        const dob = parseBirthDate(s.dateOfBirth);
        if (!dob) {
          errors.push({ admissionNumber: s.admissionNumber, message: 'Invalid date of birth (use YYYY-MM-DD or DD/MM/YYYY)' });
          continue;
        }
        const student = await prisma.student.create({
          data: {
            schoolId,
            classId: data.classId,
            admissionNumber: s.admissionNumber,
            firstName: s.firstName,
            lastName: s.lastName,
            dateOfBirth: dob,
            gender: s.gender,
            bloodGroup: s.bloodGroup ?? undefined,
            phone: s.phone ?? undefined,
            email: s.email ?? undefined,
            admissionDate: new Date(),
          },
          include: { class: true },
        });
        created.push(student);
      } catch (err: any) {
        errors.push({ admissionNumber: s.admissionNumber, message: rowError(err) });
      }
    }

    res.status(201).json({
      created: created.length,
      errors: errors.length ? errors : undefined,
      students: created,
    });
  } catch (error) {
    next(error);
  }
};

/** PATCH /api/students/bulk-class - assign existing students to a class */
export const bulkAssignClass = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const data = bulkClassSchema.parse(req.body);
    const schoolId = req.user!.schoolId;

    const classExists = await prisma.class.findFirst({
      where: { id: data.classId, schoolId },
    });
    if (!classExists) {
      throw new AppError('Class not found', 404);
    }

    const result = await prisma.student.updateMany({
      where: {
        id: { in: data.studentIds },
        schoolId,
      },
      data: { classId: data.classId },
    });

    res.json({ updated: result.count });
  } catch (error) {
    next(error);
  }
};

/** Parse a single CSV line respecting quoted fields (RFC 4180 style) */
export function parseCSVLine(line: string): string[] {
  const fields: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (quoted) {
      if (c !== '"') field += c;
      else if (line[i + 1] === '"') field += line[++i];
      else quoted = false;
    } else if (c === '"') quoted = true;
    else if (c === ',') {
      fields.push(field.trim());
      field = '';
    } else field += c;
  }
  fields.push(field.trim());
  return fields;
}

/**
 * YYYY-MM-DD, or day first (DD/MM/YYYY, DD-MM-YYYY) as schools here write it.
 * `new Date('05/08/2012')` would quietly read that as 8 May.
 */
export function parseBirthDate(value: string): Date | null {
  const iso = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:T.*)?$/.exec(value);
  const dayFirst = /^(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})$/.exec(value);
  const [y, m, d] = iso
    ? [iso[1], iso[2], iso[3]].map(Number)
    : dayFirst
      ? [dayFirst[3], dayFirst[2], dayFirst[1]].map(Number)
      : [0, 0, 0];
  const date = new Date(Date.UTC(y, m - 1, d));
  const real = date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d;
  return real && y >= 1900 ? date : null;
}

/** Map CSV headers to our field names (case-insensitive, flexible) */
const CSV_HEADER_MAP: Record<string, string> = {
  'admission number': 'admissionNumber',
  'admission no': 'admissionNumber',
  'admission no.': 'admissionNumber',
  'first name': 'firstName',
  'firstname': 'firstName',
  'last name': 'lastName',
  'lastname': 'lastName',
  'date of birth': 'dateOfBirth',
  'dob': 'dateOfBirth',
  'gender': 'gender',
  'email': 'email',
  'phone': 'phone',
  'blood group': 'bloodGroup',
  'bloodgroup': 'bloodGroup',
};

/** POST /api/students/import - import students from CSV (body: { classId, csv } or multipart later) */
export const importStudentsCSV = async (
  req: AuthRequest,
  res: Response,
  next: NextFunction
) => {
  try {
    const schoolId = req.user!.schoolId;
    const classId = typeof req.body?.classId === 'string' ? req.body.classId.trim() : null;
    const csvRaw = typeof req.body?.csv === 'string' ? req.body.csv : null;

    if (!classId) {
      throw new AppError('classId is required', 400);
    }
    if (!csvRaw) {
      throw new AppError('csv is required (string content of the CSV file)', 400);
    }

    const classExists = await prisma.class.findFirst({
      where: { id: classId, schoolId },
    });
    if (!classExists) {
      throw new AppError('Class not found', 404);
    }

    const lines = csvRaw.replace(/^\uFEFF/, '').split(/\r?\n/).map((l: string) => l.trim()).filter(Boolean);
    if (lines.length < 2) {
      throw new AppError('CSV must have a header row and at least one data row', 400);
    }

    const headerLine = parseCSVLine(lines[0]);
    const headers = headerLine.map((h) => h.trim().toLowerCase().replace(/\s+/g, ' '));
    const dataRows = lines.slice(1);

    const existingAdmissionNumbers = await prisma.student.findMany({
      where: { schoolId },
      select: { admissionNumber: true },
    });
    const existingSet = new Set(existingAdmissionNumbers.map((r) => r.admissionNumber));

    const created: any[] = [];
    const errors: { row: number; admissionNumber?: string; message: string }[] = [];
    const seenInFile = new Set<string>();

    for (let rowIndex = 0; rowIndex < dataRows.length; rowIndex++) {
      const row = parseCSVLine(dataRows[rowIndex]);
      const rowNum = rowIndex + 2; // 1-based + header
      const record: Record<string, string> = {};
      headers.forEach((h, i) => {
        const key = CSV_HEADER_MAP[h] || h.replace(/\s/g, '');
        if (key && row[i] !== undefined) {
          record[key] = row[i].trim();
        }
      });

      const admissionNumber = (record.admissionNumber || record['Admission Number'] || '').trim();
      const firstName = (record.firstName || record['First Name'] || '').trim();
      const lastName = (record.lastName || record['Last Name'] || '').trim();
      const dateOfBirth = (record.dateOfBirth || record['Date of Birth'] || record.dob || '').trim();
      const gender = (record.gender || record['Gender'] || '').trim();
      const email = (record.email || record['Email'] || '').trim() || undefined;
      const phone = (record.phone || record['Phone'] || '').trim() || undefined;

      if (email && !z.string().email().safeParse(email).success) {
        errors.push({ row: rowNum, admissionNumber, message: 'Invalid email address' });
        continue;
      }
      if (!admissionNumber || !firstName || !lastName || !dateOfBirth || !gender) {
        errors.push({ row: rowNum, admissionNumber: admissionNumber || undefined, message: 'Missing required field (Admission Number, First Name, Last Name, Date of Birth, Gender)' });
        continue;
      }
      if (seenInFile.has(admissionNumber)) {
        errors.push({ row: rowNum, admissionNumber, message: 'Duplicate admission number in file' });
        continue;
      }
      seenInFile.add(admissionNumber);
      if (existingSet.has(admissionNumber)) {
        errors.push({ row: rowNum, admissionNumber, message: 'Admission number already exists' });
        continue;
      }

      const dob = parseBirthDate(dateOfBirth);
      if (!dob) {
        errors.push({ row: rowNum, admissionNumber, message: 'Invalid date of birth (use YYYY-MM-DD or DD/MM/YYYY)' });
        continue;
      }

      try {
        const student = await prisma.student.create({
          data: {
            schoolId,
            classId,
            admissionNumber,
            firstName,
            lastName,
            dateOfBirth: dob,
            gender,
            email: email || undefined,
            phone: phone || undefined,
            bloodGroup: record.bloodGroup || undefined,
            admissionDate: new Date(),
          },
          include: { class: true },
        });
        created.push(student);
        existingSet.add(admissionNumber);
      } catch (err: any) {
        errors.push({ row: rowNum, admissionNumber, message: rowError(err) });
      }
    }

    res.status(201).json({
      created: created.length,
      errors: errors.length ? errors : undefined,
      students: created,
    });
  } catch (error) {
    next(error);
  }
};

