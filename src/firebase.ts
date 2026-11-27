import { initializeApp, type FirebaseApp } from 'firebase/app';
import { CustomProvider, initializeAppCheck, ReCaptchaEnterpriseProvider } from 'firebase/app-check';
import { getAI, GoogleAIBackend, type AI } from 'firebase/ai';
import {
  fetchAndActivate,
  getRemoteConfig,
  getValue,
  type RemoteConfig,
} from 'firebase/remote-config';

declare global {
  // Read by the App Check SDK to enable the debug provider during local development.
  var FIREBASE_APPCHECK_DEBUG_TOKEN: boolean | string | undefined;
}

const env = import.meta.env;

interface WebConfig {
  apiKey?: string;
  authDomain?: string;
  projectId?: string;
  storageBucket?: string;
  messagingSenderId?: string;
  appId?: string;
}

let firebaseConfig: WebConfig = {
  apiKey: env.VITE_FIREBASE_API_KEY,
  authDomain: env.VITE_FIREBASE_AUTH_DOMAIN,
  projectId: env.VITE_FIREBASE_PROJECT_ID,
  storageBucket: env.VITE_FIREBASE_STORAGE_BUCKET,
  messagingSenderId: env.VITE_FIREBASE_MESSAGING_SENDER_ID,
  appId: env.VITE_FIREBASE_APP_ID,
};

/** Google API keys are "AIza" + 35 URL-safe characters; a masked or mistyped key isn't. */
export const isValidWebConfig = (c: WebConfig) =>
  /^AIza[0-9A-Za-z_-]{35}$/.test(c.apiKey ?? '') && !!c.projectId && /^\d+:\d+:web:[0-9a-f]+$/.test(c.appId ?? '');

/** Read after loadFirebaseConfig() has resolved (main.tsx awaits it before rendering). */
export let isConfigured = isValidWebConfig(firebaseConfig);

/**
 * Use the build's web config when it's valid. Otherwise (missing, or masked when it was
 * pasted into CI) fall back to Firebase Hosting's reserved /__/firebase/init.json, which
 * serves this project's config from the hosting origin. Never fails: worst case Kiakia
 * runs in demo mode with on-device detection only.
 */
export async function loadFirebaseConfig(): Promise<boolean> {
  if (isConfigured) return true;
  if (firebaseConfig.apiKey) console.warn('[Kiakia] The built-in web config looks invalid; trying Firebase Hosting’s config.');
  try {
    const res = await fetch('/__/firebase/init.json', { cache: 'no-store' });
    if (res.ok && /json/.test(res.headers.get('content-type') ?? '')) {
      const hosted = (await res.json()) as WebConfig;
      if (isValidWebConfig(hosted)) {
        firebaseConfig = {
          apiKey: hosted.apiKey,
          authDomain: hosted.authDomain,
          projectId: hosted.projectId,
          storageBucket: hosted.storageBucket,
          messagingSenderId: hosted.messagingSenderId,
          appId: hosted.appId,
        };
        isConfigured = true;
      }
    }
  } catch {
    /* not on Firebase Hosting (e.g. local dev without config): stay in demo mode */
  }
  return isConfigured;
}

/**
 * Tunables served by Firebase Remote Config, so routing can be adjusted (or the cloud
 * model upgraded) without shipping a new build. These defaults apply offline too.
 */
export interface Tunables {
  /** Cloud model used for redacted analysis. */
  cloudModel: string;
  /** Stronger model for "Best quality" mode; falls back to cloudModel if it fails. */
  bestCloudModel: string;
  /** In Auto routing, redacted documents up to this length are answered on-device first. */
  autoOnDeviceMaxChars: number;
  /** Size of each slice the on-device shield reads (Gemini Nano has a small context). */
  shieldChunkChars: number;
  /** Ground cloud answers in Google Search and show sources. Off switch if it costs money. */
  searchSources: boolean;
  /** Offer Gemini TTS voices for languages with no voice on the device. Off switch likewise. */
  cloudVoice: boolean;
  /** Gemini TTS model for cloud voices. */
  ttsModel: string;
}

/**
 * Showcase build: a temporary copy deployed on the #BuildHybridAI quota project (which has
 * billing) to film paid features for the demo video. Labelled in the UI.
 */
export const isShowcase = env.VITE_SHOWCASE === '1';

