# 2.581.0: builder-only house details leave the house record (Priority 1, app PR)

Date: 2026-12-09. Branch `claude/site-private-app`, based on main 8b8e17c (2.580.0).
Source: Peter's 12/9 handoff, "Priority 1: house-record privacy cleanup", App PR steps 1 to 9 only.
**This PR is not merged here. The rules PR comes later, after Peter's gate.**

**Is this how Lauren Tan would fix it?** Yes.
- The root cause is fixed in one place. One function (`housePublic`) decides what the house record may carry. It is used both for what a phone sends (`metaOf`) and for what a phone keeps as its sync base, so a private field can never look like an unsent edit.
- New crew-row keys are private by default.
- The move is gated in the sync engine: nothing is deleted until the private copy is confirmed.
- Every rule here is a sim check or lever that failed on 8b8e17c, including a mutation that shows the loop check bites.

**Fence kept.**
- No change to the transaction ledger, money math or integer-cents storage.
- No customer-facing wording changed. The new record's internal name "Builder only details" never shows on 2.581.0 phones; see the note on older builder phones below.
- No change to `firestore.rules`, `storage.rules`, the `-next` rules, `firestore.indexes` or `firebase.json`.
- Nothing was pushed to main or merged, no rules were published, no Functions were deployed, and no workflow touching production was dispatched. The strip workflow was never run.
- **`functions/lib/claimStamp.js` changed, so Cloud Functions deploy automatically when this PR is merged** (`deploy-functions.yml` runs on push to main for `functions/**`).

---

## Verify-first: handoff claims vs the code on 8b8e17c

