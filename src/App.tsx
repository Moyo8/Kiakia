import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { InferenceMode, InferenceSource } from 'firebase/ai';
import { cloudVoice, extractDeadlines, friendlyError, runShield, streamAnswer, type ShieldResult } from './ai/engine';
import { checkDevice, PrivacyGuardError } from './ai/onDevice';
import { computeDeadlines, type DeadlineRule } from './deadlines';
import { analysisPrompt, deadlinePrompt, followUpPrompt, replyPrompt, type DocKind, type Turn } from './ai/prompts';
import { decideRoute, isBlocked, type Preference, type Route } from './ai/router';
import { getTunables, isConfigured, isShowcase, loadTunables } from './firebase';
import { useDevice, useOnline } from './hooks';
import { languageByCode, type Language } from './languages';
import { checkScam } from './scam';
import { requestsSince, setLeakChecker } from './netmon';
import { newEntry, type LedgerEntry } from './ledger';
import { findPatternSpans } from './privacy/detectors';
import { expandSpans, findOccurrences, mergeSpans } from './privacy/spans';
import type { EntityType, Span } from './privacy/types';
import { Vault } from './privacy/vault';
import { Compose } from './components/Compose';
import { Conversation, type ChatTurn } from './components/Conversation';
import { Icon } from './components/Icon';
import { Receipt } from './components/Receipt';
import { ScamCard } from './components/ScamCard';
import { Review, spanKey } from './components/Review';
import { StatusBar } from './components/StatusBar';

const LANG_KEY = 'kiakia.lang';

/** Google-side hiccups worth retrying: overload, 5xx, a stream cut off mid-way. */
const isTransient = (msg: string) =>
  /high demand|overloaded|UNAVAILABLE|INTERNAL|\b50[0-4]\b|parse-failed|Failed to parse stream/i.test(msg);
const isQuota = (msg: string) => /quota|RESOURCE_EXHAUSTED|\b429\b|billing/i.test(msg);
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
function savedLanguage(): Language {
  try {
    return languageByCode(localStorage.getItem(LANG_KEY) ?? 'en');
  } catch {
    return languageByCode('en');
  }
}

type Stage = 'compose' | 'review' | 'answer';

interface Session {
  vault: Vault;
  redacted: string;
  turns: ChatTurn[];
  /** Values the user chose to keep visible: the leak guard lets these through. */
  allowed: Set<string>;
}

export interface DeadlineState {
  state: 'idle' | 'loading' | 'done' | 'error';
  rules: DeadlineRule[];
  source?: InferenceSource;
  error?: string;
}

/** Cheap local check so we only spend data on deadline extraction when it can matter. */
const mentionsDeadlines = (text: string) =>
  /\b(within|deadline|no later than|by the|before|days? (of|after|from)|expire|due date|appeal|respond|reply by|quit|vacate|pay by)\b/i.test(text);

/** The last gate before the cloud: block the request if a hidden value is still in it. */
function guardOutgoing(s: Session, text: string, mode: InferenceMode) {
  if (mode === InferenceMode.ONLY_ON_DEVICE) return;
  const leaked = s.vault.leaks(text, s.allowed);
  if (leaked.length)
    throw new PrivacyGuardError(
      `Blocked before sending: ${leaked.length} private detail${leaked.length === 1 ? '' : 's'} would have reached the cloud, so nothing was sent. Hide ${leaked.length === 1 ? 'it' : 'them'} on the review screen and try again.`,
    );
}

const STEPS: Array<{ id: Stage; label: string }> = [
  { id: 'compose', label: 'Paste' },
  { id: 'review', label: 'Review what’s hidden' },
  { id: 'answer', label: 'Understand it' },
];

let turnId = 1;

