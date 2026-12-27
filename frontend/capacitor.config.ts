import type { CapacitorConfig } from '@capacitor/cli';
import { loadEnv } from 'vite';

// Same settings as `vite build --mode native`, so the bundle and the app around
// it always agree. A dedicated per-school app sets VITE_APP_ID and VITE_BRAND_*.
const env = loadEnv('native', __dirname, 'VITE_');

// An http API is only for testing against a local backend. The page must then be
// http as well, or the web view blocks the calls as mixed content; release
// builds refuse plain http anyway (see android/app/src/debug/AndroidManifest.xml).
const localApi = env.VITE_API_URL?.startsWith('http://');

const config: CapacitorConfig = {
  appId: env.VITE_APP_ID || 'com.globoniks.schools',
  appName: env.VITE_BRAND_SHORT_NAME || 'G Schools',
  webDir: 'dist-native',
  android: {
    // Without this, location updates stop after five minutes in the background.
    useLegacyBridge: true,
  },
  server: {
    androidScheme: localApi ? 'http' : 'https',
  },
  plugins: {
    SplashScreen: {
      // Hidden by NativeAppBridge as soon as the first screen is ready.
      launchAutoHide: false,
      backgroundColor: '#000666',
    },
  },
};

export default config;
