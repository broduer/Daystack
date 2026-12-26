# Phone checks

These checks need a real iPhone and a Mac with Xcode. Closed-app reminders use
the phone's local notification scheduler. They do not use push or a server.
None of these checks have been run in the Linux build workspace.

## Before you start

Fill this in so a failed check can be traced to one build:

- Tester:
- Date:
- Build or commit:
- iPhone model:
- iOS version:
- Daystack app version:
- Alerts switch: On / Off

Build and install the app:

1. On a Mac with Xcode, run `npm run ios:sync` in the project root.
2. Run `npm run ios:open`, pick a signing team, connect the iPhone, and run the
   app on the phone.
3. In Daystack, open **Settings** and check the **Background reminders** card.

Add one test card for the checks below:

- Open **Today**, add a card named `Phone check`, and give it a due time two
  minutes from now.
- Keep the card open and active. Do not mark it done until a check asks for it.
- Turn the alerts switch on before check 2.

For any check that changes a card, make a new timed card two minutes ahead
before the next check. This keeps each result separate.

## Checks

### 1. Permission prompt

**Steps**

1. If Daystack is already installed, delete it from the iPhone. Reinstall it
   from Xcode and open it. Turn alerts on in Settings (or with the alerts
   switch on Today). A fresh install shows the system prompt because iOS has
   not asked for notification permission for Daystack yet. Turning
   notifications off and on in iPhone Settings later changes the permission
   but does not show the first prompt again.
2. Read the system prompt. Choose **Allow**.
3. To see **Don't Allow**, delete Daystack again, reinstall it from Xcode, turn
   alerts on, and choose **Don't Allow** in the prompt. Return to Daystack
   Settings, allow notifications in iPhone Settings, and return to Daystack.

**Expected result**

- The iPhone shows the system notification permission prompt for Daystack.
- After **Allow**, the Settings card shows **On** and the alerts switch stays On.
- After **Don't Allow**, the Settings card shows **Not allowed** (or **Needs
  permission** while permission is not granted) and explains how to allow
  notifications in phone settings.
- Turned-off alerts show **Off**.
- Returning to the app after changing permission in iPhone Settings refreshes
  the card without a reload.

**Record:** Pass [ ] Fail [ ] Notes:

### 2. A reminder fires with the app closed

**Steps**

1. With alerts on, add a card due two minutes from now.
2. Also add a second card due two hours ago.
3. Close Daystack from the app switcher so it is not running. Lock the phone.
4. Wait for the due minute without opening Daystack.

**Expected result**

- A system notification arrives at the due minute while Daystack is closed.
- The title shows the due time and card title, for example
  `9:05 AM · Phone check`.
- The body says `Due now. Tap to open this card.`
- Only one notification arrives for that card and due time.
- A card due more than 60 minutes ago (for example the two-hour-old card)
  does not fire a notification.

**Record:** Pass [ ] Fail [ ] Notes:

### 3. Done action

**Steps**

1. Add a timed card two minutes ahead with alerts on.
2. Close Daystack. Wait for the notification.
3. Long-press or expand the notification, then tap **Done**.
4. Reopen Daystack if it does not open by itself.

**Expected result**

- Daystack opens.
- The card is marked done, with the usual repeat rules if it repeats.
- A **Done from reminder** toast shows with **Undo**.
- The card's reminder history and the Settings reminder history show **Done**
  for that due time.
- The pending notification for that card is gone.

**Record:** Pass [ ] Fail [ ] Notes:

### 4. Snooze 15 min action

**Steps**

1. Add a timed card two minutes ahead with alerts on.
2. Close Daystack. Wait for the notification.
3. Long-press or expand the notification, then tap **Snooze 15 min**.
4. Close Daystack again and wait about 15 minutes for the new notification.

**Expected result**

- Daystack opens and the card's due time moves 15 minutes ahead, with seconds
  cleared.
- A `Snoozed 15 min` toast shows.
- Reminder history shows **Snoozed to &lt;new time&gt;** for the old due time.
- A new reminder fires at the new time while the app is closed.
- After the new reminder fires, its new history row starts as **Shown** and can
  become **Done** or **Snoozed** again.

**Record:** Pass [ ] Fail [ ] Notes:

### 5. Snooze 1 hour action

**Steps**

1. Add a timed card two minutes ahead with alerts on.
2. Close Daystack. Wait for the notification.
3. Long-press or expand the notification, then tap **Snooze 1 hour**.
4. Check the card's due time and reminder history. If the new time crosses
   midnight, check that the date changes too.

**Expected result**

- Daystack opens and the card's due time moves 60 minutes ahead, rolling into
  the next day when needed.
- A `Snoozed 1 hour` toast shows.
- Reminder history shows **Snoozed to &lt;new time&gt;** for the old due time.
- A new reminder is scheduled for the new time while the app is closed.

**Record:** Pass [ ] Fail [ ] Notes:

### 6. Tomorrow 8 AM action

**Steps**

1. Add a timed card two minutes ahead with alerts on.
2. Close Daystack. Wait for the notification.
3. Long-press or expand the notification, then tap **Tomorrow 8 AM**.
4. Check the card's due date, due time, and reminder history.

**Expected result**

- Daystack opens and the card's due date moves to the next local day at
  `08:00`.
- A `Snoozed to tomorrow 8 AM` toast shows.
- Reminder history shows **Snoozed to &lt;tomorrow's date&gt; · 8:00 AM** for
  the old due time.
- A new reminder is scheduled for tomorrow at 8:00 AM while the app is closed.

