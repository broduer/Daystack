# Daystack
Tagline: Dump everything. Do the next thing.

Pitch: Life admin lives in receipts, screenshots, fridge shelves, bills, and your head. Daystack is one dump box for all of it. Throw in text, a photo, or a voice note, and it turns the mess into a stacked list for today, sorted by what is urgent, expiring, cheap to finish, or nearby.

The core loop
Capture -> Parse -> Stack -> Done -> Repeat

Dump Box: "electric bill $142 due Friday", a grocery receipt photo, "buy furnace filter at Home Depot", a screenshot of a renewal
AI Parser: Extracts title, category, due date, amount, expiry, location hint, effort, and next action
Today Stack: Cards sorted into Do Now, Today, and This Week
Close the loop: Done, Snooze, or Split into a 2 minute first step
It learns cycles: Milk expires in 6 days, filter repeats in 90 days, bill repeats monthly
MVP that ships
Today: Prioritized card stack with effort time, due countdown, and one clear next action per card
Dump: Text, image upload with preview, and voice input where the browser supports it
Pantry: Food inventory with expiry countdowns, low stock flags, and an auto shopping list
Vault: Bills and renewals with amounts, due dates, and total due this month
Week: Simple 7 day view plus a Sunday Reset checklist
Demo Mode: One click loads realistic seed data so judges see value instantly, no signup needed
Do not build for v1: Real bank connections, family sharing, native mobile apps, complex calendar sync. Those kill the timeline.

Screen
What the judge sees
Today
A clean stack that reorders itself when a new item is dumped
Dump
Receipt or bill photo becomes structured cards
Pantry
Items expiring tomorrow turn red and generate a meal idea and shopping list
Vault
Every bill and renewal in one countdown list
Week
The whole week at a glance, with loops closed and food waste saved
90 second demo script
Open Demo Mode. Today Stack already shows milk expiring tomorrow, a bill due Friday, and a 2 minute errand.
Dump a grocery receipt photo. Pantry fills, expiry dates appear, shopping list updates.
Dump: "car registration $89 renews next Tuesday". Vault updates and Today re-sorts.
Tap Split on a big card. It breaks into a 2 minute first step.
Close three loops. Week view shows progress and estimated money saved from food not wasted.
That is the wow moment: messy real life in, ordered day out.

4 week plan
Week 1: Scaffold, design system, Today, Dump, Pantry, Vault, Week, seed data
Week 2: Parser, image upload, mock AI fallback, stack scoring logic
Week 3: Real AI parsing route, expiry and renewal cycles, shopping list, PWA install
Week 4: Polish, empty states, demo mode, README, submission video and screenshots
Your build flow
Idea: Daystack, locked above
Perfect prompt: Copy the master prompt below
Add Convio MCP: Attach it as the connector layer before you run the build
DeepSeek input: Paste the master prompt first, then run Phase 2 and Phase 3 as follow ups so it builds segmentally instead of choking on one giant output
