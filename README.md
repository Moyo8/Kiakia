# Kiakia: private help with official letters, in your language

**Understand medical, insurance and legal letters in Yoruba, Hausa, Igbo, Pidgin, Twi, Swahili, French and more, without giving away who you are and without burning your data.**

Kiakia finds the names, dates, record numbers and addresses in a document **on your device** with Gemini Nano. It swaps them for placeholders like `[PERSON_1]`, and only then lets an AI read it. Answers come back in your language, with your details filled in locally, and can be read aloud. A live *privacy receipt* shows every AI call, where it ran, exactly what left the device, and how much mobile data it used.

*Kíákíá* is Yoruba for "quickly".

Built for [#BuildHybridAI 2026](https://firebasehybridaihackathon.devpost.com/) with the **Firebase AI Logic hybrid inference SDK** (Web / Chrome).

---

## The problem

In much of West Africa, and in diaspora families everywhere, the letters that matter most arrive in formal English or French: lab results, hospital bills, insurance and HMO decisions, tenancy notices, immigration letters. Many of the people reading them think in Yoruba, Hausa, Igbo, Pidgin or Twi, and pay for every megabyte of mobile data.

- A patient wants to know whether "Ferritin 8 ng/mL LOW" is serious, and to ask the question in Yoruba.
- A family facing a claim denial or an eviction notice needs the deadline and their options *today*, explained in the language they speak at home.
- A community health worker or legal-aid volunteer wants AI help but can't send a client's name and record number to a server.

AI chatbots can explain these letters, but only if you upload your name, date of birth and record numbers, read English, and spend data on every question. Kiakia uses hybrid inference so you don't have to choose between privacy, your language and your data bundle.

## How Kiakia uses hybrid inference

On-device and cloud models each get the job they're best at. This goes further than "cloud as a fallback":

```mermaid
flowchart LR
  A[Raw document] -->|never leaves the device| B{Gemini Nano available?}
  B -- yes --> C["① Find: Gemini Nano<br/>ONLY_ON_DEVICE + patterns"]
  B -- no --> D["① Find: pattern detection<br/>(fail closed, never cloud)"]
  C --> E[You review the highlights]
  D --> E
  E --> F["② Hide: values → placeholders<br/>(in-memory vault)"]
  F --> G{"Router: Auto / Private / Best<br/>thresholds from Remote Config"}
  G -->|short, offline or Private| H["③ Explain: Gemini Nano<br/>PREFER_ON_DEVICE / ONLY_ON_DEVICE"]
  G -->|long or Best quality| I["③ Explain: Gemini in the cloud<br/>PREFER_IN_CLOUD (redacted only)"]
  H --> J["④ Restore placeholders locally"]
  I --> J
```

| Step | Where it runs | Firebase AI Logic mode | Why |
|---|---|---|---|
| **Find** private details in the raw text | Gemini Nano in Chrome | `ONLY_ON_DEVICE` + JSON `responseConstraint` | The raw document must never leave the device. |
| **Explain** a short document | Gemini Nano, cloud fallback | `PREFER_ON_DEVICE` | Instant and free. Input is already redacted, so fallback is safe. |
| **Explain** a long document | Gemini in the cloud, on-device fallback | `PREFER_IN_CLOUD` | Larger context and better reasoning, on redacted text only. |
| **Offline**, or **Private** mode | Gemini Nano only | `ONLY_ON_DEVICE` | Works with no connection; nothing leaves the device. |
| **Answers in a language Gemini Nano can't write** (e.g. Yoruba, Hausa, Igbo) | Gemini in the cloud | `ONLY_IN_CLOUD` | Kiakia asks Chrome (`LanguageModel.availability()` with the target language) whether Nano can write it. If not, the redacted text goes to the cloud; Private mode and offline explain why instead. |
| **Follow-up questions** | Routed the same way | per question length and language | Questions are redacted on-device too (known values, every part of known names, and patterns). |
| **Deadlines** | Routed like answers (JSON schema on both paths) | `responseConstraint` / `responseJsonSchema` | The model only extracts the rule ("180 days after `[DATE_1]`"). Kiakia resolves `[DATE_1]` from the local vault and does the date maths on the device, so the cloud never sees your dates. |
| **Reply letter** | Routed like answers | per length and language | Written with placeholders and `[ADD: …]` blanks for facts only you know; your name and numbers are filled in on the device. |
| **Sources** | Gemini in the cloud + Google Search grounding | cloud only | Search queries are written from the redacted text. Needs a grounding quota; without one, answers continue without sources. |
| **Read aloud** | A voice on the device, else Gemini TTS | Web Speech API / `gemini-3.8-flash-tts` | Local voices read the answer with your details. The cloud voice gets a rewrite with neutral words ("the patient") in place of every placeholder. |

Every answer shows a badge from the SDK's `inferenceSource` (*Answered on this device · Gemini Nano* or *Answered by Gemini in the cloud · saw redacted text only*). If the SDK falls back, Kiakia says so.

### A privacy detail we found in the SDK, and how Kiakia handles it

In the Web SDK, `InferenceMode.ONLY_ON_DEVICE` is enforced by an on-device adapter. That adapter is only created when the browser exposes `window.LanguageModel`. In browsers **without** the Prompt API (Firefox, Safari, older Chrome), no adapter exists and the request goes to the cloud model. You can see this in `getGenerativeModel` → `chromeAdapterFactory` and `callCloudOrDevice` in `@firebase/ai`.

For most apps that's a reasonable default. For a privacy filter it would upload the raw document. So Kiakia **fails closed**: [`assertOnDevice()`](src/ai/onDevice.ts) checks `LanguageModel.availability()` itself before every on-device-only call. It also verifies `inferenceSource === 'on_device'` afterwards. If Gemini Nano isn't available, the Find step falls back to pattern detection, never to the cloud.

### Two more privacy details

- **Browser voices aren't always local.** In Chrome, voices named "Google …" are network voices: the text is sent to a server to be spoken. Kiakia reads answers with your real details, so it only uses voices with `localService === true` ([`src/voice.ts`](src/voice.ts)).
- **Partial names in follow-ups.** A question like "what should jordan eat?" must not leak a first name the document had as "Jordan A. Rivera". The vault registers every part of each name, and first + last, under the same placeholder, matched case-insensitively ([`src/privacy/vault.ts`](src/privacy/vault.ts)).

### Measured, not claimed

- **Final leak guard.** Right before any cloud call, Kiakia scans the outgoing text for every value it is hiding and blocks the request if one slipped through ([`guardOutgoing`](src/App.tsx), [`Vault.leaks`](src/privacy/vault.ts)).
- **Network monitor.** `fetch`, `XMLHttpRequest` and `sendBeacon` are wrapped at startup ([`src/netmon.ts`](src/netmon.ts)). Every cross-origin request is recorded with its payload size and checked against your hidden details. The receipt shows the measured totals, the servers contacted, and "Network requests during this step: 0" for the private steps (reading a photo, finding details).

## What's in the box

- **Photo or PDF of a letter, read on the device.** Tesseract OCR in a Web Worker and pdf.js, both loaded only when you add a file and served from the app itself (no CDN). One-time ≈7 MB for photos, ≈1.5 MB for PDFs; scanned PDFs are rendered and read page by page.
- **Scam check for Nigeria and West Africa.** Rules run on the raw text on the device, before anything is sent: requests for a BVN, PIN or OTP; advance fees; prizes and "next of kin" funds; free email addresses or non-`.gov.ng` domains for official bodies; payment into a person's account; gift cards and crypto; secrecy, WhatsApp-only contact and short links. The AI is told the warning signs (labels only, never the evidence) and may add more, but can't call the message safe ([`src/scam.ts`](src/scam.ts)).
- **Deadlines and reminders.** Each deadline shows the date, days left, a traffic light and exactly how it was calculated, plus an *Add to my calendar* file with reminders 3 days and 1 day before, generated on the device ([`src/deadlines.ts`](src/deadlines.ts)).
- **Draft a reply letter.** An appeal, a request for more time or an itemised bill, explained in your language and written in the language of the letter.
- **Copy or share on WhatsApp**, with or without your details.
- **Your language.** Explanations and follow-ups in English, Nigerian Pidgin, Yoruba, Hausa, Igbo, Twi, Swahili, French, Portuguese and Spanish, with headings translated and jargon explained in English once.
- **Data meter.** Each answer shows the mobile data it used, or "0 KB · saved ≈ N KB" when Gemini Nano answered on the device. The receipt totals both. (Browsers hide exact cross-origin sizes, so these are estimates from the request and response payloads.)
- **Read aloud.** On-device voices where the system has one; otherwise a cloud voice for Hausa, Igbo, Twi, Swahili, French, Portuguese, Spanish and English, with its size shown. Yoruba and Pidgin have no voice yet, and Kiakia says so.
- **Sources.** With a grounding quota, cloud answers cite web pages inline ([1], [2]) and show Google's Search suggestions, as the grounding terms require. Off by default on the free plan (Remote Config `search_sources_enabled`), so no request is wasted. When on, the prompt asks the model to check facts against reputable sources, and the demo video shows it running on the #BuildHybridAI quota project with `gemini-4-neon` (build with `VITE_SHOWCASE=1`).
- **Best quality = a stronger model.** *Best quality* mode uses `gemini-4-hydrogen` (no billing needed; noticeably better Yoruba and Hausa) and falls back to the fast `gemini-3.5-flash-lite` automatically if it's busy or its small free daily quota is used up (then it stops trying for the session).
- **Resilient to busy models.** Google-side "high demand" errors and cut-off streams are retried automatically.
- **Hybrid shield.** Deterministic detectors handle emails, phones, SSNs, Luhn-checked cards, IBANs, labeled record, policy and claim numbers, dates, addresses, PO boxes and labeled names. Gemini Nano adds what patterns miss. Every model detection is checked against the source text to rule out hallucinated entities. The identifier categories are modeled on the HIPAA Safe Harbor list.
- **Human in the loop.** Click any highlight to keep it visible, switch whole categories off, or add a phrase. *Show exactly what the AI will see* displays the redacted text before anything is sent.
- **Consistent placeholders.** The same value always becomes the same token, and a later "Mr. Rivera" shares Jordan A. Rivera's token. The model is told to keep tokens verbatim. Output is restored locally, and dropped brackets or changed case are tolerated.
- **Privacy receipt.** A log of every AI step: device or cloud, characters sent, details withheld, and an *Inspect what was sent* view.
- **Remote Config.** The cloud model, Auto-routing threshold, shield chunk size and TTS model can change without a redeploy. `search_sources_enabled` and `cloud_voice_enabled` switch off features that may cost money, e.g. when a paid quota ends.
- **App Check** with reCAPTCHA Enterprise, plus **limited-use tokens** for replay protection on AI requests.
- **Nothing stored.** No database, no accounts, no analytics. The vault mapping placeholders to real values exists only in the open tab.

## Firebase products used

| Product | Used for | Code |
|---|---|---|
| **Firebase AI Logic** (hybrid inference, Gemini Developer API) | All model calls, on-device and cloud | [`src/ai/engine.ts`](src/ai/engine.ts), [`src/firebase.ts`](src/firebase.ts) |
| **App Check** (reCAPTCHA Enterprise + debug provider for development) | Protects AI Logic; limited-use tokens | [`src/firebase.ts`](src/firebase.ts) |
| **Remote Config** | Cloud and TTS models, routing threshold, chunk size, on/off switches for sources and cloud voice | [`src/firebase.ts`](src/firebase.ts), [`remoteconfig.template.json`](remoteconfig.template.json) |
| **Hosting** | Serves the app | [`firebase.json`](firebase.json) |

The core hybrid call ([`src/ai/engine.ts`](src/ai/engine.ts)):

```ts
const model = getGenerativeModel(ai, {
  mode,                                   // chosen per request by src/ai/router.ts
  onDeviceParams: { createOptions, promptOptions: { responseConstraint: SHIELD_SCHEMA } },
  inCloudParams: { model: cloudModel },   // from Remote Config
});
const result = await model.generateContentStream(prompt);
for await (const chunk of result.stream) {
  chunk.inferenceSource;                  // 'on_device' | 'in_cloud' → shown in the UI
}
```

## Setup

You need Node.js 20+, a Firebase project and desktop Chrome.

### 1. Firebase project

1. Create a project at [console.firebase.google.com](https://console.firebase.google.com). The free Spark plan works with the Gemini Developer API.
2. **Add a Web app** (Project settings → Your apps). Copy `.env.example` to `.env.local` and fill in the config values.
3. **Enable Firebase AI Logic** (console → AI Logic → Get started → *Gemini Developer API*), or run:
   ```bash
   npx -y firebase-tools@latest init ailogic
   ```
4. **App Check**: console → App Check → register the web app with **reCAPTCHA Enterprise**. Put the site key in `VITE_RECAPTCHA_ENTERPRISE_SITE_KEY` and allow your domains (`localhost` and `<project>.web.app`). Turn on enforcement for Firebase AI Logic.
5. **Local development**: with `localhost` on the reCAPTCHA key's domain list, `npm run dev` uses reCAPTCHA Enterprise like production does. For environments where reCAPTCHA can't run (CI, a headless browser), create a debug token under App Check → Apps → ⋮ → *Manage debug tokens* and put it in `VITE_APPCHECK_DEBUG_TOKEN` in `.env.local`. **Never commit it.**
6. **Remote Config** (optional; defaults are built in):
   ```bash
   npx -y firebase-tools@latest deploy --only remoteconfig
   ```

### 2. Gemini Nano in Chrome

On-device inference needs desktop Chrome 139+ (Windows, macOS or Linux) with about 22 GB of free disk. Per Chrome's built-in AI docs, it also needs a GPU with more than 4 GB of VRAM, or 16 GB of RAM and 4+ CPU cores.

1. Open `chrome://flags/#prompt-api-for-gemini-nano` and set it to **Enabled**. If `#prompt-api-for-gemini-nano-multimodal-input` exists, enable it too. Relaunch Chrome.
2. In Kiakia, click **Download** in the status bar. Chrome only allows the download after a click. Progress shows in the chip, and `chrome://on-device-internals` shows the model state.

Without Gemini Nano, Kiakia still works: detection uses patterns, answers come from the cloud on redacted text, and the UI explains why.

### 3. Run

```bash
npm install
npm run dev      # http://localhost:5173
npm test         # 40 tests: privacy, leak guard, scam check, deadlines, routing, voice, citations
```

### 4. Deploy

```bash
npx -y firebase-tools@latest login
```
```bash
npm run deploy   # builds, then deploys Hosting + the Remote Config template
```
Add the Hosting domains (`<project>.web.app`, `<project>.firebaseapp.com`) to the reCAPTCHA key's allowed domains first, or App Check will reject the live site.

## Project layout

```
src/
  ai/
    engine.ts       hybrid models, on-device shield, streaming answers
    onDevice.ts     Gemini Nano availability + fail-closed privacy guard
    router.ts       Auto / Private / Best routing decisions
    prompts.ts      shield prompt + JSON schema, per-document-type prompts
  privacy/
    detectors.ts    deterministic identifier patterns
    spans.ts        occurrence expansion, overlap merging
    vault.ts        placeholders ⇄ real values (in memory only)
  components/       UI: status bar, compose, review, conversation, receipt
  firebase.ts       Firebase init, App Check, AI Logic, Remote Config
```

## Limitations

- Detection can miss things, so Kiakia asks you to review the highlights before anything is sent. Context can still identify someone ("the only cardiologist in a small town"), and no automatic redaction is perfect.
- Gemini Nano has a small context window. Long documents are scanned in slices, and Auto routing sends long *redacted* documents to the cloud.
- On-device inference needs desktop Chrome with Gemini Nano, a one-time download of a few GB that Chrome only fetches on an unmetered connection (for example free Wi-Fi). After that, on-device answers use no data. Other browsers get the pattern shield and cloud answers.
- Gemini Nano writes only a few languages, so Yoruba, Hausa, Igbo and the other West African languages always need the cloud (on redacted text).
- Sources need a Google Search grounding quota; on the free plan, answers come without them.
- Cloud voice audio is about 4 MB per minute of speech. Data figures are estimates.
- Kiakia gives general information, not medical, legal or financial advice.

## License

[Apache-2.0](LICENSE). All sample documents are fictional.
