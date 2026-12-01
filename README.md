# Planner

A personal, Planner Premium-style project planner. It runs as a static site on GitHub Pages, keeps all its data in a private Google Sheet, and only opens for a Google account the sheet is shared with.

**Live site:** https://chairell.github.io/planner/

## What it does

- Multiple plans, each with a grid view, a board you can drag cards across, a Gantt chart and an issues list.
- **Edit tasks in place** in every view: click a name, date, owner, status or other detail to change it without opening the task panel (see below).
- Tasks with start, end and due dates, owner, bucket, status, % complete, priority, milestones, subtasks, effort and notes.
- All four dependency types (finish-to-start, start-to-start, finish-to-finish, start-to-finish) with lag or lead.
- Gantt chart with dependency arrows, critical path in red, baseline bars, due-date markers and a today line.
- A change log row every time a start, end or due date moves, with the reason.
- A dated updates thread on every task.
- **What-if scenarios.** When a date changes, the app compares the options side by side before saving anything (see below).
- **Command bar** for quick schedule changes, and an **Ask Claude** button that opens Claude with the plan's details filled in.
- "Check schedule" proposes pushing tasks later when a dependency is broken, and only applies the moves you approve.
- An issues list that flags broken or circular dependencies, finishes past the due date, overdue work, slippage from baseline, missing dates or owners, unlinked tasks, milestones with nothing leading to them, and buckets with no review or sign-off step.

## Editing in place

Click (or tap) a detail to change it right where it is. Press **Enter** or click away to save, **Esc** to cancel. The **⤢** button opens the full task panel for everything else (notes, dependencies, subtasks, milestone, updates).

