import { Suspense, lazy, useEffect } from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { useAuthStore } from './store/authStore';
import { ToastProvider } from './components/ToastProvider';
import { ErrorBoundary } from './components/ErrorBoundary';
import LoadingSpinner from './components/LoadingSpinner';
import Layout from './components/Layout';
import ProtectedRoute from './components/ProtectedRoute';
import PWAInstallPrompt from './components/PWAInstallPrompt';
import NativeAppBridge from './components/NativeAppBridge';
import { isNativeApp } from './lib/platform';
import { useBrand } from './hooks/useBrand';
import { POLICY_LINKS } from './content/policyLinks';

// Lazy load pages for code splitting
const Landing = lazy(() => import('./pages/Landing'));
const PolicyPage = lazy(() => import('./pages/PolicyPage'));
const Login = lazy(() => import('./pages/Login'));
const Dashboard = lazy(() => import('./pages/Dashboard'));
const Students = lazy(() => import('./pages/Students'));
const Teachers = lazy(() => import('./pages/Teachers'));
const Attendance = lazy(() => import('./pages/Attendance'));
const Fees = lazy(() => import('./pages/Fees'));
const Exams = lazy(() => import('./pages/Exams'));
const Timetable = lazy(() => import('./pages/Timetable'));
const Homework = lazy(() => import('./pages/Homework'));
const Announcements = lazy(() => import('./pages/Announcements'));
const Messages = lazy(() => import('./pages/Messages'));
const Academic = lazy(() => import('./pages/Academic'));
const Holidays = lazy(() => import('./pages/Holidays'));
const ParentPortal = lazy(() => import('./pages/ParentPortal'));
const TeacherDashboard = lazy(() => import('./pages/TeacherDashboard'));
const ClassMoments = lazy(() => import('./pages/ClassMoments'));
const Transport = lazy(() => import('./pages/Transport'));
const AdminBusTracking = lazy(() => import('./pages/AdminBusTracking'));
const DriverDashboard = lazy(() => import('./pages/DriverDashboard'));
const Users = lazy(() => import('./pages/Users'));
const Leave = lazy(() => import('./pages/Leave'));
const Drivers = lazy(() => import('./pages/Drivers'));
const NotFound = lazy(() => import('./pages/NotFound'));
const ChangePassword = lazy(() => import('./pages/ChangePassword'));
const AuditLogs = lazy(() => import('./pages/AuditLogs'));
const SchoolSettings = lazy(() => import('./pages/SchoolSettings'));
const Admissions = lazy(() => import('./pages/Admissions'));
const Certificates = lazy(() => import('./pages/Certificates'));
const Substitutions = lazy(() => import('./pages/Substitutions'));
const Library = lazy(() => import('./pages/Library'));
const FrontDesk = lazy(() => import('./pages/FrontDesk'));
const FeeReminders = lazy(() => import('./pages/FeeReminders'));
const OnlinePayments = lazy(() => import('./pages/OnlinePayments'));
const Billing = lazy(() => import('./pages/Billing'));
const Platform = lazy(() => import('./pages/Platform'));

// Parent-specific pages
const ParentAttendance = lazy(() => import('./pages/parent/Attendance'));
const ParentHomework = lazy(() => import('./pages/parent/Homework'));
const ParentNotices = lazy(() => import('./pages/parent/Notices'));
const ParentAcademicPerformance = lazy(() => import('./pages/parent/AcademicPerformance'));
const ParentSyllabusTracking = lazy(() => import('./pages/parent/SyllabusTracking'));
const ParentBusTracking = lazy(() => import('./pages/parent/BusTracking'));
const ParentSubjectVideos = lazy(() => import('./pages/parent/SubjectVideos'));
const ParentEventGallery = lazy(() => import('./pages/parent/EventGallery'));
const ParentFeesPayments = lazy(() => import('./pages/parent/FeesPayments'));
const ParentTimetable = lazy(() => import('./pages/parent/Timetable'));
const ParentDownloads = lazy(() => import('./pages/parent/Downloads'));
const ParentMessages = lazy(() => import('./pages/parent/Messages'));
const ParentProfile = lazy(() => import('./pages/parent/Profile'));
const ParentAlerts = lazy(() => import('./pages/parent/Alerts'));

/** Keeps the tab title on the viewer's brand — the school's name once signed in. */
function BrandTitle() {
  const brand = useBrand();
  useEffect(() => {
    document.title = `${brand.name} - School Management`;
  }, [brand.name]);
  return null;
}

const LoadingFallback = () => (
  <div className="min-h-screen flex items-center justify-center">
    <LoadingSpinner size="lg" />
  </div>
);

const getDefaultRoute = (role?: string): string => {
  if (role === 'PARENT') return '/app/parent-portal';
  if (role === 'TEACHER') return '/app/teacher-dashboard';
  if (role === 'DRIVER') return '/app/driver-dashboard';
  return '/app/dashboard';
};

/** Where a signed-in user belongs right now — a temporary password comes first. */
const getLandingRoute = (user?: { role?: string; mustChangePassword?: boolean }): string =>
  user?.mustChangePassword ? '/change-password' : getDefaultRoute(user?.role);

