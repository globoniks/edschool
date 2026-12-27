import { Router } from 'express';
import { listDefaulters, listMessages, sendReminders } from '../controllers/feeReminder.controller.js';
import { authenticate, authorizePermissions } from '../middleware/auth.middleware.js';

export const feeReminderRoutes = Router();

feeReminderRoutes.use(authenticate, authorizePermissions('manageFees', 'manageFinance'));

feeReminderRoutes.get('/', listDefaulters);
feeReminderRoutes.get('/messages', listMessages);
feeReminderRoutes.post('/', sendReminders);
