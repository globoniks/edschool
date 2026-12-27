import { Router } from 'express';
import { createPlanOrder, getBilling, listPublicPlans, verifyPlanOrder } from '../controllers/billing.controller.js';
import {
  createPlan, listPlans, listSchools, onboardSchool, setSubscription, updatePlan,
} from '../controllers/platform.controller.js';
import { authenticate, authorize } from '../middleware/auth.middleware.js';

/** The price list, for visitors who have no account. */
export const publicPlanRoutes = Router();
publicPlanRoutes.get('/', listPublicPlans);

/** A school and its own plan. */
export const billingRoutes = Router();
billingRoutes.use(authenticate, authorize('SCHOOL_ADMIN', 'SUPER_ADMIN'));
billingRoutes.get('/', getBilling);
billingRoutes.post('/orders', createPlanOrder);
billingRoutes.post('/verify', verifyPlanOrder);

/** The platform and all its schools. */
export const platformRoutes = Router();
platformRoutes.use(authenticate, authorize('SUPER_ADMIN'));
platformRoutes.get('/schools', listSchools);
platformRoutes.post('/schools', onboardSchool);
platformRoutes.put('/schools/:id/subscription', setSubscription);
platformRoutes.get('/plans', listPlans);
platformRoutes.post('/plans', createPlan);
platformRoutes.patch('/plans/:id', updatePlan);
