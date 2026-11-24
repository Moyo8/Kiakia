import type { GroundingMetadata } from 'firebase/ai';

export interface Source {
  n: number;
  title: string;
  uri: string;
}

/** Web sources from a grounded answer, numbered in the order the model cited them. */
export function sourcesOf(meta?: GroundingMetadata): Source[] {
  return (meta?.groundingChunks ?? [])
    .map((c, i) => ({ n: i + 1, title: c.web?.title || c.web?.uri || 'Source', uri: c.web?.uri ?? '' }))
    .filter((s) => s.uri.startsWith('https://') || s.uri.startsWith('http://'));
}

/**
 * Add inline citation markers like " [1]" after each statement the sources support.
 * Segments are located by their text (Gemini's offsets are byte-based and shift once
 * placeholders are restored), and markers are inserted from the end backwards.
 */
export function withCitations(text: string, meta?: GroundingMetadata): string {
  const valid = new Set(sourcesOf(meta).map((s) => s.n));
  const inserts: Array<{ at: number; marker: string }> = [];
  for (const support of meta?.groundingSupports ?? []) {
    const seg = support.segment?.text?.trim();
    const nums = (support.groundingChunkIndices ?? []).map((i) => i + 1).filter((n) => valid.has(n));
    if (!seg || nums.length === 0) continue;
    const pos = text.indexOf(seg);
    if (pos < 0) continue;
    const at = pos + seg.length;
    if (inserts.some((x) => x.at === at)) continue;
    inserts.push({ at, marker: ' ' + nums.map((n) => `[${n}]`).join('') });
  }
  let out = text;
  for (const { at, marker } of inserts.sort((a, b) => b.at - a.at)) {
    out = out.slice(0, at) + marker + out.slice(at);
  }
  return out;
}
