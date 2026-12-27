// First: the modules below read process.env as they load.
import './utils/loadEnv.js';
import express from 'express';
import { createServer } from 'http';
import cors from 'cors';
import helmet from 'helmet';
import rateLimit from 'express-rate-limit';
import jwt from 'jsonwebtoken';
import { initSocketServer } from './socket/index.js';
import { errorHandler } from './middleware/errorHandler.js';
import { validateEnv } from './utils/validateEnv.js';
import { authRoutes } from './routes/auth.routes.js';
import { schoolRoutes } from './routes/school.routes.js';
import { studentRoutes } from './routes/student.routes.js';
import { teacherRoutes } from './routes/teacher.routes.js';
import { attendanceRoutes } from './routes/attendance.routes.js';
import { feeRoutes } from './routes/fee.routes.js';
import { examRoutes } from './routes/exam.routes.js';
import { timetableRoutes } from './routes/timetable.routes.js';
import { homeworkRoutes } from './routes/homework.routes.js';
import { announcementRoutes } from './routes/announcement.routes.js';
import { messageRoutes } from './routes/message.routes.js';
import { academicRoutes } from './routes/academic.routes.js';
import { curriculumRoutes } from './routes/curriculum.routes.js';
import { leaveRoutes } from './routes/leave.routes.js';
import { parentRoutes } from './routes/parent.routes.js';
import { holidayRoutes } from './routes/holiday.routes.js';
import { uploadRoutes } from './routes/upload.routes.js';
import { exportRoutes } from './routes/export.routes.js';
import { syllabusRoutes } from './routes/syllabus.routes.js';
import { busRoutes } from './routes/bus.routes.js';
import { transportRoutes } from './routes/transport.routes.js';
import { videoRoutes } from './routes/video.routes.js';
import { galleryRoutes } from './routes/gallery.routes.js';
import { downloadRoutes } from './routes/download.routes.js';
import { alertRoutes } from './routes/alert.routes.js';
import { classMomentRoutes } from './routes/classMoment.routes.js';
import { pushRoutes } from './routes/push.routes.js';
import { tagRoutes } from './routes/tag.routes.js';
import { userRoutes } from './routes/user.routes.js';
import { auditRoutes } from './routes/audit.routes.js';
import { tripRoutes } from './routes/trip.routes.js';
import driverRoutes from './routes/driver.routes.js';
import { admissionRoutes } from './routes/admission.routes.js';
import { certificateRoutes } from './routes/certificate.routes.js';
import { substitutionRoutes } from './routes/substitution.routes.js';
import { libraryRoutes } from './routes/library.routes.js';
import { frontDeskRoutes } from './routes/frontDesk.routes.js';
import { feeReminderRoutes } from './routes/feeReminder.routes.js';
import { onlinePaymentRoutes, paymentSettingsRoutes } from './routes/onlinePayment.routes.js';
import { billingRoutes, platformRoutes, publicPlanRoutes } from './routes/billing.routes.js';
import { webhookRoutes } from './routes/webhook.routes.js';
import { dashboardRoutes } from './routes/dashboard.routes.js';
import { uploadsDir } from './controllers/upload.controller.js';
import { flushPendingWrites } from './socket/busTracking.js';
import { prisma } from './lib/prisma.js';

// Before anything binds a port: refuse to run in production with a
// placeholder JWT secret or a missing database URL.
validateEnv();

const app = express();
const httpServer = createServer(app);
const PORT = parseInt(process.env.PORT || '3001', 10);

// CORS configuration - flexible for IP-based or domain-based access.
// Credentials are only enabled for an explicit allowlist: reflecting an arbitrary
// origin back with `Access-Control-Allow-Credentials: true` would let any site
// drive the API using a logged-in browser's ambient credentials.
const allowedOrigins = process.env.CORS_ORIGIN
  ? process.env.CORS_ORIGIN.split(',').map((origin) => origin.trim()).filter(Boolean)
  : null;

if (!allowedOrigins && process.env.NODE_ENV === 'production') {
  console.warn(
    '[cors] CORS_ORIGIN is not set — accepting every origin without credentials. ' +
    'Set CORS_ORIGIN to your frontend URL(s) in production.'
  );
}

const corsOptions = {
  origin: allowedOrigins ?? '*',
  credentials: Boolean(allowedOrigins),
  optionsSuccessStatus: 200
};

// Behind nginx/a load balancer, so req.ip reflects the real client rather than
// the proxy — without this every request shares one IP and rate limiting is useless.
app.set('trust proxy', 1);

// Middleware
app.use(helmet({
  contentSecurityPolicy: false, // Adjust if needed for your setup
}));
app.use(cors(corsOptions));
// Ahead of the JSON parser, which would consume the signed bytes, and of the
// limiter: these come from Razorpay and MSG91 in bursts, not from users.
app.use('/api/webhooks', webhookRoutes);
app.use(express.json({ limit: '1mb' }));
app.use(express.urlencoded({ extended: true, limit: '1mb' }));

/**
 * Who to count a request against. A whole school often shares one public IP, so
 * counting by IP would lock everyone out together; signed-in requests count
 * against their own account instead.
 */
const requester = (req: express.Request): string => {
  const token = req.headers.authorization?.replace('Bearer ', '');
  try {
    if (token) return `user:${(jwt.verify(token, process.env.JWT_SECRET!) as { id: string }).id}`;
  } catch {
    // Not a valid session: fall through to the address.
  }
  return `ip:${req.ip}`;
};