| Handoff claim | What the code says | Verdict |
|---|---|---|
| `subs[].phone, email, contact, address, website, license, notes` | `saveSub` writes exactly these seven (plumb.html `saveSub`) | matches |
| metaOf sends only `id, name, specialty, cleared` per crew | Crew rows also carry **`specsDue` and `specsDueBy`** (the specs deadline). Crews get a "Specs deadline" notice from it (aud `sub:<name>`), and the homeowner's selection due dates read it (`selDue…`, line ~21626 on 8b8e17c). | **mismatch.** Kept both on the house record (public list = id, name, specialty, cleared, specsDue, specsDueBy). Dropping them would change what crews and homeowners see, which is Peter's call. Every other key is private by default. |
| `avail` (crew time off) is builders only | A **crew phone can block its own time** (Calendar, `bkSave` → `addAvail`, toast "Time blocked — your builder sees it on the calendar"). In live, that write was **already refused** by `crewHouseOk` (crews may change only `packetWork`), so it never reached the builder. | Pre-existing gap. Now the crew's local entry is dropped at the next pull instead of showing "Not saved". **Decision for Peter:** give crew time off a crew-writable record (a rules change), or hide that button for live crews. |
| `inboxToken`, `billers`, `jurisdiction` | Read only on builder screens: import / forward-help (`inboxFor`), Invoices → Invoice alerts (`billersOf`, Notify aud `biller`), Build → Permits (`renderJurisdiction`). No Function, script or worker reads them (grep of `functions/`, `scripts/`, workflows, /workspace). | matches; nothing server-side breaks |
| `load()` | Every phone **generated** an `inboxToken` and a default `jurisdiction` at start-up (plumb.html line 6498), so a crew phone held them even if the server never sent them. | not in handoff; fixed (real mode, non-builder: dropped and never generated) |
| memberInfo email writes "about 6991, 8609 and 8625" | On 8b8e17c they are at **8320** (`backfillJoinedInvites`), **9937** (team join in `approveClaim`) and **9953** (`approveClaim`). The handoff's numbers are from an older file. | line numbers mismatch; the three writes are confirmed |
| A member's own email comes from Firebase Auth | `liveRoleFromSites` (8249, 8251) copied `memberInfo[uid].email` into the session member; nothing reads `member.email`. | now reads `state.session.auth.email` |
| Who reads `memberInfo.email` | No rule (`firestore.rules` reads `memberInfo` only for `rpRole`, `owner`, `gates`, `name`, `subId`). Money gates (`moneyOk`, `push.js`, `receipts.js`, `exportCosts.js`) read gates only. `paperTrail.js` and `archiveSite.js` read `name`; `paperTrail` gets emails from Auth (`emailOf`). `claimStamp.js` wrote it and never read it. | safe to stop |
| Also writes memberInfo email | `scripts/heal-member.mjs` (one-off admin repair) writes `email` into memberInfo. The **claim docs** `invites/{code}/claims/{uid}` hold `email` (the app sends it, line ~10032). | not in handoff; **not changed** (outside this PR's file list). Follow-up: drop `email` from heal-member and from the claim doc. |
| 2.526 `siteRecList` pattern "about line 13790" | `siteRecList` at 13790, docs records `site-access` (aud subs) and `site-team` (aud team) | matches |
| sync shadow `sh.mk` "about 12500" | `sh.mk` is set at about 12502 (push) and 12927 (pull). It holds **hashes only**, so it cannot tell whether a crew row carries private keys. | Added `sh.mkp` (which old fields the server's house record still carries, set at each pull). `sh.mk` is now the hash of the public view. |
| `metaOf` "about 13958" | 13958 | matches |
| docs with `aud:'team'` are builder only (rules 707–764) | `docAudOk('team')` is true only for `sRole()=='builder'`. `docs` is in `newColl()`, so the generic member read never applies. Writes go through `docWriteOk` (a builder, aud in the four). The app's crew and homeowner docs listeners ask only for `subs/all` and `homeowner/all`. | matches; **no rules change needed** for site-private. Pinned by a sim lever against both rules files. |
| Merge "compare metaOf(p), not p[k]" | Correct for fields a phone sends. For fields it never sends (old copies of `siteAccess`/`siteTeam` on legacy house records), `metaOf` drops them, so comparing it made **every pull look like an unsent edit** (found by the 2.527.1 key-order check). | compare `metaOf(p)[k]` only where `metaKeyOurs`, else `p[k]` as before |
| (not in handoff) F-1 legacy-invoice reorder | On a house with old `meta.invoices`, `_pushOne` moves the house write to the front, which put it **ahead of site-private**. The gate held the move one push (safe, but slow). | the reorder now places the house write after site-private too |
| `app/node_modules` | A symlink tracked on main since 2.476.0 (`→ /workspace/qadeps3/node_modules`) | untouched; no new symlink committed |

## What each step does

1. **One builders-only record** `sites/{id}/docs/site-private`, `aud:'team'`: `{id,kind:'house',aud:'team',n,crew:{<crewId>:{private fields}},avail,inboxToken,billers,jurisdiction}`.
   - It is a structured entry in `siteRecList` (`priv:true`).
   - `sitePrivKeys`, `sitePrivTake`, `sitePrivRow` and `sitePrivApply` start at plumb.html line 13873. Both sides use one canonical key order (`_stable`), so the server's copy and the phone's compare as text.
2. **Written whole**: `ref.set(...)` with no merge (line 12541), so a cleared field leaves the server. The sim checks a cleared crew note and a removed time-off entry, plus the write's `merge:false`.
3. **`metaOf(p)` = `housePublic`** (13914): no `avail/inboxToken/billers/jurisdiction`, each crew's public row only, and no member email. `metaKeyOurs` is false for those keys, so the 2.580.0 clear path never offers them for deletion.
4. **Builder phones keep the same fields, and screens are unchanged:**
   - The docs listener applies site-private back onto `p.subs[i].*` and the four top fields (`_sitePrivSnap`, 12640). It merges part by part (each top field, each crew entry), with a per-part base (`sh.pp`), so two builder phones editing different details lose nothing.
   - When the house record's crew list arrives, each crew's private fields are kept by crew id (`subsFromHouse`, 13926). A crew entry that arrives before its public row waits in `privCrewHeld` (never sent) instead of being lost.
   - The meta merge compares `metaOf(p)[k]`, and the sync base is the public view, so private fields never look like an unsent edit.
5. **The move** (`_pushOne`, 12496):
   - A pull records in `sh.mkp` which old fields the server's house record still carries. A builder phone holding any is queued to push.
   - The site-private set is ordered before the house write.
   - The house write deletes the four fields and sends public-only `subs` **only if** this phone's base already holds exactly the record it relies on (`op.privH`, confirmed in the shadow).
   - Otherwise nothing is deleted, the crew list is held back, and the next push retries. Ops still go one at a time and continue after a network error.
   - Old copies on the house record are taken by a builder phone only where they are new to it (`_sitePrivOld`), for example a phone still on 2.580.0 writing them again.
6. **Crew and homeowner phones**:
   - After every house-record pull, `sitePrivDrop` removes the four fields and any private crew key, even before a builder has moved them. No phone keeps any member email.
   - `load()` in real mode never generates an inbox token or jurisdiction on those phones.
   - The Example build (demo, one device, role switching) is unchanged.
7. **No member email**:
   - The app's three memberInfo writes no longer include email.
   - The session's own email comes from the sign-in (`liveRoleFromSites`).
   - `claimStamp.js` writes no email for the joiner or anyone else; new asserts are in `claimStamp.test.js`.
   - An email already on the server stays until step 8, because a merge never deletes.
8. **`.github/workflows/strip-member-emails.yml`** plus `scripts/strip-member-emails.mjs`, copying `restamp-crew-names` (workflow plus script):
   - Runs on `workflow_dispatch` only. It is a dry run unless Peter types `WRITE` (`STRIP_CONFIRM=1`).
   - A credential-free `--self-test` step runs first.
   - It loads the money guard, removes only `meta.memberInfo.<uid>.email` (and the old top-level `memberInfo.<uid>.email`) on every house, and prints streets and counts, never an email or a full uid.
   - After writing it re-reads every house and says "verified" or "NOT CLEAN: run again".
   - **Not run.** Run it after 2.581.0 is live and its Functions are deployed.
9. **Sim checks**: section `site-private (2.581.0)`, app/sim.js line 10367. The four handoff checks are marked (a)–(d). Results below.

## The four checks: fail on 8b8e17c, pass on 2.581.0

Run: the new section, with sim.js's preamble, inside a worktree of 8b8e17c (`git worktree add --detach /tmp/oldsp 8b8e17c`, since removed). Result: **28 of 32 fail**. The 4 that pass there are two rules levers, the docs-listener lever, and "after the move, the builder phone still holds every detail" (on 8b8e17c nothing moves). Relevant lines:

```
x (a) crew phone, house record still carrying the builders’ details: it holds none of them … and sends none
x (a) homeowner phone, the same house: it holds none of them either, and sends none  [[{"top":["avail","inboxToken","billers","jurisdiction"],"sub":["s1.phone","s1.email","s1.contact",…
x (a) crew phone that still had the details saved by an older version: gone after its next house-record pull
x (a) after the move: the crew phone and the homeowner phone still hold none of it …  [[{"top":[],"sub":[],"email":["uB","uS","uH","uB2"],…"marks":["dean@example","mike@example"…
x (b) another phone’s house write (public rows only) arrives: the builder phone … keeps every builders-only detail  [{"s1":"||||||","s2":"|","avail":"null","tok":null,"billers":"null","jur":"null",…
x (b) closed and opened again …: every detail is still there, and its save sends none of it
x (b) a second builder phone opening the house for the first time gets every detail (from site-private) and writes nothing
x (c) the builder phone writes the builders-only record (site-private, audience team) holding every detail  [null]
x (c) it is written whole (a set, not a merge), BEFORE the house write that deletes the old fields  [[]]
x (c) the house write deletes avail, inboxToken, billers and jurisdiction, and sends each crew’s public row only …
x (c) the record’s write fails (no signal): the house write in the same push deletes nothing …
x (c) signal back: the next push writes the record, then deletes the old fields …  [[-1,-1]]
x (d) two builder phones opening the moved house in turn, three rounds: no phone writes anything (no rewrite loop), … and both phones still hold every detail  [[[0,0,0,0,0,0],{"s1":"|||…
x (d) the check bites (needs this version’s metaOf)  [no housePublic]
```

**An honest note on (d).** 8b8e17c has no move, so it has nothing to loop on: its write counts are `[0,0,0,0,0,0]`. It fails (d) because both builder phones lose the details. The loop guard itself is proven on 2.581.0 by a mutation check. With `metaOf` swapped for the old one (private fields included), the same rounds write on every open, and the check sees it.

On 2.581.0 the section passes (32 checks), and the full sim passes, below.

**Other new checks and levers in the section:**
- A part-by-part merge of two builder phones.
- `metaOf` never carries the four fields, a private crew key, a new undecided crew key, or a member email.
- Every key the app writes on a crew row is in the public or the private list (source scan of `saveSub`, `subs.push`, `updateSub`).
- Both rules files keep `docAudOk` and `newColl` as the app relies on.
- The docs listeners ask only for each role's audiences.
- The `load()` guard.
- The app never writes an email into memberInfo, and the session email comes from sign-in.
- `claimStamp.js` writes no email. This fails on the old lib: `AssertionError: the claim stamp writes no email for the person joining`.
- The strip plan and the workflow shape.

**Earlier checks updated (same intent, new data layout):**
- f2 "builder without Money first" and "PM first" now allow the move write (site-private, then a house write of members plus public rows only).
- f2 "#5 documents" and "doc delete" no longer count the site-private record as a document.
- 2.526.0 now expects three house records (the third is site-private, team).
- 2.580.0 "billing owner cleared" now finds `billers: []` in site-private, not on the house record.
- The two version checks were bumped.
- The `fbDelete()` lever count is unchanged (7): the move reuses the house write's existing delete sentinel.

## Ritual (on the head)

| Step | Result |
|---|---|
| Version | 2.581.0 in `PLUMB_VERSION`, `APP_VERSION` raised, `SW_CACHE_EXPECTED` and `app/sw.js` CACHE `plumb-v2.581.0`, sim version asserts |
| Parity | `cp app/plumb.html app/index.html && cmp`: identical |
| CI scans + `node --check` | clean (cjk 0, dbl 0) |
| `node subfilter.js` | PASS |
| `TZ=UTC node sim.js` | **3340 checks, PASS** |
| `TZ=America/Detroit node sim.js` | **3340 checks, PASS** |
| `node breakit.js` | PASS (2001 doors, 25 crews, 10 homeowners) |
| `node dupdefs.js` | PASS (no new unreferenced function) |
| `node functions/runtests.js` | 11/11 |
| `node scripts/strip-member-emails.mjs --self-test` | ok |
| Earlier guards | dupdefs, breakit, the run-2 money levers, keep-both (B1, pass 2), the 2.580.0 clear path and its levers: all inside the passing sim |
| Screenshot QA | Playwright walk below. `qa.js` and the pixel baselines run in CI (no CSS or markup changed; nothing blessed). |

Two failures were found along the way and fixed, not waived:
- The 2.527.1 key-order check, from comparing `metaOf` for fields the phone never sends.
- The "a homeowner write does not stamp them builder" source window: a comment pushed the stamp past 4200 characters, so the comment was shortened.

## Playwright walk (WebKit, iPhone 13, 390×844)

- **Where:** `/workspace/home-redesign/handoff-12-09/walk/`, script `walk-sp.cjs`. `after-*` is 2.581.0 and `before-*` is 8b8e17c.
- **Builds:** the Example build (`?demo=1`), and the local build in real mode with Sync on the sim's fake Firestore (`scripts/netfake.cjs`).
- **Safety:** every Google, Firebase, siteplumb.com and weather host was blocked (13 requests). 0 page errors in both walks. No production read or write.
- **Walk-only adjustments:** the walk dismisses the home-screen install gate and hides the sign-in screen, which sits on top because the fake phone has no saved sign-in.

| | 2.581.0 | 8b8e17c |
|---|---|---|
| Crew phone (live): the four fields / private crew keys / member emails / markers anywhere in its state / markers in its writes | none / none / 0 / 0 / 0 | all four / yes / 4 / 18 / 0 |
| Homeowner phone (live), same | none / none / 0 / 0 / 0 | all four / yes / 4 / 18 / 0 |
| Server house record after the builder opens | no private fields; crew rows `id+name+specialty+cleared` | all of them |
| Server site-private | aud team, crew s1 and s2, all four fields | none |
| Writes, in order | `dean h7/docs/site-private whole`, then `dean sites/h7 merge dels: meta.avail, meta.inboxToken, meta.billers, meta.jurisdiction` | none |
| Builder screens: Build → Crews, a crew card, Build → Permits (jurisdiction), Invoices → Invoice alerts, trades calendar time off. Example build, live, and live again after the crew and homeowner sessions. | 15 of 15 identical text to 8b8e17c. 9 identical images; 6 differ only in the header weather chip ("45° Clear" vs "41° Cloudy": the weather service is blocked, so the chip varies run to run). | — |

I looked at the shots:
- The crew card shows Contact, Phone, Email, Address, Website, License # and Notes.
- Permits shows "Troy, MI · BS&A Online · 1 new".
- Invoice alerts shows "Pat get alerts".
- The calendar shows the Dec 9–10 time-off hatch.
- The crew home shows "14 Larch Way · Plumbing · Troy".
- The homeowner home is unchanged.

## For Peter (decisions, recommended first)

1. **Crew time off from a crew phone** (pre-existing). Live rules already refuse it, so it never reached the builder.
   - Recommended: a crew-writable time-off record in the rules PR (crew writes its own entries, builders read).
   - Alternative: hide "Block time" for live crews.
2. **Specs deadline stays visible** to crews and homeowners (kept on the house record). Confirm that, or move it to site-private, which would remove the crew's deadline notice.
3. **Builder phones still on 2.580.0 or older** during the switch:
   - They show the new record as a Team-only document named "Builder only details" until they update.
   - If one deletes it, the next 2.581.0 push writes it again.
   - If one edits a crew's phone, the old version writes it to the house record again, and the next 2.581.0 builder phone moves it again.
   - The rules PR stops this. Publish it after every builder has opened 2.581.0, as the handoff says.
4. **Run `strip-member-emails.yml`** (dry run first, then WRITE) after 2.581.0 is live and its Functions are deployed. Run it again if a 2.580.0 builder phone was used meanwhile.
5. **Follow-ups outside this PR:**
   - `scripts/heal-member.mjs` still writes an email into memberInfo.
   - Claim docs (`invites/{code}/claims/{uid}`) still carry the joiner's email.
   - The server stamp could also send `FieldValue.delete()` for an old email (`functions/index.js`, not in this PR's file list).

## Proposed for the later rules PR (not applied here)

As the handoff describes: in `builderHouseOk`, refuse adding or changing `avail`, `inboxToken`, `billers` or `jurisdiction` in meta (an unchanged legacy value or a delete is allowed). Refuse any `subs` entry carrying a key outside the public list. Note that the public list now also includes `specsDue` and `specsDueBy` (see the mismatch above). Sketch:

```
function subPublicOk(s) { return s.keys().hasOnly(['id','name','specialty','cleared','specsDue','specsDueBy']); }
function subsPublicOk() { let s = request.resource.data.meta.get('subs', []);
  return !metaChanged().hasAny(['subs']) || (s.size() <= 60 && (s.size() < 1 || subPublicOk(s[0])) && … /* unrolled to 59 */); }
function noNewPrivate() { return !metaChanged().hasAny(['avail','inboxToken','billers','jurisdiction'])
  || ['avail','inboxToken','billers','jurisdiction'].toSet().intersection(metaChanged()).size() == 0
  || /* each changed one is removed */ … ; }
```

Optionally also refuse a new `memberInfo.*.email`. Add rulescheck invariants for owner, teammate, crew and homeowner. No change is needed for site-private itself: `docAudOk` already makes `aud:'team'` builder-only.
