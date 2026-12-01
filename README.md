# Tandem Notes

**On-device first, cloud when it counts.**
A notes app that runs AI on your device with Gemini Nano when it can, and falls back to the cloud only when it needs to. Built with Firebase AI Logic Hybrid Inference for #BuildHybridAI.

- **Website:** https://hybridai-bfc6d.web.app
- **App:** https://hybridai-bfc6d.web.app/app/ (one click from the website)
- **AI self-test:** https://hybridai-bfc6d.web.app/app/?selftest (core) and `/app/?selftest=student` (student mode)
- **Demo video (3 min):** https://youtu.be/fhS98y6nHLM
- **License:** Apache-2.0

> Open the live app in desktop **Chrome** (see "Enable Gemini Nano" below). Without Gemini Nano the app still works, using the cloud path.

**Live URLs.** `/` is always the website, even after you have used the app. **Try the app** opens `/app/` with a short page transition (instant with reduced motion; Back returns to the website). The first visit lands on the **Lecture 7** note with **Summarize** highlighted and a one-time tip; after that the app reopens the note you had open last. The installed app starts at `/app/`.

---

## The problem

Note apps with AI send your private notes to a server, and they stop working when you are offline. On-device models are private, free and work offline, but they are not on every device. Tandem Notes uses both.

## What it does

| Feature | What it does |
|---|---|
| **Summarize** | 3 to 5 bullet TL;DR of a note |
| **Action items** | Extracts to-dos as a checklist |
| **Title & tags** | Auto-titles a note and suggests 3 to 5 tags |
| **Rewrite** | Polishes a note in a chosen tone |
| **Ask** | Ask a question about the open note |
| **Compare on-device vs cloud** | Runs the same task on both paths and shows timings |
| **Insights** | Shows where each request ran, why, how long it took, and how much text never left the device |
| **Device-only notes** | Private notes that never sync to Firestore. AI on them always runs on Gemini Nano |
| **Privacy Shield** | Redacts personal data on-device before any text goes to the cloud: emails, phone numbers, street addresses, card and ID numbers by pattern rules (always on), plus names and organisations when Gemini Nano is available |
| **Routing modes** | Auto, Local or Cloud, chosen by the user |
| **Privacy receipt** | After every answer: where it ran, characters sent, each redaction (placeholder ← original kept on device) and the exact text that left |
| **Savings counter** | Cloud calls avoided and characters kept on-device, from Insights metadata only |
| **Routing playground** | Try a different on-device budget or turn the Privacy Shield off for this browser only. Remote Config is never changed |
| **Study mode** | Flashcards and a 3-question quiz from the open note, on the same routing policy |
| **Installable, works offline** | Install as an app. The website and the app shell load in airplane mode |
| **Offline guide** | Click the connection pill (or **?** → Offline guide): live connection and Gemini Nano status, a safe offline simulation, real airplane-mode steps for Windows, Mac and phones, and exactly what works offline and what doesn't |
| **Command palette** | **Ctrl+K** / **⌘K**: run any AI task, switch routing mode, compare, open Insights or the Offline guide, toggle the offline demo, new note, reset demo |
| **Route Race** | Compare shows both paths as a live race with timers, then the winner and the margin ("On-device won by 7.7 s") |
| **Privacy badges** | Zero uploads (5 answers in a row with nothing sent), Offline hero, and a 7-day private streak. Stored in this browser only, never synced |
| **Read aloud** | Reads any answer aloud with an on-device voice only (online voices would upload the text), in the answer's language |
| **Reset demo** | Restores the sample notes, ends the offline simulation, clears playground overrides and replays the first-visit tip. Your own notes are kept |

Every answer shows a badge (**On-device** or **Cloud**), the latency, and what, if anything, left the device.

## Student mode: a study tool you can trust

Open a note, then switch the AI pane from **Summarize & more** to **Study**. Every study feature goes through the same router, fallback chain and Privacy Shield as Summarize, so device-only notes stay on-device, personal data is redacted before any cloud call, and each AI result has its **On-device / Cloud** badge and privacy receipt.

