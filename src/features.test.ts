import { describe, expect, it } from 'vitest';
import type { GroundingMetadata } from 'firebase/ai';
import { sourcesOf, withCitations } from './citations';
import { localVoiceFor, toSpeech } from './voice';
import { formatBytes } from './components/format';
import { estimateTextCallBytes } from './ai/engine';

const meta: GroundingMetadata = {
  groundingChunks: [
    { web: { uri: 'https://medlineplus.gov/ferritin', title: 'medlineplus.gov' } },
    { web: { uri: 'https://www.nhs.uk/anaemia', title: 'nhs.uk' } },
  ],
  groundingSupports: [
    { segment: { partIndex: 0, startIndex: 0, endIndex: 0, text: 'Ferritin shows stored iron.' }, groundingChunkIndices: [0] },
    { segment: { partIndex: 0, startIndex: 0, endIndex: 0, text: 'Low iron can cause anemia.' }, groundingChunkIndices: [0, 1] },
  ],
};

describe('citations', () => {
  it('numbers web sources and adds inline markers after supported statements', () => {
    expect(sourcesOf(meta).map((s) => s.n)).toEqual([1, 2]);
    const text = 'Ferritin shows stored iron. Low iron can cause anemia. Ask [PERSON_1].';
    expect(withCitations(text, meta)).toBe(
      'Ferritin shows stored iron. [1] Low iron can cause anemia. [1][2] Ask [PERSON_1].',
    );
  });

  it('leaves text alone without grounding', () => {
    expect(withCitations('Hello', undefined)).toBe('Hello');
  });
});

describe('voice', () => {
  const v = (lang: string, localService: boolean, name = lang) =>
    ({ lang, localService, name, default: false }) as SpeechSynthesisVoice;

  it('only picks voices that run on the device', () => {
    const voices = [v('en-US', false, 'Google US English'), v('en-GB', true, 'Microsoft Hazel')];
    expect(localVoiceFor('en', voices)?.name).toBe('Microsoft Hazel');
    expect(localVoiceFor('yo', voices)).toBeUndefined();
    expect(localVoiceFor('fr', [v('fr-FR', false, 'Google français')])).toBeUndefined();
  });

  it('strips markdown before speaking', () => {
    expect(toSpeech('## What this is\n- **Low** iron\n\nSee [link](https://x.y).')).toBe(
      'What this is Low iron. See link.',
    );
  });
});

describe('data estimates', () => {
  it('formats sizes and counts request and response bytes', () => {
    expect(formatBytes(840)).toBe('840 B');
    expect(formatBytes(12_400)).toBe('12 KB');
    expect(formatBytes(3_400_000)).toBe('3.4 MB');
    const b = estimateTextCallBytes('x'.repeat(1000), 'y'.repeat(2000));
    expect(b).toBeGreaterThan(3000);
    expect(b).toBeLessThan(7000);
  });
});

describe('web config validation', async () => {
  const { isValidWebConfig } = await import('./firebase');
  it('rejects masked or mistyped API keys', () => {
    const good = { apiKey: 'AIza' + 'a'.repeat(35), projectId: 'p', appId: '1:752388952734:web:5ba6efd03887c7e879218f' };
    expect(isValidWebConfig(good)).toBe(true);
    expect(isValidWebConfig({ ...good, apiKey: 'AIzaSyDY' + '?'.repeat(31) })).toBe(false);
    expect(isValidWebConfig({ ...good, apiKey: '' })).toBe(false);
    expect(isValidWebConfig({ ...good, appId: undefined })).toBe(false);
  });
});
