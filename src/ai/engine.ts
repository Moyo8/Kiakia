import {
  AIError,
  getGenerativeModel,
  InferenceMode,
  InferenceSource,
  ResponseModality,
  ThinkingLevel,
  type GenerativeModel,
  type GroundingMetadata,
} from 'firebase/ai';
import { getAILogic, getTunables } from '../firebase';
import { findPatternSpans } from '../privacy/detectors';
import { expandSpans, findOccurrences } from '../privacy/spans';
import { ENTITY_TYPES, type EntityType, type Span } from '../privacy/types';
import { assertOnDevice, createOptionsFor, PrivacyGuardError } from './onDevice';
import { SHIELD_SCHEMA, shieldPrompt, speakablePrompt } from './prompts';
import { DEADLINE_SCHEMA, type DeadlineRule } from '../deadlines';

/* ---------------- Models ---------------- */

const models = new Map<string, GenerativeModel>();

interface ModelOptions {
  /** Constrain output to a JSON schema: `responseConstraint` on-device, `responseJsonSchema` in the cloud. */
  schema?: { name: string; json: object };
  /** Language Gemini Nano is asked to write (BCP-47). */
  lang?: string;
  /** Ground cloud answers with Google Search. Ignored on-device. */
  grounding?: boolean;
  /** Cloud model to use instead of the default (e.g. the stronger model for Best quality). */
  cloudModel?: string;
}

/**
 * One Firebase AI Logic hybrid model per configuration. The same SDK call runs on Gemini
 * Nano in Chrome or on Gemini in the cloud, depending on mode.
 */
function hybridModel(mode: InferenceMode, opts: ModelOptions = {}): GenerativeModel {
  const { schema, lang = 'en', grounding = false } = opts;
  const cloudModel = opts.cloudModel ?? getTunables().cloudModel;
  const key = `${mode}|${cloudModel}|${schema?.name ?? 'text'}|${lang}|${grounding}`;
  let m = models.get(key);
  if (!m) {
    m = getGenerativeModel(getAILogic(), {
      mode,
      onDeviceParams: {
        createOptions: createOptionsFor(lang),
        ...(schema ? { promptOptions: { responseConstraint: schema.json } } : {}),
      },
      inCloudParams: {
        model: cloudModel,
        generationConfig: {
          temperature: 0.3,
          // Room for thinking models: their reasoning counts against this budget too.
          maxOutputTokens: 8192,
          // Gemini 4 models think before answering; keep it light so answers are fast.
          // (Only set for them: models without thinking support reject this field.)
          ...(/^gemini-4/.test(cloudModel) ? { thinkingConfig: { thinkingLevel: ThinkingLevel.LOW } } : {}),
          ...(schema ? { responseMimeType: 'application/json', responseJsonSchema: schema.json as Record<string, unknown> } : {}),
        },
        ...(grounding ? { tools: [{ googleSearch: {} }] } : {}),
      },
    });
    models.set(key, m);
  }
  return m;
}

/* ---------------- Data use (estimates) ---------------- */

const utf8 = (s: string) => new TextEncoder().encode(s).length;
/** Rough HTTP header overhead per request, including the App Check token. */
const REQUEST_OVERHEAD = 1600;
const RESPONSE_OVERHEAD = 700;

/**
 * Estimated bytes for one cloud text call. The browser hides exact sizes of cross-origin
 * responses, so this is computed from the request body and the received JSON.
 */
export function estimateTextCallBytes(prompt: string, responseJson: string): number {
  const body = JSON.stringify({ contents: [{ role: 'user', parts: [{ text: prompt }] }] });
  return utf8(body) + REQUEST_OVERHEAD + utf8(responseJson) + RESPONSE_OVERHEAD;
}

/**
 * Start (or resume) the Gemini Nano download. Must be called from a user gesture.
 * Chrome reports progress from 0 to 1.
 */
export async function downloadDeviceModel(onProgress: (p: number) => void): Promise<void> {
  await hybridModel(InferenceMode.PREFER_ON_DEVICE).initializeDeviceModel(onProgress);
}

/* ---------------- Shield: on-device only ---------------- */

export type ShieldEngine = 'nano' | 'patterns';

export interface ShieldResult {
  spans: Span[];
  engine: ShieldEngine;
  /** Shown to the user when Gemini Nano couldn't be used. */
  note?: string;
  ms: number;
}

