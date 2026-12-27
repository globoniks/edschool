import { Router } from 'express';
import { getOverview } from '../controllers/dashboard.controller.js';
import { authenticate, authorizeRoles } from '../middleware/auth.middleware.js';

export const dashboardRoutes = Router();

dashboardRoutes.use(authenticate);
dashboardRoutes.get('/overview', authorizeRoles('SUPER_ADMIN', 'SCHOOL_ADMIN', 'SUB_ADMIN'), getOverview);