const apiLimiter = rateLimit({
  windowMs: 60 * 1000,
  limit: Number(process.env.API_RATE_LIMIT) || 300,
  standardHeaders: 'draft-7',
  legacyHeaders: false,
  keyGenerator: requester,
  message: { error: 'Too many requests. Please slow down and try again shortly.' },
});

const tooManyLogins = { error: 'Too many login attempts. Please try again in 15 minutes.' };
const failedLogins = {
  windowMs: 15 * 60 * 1000,
  standardHeaders: 'draft-7' as const,
  legacyHeaders: false,
  skipSuccessfulRequests: true,
  message: tooManyLogins,
};

// Guessing one person's password: a tight budget per account and address.
const accountLimiter = rateLimit({
  ...failedLogins,
  limit: 10,
  keyGenerator: (req) => `${req.ip}:${String(req.body?.email ?? '').trim().toLowerCase()}`,
});
// Trying one password on many accounts: a looser budget for the address as a whole.
const addressLimiter = rateLimit({ ...failedLogins, limit: 100 });
// Guessing the current password from a session left open.
const changePasswordLimiter = rateLimit({ ...failedLogins, limit: 10, keyGenerator: requester });

// Uploaded files. Pages on another origin may show them, but nothing in one may run.
app.use(
  '/uploads',
  express.static(uploadsDir, {
    index: false,
    dotfiles: 'deny',
    maxAge: '7d',
    setHeaders: (res) => {
      res.setHeader('Cross-Origin-Resource-Policy', 'cross-origin');
      res.setHeader('Content-Security-Policy', "default-src 'none'; sandbox");
    },
  })
);

// Health check: a server that can't reach its database is not healthy.
app.get('/health', async (req, res) => {
  try {
    await prisma.$queryRaw`SELECT 1`;
    res.json({ status: 'ok', timestamp: new Date().toISOString() });
  } catch {
    res.status(503).json({ status: 'database unavailable', timestamp: new Date().toISOString() });
  }
});

// Routes
app.use('/api', apiLimiter);
app.use('/api/auth/login', addressLimiter, accountLimiter);
app.use('/api/auth/change-password', changePasswordLimiter);
app.use('/api/auth', authRoutes);
app.use('/api/online-payments', onlinePaymentRoutes);
app.use('/api/payment-settings', paymentSettingsRoutes);
app.use('/api/billing', billingRoutes);
app.use('/api/platform', platformRoutes);
app.use('/api/public/plans', publicPlanRoutes);
app.use('/api/schools', schoolRoutes);
app.use('/api/students', studentRoutes);
app.use('/api/teachers', teacherRoutes);
app.use('/api/attendance', attendanceRoutes);
app.use('/api/fees', feeRoutes);
app.use('/api/exams', examRoutes);
app.use('/api/timetables', timetableRoutes);
app.use('/api/homework', homeworkRoutes);
app.use('/api/announcements', announcementRoutes);
app.use('/api/messages', messageRoutes);
app.use('/api/academic', academicRoutes);
app.use('/api/curriculum', curriculumRoutes);
app.use('/api/leave', leaveRoutes);
app.use('/api/parents', parentRoutes);
app.use('/api/holidays', holidayRoutes);
app.use('/api/upload', uploadRoutes);
app.use('/api/export', exportRoutes);
app.use('/api/syllabus', syllabusRoutes);
app.use('/api/bus', busRoutes);
app.use('/api/transport', transportRoutes);
app.use('/api/videos', videoRoutes);
app.use('/api/gallery', galleryRoutes);
app.use('/api/downloads', downloadRoutes);
app.use('/api/alerts', alertRoutes);
app.use('/api/class-moments', classMomentRoutes);
app.use('/api/push', pushRoutes);
app.use('/api/tags', tagRoutes);
app.use('/api/users', userRoutes);
app.use('/api/audit-logs', auditRoutes);
app.use('/api/trips', tripRoutes);
app.use('/api/drivers', driverRoutes);
app.use('/api/admissions', admissionRoutes);
app.use('/api/certificates', certificateRoutes);
app.use('/api/substitutions', substitutionRoutes);
app.use('/api/library', libraryRoutes);
app.use('/api/front-desk', frontDeskRoutes);
app.use('/api/fee-reminders', feeReminderRoutes);
app.use('/api/dashboard', dashboardRoutes);

// 404 handler — must be registered before the error handler so unmatched
// routes fall through to it rather than past it.
app.use((req, res) => {
  res.status(404).json({ error: 'Route not found' });
});

// Error handling
app.use(errorHandler);

const io = initSocketServer(httpServer);

httpServer.listen(PORT, '0.0.0.0', () => {
  console.log(`Server running on port ${PORT}`);
});

// Finish requests in flight and save queued bus positions before a restart.
let stopping = false;
const shutdown = async (signal: string) => {
  if (stopping) return;
  stopping = true;
  console.log(`${signal} received, shutting down`);
  setTimeout(() => process.exit(1), 10_000).unref();
  await io.close(); // also closes the HTTP server
  await flushPendingWrites();
  await prisma.$disconnect();
  process.exit(0);
};
process.on('SIGTERM', () => void shutdown('SIGTERM'));
process.on('SIGINT', () => void shutdown('SIGINT'));
