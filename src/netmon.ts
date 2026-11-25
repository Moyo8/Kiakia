import { useSyncExternalStore } from 'react';

/**
 * Network monitor: measures, instead of claiming, what this page sends.
 *
 * Wraps `fetch`, `XMLHttpRequest` and `sendBeacon` for cross-origin requests and records
 * each one's host, payload sizes, and whether its body contained any private value
 * Kiakia is hiding. (reCAPTCHA runs in its own iframe, so its traffic isn't seen here; it
 * never receives document text.)
 */

export interface NetRecord {
  id: number;
  at: number;
  host: string;
  method: string;
  /** Request body bytes (UTF-8). */
  sent: number;
  /** Response body bytes, once fully received. */
  received: number | null;
  /** Private values found in the request body. Should always be empty. */
  leaked: string[];
}

let records: NetRecord[] = [];
let nextId = 1;
const listeners = new Set<() => void>();
let leakChecker: (body: string) => string[] = () => [];

const notify = () => {
  records = [...records];
  listeners.forEach((l) => l());
};

/** App sets this to the vault's leak scan, so every outgoing body is checked. */
export function setLeakChecker(fn: (body: string) => string[]) {
  leakChecker = fn;
}

const utf8 = (s: string) => new TextEncoder().encode(s).length;

function bodyText(body: unknown): string {
  if (typeof body === 'string') return body;
  if (body instanceof URLSearchParams) return body.toString();
  return '';
}

function bodySize(body: unknown): number {
  if (body == null) return 0;
  if (typeof body === 'string') return utf8(body);
  if (body instanceof Blob) return body.size;
  if (body instanceof ArrayBuffer) return body.byteLength;
  if (ArrayBuffer.isView(body)) return body.byteLength;
  if (body instanceof URLSearchParams) return utf8(body.toString());
  return 0;
}

function record(url: string, method: string, body: unknown): NetRecord | null {
  let u: URL;
  try {
    u = new URL(url, location.href);
  } catch {
    return null;
  }
  if (u.origin === location.origin) return null; // the app's own files (incl. OCR assets)
  const text = bodyText(body);
  const rec: NetRecord = {
    id: nextId++,
    at: Date.now(),
    host: u.hostname,
    method: method.toUpperCase(),
    sent: bodySize(body),
    received: null,
    leaked: text ? leakChecker(text) : [],
  };
  records.push(rec);
  notify();
  return rec;
}

let installed = false;

export function installNetMonitor() {
  if (installed || typeof window === 'undefined') return;
  installed = true;

  const origFetch = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = input instanceof Request ? input.url : String(input);
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    const rec = record(url, method, init?.body);
    const res = await origFetch(input, init);
    if (rec) {
      res
        .clone()
        .arrayBuffer()
        .then((b) => {
          rec.received = b.byteLength;
          notify();
        })
        .catch(() => {});
    }
    return res;
  };

  const origOpen = XMLHttpRequest.prototype.open;
  const origSend = XMLHttpRequest.prototype.send;
  XMLHttpRequest.prototype.open = function (this: XMLHttpRequest & { __km?: [string, string] }, method: string, url: string | URL, ...rest: unknown[]) {
    this.__km = [method, String(url)];
    return (origOpen as (...a: unknown[]) => void).call(this, method, url, ...rest);
  } as typeof XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.send = function (this: XMLHttpRequest & { __km?: [string, string] }, body?: Document | XMLHttpRequestBodyInit | null) {
    const [method, url] = this.__km ?? ['GET', ''];
    const rec = record(url, method, body);
    if (rec)
      this.addEventListener('loadend', () => {
        rec.received = typeof this.response === 'string' ? utf8(this.response) : (this.response?.byteLength ?? 0);
        notify();
      });
    return origSend.call(this, body);
  };

  if (navigator.sendBeacon) {
    const origBeacon = navigator.sendBeacon.bind(navigator);
    navigator.sendBeacon = (url: string | URL, data?: BodyInit | null) => {
      record(String(url), 'POST', data);
      return origBeacon(url, data);
    };
  }
}

export const netRecords = () => records;

/** Cross-origin requests made since `since` (a timestamp). */
export const requestsSince = (since: number) => records.filter((r) => r.at >= since);

export function useNetLog(): NetRecord[] {
  return useSyncExternalStore(
    (cb) => {
      listeners.add(cb);
      return () => listeners.delete(cb);
    },
    () => records,
  );
}