// Routes that depend on auth – rendered inside Router so hooks and useNavigate work correctly
function AppRoutes() {
  const { token, user } = useAuthStore();
  return (
    <Suspense fallback={<LoadingFallback />}>
      <Routes>
        <Route
          path="/"
          element={token ? <Navigate to={getLandingRoute(user ?? undefined)} replace /> : isNativeApp ? <Navigate to="/login" replace /> : <Landing />}
        />
        {/* Open to everyone, signed in or not. The apps link to these from the login page. */}
        {POLICY_LINKS.map(({ to }) => <Route key={to} path={to} element={<PolicyPage />} />)}
        <Route path="/login" element={token ? <Navigate to={getLandingRoute(user ?? undefined)} replace /> : <Login />} />
        <Route
          path="/change-password"
          element={
            <ProtectedRoute allowPasswordChange>
              <ChangePassword />
            </ProtectedRoute>
          }
        />
        <Route
          path="/app"
          element={
            <ProtectedRoute>
              <Layout />
            </ProtectedRoute>
          }
        >
          <Route index element={<Navigate to={getDefaultRoute(user?.role)} replace />} />
          <Route path="dashboard" element={<Dashboard />} />
          <Route path="students" element={<Students />} />
          <Route path="teachers" element={<Teachers />} />
          <Route path="attendance" element={<Attendance />} />
          <Route path="fees" element={<Fees />} />
          <Route path="exams" element={<Exams />} />
          <Route path="timetable" element={<Timetable />} />
          <Route path="homework" element={<Homework />} />
          <Route path="announcements" element={<Announcements />} />
          <Route path="messages" element={<Messages />} />
          <Route path="academic" element={<Academic />} />
          <Route path="holidays" element={<Holidays />} />
          <Route path="parent-portal" element={<ParentPortal />} />
          <Route path="teacher-dashboard" element={<TeacherDashboard />} />
          <Route path="student-dashboard" element={<Navigate to="/app/dashboard" replace />} />
          <Route path="class-moments" element={<ClassMoments />} />
          <Route path="transport" element={<Transport />} />
          <Route path="transport/live" element={<AdminBusTracking />} />
          <Route path="driver-dashboard" element={<DriverDashboard />} />
          <Route path="drivers" element={<Drivers />} />
          <Route path="users" element={<Users />} />
          <Route path="audit-logs" element={<AuditLogs />} />
          <Route path="school-settings" element={<SchoolSettings />} />
          <Route path="leave" element={<Leave />} />
          <Route path="admissions" element={<Admissions />} />
          <Route path="certificates" element={<Certificates />} />
          <Route path="substitutions" element={<Substitutions />} />
          <Route path="library" element={<Library />} />
          <Route path="front-desk" element={<FrontDesk />} />
          <Route path="fee-reminders" element={<FeeReminders />} />
          <Route path="online-payments" element={<OnlinePayments />} />
          <Route path="billing" element={<Billing />} />
          <Route path="platform" element={<Platform />} />

          {/* Parent-specific routes */}
          <Route path="parent/attendance" element={<ParentAttendance />} />
          <Route path="parent/homework" element={<ParentHomework />} />
          <Route path="parent/notices" element={<ParentNotices />} />
          <Route path="parent/academic-performance" element={<ParentAcademicPerformance />} />
          <Route path="parent/syllabus" element={<ParentSyllabusTracking />} />
          <Route path="parent/bus" element={<ParentBusTracking />} />
          <Route path="parent/videos" element={<ParentSubjectVideos />} />
          <Route path="parent/gallery" element={<ParentEventGallery />} />
          <Route path="parent/fees" element={<ParentFeesPayments />} />
          <Route path="parent/timetable" element={<ParentTimetable />} />
        <Route path="parent/downloads" element={<ParentDownloads />} />
        <Route path="parent/messages" element={<ParentMessages />} />
        <Route path="parent/profile" element={<ParentProfile />} />
        <Route path="parent/alerts" element={<ParentAlerts />} />
        <Route path="*" element={<NotFound />} />
        </Route>
        {/* Redirect old routes to new /app routes for backward compatibility */}
        <Route path="/dashboard" element={<Navigate to="/app/dashboard" replace />} />
        <Route path="/students" element={<Navigate to="/app/students" replace />} />
        <Route path="/teachers" element={<Navigate to="/app/teachers" replace />} />
        <Route path="/attendance" element={<Navigate to="/app/attendance" replace />} />
        <Route path="/fees" element={<Navigate to="/app/fees" replace />} />
        <Route path="/exams" element={<Navigate to="/app/exams" replace />} />
        <Route path="/timetable" element={<Navigate to="/app/timetable" replace />} />
        <Route path="/homework" element={<Navigate to="/app/homework" replace />} />
        <Route path="/announcements" element={<Navigate to="/app/announcements" replace />} />
        <Route path="/messages" element={<Navigate to="/app/messages" replace />} />
        <Route path="/academic" element={<Navigate to="/app/academic" replace />} />
        <Route path="/holidays" element={<Navigate to="/app/holidays" replace />} />
        <Route path="*" element={<NotFound />} />
      </Routes>
    </Suspense>
  );
}

// Match router basename to Vite base
const routerBasename = (import.meta.env.BASE_URL || '/').replace(/\/$/, '') || '';

function App() {
  return (
    <ToastProvider>
      <BrowserRouter
        basename={routerBasename}
        future={{
          v7_startTransition: true,
          v7_relativeSplatPath: true,
        }}
      >
        {/* Outside the boundary: it also clears the splash screen, which must happen even if a page fails. */}
        <NativeAppBridge />
        <ErrorBoundary>
          <BrandTitle />
          <AppRoutes />
          {!isNativeApp && <PWAInstallPrompt />}
        </ErrorBoundary>
      </BrowserRouter>
    </ToastProvider>
  );
}

export default App;

