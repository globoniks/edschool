import { useEffect, useRef } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { App as CapacitorApp } from '@capacitor/app';
import { SplashScreen } from '@capacitor/splash-screen';
import { isNativeApp } from '../lib/platform';
import { stopAbandonedTracking } from '../lib/locationTracker';

/** Screens where Back leaves the app instead of retracing history. */
const ROOT_PATHS = new Set([
  '/login',
  '/app/dashboard',
  '/app/parent-portal',
  '/app/teacher-dashboard',
  '/app/driver-dashboard',
]);

// On load, before any screen can start a tracker of its own.
stopAbandonedTracking();

/** Connects the phone's own controls to the router. Renders nothing; does nothing in a browser. */
export default function NativeAppBridge() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const pathRef = useRef(pathname);
  pathRef.current = pathname;

  useEffect(() => {
    if (!isNativeApp) return;
    SplashScreen.hide();
    const listener = CapacitorApp.addListener('backButton', ({ canGoBack }) => {
      // Minimise rather than exit, so a driver's running trip keeps sharing.
      if (ROOT_PATHS.has(pathRef.current)) CapacitorApp.minimizeApp();
      else if (canGoBack) navigate(-1);
      else navigate('/', { replace: true });
    });
    return () => {
      listener.then((handle) => handle.remove());
    };
  }, [navigate]);

  return null;
}