| View | What you can edit in place |
| --- | --- |
| Grid | Task name, bucket, owner, start, end, due, status, progress and priority. Summary rows: name, bucket, owner and due (their dates and progress roll up from subtasks). |
| Board | Name, progress, owner, start and end, priority, status and bucket (whichever the board isn't grouped by). Dragging between columns still works. |
| Gantt | Task name, start and end in the task list on the left (start and end are hidden on a phone). |
| Issues | Task name, owner, start, end, due and status under each issue, so you can fix the problem from the list. |

Edits in place follow the same rules as the task panel: dates snap to working days, a new start keeps the task's length, the due date follows the end date when it was matching it, milestones stay one day, and status and % complete keep each other in step. Every date change is logged with the reason "Edited in the grid" (or board, Gantt chart, issues list). If other tasks depend on one you moved, the scenario comparison opens before anything is saved. Typing a new owner adds them to People.

## Working days and holidays

Scheduling counts **working days only**. Saturdays, Sundays and every day off in the **Holidays** tab are skipped when the app works out durations, lags, "+3"-style commands, scenario moves, the critical path and dependency checks.

- **Duration (working days)** in the task panel. Change the start or the duration and the end follows; change the end and the duration updates. A start on a day off moves to the next working day, an end on a day off to the previous one, with a note saying why.
- **Holidays** (header, or More on a phone) lists the days off by year. Add company days off or local holidays there. Type "Special working day", or set **Day off** to No, to make a weekend date count as a working day.
- The Holidays tab is pre-filled with the Philippine national holidays for 2026 (Proclamation No. 1006, plus Eid'l Fitr on Mar 20 and Eid'l Adha on May 27) and 2027 (Proclamation No. 1427). **Eid'l Fitr and Eid'l Adha 2027 are declared separately later: add them when they're announced.**
- Holidays are shaded pink and weekends grey on the Gantt chart.
- The issues list flags tasks that start or end on a day off, or fall entirely on days off.

Columns: `Holiday ID`, `Date` (YYYY-MM-DD), `Holiday`, `Type`, `Day off` (Yes/No; blank means Yes unless the type is "Special working day").

## Comparing scenarios

Start a change in any of three ways:

- Type it in the command bar and press **Compare**: `Creative +3`, `delay Key visual 2 days`, `Launch → Dec 14`, `Key visual ends Dec 5`, `Email setup takes 2 days`, `Launch 1 week later`. A summary task (like **Creative**) moves all its subtasks.
- Drag a bar on the Gantt chart. On a phone, press and hold the bar first.
- Change a start or end date in the task panel. If other tasks depend on it, the comparison opens instead of saving straight away. Your other edits are saved with whichever scenario you apply.

The app shows up to four scenarios:

| | Scenario | What happens |
| --- | --- | --- |
| A | Slide what follows | Every later task moves by the same amount and keeps its length. |
| B | Push only what's needed | Later tasks move only as far as a dependency forces them. Spare time absorbs the rest. Hidden when it matches A. |
| C | Hold the launch (or the finish date) | The next milestone stays put, and the tasks before it get shorter, in proportion, to make room. Shown greyed out with the earliest possible date when it can't be done. |
| D | Move this task only | Nothing else moves. Broken links are listed. |

Each card shows the milestone and finish dates, how many tasks move, how many get shorter, the change in weekend days, and any broken links. The chart below compares now (grey) with the scenario (colour). Nothing is written until you press **Apply**. Applying updates the tasks, moves due dates that were following end dates, and logs every date change with your reason and the scenario's name. Completed tasks never move.

## Asking Claude from the app

**✦ Ask Claude** opens Claude in a new tab with your request plus the plan name and ID, the spreadsheet ID, today's date and the task you have open. It asks Claude to compare scenarios and confirm with you before changing the sheet. The same text is copied to your clipboard in case your browser or the Claude app doesn't pick it up. Use it for anything the command bar can't read, like "what's at risk this week?". When you switch back, the app reloads the sheet.

## How access is protected

- The site contains code only. Your plans live in the **Planner App Data** Google Sheet in your own Drive.
- Signing in gives the page a short-lived Google token (about an hour). It is kept in this browser's local storage so reloading doesn't sign you out, and it is renewed on your next tap before it runs out. If it does run out, a **Reconnect** bar appears and any save you were making carries on once you tap it. **Sign out** deletes the stored token. No plan data is stored in the browser.
- Because the token lives in the browser, use **Sign out** on shared or borrowed computers.
- The OAuth app is kept in **Testing** mode with you as the only test user, so nobody else can sign in to it. Even if someone could, the sheet is shared with nobody else, so Google would refuse them.
- Never commit secrets. The client ID and spreadsheet ID in `config.js` are not secrets.

## Data rules

The plans may hold BPI work data, kept to a minimum:

- Project names only, not full project details.
- General activity names, not specific activity descriptions.
- No confidential information, and no client or employee personal data.
- Owners as first-name nicknames only.
- Keep the Google account protected with two-factor authentication or a passkey.

## One-time setup

### 1. Turn on GitHub Pages

Repository **Settings → Pages → Build and deployment**: Source **Deploy from a branch**, branch **main**, folder **/ (root)**. Save. The site appears at https://chairell.github.io/planner/ within a minute or two.

### 2. Create the Google sign-in

In [Google Cloud Console](https://console.cloud.google.com/), signed in as the account that owns the sheet:

1. Create a project, for example **Planner**.
2. **APIs & Services → Library**: enable the **Google Sheets API**.
3. **Google Auth Platform → Branding** (or the older **OAuth consent screen**): fill in the app name and your email.
   - **Audience**: choose **External**, leave it in **Testing**, and add your own address as the only test user. (If your account is a Google Workspace account, **Internal** also works.)
4. **Data access**: add the scope `https://www.googleapis.com/auth/spreadsheets`.
5. **Clients → Create client**: type **Web application**. Under **Authorized JavaScript origins** add `https://chairell.github.io`. No redirect URI is needed.
6. Copy the client ID and paste it into `CLIENT_ID` in `config.js`, then commit.

Google shows an "unverified app" warning the first time you sign in, because the app is in Testing. Choose **Continue**. That's expected for a personal app.

### 3. Sign in

Open the site, sign in with the Google account that owns the sheet, and create your first plan.

## Working with Claude

Claude can read and update the same Google Sheet through the Google Drive connection, then the app picks up the changes (press **Refresh**, or switch back to the tab). When Claude edits the sheet it should follow these rules so the app stays consistent:

- Give every new row a unique ID in the first column: `P-…` plans, `T-…` tasks, `D-…` dependencies, `CH-…` change log, `CM-…` comments, `U-…` people. (Rows without an ID get one automatically when the app next loads.)
- Write dates as `YYYY-MM-DD` and timestamps as `YYYY-MM-DD HH:MM`.
- Dependency type is `FS`, `SS`, `FF` or `SF`. Lag is a whole number of days; negative means lead.
- Status is one of `Not started`, `In progress`, `Blocked`, `Completed`. Priority is `Urgent`, `Important`, `Medium` or `Low`. Milestone is `Yes` or `No`.
- Count durations, lags and shifts in working days: skip Saturdays, Sundays and the days off in the Holidays tab. Duration (days) holds working days.
- Whenever a start, end or due date changes, add a Change log row with the old value, new value, time, `Claude` as Changed by, and the reason.
- Set Baseline start and Baseline end when a task is first created, and leave them alone afterwards unless asked to re-baseline.
- When changing several tasks or plans at once, list the changes and wait for approval first.

## Files

| File | What it is |
| --- | --- |
| `index.html` | Page shell |
| `config.js` | Client ID, spreadsheet ID, your name |
| `core.js` | Dates, scheduling, critical path, discrepancy checks, scenarios and the command parser (no browser code) |
| `app.js` | Google sign-in, Sheets sync and all the views |
| `styles.css` | Styling |
| `tests/core.test.js` | Tests for the scheduling logic: `node tests/core.test.js` |
| `tests/edit.test.js` | Tests for editing in place: `node tests/edit.test.js` |
| `tests/calendar.test.js` | Tests for the working-day calendar: `node tests/calendar.test.js` |
| `tests/fixture.js` | The Christmas campaign used by the tests |
| `tests/scenario.test.js` | Tests for scenarios and commands, using the Christmas campaign: `node tests/scenario.test.js` |
