import { useRef, useState } from 'react';
import { DOC_KINDS, type DocKind } from '../ai/prompts';
import { OCR_DOWNLOAD_MB, PDF_DOWNLOAD_MB, readFile } from '../importers';
import { requestsSince } from '../netmon';
import { SAMPLES } from '../samples';
import { Icon } from './Icon';

interface Props {
  doc: string;
  onDoc: (s: string) => void;
  kind: DocKind;
  onKind: (k: DocKind) => void;
  onShield: () => void;
  scanning: { done: number; total: number } | null;
  nanoReady: boolean;
  /** Called when a file was read, so the receipt can log it (always on-device). */
  onImported: (summary: string) => void;
}

export function Compose({ doc, onDoc, kind, onKind, onShield, scanning, nanoReady, onImported }: Props) {
  const input = useRef<HTMLInputElement>(null);
  const [reading, setReading] = useState<{ label: string; fraction?: number } | null>(null);
  const [importNote, setImportNote] = useState<string | null>(null);
  const [dragging, setDragging] = useState(false);

  const importFile = async (file: File) => {
    setImportNote(null);
    setReading({ label: 'Starting…' });
    const t0 = performance.now();
    try {
      const text = await readFile(file, (label, fraction) => setReading({ label, fraction }));
      if (!text.trim()) throw new Error('No text was found. Try a sharper, well-lit photo, flat and straight.');
      onDoc(text);
      const secs = ((performance.now() - t0) / 1000).toFixed(1);
      if (!file.type.startsWith('text/'))
        setImportNote('Check the text below: photos and scans can have reading mistakes. Fix anything important first.');
      const external = requestsSince(Date.now() - (performance.now() - t0)).length;
      onImported(
        `Read “${file.name}” on this device in ${secs}s (${text.length.toLocaleString()} characters). Requests to other servers while reading: ${external} (measured).`,
      );
    } catch (e) {
      setImportNote(e instanceof Error ? e.message : String(e));
    } finally {
      setReading(null);
    }
  };

  return (
    <section className="card">
      <div className="card-head">
        <h2>Add your letter</h2>
        <div className="samples">
          <span className="muted">Try a sample:</span>
          {SAMPLES.map((s) => (
            <button
              key={s.id}
              className="link"
              onClick={() => {
                onDoc(s.text);
                onKind(s.kind);
                setImportNote(null);
              }}
            >
              {s.label}
            </button>
          ))}
        </div>
      </div>

      <div className="import-row">
        <button className="secondary" onClick={() => input.current?.click()} disabled={!!reading}>
          <Icon name="camera" /> Photo or PDF of a letter
        </button>
        <span className="muted small">
          Read on this device, never uploaded. First photo: one-time ≈{OCR_DOWNLOAD_MB} MB download (PDF ≈
          {PDF_DOWNLOAD_MB} MB), then it works offline.
        </span>
        <input
          ref={input}
          type="file"
          accept="image/*,application/pdf,text/plain"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            e.target.value = '';
            if (f) void importFile(f);
          }}
        />
      </div>
      {reading && (
        <div className="reading" role="status">
          <span>{reading.label}…</span>
          {reading.fraction !== undefined && (
            <progress max={1} value={reading.fraction} aria-label="Reading progress" />
          )}
        </div>
      )}
      {importNote && <p className="notice small">{importNote}</p>}

      <textarea
        className={`doc-input ${dragging ? 'dragging' : ''}`}
        value={doc}
        onChange={(e) => onDoc(e.target.value)}
        onDragOver={(e) => {
          e.preventDefault();
          setDragging(true);
        }}
        onDragLeave={() => setDragging(false)}
        onDrop={(e) => {
          e.preventDefault();
          setDragging(false);
          const f = e.dataTransfer.files?.[0];
          if (f) void importFile(f);
        }}
        placeholder="Paste the text of a lab report, hospital bill, insurance or HMO letter, tenancy notice or bank message, or drop a photo or PDF here…"
        spellCheck={false}
        aria-label="Document text"
      />
      <div className="row">
        <label className="field">
          <span>This is a</span>
          <select value={kind} onChange={(e) => onKind(e.target.value as DocKind)}>
            {DOC_KINDS.map((k) => (
              <option key={k.id} value={k.id}>
                {k.label}
              </option>
            ))}
          </select>
          <span>document</span>
        </label>
        <div className="spacer" />
        <button className="primary" disabled={!doc.trim() || !!scanning || !!reading} onClick={onShield}>
          <Icon name="shield" />
          {scanning
            ? `Scanning on this device${scanning.total > 1 ? ` (${scanning.done}/${scanning.total})` : ''}…`
            : 'Find private details'}
        </button>
      </div>
      <p className="fineprint">
        <Icon name="lock" size={14} />
        {nanoReady
          ? 'Gemini Nano scans your document right here in Chrome. Nothing is uploaded at this step.'
          : 'Pattern detection runs right here in your browser. Nothing is uploaded at this step.'}
      </p>
    </section>
  );
}
