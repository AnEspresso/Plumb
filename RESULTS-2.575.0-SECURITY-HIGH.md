# 2.575.0: the two high items from break-it run 3 (S1 and S3)

Date: 2026-12-07. Branch `claude/2.575.0-security-high`, based on main f6785dd (2.574.0). Peter's decision (12/7, 7:05 AM): "Fix the two high items now, then continue the remaining runs."

**Is this how Lauren Tan would fix it?** Yes. Both holes are one mistake: the rules trusted a fact a phone can write about someone else (who is on a house and as what; who wrote a note, matched by a typed name). The fix moves both facts to something the phone cannot fake (the server's invite stamp; the signed-in uid). Each closed hole is now an emulator check that fails if it reopens. The app's one writer of `members` and its note writers go through levers: a single filter, a single stamp, a push-time backstop. Each lever has sim checks that fail without it (negative controls run). It was proven on the emulator with the real app, old and new, against the old and new rules.

- **Runs 4 and 5 have not started.**
- **Not touched:** S2, S5, S6, S7, S8, F1, the photos-listing item, run-1 L2–L7, run-2 R1–R4, the qbCallback 400 item, and anything from runs 4–5. No workflow file, `functions/**`, `firebase.json` or `storage*.rules` change.
- **PR #190 was not touched.** Its `rulescheck.js` block is folded in here and its report is copied unchanged (`RESULTS-BREAKIT-RUN3-SECURITY.md`).

## What changed and why

### Rules (`firestore.rules` and `firestore-next.rules`, kept byte-for-byte the same)
Which file goes live: `firebase.json` names `firestore.rules`, and Publish rules (`deploy-rules.yml`) publishes exactly that file and `storage.rules`. `firestore-next.rules` is the staging copy. It was identical before and is identical now, and CI checks both. Main's `firestore.rules` is what is live (run 3's report). It was not re-read from production in this run: check-live-rules reads production, so it was not run.

**S1: no phone adds a crew or homeowner, or changes anyone's role.** This is the P-S1 diff from run 3, unchanged:
- `membersAddOnlyBuilders()`: an update may remove anyone. It may add people only as `builder`, and only in a write that removes nobody. No existing entry may change.
- `memberUidsOk()`: a uid joins `memberUids` only with a `members` entry.
- `create`: a new house names only builders, and every `memberUids` entry has a `members` entry.

Crews and homeowners join only through `onInviteClaim`. That trigger uses the Admin SDK, which these rules do not see.

**S3 (and S4): a crew's or homeowner's note or daily log is theirs by uid.**
- `ownNewOk()`: a crew or homeowner creates a note or log only with `data.byUid == uid` and `data.by ==` the name the server stamped for them (non-empty). Before this, a crew's create had no name check at all; that was S4.
- `crewItemOk()` (crew notes and logs, homeowner notes): edit only a record whose `byUid` is theirs, keeping `by` and `byUid`.
- `oldOwnOk()`: the older-record path (see "Older notes" below).

Builder rules are unchanged.

### App (2.575.0)
- **One stamp, `ownRecStamp`** (`app/plumb.html`, next to `noteByName`). For a crew or homeowner, it sets `byUid` (the signed-in uid) and their stamped name on a new record. Every writer calls it:
  - `Data.addItem`: New entry, Field Notes, Raise a concern, Share an idea;
  - `Data.saveLog`: a new daily log;
  - `Sync._keepBoth`: both "Your version" copies.

  Builders' records are unchanged: no `byUid`. A builder's keep-both copy of a crew note drops the crew's `byUid`, so the builders' copy never becomes the crew's.
