import { Response, NextFunction } from 'express';
import { z } from 'zod';
import type { Prisma } from '@prisma/client';
import { AuthRequest } from '../middleware/auth.middleware.js';
import { AppError } from '../middleware/errorHandler.js';
import { prisma } from '../lib/prisma.js';
import { schoolNow } from '../utils/schoolTime.js';
import { queryString, zDay, zText } from '../utils/validation.js';

const bookSchema = z.object({
  title: z.string().trim().min(1),
  author: zText,
  isbn: zText,
  category: zText,
  shelf: zText,
  totalCopies: z.number().int().min(1).max(10_000),
});

const issueSchema = z
  .object({ bookId: z.string().min(1), studentId: zText, teacherId: zText, dueDate: zDay })
  .refine((d) => Boolean(d.studentId) !== Boolean(d.teacherId), 'Choose one borrower, a student or a teacher');

const PAGE_SIZE = 25;
const pageOf = (req: AuthRequest) => Math.max(1, Math.trunc(Number(req.query.page)) || 1);

const loanInclude = {
  book: { select: { id: true, title: true, author: true } },
  student: {
    select: {
      id: true, firstName: true, lastName: true, admissionNumber: true,
      class: { select: { name: true, section: true } },
    },
  },
  teacher: { select: { id: true, firstName: true, lastName: true, employeeId: true } },
};

const lockBook = async (tx: Prisma.TransactionClient, id: string, schoolId: string) => {
  // Two people issuing the last copy: the second waits here, then sees none left.
  await tx.$queryRaw`SELECT id FROM "LibraryBook" WHERE id = ${id} FOR UPDATE`;
  const book = await tx.libraryBook.findFirst({ where: { id, schoolId, isActive: true } });
  if (!book) throw new AppError('Book not found', 404);
  const onLoan = await tx.libraryLoan.count({ where: { bookId: id, returnedAt: null } });
  return { book, onLoan };
};

/** GET /api/library/books?search=&page= */
export const listBooks = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const page = pageOf(req);
    const search = queryString(req.query.search);
    const contains = { contains: search, mode: 'insensitive' as const };
    const where: Prisma.LibraryBookWhereInput = {
      schoolId: req.user!.schoolId,
      isActive: true,
      ...(search && {
        OR: [{ title: contains }, { author: contains }, { isbn: contains }, { category: contains }],
      }),
    };
    const [books, total] = await Promise.all([
      prisma.libraryBook.findMany({
        where,
        include: { _count: { select: { loans: { where: { returnedAt: null } } } } },
        orderBy: [{ title: 'asc' }, { id: 'asc' }],
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      prisma.libraryBook.count({ where }),
    ]);
    res.json({
      books: books.map(({ _count, ...b }) => ({ ...b, available: b.totalCopies - _count.loans })),
      pagination: { page, limit: PAGE_SIZE, total, pages: Math.ceil(total / PAGE_SIZE) },
    });
  } catch (error) {
    next(error);
  }
};

/** POST /api/library/books */
export const createBook = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = bookSchema.parse(req.body);
    const book = await prisma.libraryBook.create({ data: { ...data, schoolId: req.user!.schoolId } });
    res.status(201).json({ ...book, available: book.totalCopies });
  } catch (error) {
    next(error);
  }
};

/** PATCH /api/library/books/:id */
export const updateBook = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const data = bookSchema.partial().parse(req.body);
    const book = await prisma.$transaction(async (tx) => {
      const { onLoan } = await lockBook(tx, req.params.id, req.user!.schoolId);
      if (data.totalCopies !== undefined && data.totalCopies < onLoan) {
        throw new AppError(`${onLoan} copies are on loan, so there cannot be fewer than that`, 400);
      }
      const updated = await tx.libraryBook.update({ where: { id: req.params.id }, data });
      return { ...updated, available: updated.totalCopies - onLoan };
    });
    res.json(book);
  } catch (error) {
    next(error);
  }
};

