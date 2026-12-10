# 2.582.0: the server keeps builder-only details off the house record, and crew time off reaches the builder (Priority 1, rules PR)

Date: 2026-12-09/10. Branch `claude/site-private-rules`, based on main 8d671db (2.581.0, live).
Source: Peter's 12/9 handoff, "Priority 1: house-record privacy cleanup", the **Rules PR** steps, the plan in
RESULTS-SITE-PRIVATE-APP.md ("Proposed for the later rules PR"), and Peter's two 12/9 decisions (crews write their own
time off, builders read it; the specs deadline stays visible to crews and homeowners).
**Not merged here. Rules not published. Peter publishes them himself after merge (steps at the end).**

**Is this how Lauren Tan would fix it?** Yes.
- The root cause is fixed where it lives: the server. Any write that puts a builders-only detail back on the house
  record is refused for every role, the owner included (the owner path has no meta allowlist, so the check sits on the
  write itself, not in `builderHouseOk` as the plan sketched).
- Crew time off gets a real home (its own record, its own rules) instead of hiding the button.
- Every refusal is a rulescheck invariant that failed (or was allowed) on 8d671db, and the app change has a sim section
  that fails on 8d671db. The rules' lists are tied to the app's lists by a sim lever, so they cannot drift apart.
- The expression budget was measured, not guessed, and the measured capacities are pinned as tests.

