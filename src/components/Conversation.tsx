import { useEffect, useRef, useState } from 'react';
import Markdown from 'react-markdown';
import { InferenceMode, InferenceSource, type GroundingMetadata } from 'firebase/ai';
import { friendlyError, type CloudVoice } from '../ai/engine';
import type { Route } from '../ai/router';
import { sourcesOf, withCitations } from '../citations';
import { LANGUAGES, type Language } from '../languages';
import type { Vault } from '../privacy/vault';
import { localVoiceFor, speakLocally, stopSpeaking, useVoices } from '../voice';
import type { DeadlineState } from '../App';
import type { Deadline } from '../deadlines';
import { copyText, shareText, toShareText } from '../share';
import { Deadlines } from './Deadlines';
import { formatBytes } from './format';
import { Icon } from './Icon';

export interface ChatTurn {
  id: number;
  question?: { raw: string; redacted: string };
  /** Model output exactly as received: placeholders intact. */
  answer: string;
  source?: InferenceSource;
  /** null when the question was blocked before any model ran. */
  route: Route | null;
  lang: Language;
  streaming: boolean;
  error?: string;
  note?: string;
  ms?: number;
  /** Cloud: estimated data used. On-device: estimated data saved. */
  bytes?: number;
  grounding?: GroundingMetadata;
  /** A drafted reply letter: offer copy/share prominently. */
  isReply?: boolean;
}

function fallbackNote(t: ChatTurn): string | null {
  if (!t.source || t.streaming || !t.route) return null;
  if (t.route.mode === InferenceMode.PREFER_ON_DEVICE && t.source === InferenceSource.IN_CLOUD)
    return 'Gemini Nano was busy or unavailable, so this fell back to the cloud. Only redacted text was sent.';
  if (t.route.mode === InferenceMode.PREFER_IN_CLOUD && t.source === InferenceSource.ON_DEVICE)
    return 'The cloud model couldn’t be reached, so Gemini Nano answered on this device instead.';
  return null;
}

function SourceBadge({ source, streaming }: { source?: InferenceSource; streaming: boolean }) {
  if (!source)
    return <span className="badge badge-pending">{streaming ? 'Thinking…' : 'Not answered'}</span>;
  return source === InferenceSource.ON_DEVICE ? (
    <span className="badge badge-device">
      <Icon name="chip" size={14} /> Answered on this device · Gemini Nano
    </span>
  ) : (
    <span className="badge badge-cloud">
      <Icon name="cloud" size={14} /> Answered by Gemini in the cloud · saw redacted text only
    </span>
  );
}

/** Google's required Search suggestions widget, isolated in a shadow root as the SDK advises. */
function SearchSuggestions({ html }: { html: string }) {
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const host = ref.current;
    if (!host) return;
    const root = host.shadowRoot ?? host.attachShadow({ mode: 'open' });
    root.innerHTML = html;
  }, [html]);
  return <div ref={ref} className="search-suggestions" />;
}

function Sources({ meta }: { meta: GroundingMetadata }) {
  const sources = sourcesOf(meta);
  const html = meta.searchEntryPoint?.renderedContent;
  if (sources.length === 0 && !html) return null;
  return (
    <div className="sources">
      {sources.length > 0 && (
        <>
          <h4>Sources</h4>
          <ol className="source-chips">
            {sources.map((s) => (
              <li key={s.n}>
                <a href={s.uri} target="_blank" rel="noopener noreferrer" title={s.title}>
                  <span className="n">{s.n}</span> {s.title}
                </a>
              </li>
            ))}
          </ol>
        </>
      )}
      {html && <SearchSuggestions html={html} />}
      <p className="muted small">
        Google Search only received questions written from the redacted text, never your details.
      </p>
    </div>
  );
}

type Listen = 'idle' | 'local' | 'preparing' | 'cloud';

interface CardProps {
  turn: ChatTurn;
  vault: Vault;
  cloudVoiceEnabled: boolean;
  online: boolean;
  onCloudVoice: (turn: ChatTurn) => Promise<CloudVoice>;
}

