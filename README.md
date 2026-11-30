# Kiakia

**Private help with official letters, in your language.**

Kiakia explains lab results, insurance decisions, bank notices and tenancy letters in Yoruba, Hausa, Igbo, Pidgin, English and more, without giving away who you are. *Kíákíá* is Yoruba for "quickly".

**[Try it](https://kiakia-9254b.web.app)** · **[Watch the demo](https://youtu.be/FjxXElLx55M)** · Built for [#BuildHybridAI 2026](https://firebasehybridaihackathon.devpost.com/) with Firebase AI Logic hybrid inference.

## How it works

1. **Find:** Gemini Nano in Chrome finds names, numbers, dates and addresses on your device.
2. **Hide:** you review them, and they're swapped for placeholders like `[PERSON_1]`.
3. **Explain:** an AI answers in your language, either Gemini Nano on the device or Gemini in the cloud using only the redacted text.
4. **Restore:** your real details are filled back into the answer on your device.

| Step | Mode | Why |
|---|---|---|
| Find private details | `ONLY_ON_DEVICE` | The raw letter never leaves the device |
| Short letters, offline, Private mode | `PREFER_ON_DEVICE` / `ONLY_ON_DEVICE` | Instant, free, no data used |
| Long letters, Best quality | `PREFER_IN_CLOUD` | Better reasoning, on redacted text only |
| Languages Nano can't write yet (Yoruba, Hausa, Igbo, Pidgin) | `ONLY_IN_CLOUD` | Kiakia checks with Chrome first; the cloud gets redacted text |

Each answer shows where it ran, using the SDK's `inferenceSource`.

## Privacy safeguards

- **Fails closed.** Without the Prompt API, the Web SDK sends `ONLY_ON_DEVICE` requests to the cloud. Kiakia checks `LanguageModel.availability()` itself and verifies `inferenceSource`, so the private step falls back to on-device rules, never to the cloud ([`onDevice.ts`](src/ai/onDevice.ts)).
- **Leak guard.** Every cloud request is checked for hidden values and blocked if one slipped through ([`vault.ts`](src/privacy/vault.ts)).
- **Measured, not claimed.** A network monitor records every request, and the privacy receipt shows what was sent ([`netmon.ts`](src/netmon.ts)).
- **Nothing stored.** There are no accounts, database or analytics. The placeholder map exists only in the open tab.

## Features

- Photo or PDF import, read on the device.
- Scam check for Nigerian bank and government fraud, before anything is sent.
- Deadlines worked out on the device, with calendar reminders.
- Reply letter drafts.
- Answers read aloud.
- Data used per answer.

## Built with

Firebase AI Logic (Gemini Nano + Gemini), App Check (reCAPTCHA Enterprise, limited-use tokens), Remote Config, Firebase Hosting, React, TypeScript, Vite, Tesseract.js and pdf.js.

## Run it locally

Requires Node.js 20+ and a Firebase project with AI Logic (Gemini Developer API) and App Check enabled.

```bash
npm install
cp .env.example .env.local   # add your Firebase web config and reCAPTCHA key
npm run dev                  # http://localhost:5173
npm test
```

```bash
npm run deploy               # Hosting + Remote Config
```

**Gemini Nano (optional):** use desktop Chrome, enable `chrome://flags/#prompt-api-for-gemini-nano`, relaunch, then click **Download** in Kiakia. Without Nano, Kiakia still works: it uses on-device rules to find private details and cloud answers on redacted text.

## Limitations

- Automatic redaction can miss things, so you review the highlights before anything is sent.
- Gemini Nano is a one-time download of a few GB and can't write West African languages yet.
- Kiakia gives general information, not medical, legal or financial advice.

## License

[Apache-2.0](LICENSE). All sample documents are fictional.
