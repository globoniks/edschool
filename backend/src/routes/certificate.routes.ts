import { Router } from 'express';
import { cancelCertificate, issueCertificate, listCertificates } from '../controllers/certificate.controller.js';
import { authenticate, authorizePermissions } from '../middleware/auth.middleware.js';

export const certificateRoutes = Router();

certificateRoutes.use(authenticate, authorizePermissions('manageHR'));

certificateRoutes.get('/', listCertificates);
certificateRoutes.post('/', issueCertificate);
certificateRoutes.post('/:id/cancel', cancelCertificate);