/** DELETE /api/library/books/:id - withdraws it from the catalogue; past loans stay on record */
export const withdrawBook = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    await prisma.$transaction(async (tx) => {
      const { onLoan } = await lockBook(tx, req.params.id, req.user!.schoolId);
      if (onLoan > 0) throw new AppError('Copies are still on loan. Return them first', 400);
      await tx.libraryBook.update({ where: { id: req.params.id }, data: { isActive: false } });
    });
    res.json({ message: 'Book withdrawn' });
  } catch (error) {
    next(error);
  }
};

/** GET /api/library/loans?status=open|overdue|returned&page= */
export const listLoans = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const page = pageOf(req);
    const status = queryString(req.query.status) ?? 'open';
    const schoolId = req.user!.schoolId;
    const overdue = { returnedAt: null, dueDate: { lt: schoolNow().today } };
    const where: Prisma.LibraryLoanWhereInput = {
      schoolId,
      ...(status === 'returned' ? { returnedAt: { not: null } } : status === 'overdue' ? overdue : { returnedAt: null }),
    };
    const [loans, total, open, late] = await Promise.all([
      prisma.libraryLoan.findMany({
        where,
        include: loanInclude,
        orderBy: status === 'returned' ? { returnedAt: 'desc' } : { dueDate: 'asc' },
        skip: (page - 1) * PAGE_SIZE,
        take: PAGE_SIZE,
      }),
      prisma.libraryLoan.count({ where }),
      prisma.libraryLoan.count({ where: { schoolId, returnedAt: null } }),
      prisma.libraryLoan.count({ where: { schoolId, ...overdue } }),
    ]);
    res.json({
      loans,
      counts: { open, overdue: late },
      pagination: { page, limit: PAGE_SIZE, total, pages: Math.ceil(total / PAGE_SIZE) },
    });
  } catch (error) {
    next(error);
  }
};

/** POST /api/library/loans */
export const issueBook = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { bookId, studentId, teacherId, dueDate } = issueSchema.parse(req.body);
    const schoolId = req.user!.schoolId;
    if (dueDate < schoolNow().today) throw new AppError('Due date is in the past', 400);

    const active = { schoolId, isActive: true };
    const borrower = studentId
      ? await prisma.student.findFirst({ where: { id: studentId, ...active } })
      : await prisma.teacher.findFirst({ where: { id: teacherId!, ...active } });
    if (!borrower) throw new AppError('Borrower not found', 404);

    const loan = await prisma.$transaction(async (tx) => {
      const { book, onLoan } = await lockBook(tx, bookId, schoolId);
      if (onLoan >= book.totalCopies) throw new AppError('No copies are available', 409);
      const who = studentId ? { studentId } : { teacherId };
      if (await tx.libraryLoan.findFirst({ where: { bookId, returnedAt: null, ...who } })) {
        throw new AppError('This borrower already has a copy', 409);
      }
      return tx.libraryLoan.create({
        data: { schoolId, bookId, ...who, dueDate, issuedById: req.user!.id },
        include: loanInclude,
      });
    });
    res.status(201).json(loan);
  } catch (error) {
    next(error);
  }
};

/** POST /api/library/loans/:id/return */
export const returnBook = async (req: AuthRequest, res: Response, next: NextFunction) => {
  try {
    const { fine } = z.object({ fine: z.number().min(0).max(1_000_000).default(0) }).parse(req.body ?? {});
    const where = { id: req.params.id, schoolId: req.user!.schoolId };
    const { count } = await prisma.libraryLoan.updateMany({
      where: { ...where, returnedAt: null },
      data: { returnedAt: new Date(), fine },
    });
    const loan = await prisma.libraryLoan.findFirst({ where, include: loanInclude });
    if (!loan) throw new AppError('Loan not found', 404);
    if (count === 0) throw new AppError('This book has already been returned', 409);
    res.json(loan);
  } catch (error) {
    next(error);
  }
};
