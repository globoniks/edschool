import { Router } from 'express';
import { uploadFile, uploadMultiple, deleteFile, upload } from '../controllers/upload.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';

export const uploadRoutes = Router();

uploadRoutes.post('/single', authenticate, upload.single('file'), uploadFile);
uploadRoutes.post('/multiple', authenticate, upload.array('files', 10), uploadMultiple);
// Files don't record who uploaded them, so only admins may remove one.
uploadRoutes.delete('/:filename', authenticate, authorize('SUPER_ADMIN', 'SCHOOL_ADMIN'), deleteFile);