**Fence kept.**
- No change to the transaction ledger, money math or integer-cents storage.
- No new customer-facing wording. The crew's refused save (until Peter publishes) shows the existing "Not saved" toast.
- No Functions change (nothing deploys to Cloud Functions on merge), no `storage.rules`, no indexes (the crew listener
  is one equality filter; Firestore's automatic single-field index covers it).
- Nothing pushed to main, nothing merged, no rules published, no workflow touching production run. Read-only on production
  (production was not read at all).

---

## Verify-first: the plan vs the code on 8d671db (mismatches)

| Plan / handoff claim | What the code says | Verdict |
|---|---|---|
| Put the four-field check in `builderHouseOk` | `allow update` is `isOwner() \|\| builderHouseOk() \|\| ...`. The owner path has **no meta allowlist** and never reaches `builderHouseOk`, so the owner could still write `avail` etc. | **mismatch.** The check (`housePrivOk`) is on the update itself, for every role, and on create. |
| "Unroll the check for indexes 0-59" (one check per crew row) | Measured in the emulator: one-check-per-row reaches the 1,000-expression limit at **20 rows** (owner) as first written, **38** for a teammate even inlined. The existing update rule already spends about 385 (owner) and 560 (teammate) of the 1,000. | **mismatch.** Rows are checked ten at a time by joining their key lists (`rowKeys`, `List.concat`) and testing once. Measured: 60 rows for owner and teammate. |
| Refuse a new `memberInfo.*.email` (optional in the plan) | Only the owner (and the server's Admin SDK) can change memberInfo. Houses stamped before 2.581.0 still carry every member's email until `strip-member-emails.yml` runs. | Done, for `meta.memberInfo` and the old top-level `memberInfo`. **Limit:** on a house where people still carry an old email, an owner's memberInfo change fits 14 people when 9 carry one (22 when one does). After the strip, 60. **So Peter runs the strip before publishing** (step 2 below). |
| `site-private` is already covered (`docs` aud team is builders only) | `docAudOk('team')` is builder only, `docs` is in `newColl()`. | matches (sim lever pins both rules files). |
| `avail` is the builders' (crew time off, builders only) | Only one path writes time off: the crew's Calendar (`bkSave` → `addAvail`). Builders never add any. On 8d671db that crew write went to the house record's list, which the live rules refuse from a crew; on 2.581.0 the crew's entry was dropped at its next pull. The toast promised "your builder sees it on the calendar". | Peter decided 12/9: crew-writable record. Done (below). |
| Specs deadline | `specsDue`, `specsDueBy` are on crew rows; crews get a deadline notice, homeowners' selection due dates read them. | Kept public (Peter decided 12/9). |
| (not in plan) Adding the crewoff clauses to the A1 allow lines | The emulator's "error pass" (it cannot read the sign-in, so it walks every branch) shares one budget across allow lines. The new clauses pushed an **existing** refused homeowner invoice write (`R2 clientInvOk: homeowner changing amount while approving`) over the limit. | crewoff got its own allow lines, each starting with `recordColl == 'crewoff'`, so on any other record the line ends at once. |
| (not in plan) The legacy root `data` field | `rootMetaOnly()` lets a builder write the old whole-blob `data` field on the house doc, which every member reads. The app only ever deletes it. | **Not changed** (outside the plan). Follow-up for Peter: refuse anything but a delete of `data`. |
| (still open from 2.581.0) | `scripts/heal-member.mjs` writes an email into memberInfo (Admin SDK, so these rules do not see it); claim docs carry the joiner's email. | Not changed (outside this PR's files). |

## What changed

### firestore.rules (and firestore-next.rules, identical)

1. **`housePrivOk(new, old)`** on house **create** and on every house **update** (all roles):
   - `avail`, `inboxToken`, `billers`, `jurisdiction` in meta: a write may keep an old value exactly, or remove it. Never add
     or change one (`privTopKeptOk`: every one of the four the write changes must be gone after it).
   - `meta.subs`: unchanged is fine; a changed list is at most 60 rows and every row's keys are only
     `id, name, specialty, cleared, specsDue, specsDueBy`.
   - memberInfo (meta and top level): unchanged is fine; a changed one is at most 60 people, and either nobody carries an
     email (the cheap case), or each person's email is the one already there (exact, per person).
2. **`crewoff/{id}`** (new strict collection, in `newColl()`), its own allow lines:
   - create/update: only a crew (`sRole() == 'sub'`), outer keys `data, updatedAt, updatedBy, updatedByUid`, data keys
     `id, subName, trade, start, end, note, t, byUid`, `id` is the record id, `byUid` is the writer, `subName` is the name
     the server stamped for that crew on this house, start/end numbers, note up to 1000 characters, trade up to 40.
   - update and delete: only the crew whose `byUid` it is (it stays its own).
   - read: any builder on the house, or the crew it belongs to. Never a homeowner, never another crew. A builder never
     writes or deletes one.

### app (plumb.html, byte-identical index.html)

- New sync list `{f:'crewOff', sub:'crewoff'}`. Crew phones listen with `where('data.byUid','==',myUid)` (what the rule
  allows), builder phones listen to all, homeowner phones never listen. Only a crew phone writes it (`diffSiteOps`).
- `addAvail` on a crew phone writes the entry to `p.crewOff` with its uid and its stamped name (`crewBkName`).
  `deleteAvail` removes from either list. `allAvail` (the calendar, idle crews, conflicts) merges the builders' list and
  crew time off. The crew's own entries count as its own by uid too (`availMine`, `calMine`, the Remove button).
- The builder's existing "blocked time off" notice fires when a crew's time off arrives.
- A sync list is never part of the house record (`metaKeyOurs`), so `crewOff` never rides meta.
- Version 2.582.0, cache `plumb-v2.582.0`, APP_VERSION raised.

## Tests

### rulescheck (Firestore emulator, local JDK)

New block "2.582.0" plus a second crew persona (`sub2`). 105 new invariants: 996 → **1101 invariants + 27 gaps, PASS**,
production and next profiles.

**Fail-first, against the 8d671db rules** (scratch copy, the new rulescheck): **71 of the new lines fail**:
- 51 because 8d671db **allowed the write** (the holes this PR closes), for example:
  ```
  x 2.582.0 (1) owner DENIED adding meta.avail to the house record (moved house)        [allowed on 8d671db]
  x 2.582.0 (1) teammate DENIED changing the old meta.inboxToken still on a house record [allowed]
  x 2.582.0 (2) owner DENIED a crew row carrying phone                                    [allowed]
  x 2.582.0 (2) teammate DENIED a crew row carrying email                                 [allowed]
  x 2.582.0 (2) owner DENIED 61 crew rows (rules check 60)                                [allowed]
  x 2.582.0 (3) owner DENIED writing an email onto a crew in memberInfo                   [allowed]
  x 2.582.0 (3) owner DENIED an email in the old top-level memberInfo                     [allowed]
  x 2.582.0 a builder DENIED creating a house carrying crew time off                      [allowed]
  x 2.582.0 (4) owner DENIED writing a crew's time off                                     [allowed]
  x 2.582.0 (4) teammate DENIED deleting a crew's time off                                 [allowed]
  ```
- 4 crewoff reads 8d671db **allowed**: homeowner reads/lists crew time off, another crew reads/lists it.
- 4 crew writes 8d671db **refused** that must work: crew writes, moves and deletes its own time off; a second crew writes its own.
- 2 depend on those (the crew's and the teammate's listeners saw 0 records).
- 10 crewoff denials were refused on 8d671db too, but by the generic record rule (crews write only notes and logs), not by a crewoff rule.

The full list is in `walk-rules/logs/rulescheck-new-tests-on-8d671db.log`.

**Already held on 8d671db (pinned now, honest note):** a crew or homeowner adding the four fields, a crew row's phone, or
a memberInfo email to the house record was already refused by their role allowlists, and a teammate could already not change
memberInfo. Those lines pass on 8d671db by design. (A first run looked like they failed there; that was the owner's
earlier, allowed write having put the same value on the server. Each role now writes its own value.)

**Still allowed (pass on both):** deleting the four fields (the 2.581.0 move, owner and teammate), saving a house with an
old value left as it is, the specs deadline on a crew row, a member stamped without an email, renaming a member who still
has an old email, removing an old email (what the strip does), a builder creating a house with public crew rows.

**Capacity (measured, pinned with margin):** 60 crew rows on a teammate's save; 60 people (no email); 40 crew rows and 25
people in one owner save; 6 of 11 people still carrying an old email. Measured maxima on the same house shape: one save
changing both lists takes 60 rows with 15 people, 50 with 25, 40 with 35, 30 with 45 (claim approval changes memberInfo
only; both lists change together only when an offline queue batches edits).

### sim (jsdom, netfake with the crewoff write rule modelled)

New section `crew time off (2.582.0)`, 20 checks. On 8d671db (old worktree, same section): **13 of 20 fail**, no harness error:
```
x it is written as the crew's own time-off record (sites/{id}/crewoff/{id}) ...   [[]]
x the builder phone gets it: the crew's time off is on the builder calendar ...   [[]]
x scheduling sees it: the crew is not offered as free on a blocked day (idleSubs) [["Clearwater Plumbing","Brightpath Electric"]]
x crew time off added while the builder phone is open: on its calendar at once, and the builder gets the "blocked time off" notice
x rules not published yet: the crew's write is refused, set aside and shown with the usual "Not saved" words ...
x firestore.rules / firestore-next.rules: crew time off is a strict collection with its own lines ...
x rules and app agree on the public crew row / on the builders' four fields
x a crew time-off entry carries only the keys the rule takes (addAvail on a crew phone)
```
The 7 that pass there have nothing to break on 2.581.0 (toast words, house record clean, homeowner and other crew hold none, the remove path is empty).
Earlier checks updated for the new list (same intent): the sync-scope and sync-gate collection lists (12 → 13 lists),
f2-money-off-crew's per-role lists, and the G3 notice-scan source match.

## Ritual (on the head)

| Step | Result |
|---|---|
| Version | 2.582.0 in `PLUMB_VERSION`, APP_VERSION raised, `SW_CACHE_EXPECTED` and `app/sw.js` CACHE `plumb-v2.582.0`, sim version asserts. Version text has no apostrophe, semicolon or backslash. |
| Parity | `cp app/plumb.html app/index.html && cmp`: identical |
| CI scans + `node --check` | clean (cjk 0, dbl 0) |
| `node subfilter.js` | PASS |
| `TZ=UTC node sim.js` | **3360 checks, PASS** (2.581.0: 3340) |
| `TZ=America/Detroit node sim.js` | **3360 checks, PASS** |
| `node breakit.js` | PASS (2001 doors, 25 crews, 10 homeowners) |
| `node dupdefs.js` | PASS |
| `node functions/runtests.js` | 11/11 |
| `npm run rules` / `npm run rules:next` | 1101 invariants + 27 gaps, PASS / PASS |
| Screenshot QA | Playwright WebKit walk below. `qa.js` pixel baselines run in CI; no CSS or markup changed; nothing blessed. |

## Playwright walk (WebKit, iPhone 13, 390x844, local build)

`/workspace/home-redesign/handoff-12-09/walk-rules/`, script `walk-rules.cjs`, notes `walk-notes.json`. Local build in real
mode, Sync on the sim's fake Firestore with the crewoff rule modelled. Every Google, Firebase, siteplumb.com and weather
host blocked (11 requests). 0 page errors.

| Shot | What it shows |
|---|---|
| 1-crew-calendar-before | crew's My schedule, nothing blocked |
| 2-crew-block-time-sheet | Block time off, Dec 10-11, note |
| 3-crew-calendar-after-save | Dec 10-11 striped. Toast "Time blocked — your builder sees it on the calendar". One write: `h8/crewoff/av_…` (byUid uS, subName Clearwater Plumbing). House record has no time off. |
| 4-builder-calendar-month | Dec 10-11 hatched on the builder calendar. Builder listens to all crew time off and wrote none of it. |
| 5-builder-day | "Clearwater Plumbing — unavailable · Dec 10 – Dec 11 · Larch job ran long, back Thursday", and "1 idle this day" (only the other crew). |
| 6-homeowner-calendar | nothing: no crewoff listener, no entry, the note nowhere in its state |
| 7-other-crew-calendar | nothing of the first crew's: its listener asks for its own uid only |
| 8-crew-save-refused-rules-not-published | the published rules today: the save is refused and the usual "Not saved. You don't have access to change this." shows; the entry stays on the crew's phone |

(Walk-only: the sign-in screen is hidden because the fake phone has no saved sign-in. In shot 8 a second crew's listener is
still attached from step 7, a walk artifact: the re-seed skipped closing that phone.)

## For Peter

**What to publish:** `firestore.rules` from main after this PR merges (`storage.rules` is unchanged and goes out as it is).

1. **Merge** this PR (Projects Manager, `plumb-merge.sh`). The app 2.582.0 goes live with the site. No Functions deploy.
   Until you publish the rules, a crew's Block time off is refused by the server and the crew sees "Not saved" (the usual
   words); nothing else changes. So publish soon after merging.
