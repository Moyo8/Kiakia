import { useCallback, useEffect, useRef, useState } from 'react';
import { checkDevice, type DeviceStatus } from './ai/onDevice';
import { downloadDeviceModel } from './ai/engine';

export function useOnline(): boolean {
  const [online, setOnline] = useState(() => navigator.onLine);
  useEffect(() => {
    const on = () => setOnline(true);
    const off = () => setOnline(false);
    window.addEventListener('online', on);
    window.addEventListener('offline', off);
    return () => {
      window.removeEventListener('online', on);
      window.removeEventListener('offline', off);
    };
  }, []);
  return online;
}

/** No progress event for this long while downloading counts as stalled. */
const STALL_MS = 3 * 60_000;

export function useDevice(canUseFirebase: boolean) {
  const [status, setStatus] = useState<DeviceStatus>('checking');
  const [progress, setProgress] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [stalled, setStalled] = useState(false);
  const lastMove = useRef(Date.now());

  const refresh = useCallback(async () => setStatus(await checkDevice()), []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  // While Chrome downloads the model, poll until it's ready and watch for stalls.
  useEffect(() => {
    if (status !== 'downloading') {
      setStalled(false);
      return;
    }
    lastMove.current = Date.now();
    const id = window.setInterval(async () => {
      const s = await checkDevice();
      if (s !== 'downloading') {
        setStatus(s);
        setProgress(null);
        return;
      }
      setStalled(Date.now() - lastMove.current > STALL_MS);
    }, 1500);
    return () => window.clearInterval(id);
  }, [status]);

  /**
   * Start the download, or reattach to one Chrome is already running so progress shows
   * (e.g. after a page reload). Must be called from a click: Chrome only allows model
   * downloads after a user gesture.
   */
  const download = useCallback(async () => {
    if (!canUseFirebase) return;
    setError(null);
    setStatus('downloading');
    setProgress((p) => p ?? 0);
    lastMove.current = Date.now();
    try {
      await downloadDeviceModel((p) => {
        setProgress((prev) => {
          if (prev === null || p > prev) {
            lastMove.current = Date.now();
            setStalled(false);
          }
          return p;
        });
      });
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
      setStatus(await checkDevice());
      setProgress(null);
    }
  }, [canUseFirebase]);

  return { status, progress, error, stalled, download, refresh };
}
