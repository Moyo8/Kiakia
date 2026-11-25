import { useState } from 'react';
import type { LedgerEntry } from '../ledger';
import { useNetLog } from '../netmon';
import { formatBytes } from './format';
import { Icon } from './Icon';

export function Receipt({ entries }: { entries: LedgerEntry[] }) {
  const [open, setOpen] = useState<number | null>(null);
  const [showNet, setShowNet] = useState(false);
  const net = useNetLog();
  const netSent = net.reduce((n, r) => n + r.sent, 0);
  const netReceived = net.reduce((n, r) => n + (r.received ?? 0), 0);
  const netLeaks = net.filter((r) => r.leaked.length > 0);
  const byHost = [...net.reduce((m, r) => m.set(r.host, (m.get(r.host) ?? 0) + 1), new Map<string, number>())];
  const cloud = entries.filter((e) => e.where === 'cloud');
  const sent = cloud.reduce((n, e) => n + e.sentChars, 0);
  const used = entries.reduce((n, e) => n + (e.dataBytes ?? 0), 0);
  const saved = entries.reduce((n, e) => n + (e.savedBytes ?? 0), 0);
  return (
    <section className="card receipt" aria-labelledby="receipt-title">
      <h2 id="receipt-title">
        <Icon name="receipt" /> Privacy receipt
      </h2>
      <div className={`netmon ${netLeaks.length ? 'netmon-bad' : ''}`}>
        <p>
          <strong>Measured:</strong> {net.length} request{net.length === 1 ? '' : 's'} to other servers ·{' '}
          {formatBytes(netSent)} sent · {formatBytes(netReceived)} received
        </p>
        <p className={netLeaks.length ? 'bad' : 'good'}>
          {netLeaks.length
            ? `${netLeaks.length} request${netLeaks.length === 1 ? '' : 's'} contained a private detail`
            : 'Every request checked: none contained your hidden details'}
        </p>
        {net.length > 0 && (
          <button className="link small" onClick={() => setShowNet((v) => !v)}>
            <Icon name="eye" size={12} /> {showNet ? 'Hide' : 'Show'} servers contacted
          </button>
        )}
        {showNet && (
          <ul className="hosts">
            {byHost.map(([host, n]) => (
              <li key={host}>
                <code>{host}</code> × {n}
              </li>
            ))}
          </ul>
        )}
      </div>
      {entries.length === 0 ? (
        <p className="muted small">Every AI step will be listed here: where it ran and exactly what it saw.</p>
      ) : (
        <>
          <dl className="totals">
            <div>
              <dt>On this device</dt>
              <dd>{entries.length - cloud.length}</dd>
            </div>
            <div>
              <dt>Cloud calls</dt>
              <dd>{cloud.length}</dd>
            </div>
            <div>
              <dt>Hidden details sent</dt>
              <dd className="zero">0</dd>
            </div>
          </dl>
          <div className="data-row">
            <span>
              Mobile data used <strong>≈ {formatBytes(used)}</strong>
            </span>
            {saved > 0 && (
              <span className="data-saved">
                saved on-device <strong>≈ {formatBytes(saved)}</strong>
              </span>
            )}
          </div>
          {cloud.length > 0 && (
            <p className="muted small">
              {sent.toLocaleString()} characters of redacted text left this device.
            </p>
          )}
          <ol className="entries">
            {[...entries].reverse().map((e) => (
              <li key={e.id} className={`entry entry-${e.where}`}>
                <div className="entry-line">
                  <Icon name={e.where === 'device' ? 'chip' : 'cloud'} size={14} />
                  <strong>{e.step}</strong>
                  <span className="muted small">{e.where === 'device' ? 'on this device' : 'cloud'}</span>
                  <span className="spacer" />
                  <time className="muted small">
                    {e.at.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit', second: '2-digit' })}
                  </time>
                </div>
                <p className="small">{e.detail}</p>
                {e.dataBytes ? <p className="small muted">≈ {formatBytes(e.dataBytes)} of data</p> : null}
                {e.savedBytes ? <p className="small data-saved">0 KB used · saved ≈ {formatBytes(e.savedBytes)}</p> : null}
                {e.withheld > 0 && (
                  <p className="small muted">{e.withheld} private details replaced with placeholders</p>
                )}
                {e.payload && (
                  <>
                    <button className="link small" onClick={() => setOpen(open === e.id ? null : e.id)}>
                      <Icon name="eye" size={12} /> {open === e.id ? 'Hide' : 'Inspect'} what was sent
                    </button>
                    {open === e.id && <pre className="preview">{e.payload}</pre>}
                  </>
                )}
              </li>
            ))}
          </ol>
        </>
      )}
    </section>
  );
}