**Record:** Pass [ ] Fail [ ] Notes:

### 7. Shown state after reopen

**Steps**

1. Add a timed card two minutes ahead with alerts on.
2. Close Daystack. Wait for the notification, but do not tap it.
3. Open Daystack again.

**Expected result**

- The reminder is recorded as **Shown** with its due time when the app opens.
- The card's **Reminder history** list and **Settings → Last 20 reminders** both
  show the card, the due time, and **Shown**.
- No second reminder notification or duplicate **Due now** toast fires for the
  same due time while the app is open.
- If the same reminder is later done or snoozed, that **Shown** row updates in
  place instead of adding a duplicate row.

**Record:** Pass [ ] Fail [ ] Notes:

### 8. Settings card state

**Steps**

1. Open **Settings** with alerts off.
2. Turn alerts on and allow notifications. Check the card badge and text.
3. Close and reopen Daystack. Return to Settings.
4. In iPhone Settings, block notifications for Daystack. Return to Daystack and
   open Settings. Then allow notifications again and return to Settings.
5. Repeat with the notification permission asked but not answered, if the phone
   shows that state.
6. On the web version (not the phone app), open **Settings**.

**Expected result**

- Alerts off: badge reads **Off**; no Daystack notifications are pending.
- Alerts on and permission granted: badge reads **On** after the short
  **Checking…** state, and up to 60 upcoming timed cards are scheduled.
- Permission blocked: badge reads **Not allowed** with a note to allow
  notifications in phone settings.
- Permission asked but not answered: badge reads **Needs permission** with a
  note to turn alerts off and on again.
- On the web: badge reads **Phone app only** with the note that browsers cannot
  schedule local notifications for closed-app reminders.

**Record:** Pass [ ] Fail [ ] Notes:

## Result summary

| # | Check | Pass | Fail | Notes |
| --- | --- | --- | --- | --- |
| 1 | Permission prompt | [ ] | [ ] | |
| 2 | Reminder fires with app closed | [ ] | [ ] | |
| 3 | Done action | [ ] | [ ] | |
| 4 | Snooze 15 min action | [ ] | [ ] | |
| 5 | Snooze 1 hour action | [ ] | [ ] | |
| 6 | Tomorrow 8 AM action | [ ] | [ ] | |
| 7 | Shown state after reopen | [ ] | [ ] | |
| 8 | Settings card state | [ ] | [ ] | |

If a check fails, record the time, the card due time, the iPhone iOS version,
and whether the app was closed, open, or in the background.

## Kept Undo Recovery checks (phone WebView)

These checks cover the kept Undo Recovery card inside the Capacitor app on a
real phone. None of these checks have been run on a phone yet. The browser
suite passes these flows on the web build, but phone WebView storage and
reload behavior is still unverified.

Run checks 9 to 11 on the same build and fill in the build details at the top
of this file. Use the Settings **Recovery** card for each check.

### 9. Kept copy survives a reload in the app

**Steps**

1. On **Today**, edit one card's title. A kept **Card edit** copy appears in
   Settings **Recovery**.
2. Close Daystack fully from the app switcher, then open it again.
3. Open **Settings** and look at the **Recovery** card.

**Expected result**

- The **Card edit** row is still listed with its made time and time left.
- **Preview** shows the card title from before the edit.
- **Undo** puts the old title back.

**Record:** Pass [ ] Fail [ ] Notes:

### 10. Pending Continue survives a reload and shows outside Settings

**Steps**

1. Create two kept copies, for example clear the Review move log and delete a
   Pantry item.
2. In **Settings** **Recovery**, stop **Undo all** at the newer copy so the
   other copy waits for **Continue**. (The card shows `Stopped at …`.)
3. Go to **Today** or **Pantry** without clearing the run. Look for the
   **Continue is ready** notice above the page.
4. Close Daystack fully from the app switcher and open it again.
5. Open **Today**, tap **Open Recovery** on the notice, and press **Continue**.

**Expected result**

- The notice names the waiting copy and has an **Open Recovery** link.
- After the reopen, the notice still shows on **Today**.
- **Open Recovery** opens **Settings** at the Recovery card.
- **Continue** restores the waiting copy and ends the run.

**Record:** Pass [ ] Fail [ ] Notes:

### 11. Clear all, Undo clear, and Clear on phone

**Steps**

1. Create two kept copies and skip one of them in **Preview batch**.
2. In **Settings** **Recovery**, tap **Clear all**, read the dialog, and tap
   **Cancel**. Check that focus returns to **Clear all**.
3. Tap **Clear all** again and tap **Clear all copies**.
4. Tap **Undo clear** before five minutes pass.
5. Tap **Clear** on one row, then tap **Undo clear** again.

**Expected result**

- **Cancel** keeps every copy and closes the dialog.
- **Clear all copies** removes every row, clears the saved skip, and shows
  `Cleared 2 active copies, including 1 skipped copy.`
- **Undo clear** puts the copies back with the skipped copy still marked
  **Skipped**.
- **Clear** on one row offers **Undo clear** and puts that row back.
- **Undo clear** goes away after five minutes.

**Record:** Pass [ ] Fail [ ] Notes:

| # | Check | Pass | Fail | Notes |
| --- | --- | --- | --- | --- |
| 9 | Kept copy survives a reload in the app | [ ] | [ ] | |
| 10 | Pending Continue survives a reload and shows outside Settings | [ ] | [ ] | |
| 11 | Clear all, Undo clear, and Clear on phone | [ ] | [ ] | |
