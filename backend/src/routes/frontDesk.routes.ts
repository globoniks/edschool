import { Router } from 'express';
import {
  checkInVisitor,
  checkOutVisitor,
  issueGatePass,
  listGatePasses,
  listVisitors,
} from '../controllers/frontDesk.controller.js';
import { authenticate, authorizePermissions } from '../middleware/auth.middleware.js';

export const frontDeskRoutes = Router();

frontDeskRoutes.use(authenticate, authorizePermissions('manageHR'));

frontDeskRoutes.get('/visitors', listVisitors);
frontDeskRoutes.post('/visitors', checkInVisitor);
frontDeskRoutes.post('/visitors/:id/checkout', checkOutVisitor);
frontDeskRoutes.get('/gate-passes', listGatePasses);
frontDeskRoutes.post('/gate-passes', issueGatePass);
