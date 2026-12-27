import { Router } from 'express';
import {
  checkOnlinePayment, createFeeOrder, getConfig, getPaymentSettings, listOnlinePayments,
  resolveOnlinePayment, savePaymentSettings, verifyFeeOrder,
} from '../controllers/onlinePayment.controller.js';
import { authenticate, authorize, authorizePermissions } from '../middleware/auth.middleware.js';

export const onlinePaymentRoutes = Router();
onlinePaymentRoutes.use(authenticate);

onlinePaymentRoutes.get('/config', getConfig);
onlinePaymentRoutes.post('/orders', authorize('PARENT'), createFeeOrder);
onlinePaymentRoutes.post('/verify', authorize('PARENT'), verifyFeeOrder);

const finance = authorizePermissions('manageFees', 'manageFinance');
onlinePaymentRoutes.get('/', finance, listOnlinePayments);
onlinePaymentRoutes.post('/:id/check', finance, checkOnlinePayment);
onlinePaymentRoutes.post('/:id/resolve', finance, resolveOnlinePayment);

/** Where the school's fees are paid to: the head's decision, not a fee clerk's. */
export const paymentSettingsRoutes = Router();
paymentSettingsRoutes.use(authenticate, authorize('SCHOOL_ADMIN', 'SUPER_ADMIN'));
paymentSettingsRoutes.get('/', getPaymentSettings);
paymentSettingsRoutes.put('/', savePaymentSettings);
