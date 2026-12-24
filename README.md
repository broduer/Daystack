# Daystack

**Dump everything. Do the next thing.**

Daystack is an everyday life autopilot. Life admin hides in receipts, screenshots, bills, fridge shelves, and your head. Dump it as text, a photo, or a voice note, and Daystack turns the mess into a calm stack for today, sorted by what is urgent, expiring, quick to finish, or worth money.

It is a mobile-first Next.js PWA that runs with zero setup. Data stays in `localStorage`, there is no account, and Demo Mode fills the app in one tap. An iOS Capacitor stub lives in [`ios/`](ios/README.md) for the move to FreeMilk Mac/iOS builds.

## Core loop

`Capture → Parse → Stack → Done → Repeat`

- **Dump** text, a receipt/bill photo, or a voice note (Web Speech API when available).
- **Check the parse** before anything saves. Edit, remove, or add cards.
- **Work the stack** sorted into Do Now, Today, and This Week, with one clear next action per card.
- **Close the loop** with Done, Snooze until tomorrow 8:00 AM, or Split into a 2-minute first step.
- **Keep cycles going**: monthly bills, yearly renewals, quarterly filters, and food expiry dates spawn the next occurrence when completed.

## Screens

| Screen | What it does |
| --- | --- |
| **Today** | Card stack with Do Now, Today, and This Week groups. Each card shows category, next action, effort, due/expiry countdown, amount, a plain reason it sits there, and Done / Snooze / Split actions. Stats for loops closed, food saved, and due this month. Overdue and tomorrow items roll into Do Now; items more than 7 days out wait under Later; snoozed cards wait under Snoozed. |
| **Dump** | Text box, image upload with preview, voice note when supported, and four tappable examples: grocery receipt, electric bill, furnace filter errand, car registration renewal. Shows a review step with editable cards before saving. |
| **Pantry** | Food inventory sorted by expiry with color states (expired, today, soon, fresh), quantity steppers, low-stock flags, Use soon list, a meal idea built from expiring food with "Another idea", and an auto shopping list with copy button. Items at quantity 0 show as Out of stock and stay on the shopping list, but drop out of in-stock counts, Use soon, and meal ideas. Add items by hand. |
| **Vault** | Bills and renewals sorted by due date with amount, countdown, repeat cycle, total due this month, overdue total, next item, and a Recently closed list with Undo. Add a bill or send one from Dump. |
| **Week** | 7-day strip defaulting to today, agenda per day with Mark done (done and still-snoozed cards stay hidden), loops closed this week, estimated food saved from waste, a persistent Sunday Reset checklist that resets each Monday, a Helpers card for calendar/files/notifications connectors, and a Backup card to export or restore a JSON copy. |
| **Demo Mode** | One click loads realistic seed data relative to the current date: milk expiring tomorrow, eggs in 3 days, chicken today, electric bill due Friday, car registration next Tuesday, furnace filter, landlord reply, water plants, and 3 completed items from earlier this week. |

## Screenshots

Captured with Playwright from the running app at 390×844 and 1440×1000.

### Mobile (390px)

| Today | Dump | Dump review |
| --- | --- | --- |
| ![Today on mobile](screenshots/mobile-today.png) | ![Dump on mobile](screenshots/mobile-dump.png) | ![Dump review on mobile](screenshots/mobile-dump-review.png) |

| Pantry | Vault | Week |
| --- | --- | --- |
| ![Pantry on mobile](screenshots/mobile-pantry.png) | ![Vault on mobile](screenshots/mobile-vault.png) | ![Week on mobile](screenshots/mobile-week.png) |

| Empty state | Add pantry item | Connector helpers |
| --- | --- | --- |
| ![Empty Today state](screenshots/mobile-today-empty.png) | ![Add pantry item dialog](screenshots/mobile-pantry-add.png) | ![Week helpers card](screenshots/mobile-week-helpers.png) |

| Week backup card |
| --- |
| ![Week backup card on mobile](screenshots/mobile-week-backup.png) |

### Desktop

| Today | Dump |
| --- | --- |
| ![Today on desktop](screenshots/desktop-today.png) | ![Dump on desktop](screenshots/desktop-dump.png) |

| Pantry | Vault | Week |
| --- | --- | --- |
| ![Pantry on desktop](screenshots/desktop-pantry.png) | ![Vault on desktop](screenshots/desktop-vault.png) | ![Week on desktop](screenshots/desktop-week.png) |