| Tab | What it does |
|---|---|
| **Study sheet** | **Quick** (3-5 points), **Study sheet** (TL;DR, key concepts, definitions, formulas and rules, worked examples, step-by-step processes, comparisons, likely exam points, open questions) or **Explain simply**. Collapsible sections. A **Verify** toggle shows, under every point, the sentence of your note it came from (click it to select that sentence in the editor). |
| **Quiz** | 5, 10 or 15 questions, easy / medium / hard, mixing multiple choice (4 options, exactly one correct), true/false and short answer, recall and "apply it". Keys **1-4** and **Enter**. A wrong answer opens **Why not?**: the correct answer, why it is right in your note's words, why your choice is wrong (the likely misconception), the source sentence, plus **Explain it differently** and **Give me an example** (generated on demand, cached in this browser). Short answers are marked with partial credit ("you covered X but missed Y"). Results: score, time, accuracy per topic, the questions you missed and **Retry only my mistakes**; missed questions come back later in the session in new wording. Your **weak spots** (topics under 70%) are listed with **Study these** for a targeted quiz. |
| **Diagrams** | Mind map, pie/donut chart, flowchart, timeline, compare table and concept map, drawn as SVG in your browser from small validated JSON. **No image-generation API**, works offline on Gemini Nano. The best type is suggested. Zoom and pan, hover or Tab for the source sentence, click or Enter to jump to it in the note, edit labels, Regenerate, download **SVG** or **PNG**, and a text outline as the accessible alternative. |
| **Flashcards** | Cards from the fact-checked study sheet, reviewed with spaced repetition (Leitner boxes: Again / Hard / Good / Easy, intervals 1, 2, 4, 8, 16 days), "due today" counts, export to **Anki** CSV. |
| **Planner** | Finds dates and to-dos in your notes, asks for the exam date and hours per day, and builds a day-by-day revision plan (every topic learned once, then spaced reviews, extra time for weak spots, a full review the day before). Export as **.ics** for Google Calendar, Outlook or Apple Calendar. No AI call. |
| **More** | **Explain this** (select text: simple, like I'm 5, or with an analogy), one-page printable **Cheat sheet** (Print / Save as PDF), searchable **Glossary** across all notes, **Pomodoro** timer with study-streak badges, and **Practice** problems with step-by-step solutions for maths, science and CS notes. |

**Your study data stays in this browser.** Scores, mistakes, weak spots, flashcards and their schedule, plans, cached sheets, diagrams and explanations are kept in localStorage only. They are never written to Firestore or Insights; Insights records the same counts-only metadata as for any other AI call.

### How accuracy is guarded

A summary you study from must be right, so the model is never trusted on its own:

1. **Fixed, validated formats.** Every student task returns JSON in a fixed schema (the same schema is the on-device `responseConstraint` and the cloud `responseJsonSchema`). The app validates it. If Gemini Nano's output fails validation, that attempt counts as failed and the existing fallback chain decides what happens next: the shielded cloud for normal notes, never for device-only notes.
2. **Faithfulness check.** Every number, name, date, formula and key term in a study sheet, quiz answer, diagram label or pie slice must appear in your note. Unicode-aware, so it works for Tamil and Hindi. If anything is unsupported, the request is retried once with stricter "only your notes" rules; whatever is still unsupported is removed and listed as **not in your notes**.
3. **Sources.** Each quiz question carries a quote that must really be in the note (otherwise it is rejected). Pie charts only use numbers from the note, each shown with its sentence. **Verify** shows the source sentence for every study-sheet point.
4. **Long notes are never cut.** Notes longer than the on-device budget are split by headings and paragraphs into sections that fit; each section is routed on its own, then the results are merged and de-duplicated ("summarized N sections"). Tests prove that the sections cover every character of the note.
5. **Small prompts for Gemini Nano.** Short instructions, a fixed output format, one tiny example, quizzes in batches of 5. The note's language is kept, technical terms and "$4,000" survive, and output is plain text.
6. **Clearly labelled exceptions.** Analogies, examples and practice problems are new by design: analogies are labelled as comparisons, and practice problems must quote the method they use from your note, with simple arithmetic re-checked on the device.

**Known limits.** Gemini Nano has a small context and is weaker than the cloud model: it sometimes returns fewer study-sheet sections, needs the stricter retry more often, writes simpler distractors, and can miss a pie or compare-table structure in messy notes (you then get a friendly "try another type"). Diagrams of a very long note cover its first part unless you select a passage. The faithfulness check works on facts (numbers, names, formulas, terms), not meaning: a paraphrase that changes a claim without changing any fact can slip through, which is what **Verify** is for. Practice-problem reasoning is only partly checked (the method source and simple arithmetic).

## Screenshots

| | |
|---|---|
| ![Website hero: ON-DEVICE FIRST. CLOUD WHEN IT COUNTS.](docs/screenshots/website-hero.png) | ![Benchmark race: on-device 14.1 s vs cloud 21.8 s](docs/screenshots/website-benchmark.png) |
| **Website.** The tilted sticker reads this browser's real Gemini Nano availability. | **Benchmark.** Bars race at the same speed; measured medians, n=7. Cloud time includes the Privacy Shield pass. |
| ![How it works: stacking cards](docs/screenshots/website-how.png) | ![Works offline section](docs/screenshots/website-offline.png) |
| **How it works.** Three cards stack as you scroll. | **Works offline.** Simulation vs real airplane mode, requirements, and a live check of this browser. |
| ![App landing on Lecture 7 with the Summarize tip](docs/screenshots/app-landing.png) | ![Offline guide](docs/screenshots/app-offline-guide.png) |
| **First visit.** Lands on Lecture 7 with Summarize highlighted and the route panel showing where it will run. | **Offline guide.** Opens from the connection pill. |
| ![Command palette](docs/screenshots/app-palette.png) | ![Privacy badges in Insights](docs/screenshots/app-badges.png) |
| **Command palette.** Ctrl+K / ⌘K. | **Privacy badges.** Stored in this browser only. |
| ![Cloud answer with privacy receipt](docs/screenshots/app-receipt.png) | ![Study mode flashcards and quiz](docs/screenshots/app-study.png) |
| **Privacy receipt.** Exactly what left the device, with redactions highlighted. | **Study mode.** Flip cards and a quick quiz from the open note. |
| ![Routing playground](docs/screenshots/app-playground.png) | ![Insights with savings counter and routing log](docs/screenshots/app-insights.png) |
| **Routing playground.** Lower the budget and the same note routes to the cloud. | **Insights.** Savings, on-device share, latency and the routing log. |

<img src="docs/screenshots/website-mobile.png" alt="Website on a phone" width="260" />

**Student mode**

| | |
|---|---|
| ![Study sheet with Verify showing the source sentence of every point](docs/screenshots/study-sheet.png) | ![Quiz: "Why not?" panel after a wrong answer](docs/screenshots/study-quiz-why.png) |
| **Study sheet + Verify.** Each point shows the sentence of the note it came from. | **Why not?** Correct answer, why, why your choice is wrong, and the source. |
| ![Pie chart drawn from numbers in the note](docs/screenshots/study-diagram-pie.png) | ![Quiz results by topic with Retry only my mistakes](docs/screenshots/study-quiz-results.png) |
| **Diagrams.** A pie chart only from numbers in the note, each with its quote. | **Results.** Accuracy per topic, missed questions, retry only the mistakes. |
| ![Flashcards with spaced repetition](docs/screenshots/study-flashcards.png) | ![Revision planner with .ics export](docs/screenshots/study-planner.png) |
| **Flashcards.** Spaced repetition and Anki export. | **Planner.** Day-by-day plan to the exam, as an .ics file. |


## How hybrid routing works

```mermaid
flowchart TD
    A[User action: Summarize, Ask, ...] --> B{Note is device-only?}
    B -- Yes --> L[On-device Gemini Nano<br/>ONLY_ON_DEVICE]
    B -- No --> C{Mode}
    C -- Local --> L
    C -- Cloud --> S[Privacy Shield on-device<br/>redacts sensitive text]
    C -- Auto --> D{Offline, or text within<br/>on-device budget?}
    D -- Yes and Nano ready --> L
    D -- No --> S
    S --> CL[Cloud Gemini<br/>gemini-3.5-flash-lite]
    L --> R[Answer + On-device badge + latency]
    CL --> R2[Answer + Cloud badge + latency]
    R --> I[Insights: metadata only to Firestore]
    R2 --> I
```

**Routing policy**

1. Device-only notes always run on-device and can never be sent to the cloud.
2. Offline requests run on-device.
3. Short notes (within the on-device budget of [12,000] characters, set in Remote Config) run on-device.
4. Long or complex requests go to the cloud, after the Privacy Shield redacts sensitive details.
5. If Gemini Nano is unavailable or fails, the request falls back to the cloud (unless the note is device-only).

Edge states handled: model not downloaded, downloading (with progress), unavailable, network failure, and mid-request fallback.

## How Firebase AI Logic is used

- **Hybrid Inference SDK** (`firebase/ai`) runs prompts on-device when Gemini Nano is available and in the cloud otherwise. Modes used: `InferenceMode.PREFER_ON_DEVICE` (Auto, letting the SDK fall back when Nano is not ready), `InferenceMode.ONLY_ON_DEVICE` (Local mode, offline, device-only notes, and the Nano leg of the fallback chain) and `InferenceMode.ONLY_IN_CLOUD` (Cloud mode, long documents, and the redacted cloud leg).
- **Where it is imported and called:**
  - Import and initialization: [src/firebase.ts:27](src/firebase.ts#L27) and [src/firebase.ts:146](src/firebase.ts#L146) (`getAI` with `GoogleAIBackend` and limited-use App Check tokens). App Check: [src/firebase.ts:119](src/firebase.ts#L119)
  - Model creation: [src/ai/engine.ts:102](src/ai/engine.ts#L102) (`getGenerativeModel` with `mode`, `onDeviceParams`, `inCloudParams`), parameters at [src/ai/engine.ts:111](src/ai/engine.ts#L111)
  - Calls: [src/ai/engine.ts:261](src/ai/engine.ts#L261) (`generateContent`, structured JSON) and [src/ai/engine.ts:270](src/ai/engine.ts#L270) (`generateContentStream`), reading `inferenceSource` for the badge
  - Gemini Nano download: [src/ai/device.ts:50](src/ai/device.ts#L50) (`initializeDeviceModel`)
  - Routing policy: [src/ai/router.ts:42](src/ai/router.ts#L42). Fallback chain: [src/ai/fallback.ts:49](src/ai/fallback.ts#L49)
- **Cloud-only style rule:** a `systemInstruction` in `inCloudParams` ([src/ai/engine.ts:118](src/ai/engine.ts#L118)) asks for plain text with no LaTeX. The Chrome adapter never passes `systemInstruction` to Gemini Nano, so on-device prompts are unchanged.
- **Cloud model:** `gemini-3.5-flash-lite` through the Gemini Developer API.

## Other Firebase products

| Product | Purpose |
|---|---|
| **App Check** | Protects AI Logic and Firestore from abuse. Debug tokens for local development |
| **Remote Config** | Controls the on-device character budget, Privacy Shield on/off, cloud model and prompts, without redeploying |
| **Authentication** | Anonymous sign-in on first visit, upgradeable to Google, so notes and settings follow the user |
| **Firestore** | Syncs notes and stores Insights as metadata only (never note text). Device-only notes are never written. Security rules are in `firestore.rules` |
| **Hosting** | Serves the website (/) and the installable app (/app/) from one deployment |

## Performance: on-device vs cloud

| Path | Runs | Median | Range | Mean |
|---|---|---|---|---|
| On-device (Gemini Nano) | 7 | **14.1 s** | 12.4 to 15.1 s | 13.9 s |
| Cloud (gemini-3.5-flash-lite) | 7 | **21.8 s** | 16.8 to 24.4 s | 21.7 s |

On-device was about 1.5x faster at the median and more consistent.

Measured on an HP OmniBook 7 14 (Intel Core Ultra 5 225H, 16 GB LPDDR5 RAM, integrated Intel Arc 130T GPU, no dedicated GPU), Windows, Chrome 158, same note, online, n=7 paired runs. The cloud path includes the on-device Privacy Shield pass that redacts sensitive details before upload, so cloud time = redaction + network + model. Results will vary by hardware and network. All results come from a thin-and-light laptop with integrated graphics, so on-device Gemini Nano does not need a high-end GPU.

## Privacy results

- 9 requests ran fully on-device, so 8,757 characters never left the device.
- The Privacy Shield redacted 6 items before cloud calls.
- Device-only notes are never synced to Firestore.
- Insights store only metadata (task, path, latency, counts), never note text.

## Enable Gemini Nano in Chrome

1. Use desktop Chrome (recent version) with about 20 GB of free disk space.
2. Go to `chrome://flags` and set these to **Enabled**: `#prompt-api` and `#prompt-api-multimodal-input`. If the model won't download, also set **Enables optimization guide on device model** to **Enabled BypassPerfRequirement**.
3. Relaunch Chrome.
4. Open the app and click **Get Gemini Nano**. Wait for the download. The header pill changes to **Gemini Nano ready**.
5. You can check the model status at `chrome://on-device-internals`.

## Run it locally

```bash
git clone https://github.com/shravyasaravanane/HybridAI.git
cd hybridAI
npm install
cp .env.example .env     # then fill in your Firebase values
npm run dev
```

Open `http://localhost:5173` in Chrome.

### Environment variables

Copy `.env.example` to `.env` and fill in your values from `firebase apps:sdkconfig WEB`:

```
VITE_FIREBASE_API_KEY=
VITE_FIREBASE_AUTH_DOMAIN=
VITE_FIREBASE_PROJECT_ID=
VITE_FIREBASE_STORAGE_BUCKET=
VITE_FIREBASE_MESSAGING_SENDER_ID=
VITE_FIREBASE_APP_ID=
VITE_FIREBASE_MEASUREMENT_ID=
VITE_APPCHECK_DEBUG_TOKEN=
```

### Firebase setup

1. Create a Firebase project and register a web app.
2. Enable **AI Logic** (Gemini Developer API), **Authentication**, **Firestore** and **Remote Config**.
3. Deploy the rules: `firebase deploy --only firestore:rules`.
4. In Remote Config, add the parameters listed in `[docs/remote-config.md or the section below]`.

### App Check debug token (for judges and local testing)

1. Run the app locally. The browser console prints `App Check debug token: <token>`.
2. In the Firebase console go to **App Check > Apps > your web app > Manage debug tokens** and add that token.
3. Put it in `.env` as `VITE_APPCHECK_DEBUG_TOKEN`. Never commit it.

### Remote Config parameters

| Key | Example | Purpose |
|---|---|---|
| `[on_device_char_budget]` | `12000` | Max characters to run on-device in Auto mode |
| `[privacy_shield_enabled]` | `true` | Turns the Privacy Shield on or off |
| `[cloud_model]` | `gemini-3.5-flash-lite` | Cloud model name |
| `[cloud_enabled]` | `true` | Kill-switch for the cloud path |

(Replace the keys with the ones your code really uses.)

## Tests

```bash
npm test
```

221 tests across 27 files: routing policy, fallback chain and rate-limit retries, engine fallback with stand-in models, Privacy Shield (including the street-address rule), privacy receipt, savings counter, routing playground overrides, Study mode validation and routing, prompts and output cleanup, the cloud-only style rule, and the AI self-test itself (run end to end on stand-in models, plus negative tests proving its checks catch leaks, LaTeX, loops and timeouts). Also: hosting routes (`/` website, `/app/` app, no Firebase code on the website), the first-visit landing note, the Offline guide copy and status logic (kept in sync with the website), command palette search, Route Race results, privacy badges and streaks, and read-aloud voice choice (on-device voices only).

Student mode (stand-in models, through the real engine and router): chunking and merge (a 3x-budget note is fully covered), the faithfulness checker (English, Tamil, Hindi; invented numbers, names and formulas are caught), JSON validation of study sheets, quizzes and diagrams, quiz scoring with partial credit and adaptive re-asking, weak spots, spaced-repetition scheduling and Anki CSV, diagram layout (no overlapping nodes, at the 25-node limit), .ics export (escaping, CRLF, byte-aware folding), glossary, Pomodoro badges, arithmetic re-checking, and that device-only notes never leave the device for any student task, while shared notes are shielded before the cloud.

### AI self-test (real models, in your browser)

Open **`/app/?selftest`** (or **Routing playground → Run AI self-test**) in Chrome. It runs 45 fixed cases on throwaway in-memory notes, one at a time with a 60 s limit each:

- **Inputs:** normal notes, a note full of personal data, a device-only note, edge cases (empty, one word, exactly at / one over / 3× the on-device budget, Tamil, Hindi, French, emoji, "$4,000", code, a prompt-injection line) and injected failures (Gemini Nano missing, Nano crashing mid-request, offline, App Check rejection, network failure).
- **Checks:** the path used (on-device / cloud / blocked) per routing mode; output format per task; no LaTeX, loops, prompt leaks or invented numbers and names; answer language; that personal data never appears in the real cloud request or in Insights; that the badge and privacy receipt tell the truth; friendly error messages; latency.
- **Results:** PASS / WARN (heuristic, read it) / FAIL / SKIP (needs Gemini Nano or the cloud). Click a row for its checks and output; **Copy report** or **Download report (JSON)**. Nothing is written to Firestore, notes or Insights.

**Student-mode tests** (button **Run 16 student-mode tests**, or open `/app/?selftest=student`): six university notes (CS scheduling, the biology cell cycle, economics with numbers, a history timeline, a maths derivation, a messy bullet-point lecture), a Tamil and a Hindi note, and a note 3x the on-device budget, on the hybrid (Auto) path and the cloud path, plus a device-only note. Each case checks the study-sheet schema and faithfulness (no unsupported numbers or names), map-reduce for the long note, quiz validity (one correct option, a source quote that is really in the note), that a "Why not?" explanation comes back for a wrong answer, that the diagram JSON is valid, the routing path and, for the device-only note, that nothing could reach the cloud. With PASS/FAIL, reasons, latency and **Copy report**.

## Deploy

```bash
npm run build
firebase deploy --only hosting
```

The build produces two pages (`/` website, `/app/` app) and a generated service worker (`/sw.js`). `firebase.json` rewrites `/app/**` to the app.

## Try it offline: simulation or real airplane mode

There are two ways, and the app's **Offline guide** (click the connection pill) walks through both.

**Offline demo (simulation).** Click the **Online** pill → **Start offline demo**. The app tab behaves as if it had no network: cloud AI and sync are blocked and the pill says **Offline demo**. Your real connection is untouched, and reloading ends it. Open **Lecture 7**, click **Summarize**: it runs on Gemini Nano with the mint **On-device** badge. End it from the guide.

**Real airplane mode.**
1. While online, open the app once (or install it) and wait for **Gemini Nano ready**. This caches the app, signs you in and lets Chrome finish downloading the model.
2. Windows: Win+A → Airplane mode (or turn Wi-Fi off). Mac: Wi-Fi icon in the menu bar → turn Wi-Fi off. Phone: airplane icon in quick settings.
3. Reload or open the installed app: it loads from the browser cache and the pill says **Offline**.
4. Click **Summarize**: it runs on Gemini Nano. Edits sync when you reconnect.

**What works offline:** on-device AI (Summarize, Action items, Title & tags, Rewrite, Ask, Study mode, and the Study tab's sheets, quizzes, diagrams, Explain this and practice problems; long notes are summarized section by section), flashcards, the planner, glossary, cheat sheet and Pomodoro, device-only notes, reading and editing notes already loaded in this browser (they sync later), the website and the app after one visit online. **What needs a connection:** cloud AI, Compare, the classic actions on notes longer than the on-device budget, Google sign-in, syncing to other devices, the first Gemini Nano download, and your very first visit.

**Requirements for on-device AI** ([Chrome's built-in AI requirements](https://developer.chrome.com/docs/ai/get-started)): Chrome on Windows 10/11, macOS 13+, Linux or Chromebook Plus; at least 22 GB free disk; a GPU with more than 4 GB VRAM, or 16 GB RAM and 4+ CPU cores; an unmetered connection for the one-time model download. Phones and tablets don't have Gemini Nano in Chrome, so they use the cloud path when online.

## Project structure

```
index.html            website (/), no Firebase SDK
app/index.html        the app (/app/)
src/firebase.ts       Firebase App, App Check, Auth, Firestore, Remote Config, AI Logic
src/main.ts           app UI
src/site/             website behaviour (live Nano sticker, nav, counters) and motion (fx.ts)
src/ai/               router, fallback chain, engine (AI Logic calls), Privacy Shield, prompts, playground
src/data/             notes, Insights ledger, savings summary, settings, auth
src/ui/               DOM helpers, onboarding, privacy receipt, Offline guide, command palette, Route Race, read aloud, page transitions
src/study/            student mode: prompts, StudyAI runner (map-reduce + faithfulness guard), chunking, checker,
                      sheet, quiz, diagrams (validation + layout), spaced repetition, planner + .ics, glossary,
                      Pomodoro, practice problems, fixtures; ui/ holds the Study tab views and the SVG renderer
src/styles/           theme.css (Lavender Aurora tokens), interactions, app, site, energy (v2 motion)
src/pwa/              service worker template (precache list generated at build)
public/               manifest, icons
tests/                Vitest (221 tests)
docs/                 screenshots, demo script, Devpost text, checklist
firestore.rules       Firestore security rules
```

## Platforms

Built for **Web (Chrome)** with Gemini Nano via Firebase AI Logic. Other browsers, including mobile, use the cloud path automatically. The routing policy, fallback chain, Privacy Shield and prompts (`src/ai/`) are plain TypeScript with no browser or Firebase dependencies, and their tests double as the spec for an Android or iOS client using the same Firestore data and Remote Config.

## What's new

Tandem Notes was built during the submission period. The latest update turned it into a website plus app:

- **Lavender Aurora redesign:** a light violet theme with frosted panels, mint for on-device and amber for cloud everywhere, Fraunces and Manrope fonts bundled for offline use, and hover, focus and reduced-motion states throughout.
- **A website in front of the app** at `/`, with a live Gemini Nano status chip, how it works, features, the measured benchmark, a privacy counter from your own Insights, and the Firebase stack. The app moved to `/app/`, one click away.
- **New features:** a privacy receipt after every answer, a savings counter, a routing playground (local overrides only), Study mode, and an installable app that loads in airplane mode.
- **Plain-text cloud answers:** a cloud-only instruction removes LaTeX like `$q$`. On-device prompts are unchanged.

Redesign v2:

- **Bolder, motion-heavy website** in the same purple with a lime accent: oversized headline with outlined words and line reveals, a live Gemini Nano sticker, parallax cards, scroll-reactive marquees (pausable), magnetic buttons, a custom cursor on desktop, tilt cards in a draggable strip, stacking How-it-works cards and a racing benchmark. Everything respects reduced motion, works by touch and keyboard, and loads no Firebase code. Lighthouse (desktop): performance 100, best practices 100, CLS 0.003.
- **Smoother first visit:** `/` is always the website; Try the app lands on Lecture 7 with Summarize highlighted and a one-time tip.
- **Offline, explained honestly:** a Works offline section and an in-app Offline guide separate the simulation from real airplane mode.
- **New features:** command palette, Route Race on Compare, privacy badges, read aloud with on-device voices, and Reset demo.

Student mode:

- **A Study tab** for university students: fact-checked study sheets with Verify, quizzes with "Why not?" explanations and AI marking, diagrams drawn in the browser, spaced-repetition flashcards with Anki export, an exam planner with calendar export, a printable cheat sheet, a glossary, a Pomodoro timer, "Explain this" and practice problems.
- **Accuracy first:** validated JSON, a faithfulness check with one stricter retry, source quotes, map-reduce for long notes, and a student-mode group in the AI self-test.

## Free to use

The app is free of charge. The cloud path uses the Gemini Developer API free tier, and the on-device path costs nothing to run.

## License

Apache-2.0. See [LICENSE](LICENSE).