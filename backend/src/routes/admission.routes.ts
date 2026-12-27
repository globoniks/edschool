import { Router } from 'express';
import {
  addEnquiryNote,
  admitEnquiry,
  createEnquiry,
  listEnquiries,
  updateEnquiry,
} from '../controllers/admission.controller.js';
import { authenticate, authorizePermissions } from '../middleware/auth.middleware.js';

export const admissionRoutes = Router();

// The same people who may create students.
admissionRoutes.use(authenticate, authorizePermissions('manageHR'));

admissionRoutes.get('/', listEnquiries);
admissionRoutes.post('/', createEnquiry);
admissionRoutes.patch('/:id', updateEnquiry);
admissionRoutes.post('/:id/notes', addEnquiryNote);
admissionRoutes.post('/:id/admit', admitEnquiry);
