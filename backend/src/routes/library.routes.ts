import { Router } from 'express';
import {
  createBook,
  issueBook,
  listBooks,
  listLoans,
  returnBook,
  updateBook,
  withdrawBook,
} from '../controllers/library.controller.js';
import { authenticate, authorizePermissions } from '../middleware/auth.middleware.js';

export const libraryRoutes = Router();

libraryRoutes.use(authenticate, authorizePermissions('manageAcademic'));

libraryRoutes.get('/books', listBooks);
libraryRoutes.post('/books', createBook);
libraryRoutes.patch('/books/:id', updateBook);
libraryRoutes.delete('/books/:id', withdrawBook);
libraryRoutes.get('/loans', listLoans);
libraryRoutes.post('/loans', issueBook);
libraryRoutes.post('/loans/:id/return', returnBook);