- **Backstop, `Sync._ownStamp`.** It runs in `_pushOne` before the diff. It stamps any crew or homeowner record signed with their name that the server does not have yet, whatever code made it. It never stamps a record the server already has (that would claim an older note by name, the hole this closes), and never an unsigned one.
- **`noteMine`** (the homeowner's edit gate) matches a note with `byUid` by uid.
- **S1 lever: the house write, the only place a phone writes `members`** (`_pushOne`, meta branch):
  - it keeps the server's role for everyone the server has, and adds only builders;
  - when the same push removes people and adds a teammate, the removal goes first as its own write. The rules cannot check what an added entry is when entries also left.

  Without this, an old local copy, a builder phone's optimistic `approveClaim`, or `backfillJoinedInvites` would send a write the new rules refuse. A refused house write holds every other house change too, so the house would sit on "Not saved" for good.
- **`ensureTeam` and the team branch of `approveClaim`** add a teammate only where the person is not on the house. They no longer turn a crew or homeowner into a builder, the same as the server's claim.
- **Workbench → Refresh usage** now shows each device's app version. The phones already send it (`telemetryBeat` `v`); only the row did not show it. This is how Peter can tell when to Publish.
- Version 2.575.0: `PLUMB_VERSION`, `APP_VERSION`, `SW_CACHE_EXPECTED`, `app/sw.js`, the 4 version lines in `app/sim.js`; `app/index.html` = `app/plumb.html` (`cmp` clean).

### Functions: none
The optional claimStamp name-collision stopgap was **left out**. It needs a `functions/index.js` change: a `users` read inside `onInviteClaim`, and a rename of homeowners whose typed name matches a builder's. It deploys on merge. With the uid rules, it is no longer needed to stop the access part of S3.

It is still the fix for one display-only residual. A homeowner who typed the builder's name at sign-up can sign *their own* new notes "Dean Walsh". Those notes are theirs by uid, and they cannot touch the builder's notes. The GAP line `BREAK-IT 3 (S3): the server stamps the name a homeowner typed…` stays pinned for that. Listed for Peter below.

### Older notes (no `byUid`): the trade-off, and the path chosen
The question: do the new rules lock crews and homeowners out of their own notes from before 2.575.0? The two run-3 invariants (`#15 items: homeowner edits their own note`, `#15 items: crew still edits their own note`) are about exactly those notes.

**Path chosen (`oldOwnOk`):** a crew or homeowner still edits their own older note when **the name matches and the last save of that record was by this same account** (`updatedByUid`).
- Every app since 2.488.0 writes `updatedByUid` on every save, and only a write the rules allow can change it.
- A builder's note was last saved by the builder, so a homeowner whose typed name matches the builder's is refused.
- Such a record never gains a `byUid` this way (no claiming).
- Both `#15` invariants still pass, with fixtures that now carry the `updatedByUid` an older phone wrote.

Residuals (stated, pinned as INV lines):
1. If a builder's phone saved a crew's older note last (for example re-tagging who sees it), that note becomes builder-only.
2. An older note saved before 2.488.0 (no `updatedByUid`) is builder-only.
3. A note someone already tampered with under today's rules (by writing their own `updatedByUid` onto it) stays editable by them until a builder saves it. That hole is open today; this change stops new cases.

New notes from 2.575.0 phones carry `byUid`, so none of this applies to them.

**Does this close S4?** Yes. A crew's new note must carry its own uid and its own stamped name. The S4 GAP flipped. The homeowner-typed-name display residual above is S3's pinned stamp line, not S4.

## Emulator proof
Local Firestore emulator (project `demo-plumb-rules`, JDK at `/workspace/jdk`). No login, no secrets, nothing live.

### Rules suite (`rulescheck.js`, PR #190's block folded in)
- Before (main rules, PR #190 checks): 959 invariants + 34 gaps, PASS.
- After, both profiles (`npm run rules`, `npm run rules:next`): **996 invariants + 27 gaps, PASS.**
- **The new checks bite.** The new `rulescheck.js` was run against main's (live) rules in a /tmp copy. Exactly the 25 new and flipped DENY lines fail, plus one cascade from one of them ("byUid lost"). Every line that allows a crew or homeowner write with `byUid` passes on the old rules too. So the new app's writes are accepted by today's live rules.

### The real app against old and new rules (`s1s3replay.js`, new, committed, run like `f1replay.js`)
It boots the real `app/index.html` (or 2.574.0's) in jsdom, wires the app's own `Sync` to the emulator, and drives:
- **Builder:** open and sync (`ensureMembership`, `ensureTeam`, `Sync`), `ensureTeam` adding a teammate, `removeHomeownerMember`, `removeTeamMember`, `approveClaim` before and after the server stamp, and `removeSub` plus a teammate joining in the same push.
- **Invite claim:** the joiner's own batch, as `redeemInvite` sends it, then the server stamp (Admin, `applyClaimToSite`).
- **Crew:** New entry, an edit of it, a daily log, an edit of its own older note.
- **Homeowner:** Raise a concern, an edit of it, an edit of their own older note.

| Rules | App | Result |
|---|---|---|
| old (main = live) | **2.575.0** | **26/26 PASS.** Every write accepted. Notes and logs carry `byUid`. The builder phone no longer adds a crew before the server stamp (the server does it). |
| **new** (this branch) | **2.575.0** | **26/26 PASS.** Every write accepted. Remove-plus-teammate goes up as two writes. Nothing left "Not saved". |
| **new** | 2.574.0 | **23/23 PASS**, with these refusals asserted (next section). |
| old | 2.574.0 (baseline) | 25/25 PASS. |

Logs: `/workspace/home-redesign/consistency/2.575.0/walk/replay/` (`replay-rules-<rules>-<app>.log`).

### A 2.574.0 phone against the new rules: exactly what breaks
- **A crew's or homeowner's new note, and a crew's new daily log, is refused (no `byUid`).**
  - The phone toasts **"Not saved. You don't have access to change this."**
  - The note **disappears from that phone**: its words are lost and it never reaches the builder.
  - This is the one real cost of publishing too early.
- Edits of their own older notes still work (`oldOwnOk`).
- **A builder on 2.574.0:**
  - `approveClaim` before the server stamp is refused, so the house shows "Not saved" until the next change to that house goes up. That change is accepted and clears it.
  - Removing a crew or homeowner in the same push as a teammate joining is refused ("Not saved") until that phone updates.
- **The update gate does not cover this.** The app's "Update to continue" gate (`settings/money.minAppV`) is for money only. Phones update through the service worker, which checks for a new version every time the app comes to the front with signal (and hourly), then reloads itself. So a phone that opens SitePlumb with signal after 2.575.0 is live is on 2.575.0 within about a minute. A phone that has not been opened since stays on 2.574.0.

## Publish: the exact step for Peter, and when
**When:** after 2.575.0 has been live long enough for every crew and homeowner phone to update. Recommended: at least a few days, and only once the check below shows no older versions.

**How to tell:** on your builder phone, open the Workbench and tap **Refresh usage** ("Who's active, their role and app version, last seen & recent actions"). Each device row now reads role · name · version (for example `sub · Clearwater Plumbing · 2.575.0`).
- When every crew (`sub`) and homeowner (`client`) device seen recently says 2.575.0 or later, publish.
- A device still on 2.574.0 that has been seen recently: wait, or ask that person to open SitePlumb once with signal.
- Builders should be on 2.575.0 too (the `approveClaim` and remove-plus-teammate cases above).

**Publish:**
1. GitHub → Actions → **Publish rules (Firestore + Storage)** → **Run workflow** on **main**.
2. The Rules suite runs first. Then the publish job waits in the **rules-publish** environment: approve it.
3. It reads both live rulesets back and checks they match main.

`storage.rules` is unchanged and goes out as it is.

**check-live-rules:** after this merges and before you publish, Check live rules will say main's `firestore.rules` differs from live. That is expected until you publish.

**Functions:** none changed, so nothing deploys on merge.

## Checks flipped and still pinned (`rulescheck.js`, block "Break-it run 3")
**Flipped (GAP → INV, expecting DENY):**
- S1 ×4: a house created naming someone else as crew; a homeowner added by a plain update; the $5,000 invoice reaching them; a uid added to `memberUids` alone.
- S3 ×2: the homeowner adding their tag to the builder's team-only note; rewriting the builder's shared note.
- S4 ×1: a crew signing a new note with the builder's name.

**New INV lines (each fails on the old rules):**
- S1:
  - in-place role changes refused (crew → homeowner, teammate → crew, homeowner → builder);
  - remove-plus-add-a-crew in one write refused;
  - adding a crew back by hand refused;
  - a create with a role-less uid refused;
  - still allowed: a teammate added by merge, the crew and the homeowner removed, a builder-only create.
- S3/S4:
  - refused: no `byUid` (a 2.574.0 phone); someone else's `byUid`; stamping a `byUid` onto an older note; handing a note away (`byUid` changed); renaming it (`by` changed); the homeowner editing the crew's note; the two older-note trade-off lines;
  - still allowed: the crew's own edit by merge; the builder's edit keeping `byUid`; the crew editing after the builder saved last; a homeowner's and a crew's signed note and log.
- Existing fixtures updated to the 2.575.0 shape: crew and homeowner creates and edits carry `byUid`, and older seeded notes carry `updatedByUid`. The two `records: sub writes items/logs` lines became `… DENIED an unsigned … record` (liveA stamps no crew name).

**Still pinned as they were:**
- S1's uid leak (`packets/{token}.createdBy`, harmless once S1 is closed);
- S3's server name stamp;
- S2, S5 ×2, S6, S7, S8;
- the two photos-listing lines.

## Local suite (2.575.0)
| Check | Result |
|---|---|
| `node subfilter.js` | PASS |
| `TZ=UTC node sim.js` | PASS, 3091 checks (3068 + 23 new) |
| `TZ=America/Detroit node sim.js` | PASS, 3091 checks |
| Negative controls (/tmp copies) | `ownRecStamp` off: exactly the 10 byUid checks fail. S1 lever, split and `ensureTeam` off: exactly the 4 S1 checks fail. |
| `node app/breakit.js` | PASS, 25 crews and 10 homeowners, 2001 doors |
| `npm run rules`, `npm run rules:next` | PASS, 996 invariants + 27 gaps |
| `node functions/runtests.js` | 11/11 |
| `npm run fncheck` | PASS |
| `moneyguard`, `fixmemberrow`, `liverules`, `firestore-read`, `claimstamp` | PASS |
| `s1s3replay.js` ×4 | above |

The new sim section ("break-it run 3: who is on a house, and notes signed by account (2.575.0)") covers:
- every crew and homeowner creator, through the real UI functions;
- the backstop: it stamps a signed new record, never a server-held one, never an unsigned one;
- every new crew record in the push diff carrying `byUid` (the lever);
- builders unchanged, and `noteMine` by uid;
- the Workbench version;
- the S1 house write on the real `Sync._pushOne`, with a recording database:
  - a role flip is kept as the server's role;
  - a phone-added crew or homeowner is dropped;
  - a teammate is added;
  - removal plus teammate goes up as two writes;
  - a removal alone is one write;
- `ensureTeam`.

**2.568–2.574 guards hold:**
- `openChoice` `.own-panel`, the qa.js clipped-header check, the Field Notes i;
- no `backdrop-filter`, `#topInset`, `--top-soft`/`--top-edge`;
- the sign-out push token (2.573.0), the money-sheet role backstop;
- `breakit.js`, the run-2 money levers.

All are asserted by the sim and the ritual, which pass. No pixel baseline was blessed.

## Playwright walk (WebKit, 390×844)
Shots and notes are in `/workspace/home-redesign/consistency/2.575.0/walk/`. Script: `walk-notes.cjs`. It covers this branch on port 8765 and 2.574.0 on port 8766 (before), the local build (`/app/`, which loads as 2.575.0) and the Example build (`/app/?demo=1`).
- **Crew:** house → **Field Notes** door ("Post an update") → sheet **Post an update** → type → **Send to builder** → toast "Added to the record".
- **Homeowner:** **Raise a concern** → type → **Send to builder** → toast "Sent to your builder".
- **Builder:** the house log board shows the notes; **Field Notes** → **Send**.
- All 8 screens are **pixel-identical** before and after. No visual change.
- In real WebKit with a signed-in uid (`after-uid-*`), the saved crew note carries `byUid: walk-crew-uid` and the homeowner's concern `byUid: walk-home-uid`. The builder's own note has none. 2.574.0 (`before-uid-*`) stamps none. The Example build has no sign-in, so it stamps none (nothing there syncs).
- 0 page errors.

## iPhone steps (labels checked in code)
Use the QA accounts on a test house, after 2.575.0 is live. Before you publish, these should all work. After you publish, run them again.
1. **Builder phone:** open SitePlumb with signal. Workbench → **Refresh usage**: your row shows `2.575.0`.
2. **Crew phone (QA crew):** open the test house → tap **Field Notes** ("Post an update") → type a few words → **Send to builder**. You see "Added to the record". The pill does not stay on "Not saved" because of the note. (On 2.575.0 a crew's pill could still show "Not saved" after any note. That was fixed in 2.576.0, see below.)
3. **Homeowner phone (QA homeowner):** home → **Raise a concern** → type → **Send to builder**. You see "Sent to your builder".
4. **Builder phone:** open the test house: both notes are there, under the crew's and the homeowner's names.
5. **Invite (S1):** on the builder phone, open the house → **People** → invite the QA crew with a crew code and redeem it on the crew phone. The crew still joins: the server stamps it. The builder phone shows them once the server has.
6. After you publish, repeat 2–4. Also check that a phone still on 2.574.0 (if any) shows "Not saved. You don't have access to change this." on a new note. That is why Publish waits.

## Found on the way (not changed here; for Peter / run 4)
The replay showed these on **main with the live rules too** (old rules + 2.574.0 app), so this change did not cause them.

**Update 2026-12-17: items 1 and 2 are fixed.** They were fixed in 2.576.0 (#192, `RESULTS-BREAKIT-RUN4-OFFLINE.md`, note numbers across roles). A crew's or homeowner's note now takes a number from its own range (`noteNewId`), and their phone never sends `nextId` on the house record (`metaKeyOurs`). The sim section "break-it run 4: offline and a bad signal (2.576.0)" holds the checks, under both the live and the published rules: "the phone never tries the house record (issue 1 ...)", "homeowner concern after notes it cannot see ... (issue 2)", "issue 2: crew note then homeowner idea, no builder between ...", and the lever "every crew and homeowner note maker numbers from their own range and leaves nothing for the house record". Re-checked on main at 2.601.0: all 107 checks in sim shard 4 pass. With the old numbering put back (every phone moves the house counter), 13 of them fail, these checks among them.

1. **(Fixed in 2.576.0.) A crew's or homeowner's phone tries to save the house record after every new note, and the rules refuse it.**
   - `Data.addItem` moves `p.nextId`, which lives on the house record.
   - `crewHouseOk`/`clientHouseOk` allow only a few house fields for them, so this write is refused.
   - Their pill can then sit on "Not saved" (and toast "Not saved. You don't have access to change this.") even though the note itself saved.
2. **(Fixed in 2.576.0.) Note ids can collide across roles.** Only a builder's phone can move `nextId` on the server, so a homeowner's next note can get the same id as a crew's note they cannot see. It is then refused as an edit of the crew's note. This is sync territory (run 4).
3. The run-3 items not fixed here stay as written in `RESULTS-BREAKIT-RUN3-SECURITY.md`. Of S3's parts, only the claimStamp name-collision stopgap remains (optional, `functions/**`, deploys on merge).

## Files
- `firestore.rules`, `firestore-next.rules`: S1 and S3/S4 (identical files).
- `app/plumb.html`, `app/index.html`, `app/sw.js`, `app/sim.js`: 2.575.0.
- `rulescheck.js`: PR #190's block, flipped and extended.
- `s1s3replay.js`: the app-against-rules replay (new).
- `RESULTS-BREAKIT-RUN3-SECURITY.md` (copied from PR #190, unchanged) and this report.

Nothing live was touched: no production read or write, no rules published, no Functions deployed, no `firebase deploy`, no firebase login, no workflow that touches production.
