import express, { Router } from 'express';
import { msg91Webhook, razorpayPlatformWebhook, razorpaySchoolWebhook } from '../controllers/webhook.controller.js';

export const webhookRoutes = Router();

// The bytes exactly as sent: Razorpay signs them, and re-encoded JSON would not match.
webhookRoutes.use(express.raw({ type: () => true, limit: '1mb' }));

webhookRoutes.post('/razorpay/platform', razorpayPlatformWebhook);
webhookRoutes.post('/razorpay/:schoolId', razorpaySchoolWebhook);
webhookRoutes.post('/msg91', msg91Webhook);
