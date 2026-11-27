/// <reference types="vite/client" />

interface ImportMetaEnv {
  readonly VITE_FIREBASE_API_KEY?: string;
  readonly VITE_FIREBASE_AUTH_DOMAIN?: string;
  readonly VITE_FIREBASE_PROJECT_ID?: string;
  readonly VITE_FIREBASE_STORAGE_BUCKET?: string;
  readonly VITE_FIREBASE_MESSAGING_SENDER_ID?: string;
  readonly VITE_FIREBASE_APP_ID?: string;
  readonly VITE_RECAPTCHA_ENTERPRISE_SITE_KEY?: string;
  readonly VITE_APPCHECK_DEBUG_TOKEN?: string;
  /** Default cloud model (Remote Config can still change it). */
  readonly VITE_CLOUD_MODEL?: string;
  /** Default model for "Best quality" mode. */
  readonly VITE_BEST_CLOUD_MODEL?: string;
  /** "1" for the temporary showcase copy on the quota project. */
  readonly VITE_SHOWCASE?: string;
}
