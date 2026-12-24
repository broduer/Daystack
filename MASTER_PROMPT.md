Build a complete, production quality web app called Daystack.

Tagline: Dump everything. Do the next thing.

Concept:
Daystack is an everyday life autopilot. Users dump messy life admin as text, a photo, or a voice note. The app parses it into structured items and stacks today by urgency, expiry, effort, and location hint. Categories are Food, Home, Money, Errand, People, and Other.

Stack:
Next.js with TypeScript, Tailwind CSS, shadcn style components, Lucide icons. Mobile first PWA. Local storage persistence for the MVP so it runs with zero setup. No auth required. Add a Demo Mode button that loads seed data instantly.

Connector layer:
Treat Convio MCP as the central brain for external connectors such as calendar, files, and notifications. Put it behind a clean adapter interface in lib/connectors.ts. If Convio MCP is not connected, use local mocks so the app still runs standalone. Never block the UI on a connector.

Design:
Dark, calm, premium consumer design. Near black background, soft cards, one accent color, large readable type, big tap targets. No generic purple gradients. No placeholder lorem ipsum. Every screen must look finished on mobile and desktop.

Screens:
1. Today: Card stack grouped as Do Now, Today, This Week. Each card shows title, category, next action, effort in minutes, due or expiry countdown, amount if present, and Done, Snooze, and Split actions. Split creates a 2 minute first step card.
2. Dump: Large input for text, image upload with preview, and voice input using the Web Speech API when available. Show 4 tappable examples: a grocery receipt, an electric bill, a furnace filter errand, and a car registration renewal. After submit, show the parsed result before saving.
3. Pantry: Inventory list with quantity, expiry countdown with color states, low stock flag, use soon section, simple meal idea from expiring items, and an auto generated shopping list with copy button.
4. Vault: Bills and renewals list with amount, due countdown, repeat cycle, and total due this month.
5. Week: 7 day strip, items per day, loops closed this week, estimated money saved from food not wasted, and a Sunday Reset checklist.

Data model:
Item: id, title, category, nextAction, dueAt, expiresAt, amount, effortMins, locationHint, repeatCycle, quantity, status, source, confidence, createdAt.
Status values: open, done, snoozed.
Source values: text, photo, voice, demo, manual.

Stack scoring:
Score open items by due urgency, expiry urgency, low effort bonus, and amount at risk. Sort descending. Items due or expiring within 24 hours go to Do Now. Items within 7 days go to Today or This Week by score. Show a small reason on each card, for example Expires tomorrow, Due Friday, or Only 2 minutes.

Parser:
Create lib/parser.ts with two paths.
Path A: If an AI API key is configured on the server, call it to return strict JSON matching the Item model.
Path B: Mock parser fallback that always works with no key. It must detect money amounts, dates like Friday, tomorrow, and next Tuesday, expiry phrases, location hints like at Home Depot, and categories from keywords for food, bills, home, and errands.
The demo must never break because an API key is missing.

Seed demo data:
Milk expiring tomorrow, eggs expiring in 3 days, chicken expiring today, electric bill 142 dollars due Friday, car registration 89 dollars renewing next Tuesday, buy furnace filter at Home Depot, reply to landlord about sink, water plants, and 3 completed items from earlier this week.

Rules:
Build segmentally. Phase 1 is scaffold, design, all 5 screens, seed data, and local persistence. Stop after Phase 1, list files created, and tell me how to run it. Do not write placeholder screens. Do not invent fake API keys. Keep components small and typed. Add empty states, loading states, and toast confirmations.

Acceptance criteria:
Demo Mode loads in one click. Dumping text creates a correctly categorized card. Today re-sorts after a new dump. Pantry expiry colors work. Vault totals are correct. Done and Snooze update the stack. The app is installable as a PWA and usable at 390px width with no horizontal scroll.