2. **Run the email strip first** (it makes every house the cheap case for the new memberInfo check):
   1. GitHub → Actions → **Strip member emails (one-time repair)** → Run workflow on main, leave the box empty (a dry run). Read the counts.
   2. Run it again and type `WRITE` in the box. It should end with "verified: no house carries a member email".
3. **Publish the rules:**
   1. GitHub → Actions → **Publish rules (Firestore + Storage)** → **Run workflow** on **main**.
   2. The rules suite runs first. Then the publish job waits in the **rules-publish** environment: approve it.
   3. It reads both live rulesets back and checks they match main.
4. **Check it (5 minutes, QA accounts on a test house):**
   1. As a crew: Settings → My schedule → Block time off → pick two days → Save. You see "Time blocked", not "Not saved".
   2. As the builder: Schedule → the two days are hatched; tap the day: "<crew> — unavailable".
   3. As the homeowner: Schedule shows no time off.

**When:** any time after merge. Every builder phone is on 2.581.0 (Peter is the only live user), and 2.581.0 never writes
the builders' details to the house record. A crew phone still on 2.581.0 drops its own time-off entry at its next pull, as
before; once it opens 2.582.0 it works.

**check-live-rules** will say main's `firestore.rules` differs from live until you publish. That is expected.

**Follow-ups (not done here):** refuse anything but a delete of the old root `data` field; `heal-member.mjs` and claim docs
still carry an email; a crew removed from a house leaves its time-off entries behind (builders read them and cannot delete
them; a later builder-delete line would be Peter's call).
