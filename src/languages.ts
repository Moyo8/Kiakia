/**
 * Languages Kiakia can explain documents in. Chosen for West Africa and nearby, where
 * official letters arrive in formal English or French but many readers think in
 * another language. Cloud voice support follows the Gemini 3.8 Flash TTS language
 * list; on-device support is never assumed: Kiakia asks Chrome at runtime.
 */
export interface Language {
  /** BCP-47 code, also used to ask Chrome whether Gemini Nano can write it. */
  code: string;
  name: string;
  /** Name in the language itself, shown in the picker. */
  native: string;
  /** Gemini 3.8 Flash TTS can speak it. */
  cloudVoice: boolean;
}

export const LANGUAGES: Language[] = [
  { code: 'en', name: 'English', native: 'English', cloudVoice: true },
  { code: 'pcm', name: 'Nigerian Pidgin', native: 'Naijá', cloudVoice: false },
  { code: 'yo', name: 'Yoruba', native: 'Yorùbá', cloudVoice: false },
  { code: 'ha', name: 'Hausa', native: 'Hausa', cloudVoice: true },
  { code: 'ig', name: 'Igbo', native: 'Asụsụ Igbo', cloudVoice: true },
  { code: 'ak', name: 'Twi (Akan)', native: 'Twi', cloudVoice: true },
  { code: 'sw', name: 'Swahili', native: 'Kiswahili', cloudVoice: true },
  { code: 'fr', name: 'French', native: 'Français', cloudVoice: true },
  { code: 'pt', name: 'Portuguese', native: 'Português', cloudVoice: true },
  { code: 'es', name: 'Spanish', native: 'Español', cloudVoice: true },
];

export const languageByCode = (code: string): Language =>
  LANGUAGES.find((l) => l.code === code) ?? LANGUAGES[0];