const GENERIC = new Set([
  'patient', 'the patient', 'doctor', 'physician', 'hospital', 'clinic', 'tenant',
  'landlord', 'insurer', 'member', 'claimant', 'applicant', 'you', 'your', 'we', 'us',
  'n/a', 'none', 'unknown',
]);

function acceptItem(t: string, type: EntityType, chunk: string): boolean {
  if (t.length < 2 || t.length > 120 || t.includes('\n')) return false;
  if (GENERIC.has(t.toLowerCase())) return false;
  if (/^\[?[A-Z]+_\d+\]?$/.test(t)) return false;
  if (/^\d{1,3}$/.test(t)) return false;
  if ((type === 'PERSON' || type === 'ORG') && !/[A-Z]/.test(t)) return false;
  if (t.length > chunk.length / 2) return false;
  // Only accept text that really is in the document (guards against hallucination).
  return chunk.toLowerCase().includes(t.toLowerCase());
}

export function chunkText(text: string, size: number): string[] {
  const chunks: string[] = [];
  let cur = '';
  for (const line of text.split(/(?<=\n)/)) {
    if (cur.length + line.length > size && cur) {
      chunks.push(cur);
      cur = '';
    }
    if (line.length > size) {
      for (let i = 0; i < line.length; i += size) chunks.push(line.slice(i, i + size));
    } else {
      cur += line;
    }
  }
  if (cur.trim()) chunks.push(cur);
  return chunks;
}

async function shieldChunk(chunk: string): Promise<Array<{ text: string; type: EntityType }>> {
  // Fail closed: verify Gemini Nano is really here before the raw text goes anywhere.
  await assertOnDevice();
  const result = await hybridModel(InferenceMode.ONLY_ON_DEVICE, { schema: { name: 'shield', json: SHIELD_SCHEMA } }).generateContent(
    shieldPrompt(chunk),
  );
  if (result.response.inferenceSource !== InferenceSource.ON_DEVICE) {
    throw new PrivacyGuardError('Shield step did not run on-device.');
  }
  const parsed = JSON.parse(result.response.text()) as { items?: Array<{ text?: string; type?: string }> };
  return (parsed.items ?? [])
    .map((i) => ({
      text: (i.text ?? '').trim(),
      type: (ENTITY_TYPES as string[]).includes(i.type ?? '') ? (i.type as EntityType) : 'ID',
    }))
    .filter((i) => acceptItem(i.text, i.type, chunk));
}

/**
 * Find identifiers in the raw document. Patterns always run; Gemini Nano adds names,
 * addresses and facilities that patterns miss. The raw text never leaves the device:
 * if Gemini Nano isn't available, Kiakia falls back to patterns only, never to the cloud.
 */
export async function runShield(
  text: string,
  opts: { useNano: boolean; chunkChars: number; onProgress?: (done: number, total: number) => void },
): Promise<ShieldResult> {
  const t0 = performance.now();
  const spans: Span[] = findPatternSpans(text);
  let engine: ShieldEngine = 'patterns';
  let note: string | undefined;

  if (opts.useNano) {
    const chunks = chunkText(text, opts.chunkChars);
    try {
      for (let i = 0; i < chunks.length; i++) {
        opts.onProgress?.(i, chunks.length);
        for (const item of await shieldChunk(chunks[i])) {
          spans.push(...findOccurrences(text, item.text, item.type, 'on-device'));
        }
      }
      opts.onProgress?.(chunks.length, chunks.length);
      engine = 'nano';
    } catch (e) {
      console.warn('[Kiakia] On-device shield failed; using patterns only.', e);
      note =
        e instanceof PrivacyGuardError
          ? 'Gemini Nano wasn’t available, so only pattern detection ran. Your document still never left this device. Review the highlights carefully.'
          : 'Gemini Nano couldn’t finish the scan, so some detections come from patterns only. Review the highlights carefully.';
    }
  } else {
    note =
      'Gemini Nano isn’t available in this browser, so only pattern detection ran. Your document never left this device. Review the highlights and add anything that was missed.';
  }

  return { spans: expandSpans(text, spans), engine, note, ms: performance.now() - t0 };
}

/* ---------------- Answers: routed hybrid inference ---------------- */