function AnswerCard({ turn, vault, cloudVoiceEnabled, online, onCloudVoice }: CardProps) {
  const [raw, setRaw] = useState(false);
  const [listen, setListen] = useState<Listen>('idle');
  const [voice, setVoice] = useState<CloudVoice | null>(null);
  const [voiceError, setVoiceError] = useState<string | null>(null);
  const [hideDetails, setHideDetails] = useState(false);
  const [copied, setCopied] = useState(false);
  const audio = useRef<HTMLAudioElement | null>(null);
  const voices = useVoices();
  const note = fallbackNote(turn);
  const cited = withCitations(turn.answer, turn.grounding);
  const local = localVoiceFor(turn.lang.code, voices);
  const cloudOk = cloudVoiceEnabled && turn.lang.cloudVoice && online;
  const done = !turn.streaming && !turn.error && !!turn.answer;
  const device = turn.source === InferenceSource.ON_DEVICE;

  useEffect(() => () => stopSpeaking(), []);

  const stop = () => {
    stopSpeaking();
    audio.current?.pause();
    setListen('idle');
  };

  const playLocal = async () => {
    if (!local) return;
    setListen('local');
    await speakLocally(vault.rehydrate(turn.answer), local);
    setListen('idle');
  };

  const playCloud = async () => {
    setVoiceError(null);
    try {
      let v = voice;
      if (!v) {
        setListen('preparing');
        v = await onCloudVoice(turn);
        setVoice(v);
      }
      setListen('cloud');
      const a = new Audio(v.url);
      audio.current = a;
      a.onended = () => setListen('idle');
      await a.play();
    } catch (e) {
      setVoiceError(friendlyError(e));
      setListen('idle');
    }
  };

  return (
    <article className="answer">
      <header>
        <SourceBadge source={turn.source} streaming={turn.streaming} />
        {turn.ms !== undefined && <span className="muted small">{(turn.ms / 1000).toFixed(1)}s</span>}
        {done && turn.bytes !== undefined && (
          <span className={`data ${device ? 'data-saved' : ''}`} title="Estimated mobile data">
            {device ? `0 KB data · saved ≈ ${formatBytes(turn.bytes)}` : `≈ ${formatBytes(turn.bytes)} data`}
          </span>
        )}
        <div className="spacer" />
        {turn.answer && (
          <button className="link small" onClick={() => setRaw((r) => !r)}>
            <Icon name="eye" size={14} /> {raw ? 'Show with my details' : 'Show what the AI saw'}
          </button>
        )}
      </header>
      {note && <p className="notice small">{note}</p>}
      {turn.note && <p className="notice small">{turn.note}</p>}
      {turn.error ? (
        <p className="error">{turn.error}</p>
      ) : (
        <div className={`md ${raw ? 'md-raw' : ''}`}>
          <Markdown
            components={{
              a: ({ href, children }) => (
                <a href={href} target="_blank" rel="noopener noreferrer">
                  {children}
                </a>
              ),
            }}
          >
            {raw ? cited : vault.rehydrate(cited)}
          </Markdown>
          {turn.streaming && <span className="caret" />}
        </div>
      )}
      {raw && !turn.error && (
        <p className="muted small">
          Placeholders were filled back in on your device. The AI never saw what they stand for.
        </p>
      )}

      {done && (
        <div className="listen">
          {listen !== 'idle' ? (
            <button className="secondary" onClick={stop}>
              <Icon name="stop" /> {listen === 'preparing' ? 'Preparing voice…' : 'Stop'}
            </button>
          ) : (
            <>
              {local && (
                <button className="secondary" onClick={playLocal} title={`${local.name} runs on this device`}>
                  <Icon name="speaker" /> Listen · on this device
                </button>
              )}
              {!local && cloudOk && (
                <button className="secondary" onClick={playCloud}>
                  <Icon name="speaker" /> Listen in {turn.lang.name} · cloud voice
                  {voice ? ` (${formatBytes(voice.bytes)})` : ''}
                </button>
              )}
              {!local && !cloudOk && (
                <span className="muted small">
                  <Icon name="speaker" size={14} />{' '}
                  {turn.lang.cloudVoice
                    ? online
                      ? 'Read-aloud is switched off right now.'
                      : 'No voice for this language on this device, and the cloud voice needs a connection.'
                    : `No voice can speak ${turn.lang.name} yet.`}
                </span>
              )}
            </>
          )}
          {!local && cloudOk && listen === 'idle' && !voice && (
            <span className="muted small">
              Names and numbers are replaced with neutral words before the voice is made. Cloud audio uses about 4 MB per minute of speech.
            </span>
          )}
          {voiceError && <span className="error small">{voiceError}</span>}
        </div>
      )}

      {done && (
        <div className="share-row">
          <button
            className={turn.isReply ? 'primary' : 'secondary'}
            onClick={async () => {
              const ok = await copyText(toShareText(hideDetails ? cited : vault.rehydrate(cited)));
              setCopied(ok);
              setTimeout(() => setCopied(false), 2000);
            }}
          >
            <Icon name="copy" /> {copied ? 'Copied' : turn.isReply ? 'Copy letter' : 'Copy'}
          </button>
          <button className="secondary" onClick={() => void shareText(toShareText(hideDetails ? cited : vault.rehydrate(cited)))}>
            <Icon name="share" /> Share (WhatsApp)
          </button>
          <label className="small">
            <input type="checkbox" checked={hideDetails} onChange={(e) => setHideDetails(e.target.checked)} /> Leave my
            details out
          </label>
        </div>
      )}

      {done && turn.grounding && <Sources meta={turn.grounding} />}
    </article>
  );
}

