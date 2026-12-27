import { Router } from 'express';
import {
  assignSubstitute,
  getDayPlan,
  getMyDuties,
  removeSubstitute,
} from '../controllers/substitution.controller.js';
import { authenticate, authorizePermissions, authorizeRoles } from '../middleware/auth.middleware.js';

export const substitutionRoutes = Router();

substitutionRoutes.use(authenticate);

substitutionRoutes.get('/mine', authorizeRoles('TEACHER'), getMyDuties);
// Timetables belong to academic staff, absences to HR; either may arrange cover.
const planners = authorizePermissions('manageAcademic', 'manageHR');
substitutionRoutes.get('/', planners, getDayPlan);
substitutionRoutes.post('/', planners, assignSubstitute);
substitutionRoutes.delete('/:id', planners, removeSubstitute);