export interface Answer {
  text: string;
  source: InferenceSource;
  ms: number;
  /** Search grounding, when the answer came from the cloud with sources on. */
  grounding?: GroundingMetadata;
  /** Estimated data used (cloud), or that an on-device answer saved. */
  bytes: number;
}

export async function streamAnswer(
  mode: InferenceMode,
  prompt: string,
  onUpdate: (textSoFar: string, source: InferenceSource | undefined) => void,
  opts: { lang?: string; grounding?: boolean; cloudModel?: string } = {},
): Promise<Answer> {
  const t0 = performance.now();
  const lang = opts.lang ?? 'en';
  // "On-device only" must mean on-device even in browsers where the SDK can't enforce it.
  if (mode === InferenceMode.ONLY_ON_DEVICE) await assertOnDevice(lang);

  const result = await hybridModel(mode, { lang, grounding: opts.grounding, cloudModel: opts.cloudModel }).generateContentStream(prompt);
  // If the stream fails, its aggregate promise rejects too; we report the stream error,
  // so mark this one handled to avoid an unhandled rejection.
  result.response.catch(() => {});
  let text = '';
  let raw = '';
  let source: InferenceSource | undefined;
  let grounding: GroundingMetadata | undefined;
  for await (const chunk of result.stream) {
    source ??= chunk.inferenceSource;
    // The SDK's aggregate keeps only the last chunk's grounding; keep any we see.
    grounding = chunk.candidates?.[0]?.groundingMetadata ?? grounding;
    raw += JSON.stringify({ candidates: chunk.candidates, usageMetadata: chunk.usageMetadata });
    try {
      text += chunk.text();
    } catch {
      /* a chunk with no text (e.g. finish metadata) */
    }
    onUpdate(text, source);
  }
  const final = await result.response;
  if (!text.trim()) {
    throw new Error(`The model returned an empty answer (${final.candidates?.[0]?.finishReason ?? 'no reason given'}).`);
  }
  return {
    text,
    source: final.inferenceSource ?? source ?? InferenceSource.IN_CLOUD,
    ms: performance.now() - t0,
    grounding: final.candidates?.[0]?.groundingMetadata ?? grounding,
    bytes: estimateTextCallBytes(prompt, raw || JSON.stringify({ text })),
  };
}

/* ---------------- Deadlines (extraction only; dates are computed locally) ---------------- */

export interface ExtractedDeadlines {
  rules: DeadlineRule[];
  source: InferenceSource;
  bytes: number;
}

export async function extractDeadlines(mode: InferenceMode, prompt: string, lang: string): Promise<ExtractedDeadlines> {
  if (mode === InferenceMode.ONLY_ON_DEVICE) await assertOnDevice(lang);
  const result = await hybridModel(mode, { lang, schema: { name: 'deadlines', json: DEADLINE_SCHEMA } }).generateContent(prompt);
  const text = result.response.text().replace(/^```(?:json)?\s*|\s*```$/g, '');
  const parsed = JSON.parse(text) as { deadlines?: DeadlineRule[] };
  return {
    rules: (parsed.deadlines ?? []).filter((r) => r && typeof r.action === 'string'),
    source: result.response.inferenceSource ?? InferenceSource.IN_CLOUD,
    bytes: estimateTextCallBytes(prompt, text),
  };
}

/* ---------------- Cloud voice ---------------- */

const TRANSIENT = /high demand|overloaded|UNAVAILABLE|INTERNAL|\b50[0-4]\b|parse-failed|Failed to parse stream/i;

/** Retry Google-side overloads (5xx, "high demand") with a short backoff. */
async function withRetry<T>(fn: () => Promise<T>, tries = 3): Promise<T> {
  for (let attempt = 1; ; attempt++) {
    try {
      return await fn();
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      if (attempt >= tries || !TRANSIENT.test(msg)) throw e;
      await new Promise((r) => setTimeout(r, 1500 * attempt));
    }
  }
}

export interface CloudVoice {
  url: string;
  /** Exactly what was sent to the voice model: no names, no numbers. */
  spokenText: string;
  bytes: number;
}

/**
 * Turn a redacted answer into audio without revealing anything private:
 * 1. a text call rewrites it for listening, replacing placeholders with neutral words
 *    ("the patient", "your reference number") in the target language;
 * 2. Gemini TTS speaks that text. The audio never contains a real name or number.
 */
