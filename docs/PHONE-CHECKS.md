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
of this file. Use the Settings **Recovery** card for each check. Each check
starts from a clean list: if copies are left from an earlier check, tap
**Clear all**, confirm **Clear all copies**, then wait until **Undo clear** is
gone (five minutes) before you start.

### 9. Kept copy survives a reload in the app

**Steps**

1. Open **Today**, open the edit form for one card, change its title, and tap
   **Save changes**. A toast says the edit is kept for Undo for 24 hours.
2. Open **Settings** and look at the **Recovery** card. Check the row named
   **Card edit** with its made time and time left (for example `24h left`).
3. Tap **Preview** on the **Card edit** row (`Preview kept Undo: Card edit`).
   Check that the panel shows the card title from before the edit, then tap
   **Hide**.
4. Close Daystack fully: open the app switcher and swipe Daystack up.
5. Open Daystack again and open **Settings** → **Recovery**.
6. Check the **Card edit** row again, tap **Preview** and check the old title,
   then tap **Hide**.
7. Tap **Undo** on the **Card edit** row (`Undo kept copy: Card edit`).

**Expected result**

- After step 1, **Recovery** lists **Card edit** with its made time and time
  left.
- After the full close and reopen, the same **Card edit** row is still listed
  with the same made time and time left.
- **Preview** shows the card title from before the edit.
- **Undo** puts the old title back on **Today**, shows a kept-copy undone
  message, and removes the **Card edit** row from **Recovery**.

**Record:** Pass [ ] Fail [ ] Notes:

### 10. Pending Continue survives a reload and shows outside Settings

Continue appears only when a copy passes the check just before **Undo all** and
then fails while the batch runs. A normal Pantry change cannot do this: a
changed copy is dropped before writing. To make one copy fail while the batch
runs, use Safari Web Inspector with a debug build from Xcode (iOS 16.4 or
later). The recipe below uses **Review move log clear** as the copy that fails
and **Deleted Pantry item** as the copy that waits.

**Steps**

1. On **Pantry**, delete one item. This saves the older **Deleted Pantry item**
   copy.
2. Open **Week** and move one overdue card to today, so Review move log has one
   row. Scroll to **Review move log**, tap **Clear move log**, then tap
   **Clear log** in the dialog titled **Clear review move log?**. This saves
   the newer **Review move log clear** copy (and leaves the move log empty).
3. Open **Settings** → **Recovery** and check that both copies are listed. Go
   back to **Today**.
4. On the iPhone, open **Settings** → **Safari** → **Advanced** and turn
   **Web Inspector** on. Connect the iPhone to the Mac with a cable and tap
   **Trust**.
5. On the Mac, open Safari → **Settings** → **Advanced** and turn on **Show
   features for web developers**. Then choose **Develop** → your iPhone →
   **Daystack**. Keep Daystack in the foreground on **Today**. If Daystack is
   not listed, lock and unlock the iPhone, then reopen the Develop menu.
6. In Web Inspector, open the **Console** tab, paste this code, and press
   Return. It makes the second read of the Review copy key throw once, right
   after an **Undo all** button is tapped:
   ```js
   (() => {
     const key = "daystack:review-log-undo:v1";
     const original = Storage.prototype.getItem;
     let armed = false;
     let reads = 0;
     Storage.prototype.getItem = function (k) {
       if (armed && this === window.localStorage && k === key) {
         reads += 1;
         if (reads === 2) {
           armed = false;
           throw new Error("Storage blocked");
         }
       }
       return original.call(this, k);
     };
     document.addEventListener("click", (event) => {
       const button = event.target instanceof Element ? event.target.closest("button") : null;
       if (button && button.textContent.trim() === "Undo all") {
         armed = true;
         reads = 0;
       }
     }, true);
   })();
   ```
7. In Daystack, open **Settings** → **Recovery** and tap **Undo all** (`Undo
   all`) once.
8. Check that the result shows `Stopped at Review move log clear` and a
   **Continue** button appears.
9. Go to **Today** without clearing the run. Check the notice above the page.
10. In Web Inspector, tap the **Reload** button (the circular arrow in the top
    toolbar) to reload the WebView.
11. On **Today**, check the notice again, tap **Open Recovery**. Check that
    Recovery opens straight to the batch preview, that the first row's
    **Preview** button has focus, then tap **Continue** in the preview.

**Expected result**

- After step 7, the result says: `Undid 0 of 2. Stopped at Review move log
  clear: Undo is not ready yet. Try again in a moment.` Both copies stay in
  the list and **Continue** is offered.
- After step 9, the notice says: `Continue is ready for 1 copy: Deleted Pantry
  item. Open Recovery to finish.` It has an **Open Recovery** link and a
  **Dismiss Continue notice** button.
- After the reload in step 10, the same notice still shows on **Today** with
  the same words.
- **Open Recovery** opens **Settings** at the Recovery card
  (`#settings-recovery`), the notice is gone there, the batch preview is
  already open, the first row's **Preview** button has focus, and **Continue**
  is visible.
- **Continue** restores the deleted Pantry item so it is back in **Pantry**,
  removes the pending run and the notice, and leaves **Review move log clear**
  in **Recovery**.

**Record:** Pass [ ] Fail [ ] Notes:

### 11. Clear all, Undo clear, and Clear on phone

**Steps**

1. Create two kept copies: on **Today** edit one card title and tap **Save
   changes**; on **Pantry** delete one item. **Settings** → **Recovery** lists
   both copies.
2. Tap **Preview batch**. In the row for one copy, tap **Skip** (`Skip copy in
   batch: <copy name>`). Check that the row shows a **Skipped** badge. Tap
   **Preview batch** again to hide the preview.
3. Tap **Clear all**. Read the dialog titled **Clear all active copies?**,
   then tap **Cancel**.
4. Tap **Clear all** again, read the dialog, and tap **Clear all copies**.
5. Before five minutes pass, tap **Undo clear**.
6. Find the **Skipped** row. Tap **Clear** on that row
   (`Clear kept Undo: <copy name>`), then tap **Undo clear**.
7. Wait until five minutes pass after the last clear action.

**Expected result**

- **Cancel** closes the dialog, keeps both rows, and returns focus to **Clear
  all** (check with a keyboard or switch control).
- The dialog text says: `This removes 2 active copies from this device,
  including 1 skipped copy. Any pending Continue run also ends. Your cards,
  logs, and other data stay as they are. You can press Undo clear for 5
  minutes.`
- **Clear all copies** removes both rows, clears the saved skip, and shows
  `Cleared 2 active copies, including 1 skipped copy.` with **Undo clear**.
- **Undo clear** puts both copies back, the skipped copy still shows its
  **Skipped** badge, and the saved skip is back.
- **Clear** on one row shows `Cleared 1 copy. Undo clear is ready for 5
  minutes.`; **Undo clear** puts that row back.
- **Undo clear** goes away after five minutes, and a reload after that shows no
  **Undo clear** button.

**Record:** Pass [ ] Fail [ ] Notes:

| # | Check | Pass | Fail | Notes |
| --- | --- | --- | --- | --- |
| 9 | Kept copy survives a reload in the app | [ ] | [ ] | |
| 10 | Pending Continue survives a reload and shows outside Settings | [ ] | [ ] | |
| 11 | Clear all, Undo clear, and Clear on phone | [ ] | [ ] | |
