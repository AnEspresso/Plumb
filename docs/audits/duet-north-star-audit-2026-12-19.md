# Duet Dec 19 PRs against the unified North Star: scorecard

Date: 2026-12-20. Audit only: this file is the only change. No app, rules, Functions, workflow or version edits.

**Scope.** Every PR from #311 to #331. The brief said 20, but 21 PRs sit in that range. All 21 are merged and none is closed or superseded (#306 and #308 were replaced by #311 and #312, and those two older numbers are outside the range). #329, #330 and #331 are all merged on `main`, so there is no blocker.

**Measured against.** The locked North Star (the approved text in the brief, because `docs/north-star.md` is still only in draft PR #332): the Hard Guardrails and the 11-line Pre-Recommendation Gate.

**How it was done.** For each PR I read the title, body, file list and diff (`gh pr view`, `gh pr diff`). I did not re-run the test suites or read CI results. The test-first proof below is what each PR body claims, spot-checked against the diff where a check was changed. Findings marked "claimed" rest on the PR body only.

## Executive summary

- **No PR broke a hard rule.** None adds a tab, a door, a rating, money in front of a crew, a float for money, a last-write-wins path, or a 16px corner. No check was removed outright. Fixes were test-first in every PR (a failing check on the old code is shown or described in all 21).
- **10 PASS, 7 MINOR GAP, 4 FOLLOW-UP NEEDED.**
- **The one real guardrail miss is tap size.** #318 (C13) set 44px as the finish line for buttons (Hide, calendar month arrows, Today). The North Star says 48px for buttons and 44px only for tight grids. The 44 number comes from the older tap-size check (`app/qa-tapsize.js`, 20 `hit44` uses), so the cause is older than Duet's PR. The gap is that nothing yet tells buttons from grid cells.
- **Stand-in copy is honest, but it is still stand-in.** #326 and #329 ship new customer-facing QuickBooks lines marked "PLACEHOLDER WORDS, Agency to rewrite" in the code. #327 added no new words. #317 changed the apostrophe on ten lines (same words). Agency has not signed off on any of them.
- **Three things need Peter, not a code change:** (1) run the leftover crew links clean-up for houses deleted before #324; (2) run the read-only scan of live notes and logs before publishing the F1 rules (#321); (3) decide the order and timing of the F11 rules (#331) because older homeowner phones lose History until they update.
- **Gate #10 (runway) is clean.** Nothing threw away specs, photos or history. #330 and #331 hide lines from homeowners and delete nothing. #324 closes links and touches no records. #311 clears only local copies at sign-out and keeps every waiting upload.

## Scorecard

Ratings: **PASS** (no gap), **MINOR GAP** (small, note and fix when convenient), **FOLLOW-UP NEEDED** (a real gap or a step Peter owns).

| PR | What it did | Rating | Main note |
|---|---|---|---|
| #311 C10 | Photos only for houses opened lately; sign-out clears photos | MINOR GAP | The old C1 sign-out check ("no blob deleted") was rewritten to "these three things are not deleted". Disclosed, and the new checks cover waiting photos, but the check is narrower. See follow-up 7. |
| #312 MB4 | Subscribe with a plan already in place | PASS | Reuses the existing "You're subscribed" line. Test-first on the server. A rebuild of #308, so the sim checks are #308's. |
| #313 C6 | Crew links wait out a slow security check | PASS | Root cause fixed (tells "slow check" from "dead link"). Reuses existing words. HANDOFF lesson updated. |
| #314 C11 | Ask the phone to keep its data | PASS | Quiet, no screen. The Home Screen helper was left out because it needs Agency words. Good discipline. |
| #315 C7 | Pinch zoom back on | PASS | Restores the 4.5:1 and pinch-zoom guardrail. Real iPhone check added, and the failing run is cited. |
| #316 C8 | Android Back closes the sheet | MINOR GAP | Back clears a half-typed Field Note (as Cancel does). PR states the limit. See follow-up 5. |
| #317 C12 | Curly apostrophes on ten lines | MINOR GAP | Punctuation only, same words, but customer-facing text changed without Agency sign-off. The scan is now stronger (covers `p.html` and escaped strings). |
| #318 C13 | Bigger taps on Hide and calendar month buttons | FOLLOW-UP NEEDED | 44px on buttons. The North Star floor for buttons is 48px. See follow-up 1. |
| #319 C9 | A notification tap opens what it is about | PASS | Role-aware (Money closed without Money access, crews get none, other houses open nothing). "Never a guess" matches "blank is better than a guess". |
| #320 C9 server | Each push names its house | PASS | One lever (`deliver`), source check pins it. Merged after #319, so the order was safe. |
| #321 F1 rules | Crew and homeowner notes must be in the app's shape | FOLLOW-UP NEEDED | Strong rules and tests, but not live until Peter publishes. Needs the pre-publish scan. See follow-up 3. |
| #322 F12, MB11, MB7 | Money-only ping, QuickBooks backslash, 5 minute export | MINOR GAP | Three unrelated findings in one PR (CLAUDE.md says one small PR). Each is test-first. A stalled export still has no message to the builder (needs Agency words, as the PR says). |
| #323 Item 30 | Homeowner concern goes to the house on screen | PASS | Closes a cross-house (even cross-builder) leak at the one write point, with a guard check on every path. |
| #324 F9 | Every crew link of a deleted house closes | FOLLOW-UP NEEDED | Right fix, on the server. Links of houses deleted before this stay open until Peter runs a workflow. Deploy needs a force re-run. See follow-up 2. |
| #325 F1 app | Notes can no longer carry hidden code | PASS | `jsId` is the lever, plus a second layer at the one door records come in. Old checks were re-pointed to the quoted form, not weakened. Minor: a dropped record leaves no trace (follow-up 8). |
| #326 MB8 | An ended QuickBooks connection asks to connect again | MINOR GAP | Three new customer lines are stand-in copy, marked for Agency. Server fix is solid (lease, no double refresh). |
| #327 MB5 | Second house with no signal asks for a plan first | PASS | Reuses the existing second-house sheet. No new words. Offline-first and works from the plan the phone already holds. |
| #328 MB10 | QuickBooks amounts in whole cents and the builder's day | MINOR GAP | Integer cents all the way to QuickBooks, and `createPurchase` refuses a float. Two small notes: a cost under one cent is silently not sent, and old phones with no time zone fall back to Michigan time. |
| #329 F8 | A QuickBooks connect finishes only for the login that started it | FOLLOW-UP NEEDED | Good security fix, test-first (23 failures on old code). Stand-in copy (`QB_FINISH_WORDS`), and a trade-off for iPhone Home Screen builders that has no real-phone proof yet. See follow-up 4. |
| #330 F11 app | Homeowner history leaves out deleted drafts | MINOR GAP | Correct. Older homeowner phones show "History is not available yet" once #331 rules publish. That is a dead end with no next step. See follow-up 6. |
| #331 F11 rules | Rules hide deleted-draft lines from homeowners | PASS | Server-enforced, no title blanking, nothing deleted. Rules are a separate PR and Peter publishes. The timing note is under follow-up 6. |

## Guardrail checks, one line each

- **Tap targets (48px, 44px only for tight grids).** One miss: #318. All other PRs add no new tap targets. #315 adds nothing small.
- **Button corners (12px).** No 16px token or button in any diff. No new button style added.
- **Layout law.** No tab, no new door, no "Full site" or "Billing". #316 fixes a near dead end (Back leaving the app). #330 introduces a small one for stale phones (follow-up 6).
- **Words and Agency copy.** New customer-facing stand-in lines: #326 (three lines) and #329 (five lines plus a server hand-off page line). #327, #312, #313, #323 reuse existing words. #317 changes punctuation only. Every stand-in is marked in code as "PLACEHOLDER WORDS, Agency to rewrite", which is the right way to ship it, but they are still live words. Two changelog lines also read as jargon for a builder: 2.614.0 ("F9 ... closes on the server") and 2.611.0 ("44 points").
- **Role privacy.** Strongly served: #319, #320 (house id only), #321, #322 (F12), #323, #324, #325, #331. No PR shows money to a crew.
- **Integer cents.** #328 enforces it at the QuickBooks edge. No PR introduced a float. Nothing rewrites history.
- **Append-only history.** #330 and #331 hide lines, never delete or blank them. #328 states that no record is rewritten.
- **Offline and sync.** #311, #314, #327 improve it. #316 and #323 each end with a typed draft lost in an edge case (see follow-ups 5 and 9). No last-write-wins path added.
- **Lauren Tan test.** Every PR names a root cause and shows or describes a failing check on the old code. No check was removed without a replacement. Checks that were edited: #311 (narrowed, disclosed), #317 (stronger), #318 (same strictness), #325, #326, #329, #330 (re-pointed or extended, same guarantee). #318's first test-only run failed for the wrong reason and was honestly excluded from the "before" proof.
- **Gate #10 (runway).** Clean, see the summary. Two small notes: #325 drops a photo address outside Firebase Storage and an off-list note status on pull (follow-up 8), and #311 limits background photo download to houses opened in the last 14 days (the cloud copy is untouched).
- **Gate #11 (brief for money, sync, rules, auth, offline).** Only #311 cites Peter's approval by name and time. #312, #321, #324, #326, #327, #328, #329 touch money, rules, auth or offline and cite the 2026-12-16 launch audit finding instead of a brief. Peter approved each merge, so this is a paperwork gap, not a rule break. See follow-up 10.
- **Scope, solo-runnable, fast and lean.** No scope creep into estimating, CRM and the like. Friction: seven PRs claimed 2.614.0 at once, so the PR titles of #325 to #330 name versions that did not ship (they shipped 2.615.0 to 2.620.0). #324 needs a force re-run of the deploy, and #329 adds a function that needs a plain deploy. See follow-up 9.

## Follow-ups, in priority order

Each item is a recommendation for a future PR or a step for Peter. Nothing here was changed in this audit.

### 1. Raise buttons to 48px and teach the tap-size check the difference (from #318). Priority: high

**What is wrong.** Hide on the homeowner Upgrades and payments, the calendar previous and next buttons, and Today answer a tap across about 44px. The North Star says buttons are 48px and only tight grids such as calendar day cells may use 44px. The measuring check (`app/qa-tapsize.js`) and the `.hit44` helper (20 uses in `app/plumb.html`) are all built on 44, so every earlier tap fix has the same ceiling.

**Recommendation.** One small PR: (a) make the check ask for 48 on buttons and primary actions, with a short named list of 44px exceptions (calendar day cells, tight dot rows); (b) raise the buttons that now fail (start with the three from #318) and keep the invisible tap-area trick so nothing looks different. Test-first: the check fails on today's app, then passes. Run through Agency or Peter for the Settings link that #318 left because it has no room.

### 2. Close the links of houses deleted before #324 (Peter's step). Priority: high

**What is wrong.** #324 closes crew links when a house is deleted from now on. A link a teammate made on a house deleted earlier still shows the address, job and notes (up to 400 days) until someone runs the manual `Retire leftover packets` workflow. The PR did not run it.

**Recommendation.** Peter runs `Retire leftover packets` once. Also, the PR said the Functions deploy needs a re-run with force ticked because of two new retried triggers. Confirm both triggers exist in the live project. Longer term, make the deploy workflow handle new retried triggers without a manual force, so a deploy never needs a human decision (Gate #11, near-zero support).

### 3. Scan live notes and logs before publishing the F1 rules (#321). Priority: high

**What is wrong.** The new rules refuse a note unless its `data.id` matches its record id (letters, digits, - and _) and a log unless it sits under `d` plus its date. A real older record with a different id shape would have its next edit refused, and a crew would see "Not saved" on a note they could edit yesterday. The PR says old phones still write in the right shape, and names the 2.612.0 phone version, but the F1 app fix shipped as 2.615.0, so that wording is stale.

**Recommendation.** Before Peter runs `Publish rules`: run the read-only scan #321 offers over live notes and logs, and also check what a phone with queued offline notes would send. Publish only after the scan is clean. Write the order into the PR for Peter: app live, scan clean, then publish.

### 4. Agency words and a real-phone check for the QuickBooks connect (#326, #329). Priority: medium

**What is wrong.** #326 added three stand-in lines (ended connection, "Connect again", and the send message). #329 added `QB_FINISH_WORDS` (connected, not connected, sign in to finish, did not connect, how to connect your own) and a hand-off page line. All are marked for Agency but are live. Separately, #329 admits an iPhone Home Screen builder lands in Safari after Intuit sign-in and must sign in to SitePlumb there within 5 minutes. That is a lot to ask of an older builder, and it was not tested on a real phone (QuickBooks is still sandbox). The `qbStates` clean-up (a Firestore TTL) is also left to Peter.

**Recommendation.** Send the nine lines to Agency in one batch and replace them in one PR. Before the first real QuickBooks builder, test the Home Screen path on a real iPhone, and if it fails the older-builder test, consider a "stay signed in" return (a one-tap sign-in on the hand-off page). Peter decides on the TTL setting.

### 5. Keep a half-typed Field Note when Back is pressed (#316). Priority: medium

**What is wrong.** Back closes Field Notes like Cancel, so a note typed with one thumb is cleared by one accidental swipe. Before #316 the same swipe left the app, so this is not a new loss, but Back is far easier to hit than Cancel. Field Notes in three taps should not cost a note to a stray swipe.

**Recommendation.** Keep the draft on Back (and on tap outside), and clear it only on Cancel or after a save. Test-first: type a note, press Back, reopen, the words are there.

### 6. Give a stale homeowner phone a way out of "History is not available yet" (#330, #331). Priority: medium

**What is wrong.** After the F11 rules publish, a homeowner phone older than the #330 build gets a History list with no content and no next step until it happens to update. #330 knows this and notes it. It is a dead end.

**Recommendation.** Two cheap levers: publish the F11 rules a few days after #330 is live so most phones have updated, and have the error line offer a reload ("Update" or "Try again"). The second needs Agency words. Peter's call on timing.

### 7. Restore the strict form of the C1 sign-out check (#311). Priority: low

**What is wrong.** The old check said no photo file is deleted and the upload list is unchanged. The new one says three named things are not deleted. It is still a good check, and the body says why, but a deleted waiting photo under a different key would not trip it.

**Recommendation.** Make the check assert that every waiting photo's key is still in the store after sign-out (compare the list before and after) instead of three named keys.

### 8. Leave a trace when a record is dropped on pull (#325). Priority: low

**What is wrong.** `syncRecSafe` skips a record with a bad id or date and removes a bad photo address or status silently. It is the right behaviour ("blank is better than a guess"), but a real record that fails the new pattern would disappear with no sign.

**Recommendation.** Count dropped records and log one line per pull in the event log, so the owner Workbench can show "3 records skipped". No customer words needed.

### 9. Small items from #322, #323, #328 and the release process. Priority: low

- #322 bundled F12, MB11 and MB7 in one PR. Prefer one finding per PR so each can be reverted alone.
- #323: if the homeowner's house was deleted, the typed concern is discarded with only "Not saved". The house is gone, so this is defensible, but "Not saved" gives no next step.
- #328: a cost under one cent is silently not sent, and a phone that sends no time zone gets Michigan time. Fine for the pilot. Note it for the first builder outside Michigan.
- Seven PRs claimed 2.614.0 at once. PR titles for #325 to #330 name versions that did not ship. Consider a small check that the PR title version equals the version in `app/plumb.html`, or drop the version from titles.
- Two changelog lines are not plain builder words: 2.614.0 ("F9 ... closes on the server") and 2.611.0 ("44 points"). Reword the next time those lines are touched.

### 10. Say which brief covers each money, rules, auth or offline PR. Priority: low

**What is wrong.** CLAUDE.md says these changes need a brief from Peter. Only #311 names one. The others cite the 2026-12-16 launch audit finding.

**Recommendation.** Add one required line to the PR template for these areas: "Brief: <where Peter asked for or approved this>". It costs nothing and answers Gate #11 at a glance.

## Is this how Lauren Tan would fix it?

Not applicable as a code fix, because this is a read-only audit. The root cause of the main gap (tap size) is a 44px ceiling baked into the measuring check, and follow-up 1 turns it into an automatic check rather than a note.
