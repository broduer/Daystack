# Daystack

**Dump everything. Do the next thing.**

Daystack is an everyday life autopilot. Life admin hides in receipts, screenshots, bills, fridge shelves, and your head. Dump it as text, a photo, or a voice note, and Daystack turns the mess into a calm stack for today, sorted by what is urgent, expiring, quick to finish, or worth money.

It is a mobile-first Next.js PWA that runs with zero setup. Data stays in `localStorage`, there is no account, and Demo Mode fills the app in one tap. Share a note or photo straight into Dump from the system share sheet, paste a screenshot with Ctrl/Cmd+V, focus with an "I have 15 minutes" plan that keeps its session across navigation and reloads, logs finished sessions for today and weekly stats, tracks a daily focus goal with a small week chart and focus streaks, a 7, 30, and 90 day focus heatmap with goal dots, a goal summary, and a tapped-day detail, keeps the last cleared focus history for a few seconds of Undo, edits any saved card in place with Undo, plus a quick repeat menu on repeating cards, reviews the week's overdue, due-this-week, and done cards on Week with move Undo, bulk reschedule, Tomorrow / Next Monday / In a week date shortcuts, and a last-twenty move log with clear confirmation, downloads `.ics` calendar files from every card plus a day or the week with optional reminders and timed due alarms, search every card, open or closed, with category, date, and amount filters, save named searches in a shareable URL that sync across tabs, bulk close, snooze, or export picked cards, and set an optional due time on any card. Backups include focus history and saved searches, and still restore older files. An iOS Capacitor stub lives in [`ios/`](ios/README.md) for the move to FreeMilk Mac/iOS builds.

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
| **Today** | Card stack with Do Now, Today, and This Week groups. Each card shows category, next action, effort, due/expiry countdown, amount, a plain reason it sits there, and Done / Snooze / Split / Edit actions, plus a repeat menu for pause, resume, and skip next with a paused-by and next-date line. **Edit** opens a shared edit sheet for title, next step, category, due date, due time, amount, effort, expiry date, and repeat cycle, plus pause, resume, and skip-next controls for repeating cards with an inline next-date preview, with inline validation, a plain **Card saved** message, and Undo of only the edited fields. Each active card with a due or expiry date also has **Export .ics**. A Focus plan panel lets the user pick 5, 15, 30, or 60 minutes or a custom length from 1 to 180, lists only active cards whose effort fits, and runs one card with a countdown timer, Pause, Done, and Snooze. The active session, selected length, and timer alert toggle survive navigation and reloads. Stats for loops closed, food saved, due this month, and focus minutes today. A card can hold an optional due time that shows beside its due date. Overdue and tomorrow items roll into Do Now; items more than 7 days out wait under Later; snoozed cards wait under Snoozed. |
| **Dump** | Text box, image upload with preview, voice note when supported, and four tappable examples: grocery receipt, electric bill, furnace filter errand, car registration renewal. Paste a screenshot or receipt photo with Ctrl/Cmd+V to send it straight to review. Shared notes and photos from the system share sheet land in review too, offline with no server. Shows a review step with editable cards before saving. |
| **Pantry** | Food inventory sorted by expiry with color states (expired, today, soon, fresh), quantity steppers, low-stock flags, Use soon list, a meal idea built from expiring food with "Another idea", and an auto shopping list with copy button. Every row has **Edit** and an **Export .ics** icon button for its expiry date. Items at quantity 0 show as Out of stock and stay on the shopping list, but drop out of in-stock counts, Use soon, and meal ideas. Add items by hand. |
| **Vault** | Bills and renewals sorted by due date with amount, countdown, repeat cycle, total due this month, overdue total, next item, and a Recently closed list with Undo. Every card has **Edit** and an **Export .ics** icon button for its due date. Add a bill or send one from Dump. |
| **Week** | 7-day strip defaulting to today, agenda per day with Mark done, **Edit**, and a repeat menu for pause, resume, and skip next on repeating cards (done and still-snoozed cards stay hidden), an **Export .ics** icon button on every agenda row, **Export day .ics** in the agenda header (today's file includes overdue cards rolled into the agenda), **Export week .ics** in the page header, a **Calendar reminders** card for optional alarms in exported files, a **Week review** block listing **Overdue**, **Due this week**, and **Done this week** cards with **Move to today**, **Pick new date**, and **Tomorrow** / **Next Monday** / **In a week** shortcuts on each overdue card, checkboxes plus select-all and bulk **Move selected to today** / **Pick a date for selected** actions, a 7-second **Undo** on review moves, a **Move log** of the last twenty moves with time, card, and from and to date plus a **Clear move log** button that asks first, loops closed this week, estimated food saved from waste, a **Focus this week** card with the Monday–Sunday focus total, current and longest focus streaks, a daily goal in minutes, a seven-bar focus-minutes chart, a 7, 30, and 90 day focus heatmap with goal dots, a goal summary, and a tap-to-show day detail and legend, the last ten finished sessions, and **Clear focus history** with a confirmation dialog and a few seconds of **Undo** in the toast, a persistent Sunday Reset checklist that resets each Monday, a Helpers card for calendar/files/notifications connectors, and a Backup card to export or restore a JSON copy. |
| **Search** | One search box over every active, done, and snoozed card. Status tabs with counts (All, Active, Done, Snoozed), text search across title, next step, category, place, and amount, plus category, date range, minimum amount, and maximum amount filters. Done cards use their completion date for the date range. Shows a clear empty state when nothing matches and a Clear filters button. Filters live in the URL, so a search can be shared and reloaded. A search can be saved with a name under Saved searches, and saved searches sync across tabs. Repeating results have the repeat menu, and every result has **Edit**. Select cards turns on selection mode with bulk Close, Snooze, and Export .ics. |
| **Demo Mode** | One click loads realistic seed data relative to the current date: milk expiring tomorrow, eggs in 3 days, chicken today, electric bill due Friday, car registration next Tuesday, furnace filter, landlord reply, water plants, and 3 completed items from earlier this week. |

## Capture from the share sheet and paste

- **Share target:** `public/manifest.json` registers a POST `share_target` at `/share-target` with `title`, `text`, `url`, and an `image` file field (PNG, JPEG, WebP, GIF, HEIC, HEIF). Share a note or photo from an installed PWA share sheet.
- **Offline and with no server:** `public/sw.js` intercepts `POST /share-target`, validates the shared image (type and a 6 MB limit), writes text and image payloads to Cache Storage (`daystack-share-v1`), and redirects to `/dump?shared=1`. Dump reads and clears that payload on mount, then runs the built-in parser offline when needed. Unread shares survive a worker update, and Dump shows a clear message if a shared payload is missing. Text shares from plain links (`/dump?shareText=...`, with optional `shareTitle` and `shareUrl`) also work without the service worker.
- **Server fallback:** `app/share-target/route.ts` handles online shares before the service worker controls the page. Text shares redirect to `/dump?shareTitle=...&shareText=...&shareUrl=...`. A photo share in that state shows a clear message to install the app for offline photo sharing or paste the screenshot instead; any caption or note sent with the photo still goes to review.
- **Paste:** paste an image into the Dump text box with Ctrl/Cmd+V. Clipboard image files are validated, decoded, attached, and sent straight to review. Broken images, wrong file types, empty files, and photos over 6 MB are rejected with a clear toast and nothing is attached.
- **Tests:** `tests/share.test.ts` (14 tests) covers the share payload text and query helpers, clipboard image selection, valid paste attachment, broken image cases (bad data URL, decode failure, read failure, empty, wrong type, too large), Cache Storage payload save, read, clear, and error handling, and the `/share-target` server fallback (GET redirect, text pass-through, photo plus caption, and empty share).

## Focus plan: "I have 15 minutes"

The Today screen has a Focus plan panel. Pick 5, 15, 30, or 60 minutes; the panel then lists only active cards whose estimated effort is at or under that window, in stack priority order. It shows how many cards fit and how many need more time, and it never shows cards that do not fit.

The panel also has a **Custom** number field; type any whole length from 1 to 180 minutes and the plan, Start button, and timer use that window.

Press **Start focus** to get one card at a time with a countdown timer, **Pause / Resume**, **Done**, and **Snooze**:

- **Done** closes the card with the usual Undo toast (repeats schedule the next occurrence) and moves to the next fitting card with a fresh timer.
- **Snooze** sends the card to tomorrow 8:00 AM with Undo and moves to the next fitting card.
- **Timer done:** at 00:00 the timer shows **Time is up.** with **Restart timer**, while Done and Snooze stay available. When no fitting cards remain, the panel shows **Window cleared.**
- **Survives navigation and reload:** the active session, selected length, and timer alert setting live in an app-wide provider and in `localStorage` under `daystack:focus:v1`. Moving between screens keeps the timer running, and a reload restores the same card and the real time left from the wall-clock deadline. Paused sessions come back paused, and a timer that ran out while the app was closed comes back complete. Other tabs sync through the `storage` event.
- **Timer alert:** the **Notify when time is up** switch asks for browser notification permission and remembers the choice. When it is on and permission is granted, Daystack sends one system notification (**Time's up**) when a timer ends, plus the in-app toast that always shows. If permission is blocked, dismissed, or unsupported, the switch explains why and the in-app toast still works. Each session alerts once.
- The plan uses the same active-card rules as the stack: done cards and still-snoozed cards are excluded, and snoozed cards that have woken up count again. The timer tracks a wall-clock deadline and resyncs on ticks, tab focus, and visibility changes, so throttled background tabs do not stretch it. If the focused card disappears while the timer runs, the panel moves to the next fitting card or ends the session when none remain.
- **Focus history:** when a focus session ends (the timer reaches zero, or Done, Snooze, or End focus stops it early), Daystack logs the session against its card in `daystack:focus-log:v1`. A timer that runs out credits its full length and real deadline, including when it ran out while the app was closed; an early exit credits elapsed minutes, rounded to at least one (a zero-second start is not logged). Each session is logged once with its first finish time, even across reloads, and the log keeps the last 200 entries. Today shows focus minutes for today in the stat tiles. Week shows the Monday–Sunday focus total and a small list of the last ten finished sessions, with an empty note when no sessions exist yet.
- **Daily goal, week chart, streaks, and undo of clear:** Week has a **Daily goal (minutes)** field, saved under `daystack:focus-goal:v1` (30 minutes by default; any whole number from 1 to 720). **Save goal** saves it with a plain confirmation. A small **Focus by day** chart has seven bars, Monday through Sunday, with each day's focus minutes, today marked, and bars scaled to the daily goal; a day that meets the goal gets a full accent bar. The card also shows how many of the 7 days met the goal. The focus card shows two streaks: **Current streak** counts consecutive local days with at least one finished session, counting back from today, or from yesterday when today has no session yet; **Longest streak** is the longest run of consecutive active days in the whole log. When history exists, **Clear focus history** opens a confirmation dialog that says how many sessions will be removed. **Cancel** keeps all history. **Clear history** wipes the log, totals, and chart, and shows a **Focus history cleared** toast with **Undo** for about 7 seconds. Undo restores the cleared entries and keeps any sessions logged after the clear. The snapshot lives in memory only: once the toast closes, or after a reload, the clear cannot be undone. The goal and history sync across tabs.

**Tests:** `tests/focus.test.ts` (24 tests) covers the time filter (effort budget, priority order, done and snoozed exclusions, empty plans), the timer done path (countdown, zero clamp, pause, progress, clock format, next-card advance and wrap, wall-clock resync after delayed ticks, and pause/resume deadlines), the snooze path (card drops out, next card selected, woke cards return, no next card when the last one is snoozed), restore after reload (serialized state round-trip, wall-clock resync, expired-to-complete, paused stays paused, invalid data fallback), custom lengths (1–180 clamping, rounding, custom plan and session), and the notification toggle (permission cases, one alert per session, persisted choice, browser permission read). `tests/focus-log.test.ts` (11 tests) covers the finished-session log, early-exit elapsed minutes, deduplication and cap, storage round-trip and bad data, the day total, the Monday–Sunday week total, an empty week and empty history, the last ten sessions list, streaks across a clean seven-day week, streaks with a missed day and a stale streak, and undoing a clear to bring the history back while keeping newer sessions. `tests/focus-goal.test.ts` (5 tests) covers goal clamping and storage fallback, the seven Mon–Sun chart values for the current week only, goals met and bar percentages, a different goal and an empty week, and clearing history with cancel and confirm. `tests/focus-heatmap.test.ts` (9 tests) covers the 7, 30, and 90 day squares from oldest to today, aggregation of several sessions in one day, the five minute levels (0, 1–14, 15–29, 30–59, 60+), goal dots at a 30 and 60 minute goal, the goal summary count in each range, rendered heatmap dots and summary markup, remembered range storage with a 30 day fallback, exclusion of days outside the window, empty days with zero minutes and sessions, and the tapped-day detail with a bad-key fallback.

**Focus heatmap (7, 30, and 90 days):** the Focus card on Week has a switch for **7 days**, **30 days** (default), and **90 days**. The choice is saved on this device under `daystack:focus-heatmap:v1`, survives reload, and syncs across tabs. The grid has one square for each local day in the chosen range ending with today. A square gets darker with more focus minutes: quiet sage for 0, then steadily darker green steps for 1–14, 15–29, 30–59, and 60+ minutes. A small accent dot marks every day that reached the daily focus goal, and a summary line says how many days in the range reached it (for example `3 of 30 days reached the 30 min goal.`). Changing the daily goal updates the dots and summary right away. Today is selected first. Tap any square to show that day's date, total focus minutes, and number of finished sessions in the detail panel below; an empty day shows `0 focus minutes · 0 sessions`, and a goal day adds `Daily goal reached`. A Less-to-More legend sits below the grid with the five square shades and the minute ranges.

## Edit saved cards

Every saved card on **Today**, **Week**, **Vault**, **Pantry**, and **Search** has an **Edit** pencil button. It opens one shared edit sheet with nine fields:

- **Title** (required, up to 200 characters)
- **Next step** (required, up to 300 characters)
- **Category** (Food, Home, Money, Errand, People, Other)
- **Due date** (optional; leave it blank to clear the due date and due time)
- **Due time** (optional; accepts 24-hour time like `17:00` or friendly input like `5:30 pm`, and saves as `HH:mm`)
- **Amount ($)** (optional; 0 or more, rounded to cents, blank clears it)
- **Effort (minutes)** (required whole minutes from 1 to 720)
- **Expiry date** (optional; a valid `yyyy-mm-dd` date, blank clears it)
- **Repeat** (Does not repeat, every day, every week, every 2 weeks, every month, every 3 months, every 6 months, or every year)

Saving validates every field and shows inline error messages next to the bad field, linked to the field with `aria-describedby`. A bad due time such as `25:00`, `13pm`, or `half past five`, a bad amount such as `-1` or `abc`, and a bad expiry such as `2026-02-31` are rejected, and the card is not changed. The amount field is a decimal text field, so typed junk such as `abc` stays visible and shows its inline error instead of clearing the amount. The date fields use the browser date picker; typed impossible dates are also caught and show the inline expiry error. A valid save updates the card in place, re-sorts the stack, and shows a plain **Card saved** message with **Undo**. Undo restores only the nine edited fields and the repeat pause state from the snapshot before the last edit: title, next step, category, due date, due time, amount, effort, expiry date, repeat cycle, and whether repeats are paused. Completion, snooze, quantity, pantry thresholds, estimated value, notes, and other changes made after the edit stay intact. The sheet works on all five card surfaces and fits a 390px screen.

**Repeat changes keep the next due date correct:** when the repeat cycle changes to a repeating cycle, an overdue due date rolls forward to the next occurrence of the new cycle, a missing due date with no expiry date gets the next occurrence from today, and a future due date stays as chosen. Removing a repeat keeps the selected due date.

**Repeat controls:** when the draft repeat is not `Does not repeat`, the edit sheet shows a Repeat block with an **Active** or **Paused** badge and a **Next date** preview before saving. **Pause repeat** shows `Repeat paused. Completing this card will not make the next one.` and saves `repeatPaused: true`, so completing the card closes it without spawning the next occurrence; **Resume repeat** clears the pause and brings the next date back. **Skip next** shows `Skip next moves due date to <date>` and saves the due date (or the expiry date on a date-less card) on that skip target, keeping the due time; the preview then shows the following repeat date. Skip is disabled while paused, and choosing `Does not repeat` hides the controls and clears the pause. All three controls are draft actions and apply with **Save changes** and its **Undo**.

**Quick repeat menu:** repeating cards on **Today**, **Week**, and **Search** have a small Repeat options menu next to Edit, without opening the edit sheet. It lists **Pause repeat**, **Resume repeat**, and **Skip next**; only the action that fits the current state is enabled, and Skip next is disabled while paused. Pausing saves `repeatPaused: true` and `repeatPausedBy: "you"`, so the card shows `Paused by you · Next date: <date>`. Resuming clears the pause and shows `Next date: <date>`. Skip next moves the due date (or expiry date on an expiry-only card) to the next repeat target, keeps the due time, and updates the line to the following date; a dateless repeat gets a due date two cycles out. Each action shows a short toast. The same pause, resume, and skip rules apply in the edit sheet, and the card line shows who paused it.

**Tests:** `tests/card-edit.test.ts` (23 tests) covers each field (title, next step, category, due date, due time, amount, effort, expiry date, repeat), rounding and clearing the amount, bad amounts, whole-minute effort limits, clearing the expiry date, bad expiry dates, repeat changes that keep a future due date, roll an overdue due date forward, or fill a missing due date, invalid repeat cycles, clearing a due date and time, bad due times, field validation, pause and resume without moving the due date, skipping the next repeat and keeping the saved due date on the skip target (including the due day, paused skip, and expiry-only cards), the next-date preview for normal, changed-repeat, overdue, skipped, and paused drafts, undo of pause and skip together with the other edited fields, undo of the last edit across two edits in a row, undo of the new fields while keeping later non-edit changes, and keeping completion, snooze, and quantity changes when undo runs.

## Week review

The **Week** screen has a **Week review** block with three lists and a move log:

- **Overdue:** active cards whose due date or expiry date is before today, sorted by the earliest overdue date. Done cards and still-snoozed cards stay out; snoozed cards whose wake-up time has passed count again.
- **Due this week:** active cards with a due or expiry date from today through Sunday, sorted by the earliest in-week date. An overdue card whose other date lands later this week appears in both lists: the Overdue row shows the past date, and the Due-this-week row shows the upcoming date. Cards dated next week, dateless cards, done cards, and still-snoozed cards stay out.
- **Done this week:** cards completed in the current Monday–Sunday week, newest first.
- **Move log:** every review move adds one row for each card moved, newest first, capped at twenty. Each row shows when it moved, the card title, and the old date and the new date.

Each overdue row shows the reason (for example `Overdue by 2 days` or `Expired yesterday`), a checkbox for bulk moves, and date buttons. The Overdue section notes that moving a card updates its overdue due or expiry date to the day you choose, and only overdue dates move: a future due or expiry date on the same card stays unchanged. **Move to today** moves every overdue due or expiry date on the card to the end of today, keeps the due time and all other fields, reopens a woken snoozed card, and shows a confirmation toast that says the overdue dates are now today. **Pick new date** opens a small dialog with a date field and **Save date**; the default is tomorrow. The picked date must be today or later, and a bad or past date shows an inline error. Saving moves the card's overdue due or expiry dates to the end of the picked day, keeps the due time, and updates the lists right away.

**Date shortcuts:** each overdue row also has **Tomorrow**, **Next Monday**, and **In a week** buttons next to **Pick new date**. They move the card in one step and log it: Tomorrow is the next local day, Next Monday is the next Monday strictly after today, and In a week is seven local days from today. Each shortcut shows the same toast with Undo as other review moves and keeps the due time.

**Move log and clear:** every single, bulk, or shortcut move adds one row per card to the move log under `daystack:review-log:v1`, newest first, keeping the last twenty moves. Each row shows the move time (date and local time), the card title, and `from date → to date`. The log survives reload and syncs across tabs. **Clear move log** opens a confirmation dialog with the move count; **Cancel** keeps every row, and **Clear log** empties the log without changing any card or date. Loading Demo Mode, clearing all data, or restoring a backup empties the move log so deleted cards do not leave old rows. Undoing a move does not remove its log row.

**Undo and bulk reschedule:** every review move, single or bulk, shows a toast with **Undo** for about 7 seconds. Undo puts each moved card back on its old due and expiry dates, even if the card was renamed or changed later; other fields stay as they are. The Overdue section also has checkboxes, a select-all checkbox, and a bulk toolbar. Pick several overdue cards, then **Move selected to today** or **Pick a date for selected** to move them all in one step to today or to one new date. If no card is picked, the bulk action shows an inline error and changes nothing.

**Tests:** `tests/week-review.test.ts` (6 tests) covers each list, sort order, exclusions for done, snoozed, dateless, and next-week cards, moving an overdue or expired card to today while keeping its other fields, reopening a woken snoozed card, picking a new date with valid, past, and invalid date checks, undo of a review move that restores old dates while keeping later edits, bulk moves of three cards to today and to one new date with undo, and a bulk move with no cards picked that returns the stack unchanged. `tests/review-log.test.ts` (10 tests) covers each shortcut and the overdue move it makes, Next Monday on a Monday and Sunday, move-log entries with card, from date, and to date (including a dual-date card with a future expiry), newest-first order, the twenty-move cap, bulk-move order, storage round-trip with sort, dedupe, and bad data, rendered log rows and confirmation markup, and clear with Cancel and confirm. `tests/quick-repeat.test.ts` (15 tests) covers pause, resume, and skip next from Today, Week, and Search, rendered menus and summary lines on Today, Week, and Search (active, paused, and non-repeating cards), the paused-by and next-date line, disabled actions after pause, non-repeating cards, expiry-only skip, and dateless skip.

## Calendar export (.ics)

Every calendar download is generated on the device. There is no server call and no calendar permission prompt: tap once, get an `.ics` file, and open it in Apple Calendar, Google Calendar, Outlook, or any RFC 5545 app.

- **Every card surface:** **Export .ics** appears on Today cards, as an icon button on every Vault bill or renewal, on every Pantry row, and on every Week agenda row. A card file includes a `Due: <title>` all-day event for the due date and an `Expires: <title>` event for the expiry date; a card with both gets both events. The button is disabled when the card has no date.
- **Day:** on **Week**, the selected day's agenda header has **Export day .ics**. For today, the file includes every active card in the agenda, including overdue cards the agenda rolls into today, and skips future events of an overdue card that are not due yet. For other days it includes active cards with a due date or expiry on that calendar day. Done, snoozed, and dateless cards are left out.
- **Whole week:** **Export week .ics** in the Week page header exports all active due dates and expiries in the Monday–Sunday week containing today, including both events when a card's due date and expiry fall in that week. Next week's cards are left out.
- **Due times:** a card can hold an optional local due time (`HH:mm`, for example `17:00`, set on the draft editor, the edit sheet, or the Vault add-bill form). The due event then uses UTC `DTSTART`/`DTEND` values for the due time and a 30-minute block instead of an all-day event; an expiry event on the same card stays all-day. The `DESCRIPTION` adds `Due time: 5:00 PM`. Cards without a due time keep all-day events, and invalid due times from older or imported data are cleaned on load and fall back to all-day.
- **Reminders:** the **Calendar reminders** card on Week offers No reminder (default), 1 hour before, 1 day before, 3 days before, and 1 week before. The choice is saved on this device under `daystack:ics:v1` and applies to every export. With a reminder on, every due and expiry `VEVENT` gets a `VALARM` with `ACTION:DISPLAY`, a `Reminder: <summary>` description, and a `TRIGGER` such as `-PT1H`, `-P1D`, `-P3D`, or `-P1W`. The trigger is relative to `DTSTART`, so for a timed due event the alarm follows the due time (`-PT1H` rings one hour before a 5:00 PM due time), while all-day events still alarm from midnight on the event day. With it off, files have no `VALARM`.
- **Picked cards:** selection mode on Search can export the picked cards that have a due or expiry date into one file, with the filename `daystack-cards-YYYY-MM-DD.ics` and calendar name `Daystack cards`.
- **File format:** all-day `VEVENT`s with `DTSTART;VALUE=DATE` and an exclusive next-day `DTEND` (or timed 30-minute `VEVENT`s with UTC `DTSTART`/`DTEND` when a due time is set), stable `UID`s (`daystack-<id>-due|expires@daystack.local`), `DTSTAMP` from the export time, `SUMMARY`, `DESCRIPTION` (next step, category, effort, amount, location, due time), `CATEGORIES`, and `TRANSP:TRANSPARENT`. Text is escaped and lines fold at 75 octets; the file uses CRLF line endings.
- **File names:** `daystack-card-<title-slug>.ics`, `daystack-cards-YYYY-MM-DD.ics`, `daystack-day-YYYY-MM-DD.ics`, and `daystack-week-YYYY-MM-DD.ics` (the Monday of the week).
- **Tests:** `tests/ics.test.ts` (26 tests) checks the file contents for card, picked-cards, day, and week scopes: card files with due and expiry events (including a month-boundary `DTEND`), a Vault bill card with amount and place, day files that pick only that day's events and hide done, snoozed, and dateless cards, today's day export matching the Week agenda for overdue cards, week files for Monday–Sunday including Sunday anchors and next-week exclusion, reminder alarms at each offset, calendar settings restore, timed due events with a 30-minute block while expiry stays all-day, the alarm offset from the due time, a card with no time and an invalid time falling back to all-day, a multi-card export, plus escaping, UTF-8 line folding at 75 octets, CRLF endings, stable UIDs, and deterministic output.

## Search and history

The **Search** screen gives one place to find any card on this device, active or closed. The nav lists it as the sixth screen.

- **Status tabs:** All, Active, Done, and Snoozed with live counts. Active includes open cards and snoozed cards whose wake-up time has passed.
- **Text search:** matches every word in the query against the title, next step, category, location, and amount (raw number or formatted money, such as `142`, `142.00`, or `$142`).
- **Filters:** category, From date, To date, Min amount, and Max amount. Done cards use their completion date for the date range; other cards use the due date, then the expiry date, then the creation date. A card without an amount is left out when a minimum or maximum is set.
- **Results:** most recent first (done cards by completion date, other cards by creation date). Every result shows category, status badge, next step, date or countdown, amount, and place, plus an **Edit** pencil button that opens the shared edit sheet. No matches shows a clear empty state with **Clear filters**; an empty stack shows a link to Dump.
- **Shareable URL:** active filters go in the URL query (`q`, `status`, `category`, `from`, `to`, `min`, `max`) and reload with the page, so a copied link opens the same search. Default values are left out of the URL. Invalid or unknown values fall back to defaults.
- **Saved searches:** type a name and press **Save search** to store the current filters on this device under `daystack:saved-searches:v1`. Saved chips apply their filters with one tap, and the trash button removes one. Saving with an existing name replaces it. Saved searches sync across tabs through the `storage` event, so a search saved or deleted in one tab shows up in another without a reload.
- **Bulk actions:** **Select cards** turns on selection mode with a checkbox on each result and a sticky toolbar. Pick cards, then **Close** (with Undo), **Snooze** until tomorrow 8:00 AM (with Undo), or **Export .ics** for the picked cards that have dates. Close and Snooze skip cards that are already done.
- **Tests:** `tests/search.test.ts` (12 tests) covers text search across fields, two filters together, empty results, status splitting and counts, date ranges that use completion dates for done cards, amount bounds excluding cards without an amount, invalid date input handling, closed-card lookup, URL query round-trip and invalid URL values, saved search save/reload/apply/upsert/delete, and the bulk action plan for close, snooze, and export. `tests/backup.test.ts` (5 tests) covers an older version 1 backup, a version 2 round trip with focus history and saved searches, a paused repeat surviving storage and backup, malformed version 2 sections and duplicate cards, and the saved-search cross-tab storage event.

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
| `npm run build:mobile` | Static export into `out/` for Capacitor. Temporarily moves `app/api`, `app/share-target`, `tests/api.test.ts`, and `tests/share.test.ts` aside, then restores them. Sets `NEXT_PUBLIC_STATIC_BUILD=1`. |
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
- The active focus session, custom length, and timer alert setting live in `daystack:focus:v1`; the finished-session history lives in `daystack:focus-log:v1`; the daily goal lives in `daystack:focus-goal:v1`; the heatmap range lives in `daystack:focus-heatmap:v1`; and the Week review move log lives in `daystack:review-log:v1`. The calendar reminder choice lives in `daystack:ics:v1`, and saved searches live in `daystack:saved-searches:v1`. All stay on this device. Focus state, focus history, the daily goal, heatmap range, review move log, saved searches, cards, and the calendar reminder setting sync across tabs. The active focus session, daily goal, heatmap range, review move log, and calendar reminder setting are not part of the backup file. The last cleared focus history is kept only in memory for the toast Undo (about 7 seconds); it is not saved, does not sync to other tabs, and is lost on reload.
- Shared text and photos wait in Cache Storage (`daystack-share-v1`) only until Dump reads them, then they are removed. Calendar `.ics` files are generated in the browser and saved through the browser download flow.
- **Backup and restore:** **Export backup** (in the Week Backup card and the desktop sidebar) downloads `daystack-backup-YYYY-MM-DD.json`, a readable version 2 copy of your cards, current checklist, focus history, and saved searches. **Restore** checks the file with Zod, rejects files larger than 5 MB, duplicate card IDs, or an invalid shape, and asks for confirmation with the card, focus-session, and saved-search counts before replacing local data. Older version 1 backup files still restore their cards and checklist; because they have no focus history or saved searches, the local copies of those stay as they are. Backups stay on your device unless you move the file.
- Clearing browser/site data wipes the stack. Export a backup first, or use **Clear** in the desktop sidebar for an explicit reset.
- Loading Demo Mode opens a confirmation dialog first when data already exists, because it replaces current cards.
- Multiple tabs sync through the `storage` event (cards, focus state, focus history, daily goal, heatmap range, review move log, saved searches, and the calendar reminder setting).
- Snoozed cards wake automatically on the next load, focus, or 30-second poll.

## Connectors (Convio MCP adapter)

`lib/connectors.ts` defines the connector layer for Calendar, Files, and Notifications behind one `ConnectorAdapter` interface.

- **Default today:** `LocalMockConnector` answers with deterministic, useful notes built from your stack (items landing this week, receipt photos parsed on-device, items needing attention in the next three days). It never calls the network and never blocks.
- **Convio MCP:** `ConvioMcpConnector` wraps a `ConvioMcpBridge` (`{ isConnected(), call(tool, args) }`). A native host or FreeMilk integration can inject one at runtime with `window.daystackConnectors`. It calls `daystack.context` for suggestions and `daystack.notify` for fire-and-forget events (`item.created`, `item.completed`, `item.snoozed`).
- **Never blocks:** connector calls time out after 1.2 s, validate responses with Zod, and fall back to local mocks on any error or malformed payload. `notifyConnectorEvent` is never awaited and swallows failures.
- **Where to see it:** the Week screen has a **Helpers** card showing Local mode vs Convio MCP, with per-connector notes. A bridge is not connected in this build, so Local mode is what you see.

## PWA and desktop install

- `public/manifest.json` (linked as `/manifest.json`) sets `display: standalone`, dark theme/background colors, four app shortcuts, a POST `share_target` at `/share-target`, and 192/512/maskable icons.
- `public/sw.js` registers in production builds only (cache `daystack-shell-v11`). On install it precaches every screen shell (`/`, `/dump`, `/pantry`, `/vault`, `/week`, `/search`, with and without trailing slashes) as clean non-redirected responses, and follows the static JS, CSS, and font links those shells need into the same cache. Navigations use network-first with a cached-shell fallback; static assets are cache-first; `/api/*` is never cached. It also intercepts `POST /share-target`, stores text and photo shares in the separate `daystack-share-v1` cache, and redirects to `/dump?shared=1` so shares work offline. The production build was also served locally and opened in Chromium: the service worker activated, controlled the page, and cached all six screen shells and their linked assets; with the network switched off, `/search/`, `/`, `/dump/`, `/pantry/`, `/vault/`, and `/week/` each loaded the right screen with hydrated content. On the live Freebuff Sites deployment, `daystack-shell-v11` controls the page, caches 50 assets, and serves `/search` offline. Text and photo shares from the share target to review also work offline.
- `public/icons/` holds generated PNGs, an SVG mark, and the Apple touch icon. `app/layout.tsx` sets theme color, viewport fit, and iOS web app metadata.
- **Install:** use the download icon in the top bar (or **Install app** in the desktop sidebar). Chrome/Edge get the native install prompt when available; iOS Safari and Mac Safari get step-by-step "Add to Home Screen" / "Add to Dock" instructions.
- **Desktop:** Daystack installs as a standalone PWA window. There is no separate Electron wrapper.

## Production deployment on Freebuff Sites

Production runs at [https://daystack-jypr1k.freebuff.site](https://daystack-jypr1k.freebuff.site) as a Next.js OpenNext worker on Freebuff Sites (not the static export). `scripts/prepare-open-next.mjs` runs after `next build` to normalize Turbopack RSC client-reference manifests and stub the standalone middleware config lookup that `@opennextjs/cloudflare` 1.20.12 needs with Next 16.5.3. Deployment config lives in `freebuff.open-next.config.ts`, `freebuff.wrangler.jsonc`, and `.daystack-site.json`. No AI key is set on the deployment, so `/api/parse` returns the built-in parser fallback with a clear notice.

Verified live on the 2026-12-24 production deploy (`2026-12-24T10:38:17Z`): all six screens plus `/week`, `/search`, `/vault`, `/pantry`, `/dump`, `/sw.js`, and `/manifest.json` return 200; `/manifest.json` includes the share target; `daystack-shell-v11` activates from a clean cache, controls the page, holds 50 cached assets (including the `/`, `/week`, and `/search` shells), and serves `/search` offline with its search box. In the live browser at 390px, a weekly repeat card started at `Next date: Jan 1`; the menu showed **Pause repeat**, **Resume repeat**, and **Skip next**; **Pause repeat** showed `Paused by you · Next date: Jan 1`; **Skip next** moved the due date to Jan 1, 2027 while keeping 17:00. The Week heatmap showed 30 squares, 2 dots, and `2 of 30 days reached the 30 min goal.`; **7 days** showed 7 squares, 2 dots, and `2 of 7 days reached the 30 min goal.`; **90 days** showed 90 squares, 3 dots, and `3 of 90 days reached the 30 min goal.`; a reload kept 90 days selected from `{"version":1,"range":90}`. Week review showed **Move to today**, **Move to tomorrow**, **Move to next Monday**, and **Move in a week** shortcuts; **Move to tomorrow** moved Overdue bill from Dec 21 to Dec 25, and the move log showed `Overdue bill`, `Dec 21 → Dec 25`, and `Dec 24 · 5:41 AM`. **Clear move log** opened a dialog saying it would remove 1 move; **Cancel** kept the row and its storage entry. Earlier live passes verified the 30-day heatmap day detail, bulk moves with Undo, the edit sheet repeat preview, the nine-field edit sheet, focus streaks and clear Undo, Week review moves and dual-date lists, focus goal and chart, backup v2 export, Search saved search, `/api/parse` text and sample-image fallback, deep-link hard refreshes, timed `.ics` exports with alarms, focus history totals, saved search reload, bulk actions, `.ics` reminders, and offline `/search`, `/dump`, and share-target payloads.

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
- `npx vitest run` passes **259 tests** in 17 suites: parser patterns, examples, word-boundary and compound-line regressions, stack scoring, dates/repeats, pantry/vault/week logic (including zero-stock and snoozed-week regressions), storage and backup validation, the API route (no-key fallback, validation, strict schema AI call, retry, failure fallback, rate limit, CORS), client timezone fallbacks, the connector adapter (local mocks, bridge timeouts, malformed payloads, injected bridge), the live AI smoke script (arguments, pass, skip, `--require-ai`, fallback, bad cards, wrong amounts or expiry, missing facts, photo mismatch and fallback, empty or non-JSON responses, timeouts, HTTP and network errors, env-file loading, CLI exit codes), the share target, paste helpers, and server fallback (`tests/share.test.ts`, 14 tests), the focus plan, persistent session restore, custom lengths, and timer alert toggle (`tests/focus.test.ts`, 24 tests), focus history log, early exits, day/week stats, streaks, and undo of a clear (`tests/focus-log.test.ts`, 11 tests), `.ics` card/picked-cards/day/week export with reminders, due times, timed alarms, and overdue agenda parity (`tests/ics.test.ts`, 26 tests), search filters, shareable URLs, saved searches, and bulk action plans (`tests/search.test.ts`, 12 tests), saved card edits with validation, repeat due-date rules, repeat pause/resume/skip-next controls and preview, and undo (`tests/card-edit.test.ts`, 23 tests), week review lists (including a dual-date card that appears in both Overdue and Due this week), moving overdue cards to today without changing a future second date, picking a new date, review move undo, bulk moves of three cards, and a bulk move with nothing picked (`tests/week-review.test.ts`, 6 tests), 7, 30, and 90 day focus heatmap squares, goal dots, goal summary counts, remembered range storage, rendered dot and summary markup, empty days, and day detail (`tests/focus-heatmap.test.ts`, 9 tests), quick repeat pause, resume, and skip next from Today, Week, and Search with paused-by and next-date lines plus rendered menus and summary lines (`tests/quick-repeat.test.ts`, 15 tests), Week review shortcuts, move-log order, the twenty-move cap, rendered log rows, and clear with Cancel and confirm (`tests/review-log.test.ts`, 10 tests), backup version 2 with focus history, saved searches, a paused repeat with who paused it, old-file restore, and cross-tab updates (`tests/backup.test.ts`, 5 tests), and the daily focus goal, week chart values, and clear-history cancel and confirm (`tests/focus-goal.test.ts`, 5 tests).
- `npm run smoke:ai` was checked against the local dev server with no key (prints `SKIP`, exit 0; `-- --require-ai` exits 1) and against a local OpenAI-compatible stub with a test key: the text and photo checks both passed with exit 0, and with the stub stopped the script reported the server fallback and exited 1. No real external AI provider was called.
- `npm run smoke:ai -- --help` prints usage, options, and exit codes without contacting a server.
- `npx next build` passes with static routes and the dynamic `/api/parse` route.
- `npm run build:mobile` passes and writes static HTML, JS, `sw.js`, `manifest.json`, icons, and the demo receipt to `out/`, then restores `app/api`, `app/share-target`, `tests/api.test.ts`, and `tests/share.test.ts`.
- Production PWA check: the production build was served locally and opened in Chromium. The service worker activated, controlled the page, and cached all six screen shells and their linked assets (JS chunks, CSS, fonts, icons, manifest). With the network switched off, `/search/`, `/`, `/dump/`, `/pantry/`, `/vault/`, and `/week/` each loaded the right screen with hydrated content; `/search` also restored the saved search chip from local storage. On the live Freebuff Sites deployment, `daystack-shell-v11` controls the page after a clean install, caches all six screen shells and their linked assets (50 assets), and serves `/search` offline.
- Browser checks covered: focus custom length (25 minutes), timer alert toggle saved with permission, a running session kept across client navigation and a hard reload with the timer still counting down, timer completion (`Time is up.` plus persisted alerted session), a finished 5-minute session logged once at its real deadline with "5 min focus today" on Today and the Week total plus session row, focus history surviving reload without duplicates, `.ics` downloads from Vault, Pantry, and Week row and day/week buttons with the `1 day before` reminder (`TRIGGER:-P1D`), and Search text, category, status, date range, amount, empty-result, and closed-card checks. This batch was checked in the browser too: a shared `/search` URL with `q`, `status`, `category`, and `min` reloaded the same filters and results; a named saved search survived reload, cleared filters, and reapplied its filters from its chip; selection mode showed the picked count and bulk Close closed two cards with Undo, bulk Snooze sent a card to tomorrow, and bulk Export `.ics` downloaded `daystack-cards-YYYY-MM-DD.ics` with both picked dated cards; a Vault bill added with due date and 17:00 stored `dueTime: "17:00"`, showed 5:00 PM on the card, and exported a timed `DTSTART`/`DTEND` block with `TRIGGER:-PT1H` and `Due time: 5:00 PM`, while a bill without a time exported an all-day event with the same day-based alarm. After audit fixes, browser checks confirmed early Done and End focus each credited 1 minute and appeared on Week, a timed bill showed 5:00 PM on the Week agenda, and bulk Close skipped a done card without touching hidden picked cards. No horizontal overflow at 390px on Today, Week, Search, or Vault. This batch was checked in the browser too: the shared edit sheet opened on Today, Week, Vault, Pantry, and Search with all five fields prefilled; a blank title and `25:00` due time showed inline errors and kept the sheet open; saving showed **Card saved** and Undo restored the card; undoing an edit after marking a repeating card Done kept the original card done and left only the spawned copy open; a backup export had version 2, one focus session, and two saved searches, restored all three after a wipe, and an older version 1 file restored cards while keeping local focus history and saved searches; saving a search in one tab updated a second open tab without a reload; the daily goal saved at 45 minutes and survived reload, the chart showed Thursday at 1 minute and seven bars, clear-history Cancel kept the session and confirm wiped it; the edit sheet fit inside 390px and no screen had horizontal overflow. Live production checks on Freebuff Sites covered: HTTP 200 and correct titles/navigation on all six screens, hard refreshes on `/search/` and `/dump/`, manifest share target, service worker `daystack-shell-v10` with 48 cached assets, `/api/parse` text and sample-image fallback with notices, text and image share target payloads online and offline, focus persistence across navigation and reload with custom length and timer alert toggle, focus history written once with Today and Week totals, shared search URL filters, saved search reload, bulk close from selection mode, `.ics` exports on every card surface with reminder alarms, a live timed bill export with a 30-minute UTC block and `TRIGGER:-PT1H` from its 17:00 due time, offline `/search` (an earlier pass also restored the saved chip offline), and Search filters. Earlier Playwright checks covered: Demo Mode one-click and confirm reload, Dump examples, typed text with keyboard shortcut, image upload preview/parse/edit/remove/save, Pantry quantity/low-stock/used/undo/add item/copy list/meal idea, Vault add/paid/next occurrence/Undo/total, Week default-today/day selection/agenda done/checklist persistence, Today Done/Snooze/Split/Undo and reload persistence, connector Helpers in local and injected-bridge modes, backup export download, restore confirm/cancel/invalid-file handling, shared Undo toasts on Today, Vault, Pantry, and Week, and no horizontal overflow at 390, 768, 1024, 1280, and 1440 px.
- This batch's browser checks covered: the nine-field edit sheet on Week and Today with prefilled values, typed bad amount `abc` and `12abc` plus a typed impossible expiry showing inline errors linked with `aria-describedby` and leaving the card unchanged, a valid save and Undo restoring the original fields, and changing Overdue filter to weekly rolling its due date from Dec 15 to Dec 29 with the 09:00 time. Focus showed current streak 3 days and longest streak 5 days; clear **Cancel** kept all 8 sessions, clear confirm showed a 7-second toast **Undo**, Undo restored the 8 entries and streaks, and the toast closed after 7 seconds without undo. Week review listed overdue, due-this-week, and done cards; a dual-date card appeared in both Overdue and Due this week; **Move to today** moved Overdue bill to Dec 24 and kept its 17:00 time; **Pick new date** moved Expired spinach to Dec 26 and rejected a past date inline; and moving Dual date card kept its future Dec 26 expiry. At 390px on Week there was no horizontal overflow, review buttons were 44px tall, and the edit sheet fit the viewport.
- The previous batch was checked in the browser at 390px and live: the 30-day heatmap showed 30 squares with darker green levels, tapping Dec 22 showed `65 focus minutes · 1 session`, and an empty day showed `0 focus minutes · 0 sessions`; a bulk move with nothing picked showed the inline error and changed nothing; selecting three overdue cards and moving them to today changed all three, and toast **Undo** restored their old dates; bulk **Pick a date for selected** moved three cards to Dec 30 and Undo restored them. The edit sheet for a weekly repeat card showed `Next date: Dec 31`, **Pause repeat** showed the paused message and disabled Skip, **Resume repeat** brought the next date back, **Skip next** previewed the Dec 31 target and Jan 7 following date, and saving kept the 17:00 time on the new due date. In the local production browser, completing a paused repeat closed it without spawning a new card. On the live deployment, a clean service worker install activated `daystack-shell-v10` with 48 cached assets and `/search` loaded offline.
- This batch was checked in Chromium on the local production build at 390px (scrollWidth stayed within the viewport on Today, Week, and Search; repeat triggers and menu items, range buttons, and review buttons were 44px tall):
  - Quick repeat menu: on Today the weekly Repeat today card started at `Next date: Jan 1`; **Pause repeat** showed `Paused by you · Next date: Jan 1` and disabled Pause and Skip while Resume stayed enabled; **Resume repeat** returned to `Next date: Jan 1`; **Skip next** kept the 17:00 due time and moved the due date to Jan 1, 2027. On Week the Repeat week card showed `Next date: Dec 31`, paused as `Paused by you · Next date: Dec 31`, resumed, then skipped to Dec 31 while keeping 14:00. On Search `Search repeat` showed `Next date: Jan 2`, paused, resumed, then skipped to Jan 2, 2027 with `Next date: Jan 9` and its 09:00 due time. Escape closed the menu.
  - Heatmap: the default 30 days showed 30 squares, 3 goal dots, and `3 of 30 days reached the 30 min goal.`; the 7 day switch showed 7 squares, 2 dots, and `2 of 7 days reached the 30 min goal.`; the 90 day switch showed 90 squares, 4 dots, and `4 of 90 days reached the 30 min goal.` A reload kept 90 days selected and `{"version":1,"range":90}` in `daystack:focus-heatmap:v1`. Saving a 60 minute goal changed the 90 day view to 2 dots and `2 of 90 days reached the 60 min goal.`; saving 30 again restored 4 dots.
  - Week review: **Tomorrow** moved Overdue bill from Dec 21 to Dec 25 and kept 17:00; **Next Monday** moved Expired spinach from Dec 22 to Dec 28; **In a week** moved Dual date from Dec 20 to Dec 31 while its future Dec 26 expiry stayed put. The move log showed three rows, newest first: Dual date `Dec 20 → Dec 31`, Expired spinach `Dec 22 → Dec 28`, and Overdue bill `Dec 21 → Dec 25`, each with a date and time. **Clear move log** opened a dialog saying it would remove 3 moves; **Cancel** kept all 3 rows and storage entries, and **Clear log** emptied the list, storage, and showed `Move log cleared`. Moving 22 overdue cards in bulk capped the log at 20 rows (`20 moves`) in storage and after a reload.
  - Audit fixes and live pass: the repeat menu on Today opened with focus on **Pause repeat**; Arrow Down and Arrow Up (with wrap), Home and End moved focus between enabled items while the menu stayed open; Tab closed the menu and returned focus to the trigger; Escape closed it and returned focus to the trigger. With only **Resume repeat** enabled the menu kept focus on it. Week review's extracted move log kept its row and storage entry on **Cancel**, and **Clear log** emptied the list, storage, and showed `Move log cleared`. The live deployment checks are recorded under [Production deployment on Freebuff Sites](#production-deployment-on-freebuff-sites).

## Remaining issues and honest limits

- **iOS build is unverified:** the stub is generated and synced but cannot be compiled or tested without macOS/Xcode. Web Speech API support in `WKWebView` varies by iOS version; the UI disables voice when unsupported.
- **Photo parsing needs an AI key:** without one, photo-only dumps return the sample receipt result with a visible notice. The built-in parser reads text, not pixels.
- **Live AI provider call is unverified:** Path A is tested with mocked provider responses and with `npm run smoke:ai` against a local OpenAI-compatible stub, not a real external provider. Run `npm run smoke:ai -- --require-ai` once with a real key to check provider-specific schema handling, latency, and real model output.
- **AI rate limiting is best-effort:** the 20/min per-IP limit lives in server memory, resets on cold starts, and is not shared across instances; client-supplied proxy headers can also be spoofed unless your host overwrites them. Use an authenticated or shared gateway for a public deployment.
- **Convio MCP is adapter-ready, not connected:** local mocks run by default; no real calendar, file, or push-notification sync happens yet.
- **Local-only storage:** no accounts, cloud sync, or automatic multi-device sync. Use Export backup and Restore to move data by hand. Clearing site/app data removes the stack. Native iOS storage is separate from the browser copy.
- **Simple time rules:** due dates default to 11:59:59 PM local time, an optional due time is stored as local `HH:mm` and written into `.ics` files as UTC from the device timezone, snooze always wakes tomorrow at 8:00 AM local, the week and Sunday Reset start on Monday, and the app assumes one device timezone. Daystack itself does not ring at a card's due time; the alarm lives in the exported `.ics` file. Sunday Reset is a manual checklist; it is not auto-completed.
- **Share target needs the service worker for photos:** text shares work through `/share-target` online or `/dump?shareText=...` from the cached shell offline. A photo shared before the service worker controls the page falls back to a message asking the user to install the app or paste the screenshot. The share target accepts one image field and images up to 6 MB.
- **Focus sessions are device-local and need the page open:** the timer, alert setting, and finished-session log (`daystack:focus-log:v1`) stay in this browser's `localStorage`. Early exits credit elapsed minutes rounded to at least one, so a very short session can count as one minute. Navigation and reload keep the session and resync by the wall-clock deadline, but Daystack does not run a background timer. A system notification fires when a timer completes while the app is open, or when the app reopens after the deadline, and it needs browser permission and a secure context. Closing the app before the deadline does not send a push notification. Focus history is included in backup version 2; the active session and daily goal stay local.
- **Calendar reminders are alarms inside the file:** `.ics` exports include `VALARM` entries when a reminder is selected, and timed due events make the alarm follow the due time, but Daystack itself does not send calendar alerts. Whether the alarm shows, and when, depends on the calendar app that imports the file. Duplicate handling and time-zone display also depend on the calendar app.
- **Review move log is device-local:** it keeps the last twenty moves under `daystack:review-log:v1`, syncs across tabs, and is not in the backup file. Clearing it asks first; undoing a review move does not remove its log row. The heatmap range stays under `daystack:focus-heatmap:v1` and also stays out of the backup file.
- **Search spans cards on this device:** it scans the cards saved in this browser, including done cards, but not backup files or other devices. Saved searches live in this browser under `daystack:saved-searches:v1`, sync across tabs, and are included in backup version 2.
- **PWA install is browser-dependent:** service worker activation and offline deep-link navigation of all six screens were verified on the production build and live deployment, including `/search` and `/dump` hard refreshes. The native install prompt and a real home-screen launch were not exercised here; the instructions modal covers unsupported install prompts. Next.js client-side data requests are not cached, so switching pages while offline can need a reload on some hosts.
- **AI output is best-effort:** strict schema and Zod validation reject bad shapes, but dates and item splits from a real model should still be glanced at in the review step (which is why the review step exists).

## Project structure

```
app/                 Next.js App Router pages (/, /dump, /pantry, /vault, /week, /search) + api/parse and share-target routes
components/          Screen views, cards, focus provider/planner, calendar settings/export, search view, app shell, providers, ui primitives, connector helpers
lib/                 Parser, AI parse, connectors, dates, repeats, repeat-actions, review-log, stack, pantry, vault, week, week-review, seed, storage, share, focus, focus-state, focus-log, focus-goal, focus-heatmap, card-edit, ics, ics-settings, search, saved-searches, bulk
public/              Manifest, service worker, icons, demo receipt image/SVG, favicon
ios/                 Capacitor 9 Xcode stub + handoff README
scripts/             Asset generator, static mobile export script, live AI smoke test, OpenNext postbuild patch
tests/               Vitest suites (parser, logic, API/storage, backup, connectors, smoke script, share, focus, focus-log, focus-goal, focus-heatmap, quick-repeat, card-edit, week-review, review-log, ics, search)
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