interface Props {
  turns: ChatTurn[];
  vault: Vault;
  busy: boolean;
  online: boolean;
  lang: Language;
  onLang: (l: Language) => void;
  cloudVoiceEnabled: boolean;
  onCloudVoice: (turn: ChatTurn) => Promise<CloudVoice>;
  onAsk: (q: string) => void;
  onReply: () => void;
  deadlines: DeadlineState;
  deadlineItems: Deadline[];
  received: Date;
  onReceived: (d: Date) => void;
  onFindDeadlines: () => void;
  onRestart: () => void;
  onBack: () => void;
  nextRouteLabel: string | null;
}

export function Conversation(p: Props) {
  const [q, setQ] = useState('');
  return (
    <section className="card">
      <div className="card-head">
        <button className="ghost" onClick={p.onBack}>
          <Icon name="back" /> Review hidden details
        </button>
        <label className="field small">
          <span>Answers in</span>
          <select
            value={p.lang.code}
            onChange={(e) => p.onLang(LANGUAGES.find((l) => l.code === e.target.value)!)}
          >
            {LANGUAGES.map((l) => (
              <option key={l.code} value={l.code}>
                {l.native === l.name ? l.name : `${l.native} (${l.name})`}
              </option>
            ))}
          </select>
        </label>
        <button className="ghost" onClick={p.onRestart}>
          New document
        </button>
      </div>
      {p.turns.map((t, i) => (
        <div key={t.id} className="turn">
          {t.question && (
            <div className="question">
              <p>{t.question.raw}</p>
              {t.question.redacted !== t.question.raw && (
                <p className="muted small">
                  <Icon name="lock" size={12} /> Sent as: {t.question.redacted}
                </p>
              )}
            </div>
          )}
          <AnswerCard
            turn={t}
            vault={p.vault}
            cloudVoiceEnabled={p.cloudVoiceEnabled}
            online={p.online}
            onCloudVoice={p.onCloudVoice}
          />
          {i === 0 && !t.streaming && !t.error && (
            <Deadlines
              state={p.deadlines}
              items={p.deadlineItems}
              received={p.received}
              onReceived={p.onReceived}
              onFind={p.onFindDeadlines}
            />
          )}
        </div>
      ))}
      <div className="next-actions">
        <button className="secondary" onClick={p.onReply} disabled={p.busy || p.turns.length === 0}>
          <Icon name="pen" /> Draft a reply letter
        </button>
        <span className="muted small">Written with placeholders; your name and numbers are filled in on this device.</span>
      </div>
      <form
        className="ask"
        onSubmit={(e) => {
          e.preventDefault();
          if (!q.trim() || p.busy) return;
          p.onAsk(q.trim());
          setQ('');
        }}
      >
        <input
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Ask a follow-up, like “What should I say when I call?”"
          aria-label="Follow-up question"
          disabled={p.busy}
        />
        <button className="primary" type="submit" disabled={p.busy || !q.trim()}>
          <Icon name="send" /> Ask
        </button>
      </form>
      {p.nextRouteLabel && (
        <p className="muted small">Next answer: {p.nextRouteLabel}. Your question is redacted on this device first.</p>
      )}
    </section>
  );
}