const DEFAULTS: Tunables = {
  // Build-time override (e.g. a billing-only model for the showcase); Remote Config wins.
  cloudModel: env.VITE_CLOUD_MODEL || 'gemini-3.5-flash-lite',
  // Gemini 4 Hydrogen needs no billing and writes West African languages noticeably better.
  bestCloudModel: env.VITE_BEST_CLOUD_MODEL || 'gemini-4-hydrogen',
  autoOnDeviceMaxChars: 2500,
  shieldChunkChars: 2400,
  // Grounding needs a paid quota: off by default so the free site never wastes a request.
  searchSources: isShowcase,
  cloudVoice: true,
  ttsModel: 'gemini-3.8-flash-tts',
};

let app: FirebaseApp | undefined;
let ai: AI | undefined;
let remoteConfig: RemoteConfig | undefined;
let appCheckReady = false;

function init(): FirebaseApp {
  if (app) return app;
  if (!isConfigured) throw new Error('Firebase is not configured. See README → Setup.');
  app = initializeApp(firebaseConfig);

  // App Check is required by Firebase AI Logic. reCAPTCHA Enterprise attests real
  // browsers (add localhost to the key's domains to use it in development). The debug
  // provider is used in development when a debug token is set, or when there's no key.
  const siteKey = env.VITE_RECAPTCHA_ENTERPRISE_SITE_KEY;
  const debugToken = env.VITE_APPCHECK_DEBUG_TOKEN;
  if (env.DEV && (debugToken || !siteKey)) {
    self.FIREBASE_APPCHECK_DEBUG_TOKEN = debugToken || true;
  }
  if (siteKey || env.DEV) {
    initializeAppCheck(app, {
      // Without a site key (local dev only), the debug token is the only attestation;
      // a no-op provider avoids loading reCAPTCHA with an invalid key.
      provider: siteKey
        ? new ReCaptchaEnterpriseProvider(siteKey)
        : new CustomProvider({
            getToken: () => Promise.reject(new Error('No reCAPTCHA site key; using the debug token.')),
          }),
      isTokenAutoRefreshEnabled: true,
    });
    appCheckReady = true;
  } else {
    console.warn('[Kiakia] No reCAPTCHA Enterprise site key: App Check is off, cloud calls will be rejected.');
  }
  return app;
}

export function getAILogic(): AI {
  if (ai) return ai;
  ai = getAI(init(), {
    backend: new GoogleAIBackend(),
    // Fresh limited-use App Check tokens give replay protection for AI requests.
    useLimitedUseAppCheckTokens: true,
  });
  return ai;
}

export function appCheckEnabled(): boolean {
  return appCheckReady;
}

let tunables: Tunables = { ...DEFAULTS };

export function getTunables(): Tunables {
  return tunables;
}

/** Fetch Remote Config once at startup; silently keeps defaults when offline. */
export async function loadTunables(): Promise<Tunables> {
  if (!isConfigured) return tunables;
  try {
    remoteConfig ??= getRemoteConfig(init());
    remoteConfig.settings.minimumFetchIntervalMillis = env.DEV ? 60_000 : 10 * 60_000;
    remoteConfig.defaultConfig = {
      cloud_model: DEFAULTS.cloudModel,
      best_cloud_model: DEFAULTS.bestCloudModel,
      auto_on_device_max_chars: DEFAULTS.autoOnDeviceMaxChars,
      shield_chunk_chars: DEFAULTS.shieldChunkChars,
      search_sources_enabled: DEFAULTS.searchSources,
      cloud_voice_enabled: DEFAULTS.cloudVoice,
      tts_model: DEFAULTS.ttsModel,
    };
    await fetchAndActivate(remoteConfig);
    tunables = {
      cloudModel: getValue(remoteConfig, 'cloud_model').asString() || DEFAULTS.cloudModel,
      bestCloudModel: getValue(remoteConfig, 'best_cloud_model').asString() || DEFAULTS.bestCloudModel,
      autoOnDeviceMaxChars:
        getValue(remoteConfig, 'auto_on_device_max_chars').asNumber() ||
        DEFAULTS.autoOnDeviceMaxChars,
      shieldChunkChars:
        getValue(remoteConfig, 'shield_chunk_chars').asNumber() || DEFAULTS.shieldChunkChars,
      searchSources: getValue(remoteConfig, 'search_sources_enabled').asBoolean(),
      cloudVoice: getValue(remoteConfig, 'cloud_voice_enabled').asBoolean(),
      ttsModel: getValue(remoteConfig, 'tts_model').asString() || DEFAULTS.ttsModel,
    };
  } catch (e) {
    console.info('[Kiakia] Remote Config unavailable, using defaults.', e);
  }
  return tunables;
}
