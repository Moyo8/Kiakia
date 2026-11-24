import { useEffect, useState } from 'react';

/**
 * Read-aloud on the device with the Web Speech API.
 *
 * Privacy detail: in Chrome, voices named "Google …" are network voices
 * (`localService === false`): the text is sent to a server to be synthesized. Kiakia
 * reads answers *with your real details filled in*, so it only ever uses voices that
 * run locally (`localService === true`), such as the operating system's own voices.
 */

function allVoices(): SpeechSynthesisVoice[] {
  return typeof speechSynthesis === 'undefined' ? [] : speechSynthesis.getVoices();
}

/** A voice for `langCode` that runs on this device, if there is one. */
export function localVoiceFor(langCode: string, voices = allVoices()): SpeechSynthesisVoice | undefined {
  const matches = voices.filter(
    (v) => v.localService && v.lang.toLowerCase().split(/[-_]/)[0] === langCode.toLowerCase(),
  );
  return matches.find((v) => v.default) ?? matches[0];
}

/** Voices load asynchronously in Chrome; re-render when they arrive. */
export function useVoices(): SpeechSynthesisVoice[] {
  const [voices, setVoices] = useState(allVoices);
  useEffect(() => {
    if (typeof speechSynthesis === 'undefined') return;
    const update = () => setVoices(speechSynthesis.getVoices());
    speechSynthesis.addEventListener('voiceschanged', update);
    update();
    return () => speechSynthesis.removeEventListener('voiceschanged', update);
  }, []);
  return voices;
}

/** Strip Markdown so the voice doesn't read symbols. */
export function toSpeech(markdown: string): string {
  return markdown
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/^#{1,6}\s*/gm, '')
    .replace(/^\s*[-*+]\s+/gm, '')
    .replace(/^\s*\d+\.\s+/gm, '')
    .replace(/[*_`>]/g, '')
    .replace(/\n{2,}/g, '. ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Speak text sentence by sentence (long single utterances can be cut off).
 * Resolves when finished or stopped.
 */
export function speakLocally(text: string, voice: SpeechSynthesisVoice): Promise<void> {
  speechSynthesis.cancel();
  const sentences = toSpeech(text).match(/[^.!?]+[.!?]*/g) ?? [text];
  return new Promise((resolve) => {
    sentences.forEach((s, i) => {
      const u = new SpeechSynthesisUtterance(s.trim());
      u.voice = voice;
      u.lang = voice.lang;
      if (i === sentences.length - 1) {
        u.onend = () => resolve();
        u.onerror = () => resolve();
      }
      speechSynthesis.speak(u);
    });
  });
}

export function stopSpeaking(): void {
  if (typeof speechSynthesis !== 'undefined') speechSynthesis.cancel();
}