export async function cloudVoice(redactedAnswer: string, langName: string): Promise<CloudVoice> {
  const { ttsModel } = getTunables();
  const prompt = speakablePrompt(redactedAnswer, langName);
  const rewrite = await withRetry(() => hybridModel(InferenceMode.ONLY_IN_CLOUD).generateContent(prompt));
  const spokenText = rewrite.response.text().trim();
  let bytes = estimateTextCallBytes(prompt, JSON.stringify(rewrite.response.candidates ?? []));

  const tts = getGenerativeModel(getAILogic(), {
    model: ttsModel,
    // Gemini 3.8 TTS rejects temperature/top-k/system instructions: only audio settings.
    generationConfig: {
      responseModalities: [ResponseModality.AUDIO],
      speechConfig: { voiceConfig: { prebuiltVoiceConfig: { voiceName: 'Kore' } } },
    },
  });
  const res = await withRetry(() => tts.generateContent(spokenText));
  const part = res.response.inlineDataParts()?.[0]?.inlineData;
  if (!part?.data) throw new Error('The voice model returned no audio.');
  const audio: Uint8Array<ArrayBuffer> = Uint8Array.from(atob(part.data), (c) => c.charCodeAt(0));
  const wav = /wav/i.test(part.mimeType) ? audio : withWavHeader(audio, 24000);
  bytes += utf8(spokenText) + REQUEST_OVERHEAD + part.data.length + RESPONSE_OVERHEAD;
  return {
    url: URL.createObjectURL(new Blob([wav], { type: 'audio/wav' })),
    spokenText,
    bytes,
  };
}

/** Wrap raw 16-bit mono PCM in a WAV header (streaming TTS returns headerless PCM). */
function withWavHeader(pcm: Uint8Array, sampleRate: number): Uint8Array<ArrayBuffer> {
  const header = new ArrayBuffer(44);
  const v = new DataView(header);
  const str = (o: number, s: string) => [...s].forEach((c, i) => v.setUint8(o + i, c.charCodeAt(0)));
  str(0, 'RIFF');
  v.setUint32(4, 36 + pcm.length, true);
  str(8, 'WAVE');
  str(12, 'fmt ');
  v.setUint32(16, 16, true);
  v.setUint16(20, 1, true);
  v.setUint16(22, 1, true);
  v.setUint32(24, sampleRate, true);
  v.setUint32(28, sampleRate * 2, true);
  v.setUint16(32, 2, true);
  v.setUint16(34, 16, true);
  str(36, 'data');
  v.setUint32(40, pcm.length, true);
  const out = new Uint8Array(44 + pcm.length);
  out.set(new Uint8Array(header), 0);
  out.set(pcm, 44);
  return out;
}

/** Plain-language error text for the UI. */
export function friendlyError(e: unknown): string {
  if (e instanceof PrivacyGuardError) {
    return e.message.startsWith('Blocked')
      ? e.message
      : 'Stopped to protect your privacy: Gemini Nano isn’t available on this device, so this private step can’t run.';
  }
  const msg = e instanceof Error ? e.message : String(e);
  if (/empty answer/i.test(msg))
    return 'The AI returned an empty answer this time. Please try again, or switch between Auto and Best quality.';
  if (e instanceof AIError || /firebase|vertex|gemini/i.test(msg)) {
    if (/app.?check|403|attestation/i.test(msg))
      return 'The cloud model couldn’t verify this browser (App Check), so it refused the request. Reload the page and try again. (Developers: see README → App Check.)';
    if (/api.?not.?enabled|PERMISSION_DENIED|has not been used/i.test(msg))
      return 'Firebase AI Logic isn’t enabled for this Firebase project yet. Run `npx firebase-tools init ailogic` (see README).';
    if (/high demand|overloaded|UNAVAILABLE|INTERNAL|\b50[0-4]\b|parse-failed/i.test(msg))
      return 'Google’s AI model is very busy right now. Kiakia already tried again; please try once more in a minute, or use Private mode if Gemini Nano is ready.';
    if (/quota|429|RESOURCE_EXHAUSTED/i.test(msg))
      return 'The cloud model is rate-limited right now. Try again in a minute, or switch to Private mode.';
    if (/fetch|network|Failed to fetch/i.test(msg))
      return 'Couldn’t reach the cloud model. Check your connection, or use Private mode.';
  }
  return `Something went wrong: ${msg}`;
}