## Quick start

Requirements:

- **Node 24 or newer** (the Capacitor 9 CLI requires Node 24; Next.js itself needs 20.9+).
- npm 10+.

```bash
npm install
npm run dev
```

Open [http://localhost:3000](http://localhost:3000). No environment variables are required: tap **Load Demo Mode**, or start dumping. To enable real AI parsing, copy `.env.example` to `.env.local` and add a key (see [Parsing](#parsing-path-a--path-b)).

### Scripts

| Command | What it does |
| --- | --- |
| `npm run dev` | Start the Next.js dev server at `http://localhost:3000`. |
| `npm run build` | Production build, including the dynamic `/api/parse` route. |
| `npm start` | Serve the production build. The service worker registers only in production. |
| `npm run typecheck` | `tsc --noEmit`. |
| `npm run test` | Run the Vitest suites. |
| `npm run check` | Typecheck and tests together. |
| `npm run smoke:ai` | Run the live AI parser smoke test against a running server with an AI key. Use `-- --require-ai` in CI. See [Live AI parser smoke test](#live-ai-parser-smoke-test). |
| `npm run build:mobile` | Static export into `out/` for Capacitor. Temporarily moves `app/api` and its test aside, then restores them. Sets `NEXT_PUBLIC_STATIC_BUILD=1`. |
| `npm run ios:sync` | `build:mobile` then `cap sync ios` (rebuilds web assets and copies them into `ios/App/App/public`). |
| `npm run ios:open` | Open the Xcode project (`ios/App/App.xcodeproj`). macOS only. |
| `node scripts/generate-assets.mjs` | Regenerate PWA icons, favicon, demo receipt, and iOS app icon + splash images. |

## Tech stack

- **Next.js 16.5** App Router, **React 19.3**, **TypeScript 5.9**
- **Tailwind CSS v4** with CSS theme tokens in `app/globals.css` (near-black canvas, lime `#c9f26b` accent, warm cream ink, semantic danger/warn/mint tones)
- shadcn-style primitives in `components/ui/` built on Radix-free native `<dialog>`, CVA, `clsx`, and `tailwind-merge`
- **Lucide** icons
- **Zod 4** for request, parser, storage, and connector validation
- Locally bundled **Manrope** and **Fraunces** variable fonts via Fontsource, so offline builds keep their typography
- `localStorage` persistence under the key `daystack:v1`
- **Vitest 3** for unit tests
- **Capacitor 9.2** (`@capacitor/core`, `@capacitor/ios`, `@capacitor/cli`) with Swift Package Manager for the iOS stub
- `sharp` + `opentype.js` asset generator for icons and the sample receipt PNG

## Parsing: Path A + Path B

The parser lives in `lib/parser.ts`, with the server AI helper in `lib/ai-parse.ts` and the API route in `app/api/parse/route.ts`.

**Path A — server AI parser (optional).** `POST /api/parse` validates the request with Zod (text up to 8,000 characters, image data URL up to 9M characters, only PNG/JPEG/WebP/GIF/HEIC data URLs). When `AI_API_KEY` or `OPENAI_API_KEY` is set, it calls an OpenAI-compatible `/chat/completions` endpoint with a strict `json_schema` response format, including the user's local date, time, and UTC offset so "tomorrow" and "Friday" resolve correctly. If the provider rejects `json_schema` with 400/422, it retries once with `json_object`. The response is parsed, fenced JSON is accepted, items are normalized and Zod-validated, and the result is capped at 12 cards. AI requests are limited to 20 per client IP per minute (an in-memory, best-effort guard that returns 429 with `Retry-After`); put the route behind your own auth or a shared gateway before exposing it publicly at scale.

**Path B — built-in parser (always available).** With no key, no network, a bad response, a timeout (25 s), or a static mobile build, Daystack falls back to the deterministic local parser. It detects money amounts, weekday and relative dates (`today`, `tomorrow`, `Friday`, `next Tuesday`, `next week`, `next month`, `in 3 days`, and ordinals like `on the 1st`), expiry phrases, location hints (`at Home Depot`, `at CVS`), repeat cycles, and categories by keyword. Weekday matching uses word boundaries, so words like "monthly", "sunflower", and "fried" are never mistaken for dates. A line where every comma/and clause is a dated or priced item (for example `Eggs expire Friday, bread expires Saturday`) splits into separate cards. The UI shows a clear notice when a fallback was used. If the server runs in another timezone, the client re-runs mock results against the device clock so local calendar days stay correct.

The demo never fails because a key is missing. Text dumps work fully offline. **Photo dumps without an AI key** return a sample grocery receipt result, clearly labeled with a notice; connect an AI key (or hosted parser) to read the actual photo.

If the client clock is more than 36 hours from the server clock, the server ignores the client timestamp and uses its own clock, to avoid trusting arbitrary dates.

### Environment variables

| Variable | Scope | Default | Purpose |
| --- | --- | --- | --- |
| `AI_API_KEY` | server | unset | Enables Path A. Takes precedence over `OPENAI_API_KEY`. |
| `OPENAI_API_KEY` | server | unset | Alternate key name. |
| `AI_BASE_URL` | server | `https://api.openai.com/v1` | Base URL for any OpenAI-compatible chat completions API. |
| `AI_MODEL` | server | `gpt-4o-mini` | Model name sent to the provider. |
| `PARSE_ALLOWED_ORIGINS` | server | unset | Comma-separated origins allowed by CORS on `/api/parse`. Use `capacitor://localhost` for the iOS wrapper. |
| `NEXT_PUBLIC_PARSE_API_URL` | client, build time | unset | Base URL of a hosted Daystack deployment for static/mobile builds. The client calls `<base>/api/parse`. |
| `NEXT_PUBLIC_STATIC_BUILD` | client, build time | unset | Set to `1` by `build:mobile`; forces offline built-in parsing. |
| `STATIC_EXPORT` | build | unset | Set to `1` by `build:mobile`; turns on Next.js static export. |
| `DAYSTACK_SMOKE_URL` | smoke script | `http://localhost:3000` | Server base URL for `npm run smoke:ai`. Takes precedence over `NEXT_PUBLIC_PARSE_API_URL`. |
| `NEXT_ALLOWED_DEV_ORIGINS` | dev server | unset | Extra comma-separated origins allowed to load the Next dev server. |

`.env.example` lists these with blank values. Keys are only read on the server and are never sent to the browser.

### Hosting static/mobile builds with a hosted parser

1. Deploy the normal Next.js app with `AI_API_KEY` and `PARSE_ALLOWED_ORIGINS=capacitor://localhost` (plus your web origin if different).
2. Build the mobile bundle with `NEXT_PUBLIC_PARSE_API_URL=https://your-daystack-host` before running `npm run ios:sync`.

### Live AI parser smoke test

`npm run smoke:ai` checks the optional live AI path end to end against a running Daystack server. The AI key stays on the server in `AI_API_KEY` or `OPENAI_API_KEY`; the script never sends or uses it. It loads only `DAYSTACK_SMOKE_URL` and `NEXT_PUBLIC_PARSE_API_URL` from `.env.local` and `.env`.

```bash
# 1. Add AI_API_KEY (and optionally AI_BASE_URL / AI_MODEL) to .env.local, then start the app.
npm run dev

# 2. In a second terminal, run the smoke test.
npm run smoke:ai
```

What it checks:

- **Text:** sends a sample note ("Electric bill $142 due Friday, milk expires tomorrow, and buy furnace filter at Home Depot") to `POST /api/parse` and requires `engine: "ai"`, schema-valid cards, a bill card with amount `$142`, and a `Food` milk card with an expiry date.
- **Photo:** sends `public/demo-receipt.png` as an image-only request and requires `engine: "ai"`, schema-valid cards, at least 3 `Food` cards with expiry dates, and at least 2 of the receipt items (milk, eggs, chicken, spinach). Use `--text-only` for text-only models or to skip the extra request.

If the target server has no AI key, the script prints `SKIP`, makes no provider call, and exits 0. Add `--require-ai` to make that a failure (exit 1) for CI. A fallback to the built-in parser, malformed cards, missing sample facts, an HTTP error, a timeout, or an unreachable server prints `FAIL` and exits 1. Bad flags exit 2.

| Option | What it does |
| --- | --- |
| `--url <base>` | Target another server. Default: `DAYSTACK_SMOKE_URL`, then `NEXT_PUBLIC_PARSE_API_URL`, then `http://localhost:3000`. A full `/api/parse` URL also works. |
| `--text-only` | Skip the receipt photo request. |
| `--require-ai` | Exit 1 instead of skipping when the server has no AI key. |
| `--timeout <ms>` | Per-request timeout from 1000 to 300000 ms (default 45000). |
| `-h`, `--help` | Show usage and exit codes. |

```bash
npm run smoke:ai -- --require-ai
DAYSTACK_SMOKE_URL=https://your-daystack-host npm run smoke:ai
npm run smoke:ai -- --url https://your-daystack-host --text-only
```

Exit codes: `0` passed or skipped (no key), `1` failed, `2` bad command-line options. `tests/smoke-ai.test.ts` mocks `/api/parse` responses to cover pass, skip, `--require-ai`, fallback, bad cards, wrong amounts or expiry, missing facts, photo mismatches and fallback, empty or non-JSON responses, timeouts, HTTP and network errors, env-file loading, and CLI exit codes.

To check the full live path without a real provider key, start any local OpenAI-compatible stub that returns valid chat-completions JSON, run the app with `AI_API_KEY=test-key` and `AI_BASE_URL=http://127.0.0.1:<port>/v1`, then run `npm run smoke:ai`. A real provider still needs one run with a real key.

## Local data and privacy

- All cards and checklist state live in `localStorage` key `daystack:v1` on this device. There are no accounts, cookies, analytics, or telemetry.
- **Backup and restore:** **Export backup** (in the Week Backup card and the desktop sidebar) downloads `daystack-backup-YYYY-MM-DD.json`, a readable copy of your cards and current checklist. **Restore** checks the file with the same Zod schema as storage, rejects files larger than 5 MB, duplicate card IDs, or an invalid shape, and asks for confirmation before replacing local data. Backups stay on your device unless you move the file.
- Clearing browser/site data wipes the stack. Export a backup first, or use **Clear** in the desktop sidebar for an explicit reset.
- Loading Demo Mode opens a confirmation dialog first when data already exists, because it replaces current cards.
- Multiple tabs sync through the `storage` event.
- Snoozed cards wake automatically on the next load, focus, or 30-second poll.

## Connectors (Convio MCP adapter)

`lib/connectors.ts` defines the connector layer for Calendar, Files, and Notifications behind one `ConnectorAdapter` interface.

- **Default today:** `LocalMockConnector` answers with deterministic, useful notes built from your stack (items landing this week, receipt photos parsed on-device, items needing attention in the next three days). It never calls the network and never blocks.
- **Convio MCP:** `ConvioMcpConnector` wraps a `ConvioMcpBridge` (`{ isConnected(), call(tool, args) }`). A native host or FreeMilk integration can inject one at runtime with `window.daystackConnectors`. It calls `daystack.context` for suggestions and `daystack.notify` for fire-and-forget events (`item.created`, `item.completed`, `item.snoozed`).
- **Never blocks:** connector calls time out after 1.2 s, validate responses with Zod, and fall back to local mocks on any error or malformed payload. `notifyConnectorEvent` is never awaited and swallows failures.
- **Where to see it:** the Week screen has a **Helpers** card showing Local mode vs Convio MCP, with per-connector notes. A bridge is not connected in this build, so Local mode is what you see.

## PWA and desktop install

- `public/manifest.json` (linked as `/manifest.json`) sets `display: standalone`, dark theme/background colors, four app shortcuts, and 192/512/maskable icons.
- `public/sw.js` registers in production builds only. On install it precaches every screen shell (`/`, `/dump`, `/pantry`, `/vault`, `/week`, with and without trailing slashes) as clean non-redirected responses, and follows the static JS, CSS, and font links those shells need into the same cache. Navigations use network-first with a cached-shell fallback; static assets are cache-first; `/api/*` is never cached. In a production static build, the worker activated and all five routes opened offline with hydrated content, including `/pantry` without a trailing slash.
- `public/icons/` holds generated PNGs, an SVG mark, and the Apple touch icon. `app/layout.tsx` sets theme color, viewport fit, and iOS web app metadata.
- **Install:** use the download icon in the top bar (or **Install app** in the desktop sidebar). Chrome/Edge get the native install prompt when available; iOS Safari and Mac Safari get step-by-step "Add to Home Screen" / "Add to Dock" instructions.
- **Desktop:** Daystack installs as a standalone PWA window. There is no separate Electron wrapper.

## iOS stub (FreeMilk handoff)

The `ios/` folder contains a Capacitor 9 iOS project generated from the static export:

- `ios/App/App.xcodeproj` — bundle id `com.daystack.app`, display name **Daystack**, SwiftUI lifecycle shell, SPM package for Capacitor (no CocoaPods).
- `ios/App/App/Info.plist` — portrait + landscape, dark UI, microphone, speech recognition, and photo library usage strings, and `ITSAppUsesNonExemptEncryption = false`.
- `ios/App/App/Assets.xcassets` — 1024×1024 opaque Daystack app icon and dark branded 2732×2732 splash images, generated by `scripts/generate-assets.mjs`.
- `ios/README.md` — step-by-step Xcode setup, FreeMilk handoff notes, hosted parser config, and limits.

```bash
npm run ios:sync    # static export + cap sync ios
npm run ios:open    # opens Xcode on macOS
```

The static mobile bundle has no Next.js server. Text parsing runs offline with the built-in parser; photo parsing uses the mock sample unless `NEXT_PUBLIC_PARSE_API_URL` points to a deployed `/api/parse` and that server allows `capacitor://localhost` via `PARSE_ALLOWED_ORIGINS`.

**Not yet compiled:** this project was built on Linux with no Xcode, simulator, or signing identity. The iOS stub was generated and synced, but it has not been built or run on a device.

## Demo Mode and 90-second demo script

1. Open Daystack and tap **Load Demo Mode**. Today already shows milk expiring tomorrow, chicken expiring today, an electric bill due Friday, a furnace filter errand, and stats for loops closed, food saved, and due this month.
2. Open **Dump** and tap the **Grocery receipt** example. A sample receipt photo and text appear; the preview returns four Food cards (milk, eggs, chicken breast, spinach) with expiry dates. Edit a title or price, remove one card, and save. Those cards land in Pantry and Today re-sorts.
3. Back in **Dump**, type `Car registration $89 renews next Tuesday` (or tap the example) and save. Vault updates its monthly total and Today re-sorts by urgency.
4. On **Today**, tap **Split** on a larger card. A 2-minute "Start:" card appears at the top of Do Now and the original card drops by 2 minutes. Try **Done** (with Undo) and **Snooze** (with wake and Undo).
5. Close three loops, then open **Week**: the day strip, loops closed, money saved, Sunday Reset checklist, and Helpers card show the week at a glance.

Seed dates are generated relative to the day you load them, so demo cards always look current. Vault totals depend on whether those relative dates fall in the current calendar month.

## Tests and verification

- `npx tsc --noEmit` and `npx tsc --noEmit --noUnusedLocals --noUnusedParameters` pass.
- `npx vitest run` passes **99 tests** in 5 suites: parser patterns, examples, word-boundary and compound-line regressions, stack scoring, dates/repeats, pantry/vault/week logic (including zero-stock and snoozed-week regressions), storage and backup validation, the API route (no-key fallback, validation, strict schema AI call, retry, failure fallback, rate limit, CORS), client timezone fallbacks, the connector adapter (local mocks, bridge timeouts, malformed payloads, injected bridge), and the live AI smoke script (arguments, pass, skip, `--require-ai`, fallback, bad cards, wrong amounts or expiry, missing facts, photo mismatch and fallback, empty or non-JSON responses, timeouts, HTTP and network errors, env-file loading, CLI exit codes).
- `npm run smoke:ai` was checked against the local dev server with no key (prints `SKIP`, exit 0; `-- --require-ai` exits 1) and against a local OpenAI-compatible stub with a test key: the text and photo checks both passed with exit 0, and with the stub stopped the script reported the server fallback and exited 1. No real external AI provider was called.
- `npm run smoke:ai -- --help` prints usage, options, and exit codes without contacting a server.
- `npx next build` passes with static routes and the dynamic `/api/parse` route.
- `npm run build:mobile` passes and writes static HTML, JS, `sw.js`, `manifest.json`, icons, and the demo receipt to `out/`, then restores `app/api` and its test.
- Production PWA check: the static build was served locally and opened in Chromium. Service worker `daystack-shell-v3` activated, controlled the page, and cached 43 assets (all screen shells, 16 JS chunks, CSS, fonts, icons, manifest). With the network switched off, `/dump/`, `/pantry/`, `/vault/`, `/week/`, `/`, and `/pantry` each loaded the right screen with hydrated content, and the Week Backup card was visible offline.
- Browser checks with Playwright covered: Demo Mode one-click and confirm reload, Dump examples, typed text with keyboard shortcut, image upload preview/parse/edit/remove/save, Pantry quantity/low-stock/used/undo/add item/copy list/meal idea, Vault add/paid/next occurrence/Undo/total, Week default-today/day selection/agenda done/checklist persistence, Today Done/Snooze/Split/Undo and reload persistence, connector Helpers in local and injected-bridge modes, backup export download, restore confirm/cancel/invalid-file handling, shared Undo toasts on Today, Vault, Pantry, and Week, and no horizontal overflow at 390, 768, 1024, 1280, and 1440 px.

## Remaining issues and honest limits

- **iOS build is unverified:** the stub is generated and synced but cannot be compiled or tested without macOS/Xcode. Web Speech API support in `WKWebView` varies by iOS version; the UI disables voice when unsupported.
- **Photo parsing needs an AI key:** without one, photo-only dumps return the sample receipt result with a visible notice. The built-in parser reads text, not pixels.
- **Live AI provider call is unverified:** Path A is tested with mocked provider responses and with `npm run smoke:ai` against a local OpenAI-compatible stub, not a real external provider. Run `npm run smoke:ai -- --require-ai` once with a real key to check provider-specific schema handling, latency, and real model output.
- **AI rate limiting is best-effort:** the 20/min per-IP limit lives in server memory, resets on cold starts, and is not shared across instances; client-supplied proxy headers can also be spoofed unless your host overwrites them. Use an authenticated or shared gateway for a public deployment.
- **Convio MCP is adapter-ready, not connected:** local mocks run by default; no real calendar, file, or push-notification sync happens yet.
- **Local-only storage:** no accounts, cloud sync, or automatic multi-device sync. Use Export backup and Restore to move data by hand. Clearing site/app data removes the stack. Native iOS storage is separate from the browser copy.
- **Simple time rules:** due dates default to 11:59:59 PM local time, snooze always wakes tomorrow at 8:00 AM local, the week and Sunday Reset start on Monday, and the app assumes one device timezone. Sunday Reset is a manual checklist; it is not auto-completed.
- **PWA install is browser-dependent:** service worker activation and offline deep-link navigation of all five screens were verified on a production static build. The native install prompt and a real home-screen launch were not exercised here; the instructions modal covers unsupported install prompts. Next.js client-side data requests are not cached, so switching pages while offline can need a reload on some hosts.
- **AI output is best-effort:** strict schema and Zod validation reject bad shapes, but dates and item splits from a real model should still be glanced at in the review step (which is why the review step exists).

## Project structure

```
app/                 Next.js App Router pages (/, /dump, /pantry, /vault, /week) + api/parse route
components/          Screen views, cards, app shell, providers, ui primitives, connector helpers
lib/                 Parser, AI parse, connectors, dates, repeats, stack, pantry, vault, week, seed, storage
public/              Manifest, service worker, icons, demo receipt image/SVG, favicon
ios/                 Capacitor 9 Xcode stub + handoff README
scripts/             Asset generator, static mobile export script, live AI smoke test
tests/               Vitest suites (parser, logic, API/storage, connectors, smoke script)
screenshots/         Mobile and desktop screenshots used in this README
```

Reference briefs are kept in the repo: `MASTER_PROMPT.md`, `PHASE_TWO_PROMPT.md`, `PHASE_THREE_PROMPT.md`.

## Submission blurb

**Project of the Month — theme: EVERYDAY**

> Daystack is an everyday life autopilot. Life admin hides in receipts, screenshots, bills, and your head. Dump it as text, a photo, or a voice note, and Daystack turns the mess into a sorted stack for today: Do Now, Today, and This Week. Every card gives one clear next action, effort, countdown, and the reason it sits there. Pantry tracks expiry, suggests a meal, and writes your shopping list. Vault counts down bills and renewals. Week shows loops closed and money saved from food not wasted. Split any big task into a 2-minute start. No signup, works offline, installs on desktop and home screen. Dump everything. Do the next thing.

## Credits

- Daystack design and code: built for this project.
- Fonts: Manrope and Fraunces via Fontsource, SIL Open Font License 1.1; JetBrains Mono for the sample receipt, SIL Open Font License (see `scripts/fonts/OFL.txt`).
- Icons: Lucide (ISC).
- The Daystack mark, app icons, splash images, and sample receipt are generated by `scripts/generate-assets.mjs`.
