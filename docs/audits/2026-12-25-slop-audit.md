# Slop audit: the pull requests merged Dec 22 to 25, 2026

Read-only. Nothing in the app, the server, the site or the scripts was changed. This file is the whole pull request.

- **Audited:** `main` at `6c3507e` (Dec 25). Line numbers are from that commit.
- **Covered:** all 44 pull requests merged Dec 22 to 25. None was unreadable. The list is at the end.
- **Asked for:** dead helpers, duplicated logic, leftover compatibility shims, over-defensive bloat, inconsistent patterns.

## The short answer

**5 cuts survive, 304 lines net.** The two largest also take about 24 KB (about 4 KB compressed) off what each phone downloads with a release.

| # | Cut | Net lines | Risk |
|---|---|---|---|
| 1 | Styles in `app/plumb.css` that nothing uses | 213 | Low |
| 2 | Functions and leftovers in `app/plumb.js` that nothing calls | 67 | Low |
| 3 | The Money screen's grouping and "Not assigned" row, written twice | 11 | Low to medium |
| 4 | Phone picture styles in `phone.css` that no page uses | 8 | Very low |
| 5 | Unused names left in the checks | 5 | Very low |

These four days did not leave much slop. No function added in the window is dead, and no style lost its last user in the window. Cuts 1 and 2 are older code that the file split (#473, #482) carried into the new files whole. They count here because every phone still downloads them.

## How each cut was checked

Each cut was made in a throwaway copy, all five together, and then:

- All 88 test files in `functions/` and `scripts/harness-tests/` passed, before and after. So did five of the seven in `scripts/`. The other two (`ledger-props`, `sync-props`) need a package that was not installed, and fail the same way without the cuts.
- `node app/dupdefs.js` passed.
- Every pattern and quoted string in the checks (about 43,000, `app/sim.js` and the browser checks included) was searched for in the old and new page. Every change in a count was looked at. Two real problems turned up and the cuts were redrawn around them. What is left is either a check that a word is absent or a very common pattern with one match fewer.

**Not run:** the sim, `moneyflows`, the rules check and the browser walks. They need the project's packages. Whoever makes a cut must run `npm run sim` first, and the browser walk for cuts 1 and 3.

---

## Cut 1. Styles nothing uses

- **Where:** `app/plumb.css`, 200 whole rules and 10 parts of shared rules, between lines 170 and 3711.
- **Came from:** older screens. #473 moved them into the new file.
- **Proof:** none of these 108 names appears in `app/plumb.html` or `app/plumb.js`, the only page and code that use this file. Names built in code from a prefix were searched for too (that is why `loginSelect__ss` stays).
- **Kept on purpose:** `sel-rm`, `sel-money`, `td-soontx`, `pkt-ho`, `pkt-due` and `is-blocked`. No screen uses some of them, but a check reads each one.
- **Exact cut:** delete every rule whose selector needs one of the names below. Where a rule lists several selectors, delete only the dead one (for example `.bgt-cnt:hover` on line 1402).
- **Saves:** 213 lines, 20,010 bytes, about 3 KB compressed.
- **Risk:** low. The way it goes wrong is a name put together in code that the search missed.
- **What would catch a mistake:** the sim's style checks and the browser walks (`app/qa.js`, `app/qa-walk.js`, `app/qa-tapsize.js`).
- **The lever:** add a check that every class in `plumb.css` is named in the page or the code, with a short allowed list. `dupdefs.js` already does this for functions, and it is why no new dead function got in.

<details><summary>The 108 names</summary>

`bgt-big`, `bgt-card`, `bgt-cnt`, `bgt-em`, `bgt-mini`, `bgt-sub`, `bgt-toggle`, `bk-invite`, `bk-pkt`, `bk-pkt-btn`, `bk-pkt-d`, `bk-pkt-i`, `bk-pkt-row`, `bk-pkt-t`, `cal-chips`, `cap-btn`, `cap-hint`, `capture-card`, `card-lift`, `cl-hero`, `cl-photogrid`, `cl-stat`, `cl-stats`, `cl-track`, `ct-cat`, `ct-cat-b`, `ct-cat-h`, `ct-rec`, `daylog`, `dotsep`, `eb-line`, `fday-list`, `feedback-list`, `foot-deck`, `fseg`, `gp-dates`, `gp-ok`, `gp-site`, `gp-u-what`, `gp-u-when`, `hdr-col`, `ho-due`, `jc-top`, `jump-row`, `jump-target`, `liveControls`, `offscreen`, `on-tour`, `ondeck`, `orient-dots`, `ov-allpill`, `ov-company`, `ov-company-chev`, `ov-openchip`, `ov-sig`, `ov-stat`, `ov-summary`, `ov-whisper`, `ovt-count`, `ovt-open`, `ovt-sep`, `pkt-doc`, `pkt-gap`, `pkt-sign`, `pkt-sign-btn`, `pkt-sign-row`, `pkt-vis`, `pstat`, `row-thumb`, `s-delivered`, `s-installed`, `s-ordered`, `s-pending`, `s-selected`, `sel-ops`, `sel-stat`, `sel-summary`, `set-sub`, `signoff`, `site-summary`, `spec-group`, `spec-head`, `spec-need`, `ss-bar`, `ss-card`, `ss-cards`, `ss-name`, `ss-next`, `ss-num`, `ss-pct`, `ss-row`, `ss-stage`, `ss-stat`, `sv-banner`, `sv-cap`, `td-act`, `td-go`, `td-histbtn`, `td-more`, `td-when`, `title-row`, `tour-card`, `tour-dots`, `tour-exit`, `tour-mute`, `tour-row`, `tour-text`, `va-m`

</details>

## Cut 2. Functions and leftovers nothing calls

- **Where:** `app/plumb.js`.
- **Came from:** older code. 17 of the functions are already on the "listed for Peter" list in `app/dupdefs.js:255` since 2.580.0. #482 moved them.
- **Proof:** a whole-repo search (page, code, tests, scripts, workflows, server) finds each name only where it is defined, on that list, and in the 2.580.0 results note. No button, string or saved data names one.
- **Exact cut:**
  - **19 functions:** `jumpToSubs` 4353, `subsFromOverview` 5451, `openSubsRoster` 5453-5455, `onDeckGo` 5514-5521, `pickHouseThen` 5590-5592, `nyOpenQ` 5756-5762, `toggleSoon` 6814, `stripForSync` 9316, `pushToBackend` 10080, `subscribeBackend` 10081, `selAllowanceAmount` 10341, `repriceAllowances` 10359, `tourResumeIfNeeded` 12207, `tourWaitReady` 12236-12255, `tourBeat` 12256-12258, `jumpTo` 16171, `closePick` 17371, `gpChgNext` 19530, `pickFileRoom` 21699.
  - **6 values:** `PERMIT_NEXT` 151, `_phPassed` 2925, `_soonOpen` 6813, `SEL_NEXT` 14444, `_fileToRoom` 21693, `FILE_ROOMS` 21694.
  - **3 updates to things that are no longer on the page:** `tourMuteRender` 13578 and its call on 13577, `updateFabBadge` 21961 and its calls on 21957, 21966 and 22044, and the `todayDate` line 22033.
  - In `app/dupdefs.js:255`, take the 17 names off the list, which leaves 10. In `app/sim.js:11534`, lower the limit from 27 to 10, so the check gets stricter.
- **Saves:** 67 lines, about 4 KB.
- **Risk:** low. `repriceAllowances` and `selAllowanceAmount` sound like money, but nothing runs them.
- **What would catch a mistake:** `dupdefs.js` and the sim, which loads the whole page.
- **Not in this cut:** `openIdleSites` and `openSchedule`. The trial showed why. See "Your call".

## Cut 3. The Money screen's groups, written twice

- **Where:** `app/plumb.js` 11203-11211 and 11218-11220 (the phone list, `renderBudget`), and 11692-11700 and 11715 (the desktop table, `budgetTableHTML`).
- **Came from:** older code. The two copies of the "Not assigned" row had already drifted: the phone showed the new QuickBooks mark and the desktop still drew the old one, until #514 fixed the desktop copy. That is the cost of keeping two.
- **Proof the copies match:** both group the lines by stage or trade, put unknown ones under "Other" and skip empty groups. The unassigned row is the same text in both. The only difference is the white panel around it on the phone, which stays where it is. With the shared version in place, 4,000 made-up budgets (missing, blank and unknown stages and trades) gave exactly the same page as today, phone and desktop.
- **Exact cut:** add `costGroups(lines)`, which returns each group's label and lines, and `costUnassignedRowHTML(a)`. Call both from both screens.
- **Keep:** the loop variable must stay `g` with `esc(g.label)`. `app/sim.js:3987` reads that line.
- **Saves:** 11 lines. The real gain is that the next change to a cost row is made once.
- **Risk:** low to medium. It only draws the page and no sum changes, but it is the Money screen, so it needs a brief from Peter.
- **What would catch a mistake:** `app/sim.js` 1402-1632, 3842-3845, 3987, 6043 and 6094, and `app/moneyflows.js:1113`.

## Cut 4. Phone picture styles no page uses

- **Where:** `phone.css` 46-48 (`.seg`), 53-54 (`.cam`), 55 (`svg.ic`) and 57-58 (`.kv`).
- **Came from:** #509, which added the file.
- **Proof:** only `index.html` and `pitch-a.html` load `phone.css`, and neither has any of these four. `dates.js` does not add them.
- **Exact cut:** delete those 8 lines.
- **Risk:** very low. Website only.
- **What would catch a mistake:** `siteTokens.test.js`, `siteLimitsPhone.test.js` and the site scroll check.

## Cut 5. Unused names left in the checks

- **Exact cut:** delete `grab` at `app/sim.js:12958` (#457), `hasEs` at `app/sim.js:13522` (#471), `cl` and `NOT` at `app/sim.js:14021` (#531), `wait` at `app/qa-walk.js:45` (#434), `path` at `app/qa-offline.js:97` (unused since #473) and `fs` at `app/dupdefs.js:21` (unused since #482).
- **Proof:** each is defined and never read in its scope. The `cl` used a few lines below 14021 is a different one, defined inside the page.
- **Saves:** 5 lines. No check is removed.
- **Risk:** very low.
- **What would catch a mistake:** the same files fail at once if a name was needed.

---

## Your call, not counted above

True, but each needs a decision.

1. **Reading old releases (#482).** `versionSource` in `scripts/lib/release.js:40` still reads the version from the page for commits made before the code moved to `plumb.js`. No open pull request is that old. Dropping it saves 32 lines, but 25 are its tests, and bots may not remove a check without your word. **Recommended:** drop it next time those scripts are open.
2. **Two sheets no button opens.** "Idle houses" (`plumb.html:312`) and "Schedule, all houses" (`plumb.html:1008`). Checks lean on both (`sim.js:2054` and `12360`, `installSteps.test.js:91`). **Recommended:** decide whether you want either back. If not, remove the sheet, its code and those checks together.
3. **`concepts/` (#487, #489, #491).** 13 MB and 4,924 lines of page drafts. They never ship. The plan says to keep C's illustrations and your house 1 pick, and `concepts/draw/build.mjs` makes the live drawing. **Recommended:** keep those, remove concept B and house 3 when you are sure.
4. **`scripts/rebumpVersion.js` (#469).** 101 lines with its test, to pick a patch number. Its own pull request says it can go if you do not need patch numbers. Later pull requests used `npm run rebump`. **Recommended:** ask Grok's box if it calls it, then drop it.
5. **The release history inside the app.** Line 7 of `app/plumb.js` is a 15 KB comment (about 6 KB compressed) that every phone downloads and every bump makes longer. `rebump.js` reads it, so it is a small redesign and not a cut. **Recommended:** move it to its own file that does not ship.

## Dropped after the second pass

Each looked like slop and did not hold up.

**Disproved by trying it**
- **One shared "credit" helper (#514).** `houseRetire.js:117`, `receipts.js:103` and `push.js:158` look the same. They differ in one rare case. If a saved amount is not a number, such as a lone space, the house PDF prints `$0.00` today and would print `$NaN.NaN` with a plain shared version. No test caught that. Guarding against it uses up the two lines saved.
- **The old-answer branch in the QuickBooks export (#514).** `exportCosts.js:155` still takes a plain text id, which only test stand-ins return. Removing it saves no line, touches the money path and broke `exportCosts.test.js` until the stand-ins changed too.
- **`packetReply` and `deliver` (#460).** Two lines of overlap. `push.test.js` checks both on purpose.

**Real guards, left alone**
- The `sw.js` fallback for the styles and code (offline).
- Time limits and transactions in invoice approval, packet answers and the punch link.
- Whole-cent tolerances, the voided-payment mark in draws, old QuickBooks marks and old approvals (saved data still has them).
- The spelled-out punch fields in the rules. Rules have no loops.
- `openItems` on old packet links. Phones still hold those links.
- The staged homeowner items switch. It is a live setting.

**Checked by a required test**
- `--top-soft` is always `0px`, but the sim and `qa-iphone.js` both read it.
- The zero-size tap area on the Example bar buttons. The sim checks for that class.
- The old-page branches in the test loaders. They let a check be shown failing on an old release.

**Too small or meant to be there**
- 119 unused spacing and color steps such as `mb-6` and `px-7`. They are part of a full scale, one short line each.
- Unused size names in `p.css` and `plumb.css`. Same reason.
- The punch order and the homeowner punch test, each written twice. Two lines, and moving them touches privacy code.
- The early `esc` in `p.html`. The page needs it before its main code loads.
- One branch in the crew calendar that cannot run (`p.html:362`). One line, and older.
- Repeated "are you offline" tests. Mostly older, and a helper would be longer.

## Checked against the North Star

Gate lines that apply: simpler and not busier (2), offline (6), stays in scope (7), best practice without needless code (9), test-first (11). Cuts 1, 2, 4 and 5 pass: nothing on screen changes and the download gets smaller. Cut 3 passes with a brief from Peter. The other lines do not apply, because no screen, word, role or saved record changes.

For home building, the gain is on site: a smaller app opens sooner on a weak signal, and a cost row cannot read one way on the phone and another at the desk.

## Suggested order

1. Cuts 4 and 5 together. No app release needed for `phone.css` or the checks.
2. Cut 2, with the stricter limit.
3. Cut 1, with the new unused-style check.
4. Cut 3, after Peter's brief.

## Pull requests read

#434, #435, #441, #444, #446, #447, #449, #452, #454, #457, #460, #462, #464, #469, #471, #473, #475, #480, #482, #485, #487, #489, #491, #492, #501, #504, #506, #509, #510, #512, #514, #516, #518, #521, #522, #523, #524, #525, #529, #530, #531, #533, #536, #537.

#522, #524 and #525 were written by Duet and got the same pass. No cut comes from them.