export default function App() {
  const online = useOnline();
  const device = useDevice(isConfigured);
  const [tunables, setTunables] = useState(getTunables());
  useEffect(() => {
    void loadTunables().then(setTunables);
  }, []);

  const [stage, setStage] = useState<Stage>('compose');
  const [doc, setDoc] = useState('');
  const [kind, setKind] = useState<DocKind>('medical');
  const [pref, setPref] = useState<Preference>('auto');
  const [lang, setLangState] = useState<Language>(savedLanguage);
  const [langOnDevice, setLangOnDevice] = useState(false);
  const setLang = (l: Language) => {
    setLangState(l);
    try {
      localStorage.setItem(LANG_KEY, l.code);
    } catch {
      /* private mode: just don't remember it */
    }
  };

  const [shield, setShield] = useState<ShieldResult | null>(null);
  const [scanning, setScanning] = useState<{ done: number; total: number } | null>(null);
  const [userSpans, setUserSpans] = useState<Span[]>([]);
  const [offTypes, setOffTypes] = useState<Set<EntityType>>(new Set());
  const [released, setReleased] = useState<Set<string>>(new Set());

  const [session, setSession] = useState<Session | null>(null);
  const [busy, setBusy] = useState(false);
  const [ledger, setLedger] = useState<LedgerEntry[]>([]);
  // Every outgoing request body is checked against the current vault (see netmon.ts).
  useEffect(() => {
    setLeakChecker(session ? (body) => session.vault.leaks(body, session.allowed) : () => []);
  }, [session]);

  // Search grounding needs a paid quota; after one refusal, stop asking this session.
  const groundingOk = useRef(true);
  // The stronger model has a small free daily quota; once it's used up, stop trying this session.
  const bestModelOk = useRef(true);
  const log = useCallback((e: Omit<LedgerEntry, 'id' | 'at'>) => setLedger((l) => [...l, newEntry(e)]), []);

  const nanoReady = isConfigured && device.status === 'available';

  // Ask Chrome whether Gemini Nano can write the chosen language.
  useEffect(() => {
    if (!nanoReady) {
      setLangOnDevice(false);
      return;
    }
    let live = true;
    void checkDevice(lang.code).then((s) => live && setLangOnDevice(s === 'available'));
    return () => {
      live = false;
    };
  }, [lang, nanoReady]);
  const langNote = !nanoReady
    ? ''
    : langOnDevice
      ? `Gemini Nano can write ${lang.name} on this device.`
      : `Gemini Nano can't write ${lang.name} yet, so the cloud will write it from the redacted text.`;

  /* ---------- Step 1 → 2: shield on-device ---------- */

  const onShield = async () => {
    const t0 = Date.now();
    setScanning({ done: 0, total: 1 });
    const result = await runShield(doc, {
      useNano: nanoReady,
      chunkChars: tunables.shieldChunkChars,
      onProgress: (done, total) => setScanning({ done, total }),
    });
    setScanning(null);
    setShield(result);
    setUserSpans([]);
    setOffTypes(new Set());
    setReleased(new Set());
    setSession(null);
    setStage('review');
    log({
      step: 'Shield',
      where: 'device',
      detail:
        result.engine === 'nano'
          ? `Gemini Nano + patterns found ${result.spans.length} private details (on-device only mode, verified). Network requests during this step: ${requestsSince(t0).length} (measured).`
          : `Pattern detection found ${result.spans.length} private details in your browser. Network requests during this step: ${requestsSince(t0).length} (measured).`,
      sentChars: 0,
      withheld: 0,
    });
    const sc = checkScam(doc);
    log({
      step: 'Scam check',
      where: 'device',
      detail:
        sc.level === 'none'
          ? 'Rules found no scam warning signs.'
          : `Rules found ${sc.signs.length} warning sign${sc.signs.length === 1 ? '' : 's'}: ${sc.level} risk.`,
      sentChars: 0,
      withheld: 0,
    });
  };

  // Scam rules run on the raw text, on this device, as you type: no AI, no data.
  const scam = useMemo(() => checkScam(doc), [doc]);
  const scamSigns = scam.level === 'medium' || scam.level === 'high' ? scam.signs.map((x) => x.label) : [];

  const spans = useMemo(
    () => (shield ? expandSpans(doc, mergeSpans([...shield.spans, ...userSpans])) : []),
    [doc, shield, userSpans],
  );
  const activeSpans = useMemo(
    () => spans.filter((s) => !offTypes.has(s.type) && !released.has(spanKey(s))),
    [spans, offTypes, released],
  );
  const preview = useMemo(() => new Vault().redact(doc, activeSpans), [doc, activeSpans]);

  const routeFor = (chars: number) =>
    decideRoute(pref, {
      online,
      device: isConfigured ? device.status : 'unsupported',
      chars,
      autoOnDeviceMaxChars: tunables.autoOnDeviceMaxChars,
      langName: lang.name,
      langOnDevice,
    });

  const reviewRoute = routeFor(preview.length);

  /* ---------- Answers ---------- */

  const runTurn = async (
    s: Session,
    route: Route,
    prompt: string,
    question?: ChatTurn['question'],
    step: LedgerEntry['step'] = question ? 'Follow-up' : 'Explain',
  ) => {
    const turn: ChatTurn = { id: turnId++, question, answer: '', route, lang, streaming: true, isReply: step === 'Reply' };
    const update = (patch: Partial<ChatTurn>) =>
      setSession((cur) =>
        cur ? { ...cur, turns: cur.turns.map((t) => (t.id === turn.id ? { ...t, ...patch } : t)) } : cur,
      );
    setSession({ ...s, turns: [...s.turns, turn] });
    setBusy(true);
    // "Best quality" uses the stronger cloud model; if it's busy, the fast one takes over.
    let model = pref === 'best' && bestModelOk.current ? tunables.bestCloudModel : tunables.cloudModel;
    const ask = (grounding: boolean) =>
      streamAnswer(route.mode, prompt, (text, source) => update({ answer: text, source }), {
        lang: lang.code,
        grounding,
        cloudModel: model,
      });
    try {
      guardOutgoing(s, prompt, route.mode);
      let note: string | undefined;
      let grounding = tunables.searchSources && groundingOk.current && step !== 'Reply';
      let ans;
      for (let attempt = 0; ; attempt++) {
        try {
          ans = await ask(grounding);
          break;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (e instanceof Error && e.name === 'PrivacyGuardError') throw e;
          if (attempt >= 5) throw e;
          if (grounding && !isTransient(msg)) {
            // Sources unavailable (usually no grounding quota on this plan): answer without them.
            console.warn('[Kiakia] Grounded answer refused; continuing without sources.', msg);
            groundingOk.current = false;
            grounding = false;
            note = isQuota(msg)
              ? 'Sources need a paid quota on this Firebase project, so answers come without them for now.'
              : 'Sources weren’t available, so this answer has none.';
          } else if (attempt < 1 && isTransient(msg)) {
            await sleep(1500);
          } else if (model !== tunables.cloudModel) {
            console.warn(`[Kiakia] ${model} failed; falling back to ${tunables.cloudModel}.`, msg);
            if (isQuota(msg)) {
              bestModelOk.current = false;
              note = `The stronger model (${model}) has used up its free daily quota, so the fast model answered instead.`;
            } else {
              note = `The stronger model (${model}) was busy, so the fast model answered instead.`;
            }
            model = tunables.cloudModel;
          } else if (attempt < 3 && isTransient(msg)) {
            await sleep(1500 * attempt);
          } else {
            throw e;
          }
          update({ answer: '', source: undefined });
        }
      }
      const cloud = ans.source === InferenceSource.IN_CLOUD;
      update({
        answer: ans.text,
        source: ans.source,
        streaming: false,
        ms: ans.ms,
        bytes: ans.bytes,
        grounding: cloud ? ans.grounding : undefined,
        note,
      });
      log({
        step,
        where: cloud ? 'cloud' : 'device',
        detail: `${route.label} → ran ${cloud ? `in the cloud (${model})` : 'on this device (Gemini Nano)'}, in ${lang.name}.`,
        sentChars: cloud ? prompt.length : 0,
        withheld: s.vault.size,
        payload: cloud ? prompt : undefined,
        dataBytes: cloud ? ans.bytes : 0,
        savedBytes: cloud ? 0 : ans.bytes,
      });
      if (step === 'Explain' && mentionsDeadlines(doc)) void runDeadlines(s);
    } catch (e) {
      update({ streaming: false, error: friendlyError(e) });
    } finally {
      setBusy(false);
    }
  };

  /* ---------- Deadlines: the model reads the rules, this device does the dates ---------- */

  const [deadlines, setDeadlines] = useState<DeadlineState>({ state: 'idle', rules: [] });
  const [received, setReceived] = useState(() => new Date());

  const runDeadlines = async (s: Session) => {
    const prompt = deadlinePrompt(s.redacted, lang.name);
    const route = routeFor(prompt.length);
    if (isBlocked(route)) {
      setDeadlines({ state: 'error', rules: [], error: route.blocked });
      return;
    }
    setDeadlines({ state: 'loading', rules: [] });
    try {
      guardOutgoing(s, prompt, route.mode);
      let out;
      for (let attempt = 0; ; attempt++) {
        try {
          out = await extractDeadlines(route.mode, prompt, lang.code);
          break;
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          if (attempt < 2 && (isTransient(msg) || e instanceof SyntaxError)) await sleep(1500 * (attempt + 1));
          else throw e;
        }
      }
      setDeadlines({ state: 'done', rules: out.rules, source: out.source });
      const cloud = out.source === InferenceSource.IN_CLOUD;
      log({
        step: 'Deadlines',
        where: cloud ? 'cloud' : 'device',
        detail: `Found ${out.rules.length} deadline rule${out.rules.length === 1 ? '' : 's'}; the dates were calculated on this device from values the AI never saw.`,
        sentChars: cloud ? prompt.length : 0,
        withheld: s.vault.size,
        payload: cloud ? prompt : undefined,
        dataBytes: cloud ? out.bytes : 0,
        savedBytes: cloud ? 0 : out.bytes,
      });
    } catch (e) {
      setDeadlines({ state: 'error', rules: [], error: friendlyError(e) });
    }
  };

  const onReply = () => {
    if (!session) return;
    const prompt = replyPrompt(kind, session.redacted, lang.name);
    const route = routeFor(prompt.length);
    const q = { raw: 'Draft a reply letter for me', redacted: 'Draft a reply letter for me' };
    if (isBlocked(route)) {
      setSession({ ...session, turns: [...session.turns, { id: turnId++, question: q, answer: '', route: null, lang, streaming: false, error: route.blocked }] });
      return;
    }
    void runTurn(session, route, prompt, q, 'Reply');
  };

  const onCloudVoice = async (t: ChatTurn) => {
    if (session) guardOutgoing(session, t.answer, InferenceMode.ONLY_IN_CLOUD);
    const v = await cloudVoice(t.answer, t.lang.name);
    log({
      step: 'Voice',
      where: 'cloud',
      detail: `Cloud voice in ${t.lang.name} (${tunables.ttsModel}), made from a version with every placeholder replaced by neutral words.`,
      sentChars: v.spokenText.length,
      withheld: session?.vault.size ?? 0,
      payload: v.spokenText,
      dataBytes: v.bytes,
    });
    return v;
  };

  const onAsk = () => {
    if (isBlocked(reviewRoute)) return;
    const vault = new Vault();
    const redacted = vault.redact(doc, activeSpans);
    const allowed = new Set(
      spans.filter((x) => released.has(spanKey(x))).map((x) => x.text.trim().replace(/\s+/g, ' ').toLowerCase()),
    );
    const s: Session = { vault, redacted, turns: [], allowed };
    setDeadlines({ state: 'idle', rules: [] });
    setReceived(new Date());
    setStage('answer');
    void runTurn(s, reviewRoute, analysisPrompt(kind, redacted, lang.name, scamSigns, tunables.searchSources && groundingOk.current));
  };

  const onFollowUp = (raw: string) => {
    if (!session) return;
    // Redact the question on-device too: known values first, then patterns for new ones.
    const known = session.vault.redactKnown(raw);
    const redactedQ = session.vault.redact(known, mergeSpans(findPatternSpans(known)));
    const history: Turn[] = session.turns
      .filter((t) => !t.error)
      .map((t) => ({ question: t.question?.redacted ?? '(asked for an explanation)', answer: t.answer }));
    const prompt = followUpPrompt(kind, session.redacted, history, redactedQ, lang.name);
    const route = routeFor(prompt.length);
    if (isBlocked(route)) {
      const turn: ChatTurn = {
        id: turnId++,
        question: { raw, redacted: redactedQ },
        answer: '',
        route: null,
        lang,
        streaming: false,
        error: route.blocked,
      };
      setSession({ ...session, turns: [...session.turns, turn] });
      return;
    }
    void runTurn(session, route, prompt, { raw, redacted: redactedQ });
  };

  const nextRoute = session ? routeFor(session.redacted.length + 400) : null;

  const askDisabledReason = !isConfigured
    ? 'Connect a Firebase project to ask the AI (see README → Setup). Detection above works without it.'
    : isBlocked(reviewRoute)
      ? undefined
      : activeSpans.length === 0
        ? 'Nothing will be hidden. Check the highlights, or continue if the document has no private details.'
        : undefined;

  const restart = () => {
    setStage('compose');
    setShield(null);
    setSession(null);
    setDoc('');
  };

  return (
    <div className="app">
      <header className="top">
        <div className="brand">
          <div className="logo" aria-hidden="true">
            <Icon name="shield" size={20} />
          </div>
          <div>
            <h1>Kiakia</h1>
            <p>Private help with official letters, in your language</p>
          </div>
        </div>
        <StatusBar
          device={isConfigured ? device.status : 'unsupported'}
          progress={device.progress}
          onDownload={device.download}
          online={online}
          pref={pref}
          onPref={setPref}
          configured={isConfigured}
        />
      </header>

      {isShowcase && (
        <p className="banner showcase">
          <Icon name="alert" /> Showcase copy for the demo video, running on a temporary #BuildHybridAI quota project
          (with billing) to show Search sources and {tunables.bestCloudModel}. The permanent site is kiakia-9254b.web.app.
        </p>
      )}
      {!isConfigured && (
        <p className="banner">
          <Icon name="alert" /> Demo mode: no Firebase project connected. Private-detail detection works in your
          browser; AI answers need setup (README → Setup).
        </p>
      )}
      {device.error && <p className="banner">Couldn’t download Gemini Nano: {device.error}</p>}

      {stage === 'compose' && (
        <div className="hero">
          <h2>Understand medical, insurance and legal letters in your own language, without giving away who you are.</h2>
          <p>
            Kiakia finds names, dates, ID numbers and addresses <strong>on your device</strong> and swaps them for
            placeholders before any AI sees the text. It answers in Yoruba, Hausa, Igbo, Pidgin, Twi, Swahili, French
            and more, reads answers aloud, and shows how much mobile data each step uses.
          </p>
        </div>
      )}

      <ol className="stepper">
        {STEPS.map((s, i) => (
          <li
            key={s.id}
            className={
              s.id === stage ? 'current' : STEPS.findIndex((x) => x.id === stage) > i ? 'done' : ''
            }
          >
            <span>{i + 1}</span> {s.label}
          </li>
        ))}
      </ol>

      <main className="layout">
        <div className="flow">
          {stage === 'compose' && (
            <Compose
              doc={doc}
              onDoc={setDoc}
              kind={kind}
              onKind={setKind}
              onShield={onShield}
              scanning={scanning}
              nanoReady={nanoReady}
              onImported={(detail) => log({ step: 'Import', where: 'device', detail, sentChars: 0, withheld: 0 })}
            />
          )}
          {stage !== 'compose' && <ScamCard result={scam} compact={stage === 'answer'} />}
          {stage === 'review' && shield && (
            <Review
              doc={doc}
              shield={shield}
              spans={spans}
              offTypes={offTypes}
              released={released}
              onToggleType={(t) =>
                setOffTypes((cur) => {
                  const next = new Set(cur);
                  if (next.has(t)) next.delete(t);
                  else next.add(t);
                  return next;
                })
              }
              onToggleSpan={(s) =>
                setReleased((cur) => {
                  const next = new Set(cur);
                  const k = spanKey(s);
                  if (next.has(k)) next.delete(k);
                  else next.add(k);
                  return next;
                })
              }
              onAddPhrase={(phrase, type) => {
                const found = findOccurrences(doc, phrase, type, 'you');
                setUserSpans((cur) => [...cur, ...found]);
              }}
              redactedPreview={preview}
              route={reviewRoute}
              lang={lang}
              onLang={setLang}
              langNote={langNote}
              canAsk={isConfigured && !isBlocked(reviewRoute) && !busy}
              askDisabledReason={askDisabledReason}
              onAsk={onAsk}
              onBack={() => setStage('compose')}
            />
          )}
          {stage === 'answer' && session && (
            <Conversation
              turns={session.turns}
              vault={session.vault}
              busy={busy}
              online={online}
              lang={lang}
              onLang={setLang}
              cloudVoiceEnabled={tunables.cloudVoice}
              onCloudVoice={onCloudVoice}
              onReply={onReply}
              deadlines={deadlines}
              deadlineItems={computeDeadlines(deadlines.rules, (tok) => session.vault.rehydrate(tok), received)}
              received={received}
              onReceived={setReceived}
              onFindDeadlines={() => void runDeadlines(session)}
              onAsk={onFollowUp}
              onRestart={restart}
              onBack={() => setStage('review')}
              nextRouteLabel={nextRoute && !isBlocked(nextRoute) ? nextRoute.label.toLowerCase() : null}
            />
          )}
        </div>
        <aside className="side">
          <Receipt entries={ledger} />
          <section className="card how">
            <h2>How Kiakia uses hybrid AI</h2>
            <ol>
              <li>
                <Icon name="chip" size={14} /> <strong>Find</strong>: Gemini Nano scans the raw document{' '}
                <em>on-device only</em>. If it isn’t available, Kiakia falls back to pattern detection, never to
                the cloud.
              </li>
              <li>
                <Icon name="lock" size={14} /> <strong>Hide</strong>: details become placeholders. The real values
                stay in this tab’s memory and are never saved.
              </li>
              <li>
                <Icon name="cloud" size={14} /> <strong>Explain</strong>: short documents are answered on-device for
                0 KB of data; long ones, and languages Gemini Nano can’t write yet (like Yoruba or Hausa), go to Gemini
                in the cloud as redacted text, with sources from Google Search.
              </li>
              <li>
                <Icon name="shield" size={14} /> <strong>Restore</strong>: placeholders in the answer are filled
                back in on your device.
              </li>
              <li>
                <Icon name="speaker" size={14} /> <strong>Listen</strong>: read aloud by a voice on your device, or a
                cloud voice that only gets a version with neutral words in place of your details.
              </li>
            </ol>
          </section>
        </aside>
      </main>
      <footer className="foot">
        Kiakia gives general information, not medical, legal or financial advice. Built with Firebase AI Logic hybrid
        inference.
      </footer>
    </div>
  );
}
