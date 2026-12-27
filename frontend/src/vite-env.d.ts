/// <reference types="vite/client" />


interface ImportMetaEnv {
  readonly VITE_API_URL?: string;
  readonly VITE_GOOGLE_MAPS_KEY?: string;
  /** White-label (dedicated build): full brand name. */
  readonly VITE_BRAND_NAME?: string;
  /** White-label: short name for tight chrome and the PWA manifest. */
  readonly VITE_BRAND_SHORT_NAME?: string;
  /** White-label: subtitle under the wordmark; empty string hides it. */
  readonly VITE_BRAND_TAGLINE?: string;
  /** White-label: URL of the brand logo image; unset uses the built-in mark. */
  readonly VITE_BRAND_LOGO_URL?: string;
  /** White-label: PWA theme colour (build-time only). */
  readonly VITE_BRAND_THEME_COLOR?: string;
  /** The business named in the policies, see src/lib/company.ts. */
  readonly VITE_COMPANY_LEGAL_NAME?: string;
  readonly VITE_COMPANY_ADDRESS?: string;
  readonly VITE_COMPANY_CITY?: string;
  readonly VITE_COMPANY_GSTIN?: string;
  readonly VITE_COMPANY_PHONE?: string;
  readonly VITE_COMPANY_EMAIL?: string;
  readonly VITE_GRIEVANCE_OFFICER?: string;
  readonly VITE_HOSTING?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}
