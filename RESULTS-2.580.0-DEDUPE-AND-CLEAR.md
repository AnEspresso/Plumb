# 2.580.0: one definition per name, and a cleared house field clears everywhere (hard tier)

Date: 2026-12-08. Branch `claude/2.580.0-dedupe-and-clear`, based on main c0668f7 (2.579.0).
Peter approved 12/8, 2:29 PM ("send it with the one-line fence"). One PR, one version bump. **This PR waits for Peter's OK. It is not merged here.**

**Is this how Lauren Tan would fix it?** Yes. Each problem is fixed where it starts:
- The dead copies are deleted, and `dupdefs.js` fails on any new duplicate. It has two independent readers (a tokenizer and V8).
- Clears are fixed in the sync layer, not field by field. There is one path (`houseGonePaths`): any house field the server had and this phone no longer holds goes up as a field delete, limited to what each role's rules allow. The pull drops what another phone cleared.
- Source levers, and a property test at every depth, fail if a new field or a new per-field patch goes around that path.
- Proof is on the real SDK against the live rules and main's rules, and on 2.579.0, which shows the bugs.

**Fence kept.** No change to the transaction ledger, money math, or how any amount is stored.
- The contract total clear is only a house-doc field delete. `drawContractC` already reads an absent field as 0, and nothing else reads `contractC`.
- No change to `firestore.rules`, `storage.rules`, the `-next` rules, `functions/**`, `firebase.json` or any workflow file.

---

## 1) Dead duplicate definitions

**What was live.** In 2.579.0 the page has 4 inline classic scripts. `updateHeader`, `refreshWx` and `wxPaint` were each declared twice, as top-level `function` declarations in the same big script (plumb.html lines 7124–7126 and 7157–7159). In a classic script the last declaration wins.
- I checked this in jsdom, which runs the real page. `updateHeader.toString()` equals the **second** copy, which ends with `try{swPaintHeader();swPaintSheets();}catch(e){}`, and does not equal the first.
- `refreshWx` and `wxPaint`: the two copies were byte-identical. The live one is the second, which is the same text.
- **Deleted:** the three earlier copies at lines 7124–7126, which never ran. A one-line comment now points to the live ones.

**Other duplicates.** There are none. V8 compiled all inline scripts as one strict block and reported exactly these three names. The tokenizer agrees across all 2,121 top-level declarations, and found no `var`+`var` duplicates either.

**Dead top-level functions (listed, NOT deleted).** These are top-level functions that no code, string or markup in the page names. There are 27 on 2.579.0. Ones that tests or scripts outside the page still call are marked.

| Function | line (2.580.0) | Also named in |
|---|---|---|
| jumpToSubs | 8884 | — |
| tourWhy | 9275 | sim.js |
| subsFromOverview | 10144 | — |
| onDeckGo | 10207 | — |
| pickHouseThen | 10268 | — |
| openIdleSites | 10364 | — |
| nyOpenQ | 10437 | — |
| houseGoSite | 10861 | scripts/whole-book.mjs |
| todayGoRecord | 11469 | sim.js |
| toggleSoon | 11488 | — |
| stripForSync | 13690 | — |
| pushToBackend | 14217 | — |
| subscribeBackend | 14218 | — |
| clientRetryHouse | 14330 | sim.js |
| repriceAllowances | 14467 | — |
| tourResumeIfNeeded | 15825 | — |
| tourWaitReady | 15854 | — |
| tourBeat | 15874 | — |
| openLedgerDetail | 17609 | sim.js |
| unbilledSelections | 18506 | sim.js |
| cycleInspection | 19512 | sim.js |
| jumpTo | 19616 | — |
| closePick | 20808 | — |
| openSchedule | 21517 | — (the "Schedule" sheet across houses has no button; stage windows are set from Build → Schedule) |
| gpChgNext | 22782 | — |
| nyConfirm | 23556 | sim.js |
| pickFileRoom | 24455 | — |

Line numbers moved slightly in this PR; `node app/dupdefs.js` prints the current ones.

## 2) The check: `app/dupdefs.js`, run from `sim.js` (CI ritual job, no workflow change)

- **Fails** when a top-level name is declared twice across the page's inline scripts, in any mix: `function`, `async function`, `class`, `const`, `let` or `var`. That includes a function and a var sharing a name. It scans both `index.html` and `plumb.html`.
- **Two readers must agree:**
  1. A small zero-dependency tokenizer that handles strings, nested templates, regex literals and comments.
  2. V8 compiling every inline script as one `"use strict";{…}` block. A repeated lexical or function name there is a SyntaxError. The check renames the copy and retries, to find all of them.
  - V8 alone misses `var`+`var`; the tokenizer flags those.
  - If the two readers disagree, or V8 cannot compile, the check fails.
- **Validated against the running page:**
  - All 2,128 declarations the tokenizer lists are on `window` (var/function) or resolvable (let/const).
  - Every column-0 `function`/`const`/`let`/`var` line in the file is among them.
- **Dead functions:** the 27 above are pinned as `KNOWN_UNREFERENCED` and only **warn**. A **new** one **fails**: this is a ratchet, since there were not zero today.
- **Wired in** through the new sim section `dedupe and clear (2.580.0)`, which `qa.yml`'s ritual job already runs (`node sim.js`). It also runs alone: `node app/dupdefs.js`.
- **Self-tests in the sim**, so the check bites on each kind:
  - function twice; across two scripts; function + var; let + var in two scripts; var twice; destructured const + function; class + function;
  - and no false positives on function expressions, methods, nested functions, a regex holding braces, or nested templates;
  - a markup-only reference (`onclick`) counts as a use.
- **Proof it bites:** `node app/dupdefs.js` on main's c0668f7 `plumb.html` → **FAIL** (updateHeader, refreshWx, wxPaint, each at 7124/7157 …). On 2.580.0 → **PASS**.

## 3) The cleared-field bug

### What I read first
- **Members (2.510.0, 2.575.0 S1), in `Sync._pushOne`.**
  - A merge never deletes a map key. Removed people are diffed against `sh.mem` (`gone`), and each one is written as `FieldValue.delete()` in `members`, `meta.members` and `meta.memberInfo`.
  - When people leave and teammates join in the same push, the leaving goes first in its own write (S1).
- **Gate code (2.526.0), in the `docs` record path.**
  - "Getting in" is a `docs/site-access` record, not the house doc.
  - On write, every whitelisted key (`siteRecList().keys`) absent from the record is set to `fbDelete()`.
- **Also explicit off already:**
  - `doneAt=null` / `doneAskUntil=0` (2.516.0, Finished);
  - `packetStale[t]=false`;
  - `hoCal=!hoCal`;
  - `billers=[]`.
- **The sync base:**
  - `diffSiteOps` → `metaOf` → `metaDelta(sh, m)`;
  - `sh.mk` holds one fingerprint per field, and `sh.mk2` one per entry for the `META_SUBKEYS` maps (stageDone, schedule, packetSignoff, inspections, inspMeta).
  - `metaDelta` only walks keys **present** in `m`. A removed key or entry is never in the write.
- **The listener:** it copies only keys that **exist** on the server (`Object.keys(meta).forEach…`). A key the server lost stayed on every other phone. In the both-changed entry merge, an entry this phone cleared came back (`Object.assign({}, meta[k], mine)`).

### The real write shape (house doc), as sent
```
sites/{id}.set({
  meta: <only changed fields; META_SUBKEYS maps: only changed entries; + members>,
  id, mode, updatedAt, updatedBy, updatedByUid,
  members: <with deleteField for removed uids>, memberUids,
  data: deleteField()                       // retire the legacy whole-blob field
}, {merge: true})
```
This is preceded, when needed, by the S1 "leaving" write.

**Measured on the Firestore emulator:**
- A nested `deleteField()` in a merge set removes exactly that path.
- **An empty map `{}` in a merge set replaces the field with `{}`.** The sim's fake (`netfake.cjs`) instead merged it as a no-op. That is fixed here to match the server.

**The rules for the house `update`.** The live rules (f6785dd) and main's rules match here; main only adds the S1 member checks.
- A deleted key is absent from `request.resource.data.meta`, so it is in `metaChanged()`.
- **Owner:** any meta field.
- **Other builders** (`builderHouseOk`): any field except `memberInfo`, `members`, `memberUids`, `mode`, `deleted`.
- **Homeowner** (`clientHouseOk`): only `buildBrief`, `packetSignoff`, `packetSpecAt`, `packetStale`, `packetPrevSpec`, `t`, `updatedAt`, and never the builder's own sign-off (`clientSignoffOk`).
- **Crew** (`crewHouseOk`): only its own trade's `packetWork`, whole. `workShapeOk` needs `fp` and `ack`, so a delete is always refused.
- `legacyListsOk` and `invoicesCleared` accept a missing key.

### The single path (`app/plumb.html`, next to `metaDelta`)
- **`metaKeyOurs(p,k)`** decides which house fields a phone sends at all. `metaOf` now uses it, so the two cannot drift. Same behaviour as before: records, the Getting-in and homeowner-card records, and `nextId` on a crew or homeowner phone are left out.
- **`sh.mkt`** is the key tree of the house as the server last had it. It is set at every pull and after every own push, and kept in the saved sync base.
  - An older base (from before 2.580.0) falls back to the first two levels from `mk` and `mk2` (`houseBaseTree`).
  - Timestamps count as values.
- **`houseGonePaths(tree, metaOf(p), p)`** returns every key path, at any depth, that the server had and this phone no longer holds.
  - It skips `members`, `memberInfo`, `memberUids`, `mode`, `deleted` and `id`. Members keep their own path.
  - It keeps only what **`houseDelOk(p,path)`** allows:
    - builder: anything else;
    - homeowner: only clientHouseOk's fields, and never `packetSignoff.<t>.builder`. A whole trade entry is cleared as far down as they may;
    - crew: nothing.
- **`houseWithDeletes`** puts `deleteField()` at each path in the house write's meta. It copies along the way, so the base fingerprints stay as they were.
- **The pull:**
  - `houseClearedOnServer` drops a field the server had at the last sync and no longer has. Like every house field, the server wins one both phones changed.
  - In the both-changed entry merge, an entry this phone cleared and has not sent stays cleared.
- **The same predicate gates two local clears** that the rules refuse for a homeowner (see the bugs below):
  - `setPacketSignoff` (taking back a sign-off) no longer removes the crew's `packetWork` on a homeowner phone;
  - `invalidatePacketSignaturesForTrade` (a homeowner answering specs) removes only the homeowner's own sign-off, never the builder's.
- **Old per-field patches, left as they are:**
  - **members:** it has a rules-ordered separate write;
  - **gate code:** it is a different document (`docs` record);
  - **`doneAt=null`:** it is a toggle, an explicit off.

  Folding them in would change their write order or document. Their behaviour is unchanged and proven by the existing sim and replays, so I left them.

### Every field the UI can clear (the `delete p.x` table the sim pins)

| Field | How it is cleared | Semantics | Why |
|---|---|---|---|
| `contractC` (House contract total) | Money → Draw schedule → empty → Save contract total | **delete** | Optional value. An absent field reads as $0 (`drawContractC`). Money untouched. |
| `billingOwner` (old one-person invoice alerts) | Invoices → Invoice alerts → Reset to whole team (or any change) | **delete** | Retired field, replaced by `billers`. |
| `billers` | same | **explicit value `[]`** (unchanged) | The list is the setting; empty means the whole team. |
| `schedule.<stage>` (stage window) | Build → Schedule → the dates → Planned start left empty → Next | **delete entry** | Optional value. |
| `stageOrder` | Standard order restored | **delete** | Optional value; absent means the standard order. |
| `packetSignoff.<t>.<builder\|homeowner>` | taking back a sign-off; a spec change | **delete** (a homeowner: only their own) | A sign-off is a record of who signed, not a toggle; absent means not signed. |
| `packetWork.<t>` (crew acknowledgment) | sign-off taken back, spec change (builder phone) | **delete** (builder only) | Crew and homeowner rules refuse it. |
| `packetPrevSpec.<t>` | both signed again | **delete** | Optional value. |
| `stageDone.<stage>` | "catch up the build" import resets | **delete entry** | Optional true marker (a toggle elsewhere writes `false`). |
| `geoMiss` | the address is found | **delete** | Internal marker. |
| `doneAt` / `doneAskUntil` | Finished off | **explicit off** (null / 0), unchanged | A toggle (2.516.0). |
| `packetStale.<t>` | both signed | **explicit off** (`false`), unchanged | A toggle. |
| `members[uid]`, `memberInfo[uid]` | Remove from house | its own path (2.510.0/S1), unchanged | Rules-ordered write. |
| `siteAccess`, `siteTeam` (gate code, homeowner phone) | Getting in / homeowner card | its own `docs` record path (2.526.0), unchanged | Not on the house doc. |
| `invoices`, `docs`, `invites` | legacy lists | `_f2Tidy`, unchanged | Excluded from the clear path. |

### Bugs found and fixed on the way (same shape: a house field a role clears)
1. **A homeowner taking back their packet sign-off was refused ("Not saved").**
   - The phone also removed the crew's acknowledgment, `packetWork.<t>`. With only one trade there, the house write carried `packetWork: {}`, and the server replaces a field with an empty map.
   - Homeowners may not change `packetWork`, so the whole house save was refused, and the server still showed them signed.
   - Proven on 2.579.0 on the emulator under both rule sets: `REFUSED set sites/… permission-denied`.
2. **A homeowner answering specs on a signed packet was refused.**
   - The phone wiped the whole sign-off entry (the builder's part too) and the crew's acknowledgment.
   - Now only their own sign-off goes, and the packet is marked changed (`packetStale`). Accepted under both rule sets.

### Paper trail
- Edits of these fields are logged with `logEvent`: this phone's event log (Workbench) plus the `telemetryEvent` callable. The entry holds the time and type; the account and role ride the telemetry, as for every other edit. The server's `hist` paper trail covers only invoices, change orders, payments and flags.
- **Contract total:** the clear was already logged like a set (`drawContract` "House contract total cleared"), so it is unchanged.
- **Stage window:** a set logged `stageScheduled`; the clear logged nothing. It now logs `stageUnscheduled` with "<street> · <stage>".
- **Invoice alerts:** no edit was logged. A toggle and the reset now log `billers` with "<street> · N chosen / whole team". Names stay off telemetry.
- **Stage order reset:** already logged (`stageReorderReset`).
- **A server paper-trail line for house-field clears needs Functions and rules.** It is not coded; see below.

### Tests
**Sim, new section `dedupe and clear (2.580.0)`** (53 checks). It runs on netfake, which now records each write's field deletes.
- dupdefs on both files, plus its self-tests; `updateHeader` declared once and repainting the switcher.
- Each UI clear: contract total, invoice alerts, stage window, stage order, builder sign-off. Each asserts on **the write's own deletes** (`meta.contractC` …), the server doc, the log line and the existing toast.
- The builder phone and the server agree field for field.
- A second phone:
  - drops every cleared field and its next save brings none back;
  - the pull alone (the server cleared, this phone did not);
  - both phones changed the stage windows: this phone's clear stays, the other phone's new dates are kept.
- **Offline:** the clear waits in the outbox (`Sync.unsentHouses()`, server unchanged); signal back sends **one** delete; a write delivered twice or with a lost ack changes nothing more.
- **Roles × old/new rules:**
  - homeowner un-sign and spec answer are accepted, and delete only their own part;
  - nothing outside clientHouseOk is ever offered;
  - a crew phone sends no delete.
- **Lever, property test:** 11 house field paths at depths 1–3 (top level, map entries, inside entries) are taken off a builder phone, and each is gone from the server.
- **Source levers:**
  - `fbDelete()` ×7 and `FieldValue.delete()` ×3 are pinned, so a new per-field delete fails;
  - no house field is "cleared" with `''`/`null`/`undefined` except `p.doneAt=null`;
  - every `delete p.x` name is in the table above;
  - `HOUSE_DEL_CLIENT` equals clientHouseOk's list (parsed from both rules files), `HOUSE_DEL_NEVER` covers builderHouseOk's refusals, and crewHouseOk takes only packetWork.
- **Proof it bites:** this section against 2.579.0's `index.html` (old worktree + new `sim.js`, `netfake.cjs` and `dupdefs.js`) → **30 checks fail**. The 23 that pass on both are guards: dupdefs self-tests, crew sends nothing, source tables, rules mirrors.

**netfake.cjs:**
- an empty map in a merge write replaces the field, as the emulator does;
- a homeowner may not change the builder's sign-off (clientSignoffOk);
- each write records its `dels`.

The full sim still passes with these fidelity changes.

## Emulator proof (`demo-plumb-rules`, JDK /workspace/jdk, no login, nothing live)
- `clearreplay.js` (new, repo root, run like `offline4replay.js`): the real app in jsdom, the real SDK, airplane mode.
- "Old" = `firestore.rules` at f6785dd (live). "New" = main's (unpublished).
- Logs: `/workspace/home-redesign/consistency/dedupe-clear/replay/`.

| Replay | Rules | App | Result |
|---|---|---|---|
| `clearreplay.js` | old (live) | **2.580.0** | **16/16 PASS** |
| `clearreplay.js` | new | **2.580.0** | **16/16 PASS** |
| `clearreplay.js` | old | 2.579.0 | 15/15: every line holds as the bug |
| `clearreplay.js` | new | 2.579.0 | 15/15, the same |
| `offline4replay.js` | old / new | 2.580.0 | 21/21, 21/21 |
| `s1s3replay.js` | old / new | 2.580.0 | 26/26, 26/26 |

What 2.580.0 does on the real rules:
- **Each of the five owner clears:** the payload carries `<deleteField>` at `meta.contractC`, `meta.billingOwner`, `meta.schedule.framing`, `meta.stageOrder`, and `meta.packetSignoff.plumb.builder` with `meta.packetWork.plumb`. Each is `ok set sites/…`, and the server doc lacks the field after.
- **The teammate's phone,** open the whole time, drops each one. Rough-Ins stays. Its next save brings none back. A phone opened afterwards never sees them.
- **Airplane mode:** the server is unchanged and the house is in the outbox. Signal back sends **one** accepted write with the delete.
- **Homeowner:**
  - un-sign: accepted, and deletes only `packetSignoff.plumb.homeowner`;
  - spec answer: accepted; the builder's sign-off and the crew acknowledgment stay, and `packetStale.plumb=true`.
- **Crew:** no delete sent.

On 2.579.0, the same rules show the bugs:
- the server keeps every cleared value;
- the teammate and a fresh phone still show them;
- the homeowner un-sign and spec answer are **refused**.

Rules suites: `npm run rules` and `npm run rules:next` both **PASS** (996 invariants + 27 gaps). The rules files are unchanged.

## Local suite (final code)
| Check | Result |
|---|---|
| `node subfilter.js` | PASS |
| `TZ=UTC node sim.js` | **PASS, 3255 checks** (3202 + 53 new) |
| `TZ=America/Detroit node sim.js` | **PASS, 3255** |
| `node app/breakit.js` | PASS: 25 crews, 10 homeowners, 2,001 doors, raw-date scan |
| `node functions/runtests.js` | 11/11 |
| `node app/dupdefs.js` | PASS (27 known warnings) |
| parity `cmp`, CI scans, `node --check` | clean |
| rules, rules:next, replays | above |

- **Earlier guards:** they live in their sim sections and still pass: openChoice `.own-panel`, Field Notes i, no `backdrop-filter`, `#topInset`, `--top-soft`/`--top-edge`, sign-out push token and confirm, the money-sheet role backstop, breakit with its raw-date scan, the run-2 money levers, the byUid levers, note numberer, void-by-id, R1, R2, B1, and the run-5 checks.
- **Run in CI only:** `qa.js` (clipped header) and `qa-tapsize`/`qa-copy`, in the engines and ritual jobs.
- **No CSS or markup changed.** No pixel baseline was run, blessed or moved.

## Playwright walk (WebKit, iPhone 13, 390×844)
- **Where:** `/workspace/home-redesign/consistency/dedupe-clear/walk/` (copy in `…/2.580.0/walk/`), script `walk-dc.cjs`. `after-*` is 2.580.0; `before-*` is 2.579.0.
- **Safety:** all Google, Firebase, siteplumb.com and weather hosts were blocked. 0 page errors in both walks.
- **Builds:** the Example build for the header; the local build in real mode on netfake for the clears.

| Screen | After (2.580.0) | Before (2.579.0) |
|---|---|---|
| Example house header | "288 Calderwood Ln", "Ferndale · 44° Cloudy", disc shown, aria "… Switch house." | same |
| Switch house → 5120 Linden Ridge Ct | header "5120 Linden Ridge Ct", "Troy · 45° Clear", aria updated, toast "Switched to 5120 Linden Ridge Ct" | same |
| Draw schedule, contract 450000 → empty → Save contract total | toast "Contract total cleared"; write deletes `meta.contractC`; server (none) | same toast; **server 45000000** |
| Invoice alerts → Reset to whole team | toast; deletes `meta.billingOwner`; server billers [] | **server billingOwner "Pat"** |
| "Planned start — Framing & Dry-In" → empty → Next | "Window cleared"; deletes `meta.schedule.framing`; Rough-Ins kept | **server framing still set** |
| Second phone: Draw schedule | field empty; no billing owner; no Framing window | **450000 again**, "Pat", Framing set |
| Build → Schedule | the stage window chips (Dec 4 – Dec 11 …) are the tap target for step 3 below | — |

The header, weather chip and switcher are identical before and after, as expected: the live copies were already the later ones. I looked at the shots.

## Product choices for Peter (recommended first)
1. **A homeowner's spec answer on a signed packet** now takes back only their own sign-off and marks the packet changed. Their rules refuse touching the builder's sign-off, and before this the whole save was refused.
   - **Recommended (client only):** when a builder phone pulls `packetStale[t]=true` with its own sign-off older than the change, it clears its own sign-off and the crew acknowledgment (maker-checker: the builder signs the changed specs again).
   - Alternative: leave as now; the builder sees "changed" and signs again by hand.
   - Not recommended: a rules change letting the homeowner clear the builder's sign-off.
2. **A field one phone cleared while another edited it with no signal:** the server's clear wins, as it does for every house field. Recommended: keep (consistent). Alternative: a keep-both note like bookings.
3. **The 27 dead functions:** recommended, a separate small cleanup PR. Delete the 19 nothing else names. Update sim.js/whole-book.mjs before deleting the 8 they call. `openSchedule` is the "Schedule across houses" sheet, which has no button today: delete it or give it a door.

## Copy needed
None new. Every clear reuses an existing toast:
- "Contract total cleared"
- "Invoice alerts go to the whole team"
- "Window cleared"
- "Standard order restored"
- "Specs changed — packet is not signed"

Still open from 2.578.0: the stage-window keep-both toast.

## ESCALATE
None. The contract total clear needed no money change.

## Needs Functions + rules (not coded): a server paper-trail line for a cleared house field
- **Functions** (`functions/index.js`, after `paperTrailFlags`):
  ```js
  exports.paperTrailHouse = onDocumentUpdated('sites/{siteId}', (event) => paperTrail.handleHouse(db, _ptTs, event));
  ```
  `functions/lib/paperTrail.js`:
  ```js
  const HOUSE_FIELDS = ['contractC', 'billingOwner', 'billers', 'stageOrder', 'schedule', 'packetSignoff'];
  function houseLines(before, after) { const b = (before && before.meta) || {}, a = (after && after.meta) || {}; const out = [];
    HOUSE_FIELDS.forEach(k => { if (k in b && !(k in a)) out.push({ kind: 'house_cleared', field: k, aud: 'builder' });
      else if (b[k] && a[k] && typeof b[k] === 'object') Object.keys(b[k]).forEach(x => { if (!(x in a[k])) out.push({ kind: 'house_cleared', field: k + '.' + x, aud: 'builder' }); }); });
    return out; }
  async function handleHouse(db, ts, event) { if (!(await enabled(db))) return; const before = event.data.before.data(), after = event.data.after.data();
    const lines = houseLines(before, after); if (!lines.length) return; const batch = db.batch();
    lines.forEach((ln, i) => batch.set(db.collection('sites').doc(event.params.siteId).collection('hist').doc(String(event.id) + '_h' + i),
      Object.assign(ln, { by: after.updatedByUid || null, byName: '', at: ts(), seq: i, src: 'sites/' + event.params.siteId })));
    await batch.commit(); }
  ```
  Export `handleHouse` and `houseLines`.
- **Rules** (`firestore.rules`/`-next`, `hist` read): a line with `aud == 'builder'` is readable by builders only, the same change L4 needs:
  ```
  allow get, list: if … && (resource.data.get('aud', '') != 'builder' || sRole() == 'builder')
  ```
- **Test:**
  - a `functions/paperTrail.test.js` case, `houseLines({meta:{contractC:1,schedule:{a:1,b:1}}},{meta:{schedule:{b:1}}})` gives two lines;
  - an fncheck case where clearing `contractC` writes one `hist` line;
  - a rulescheck case where the homeowner cannot read it.

## Exact iPhone steps (labels checked in code)
Use the QA builder on a test house, with a second builder phone signed in on the same house.
1. **Contract total.**
   - Money → **Draw schedule** → **House contract (optional)**: type 450000 → **Save contract total**.
   - Then delete the number → **Save contract total**. The toast reads "Contract total cleared".
   - Second phone: Money → **Draw schedule**. The field is empty (on 2.579.0 it showed 450000 again).
2. **Invoice alerts.**
   - Money → **Invoices** → **Invoice alerts** (**Change**) → "Who gets invoice alerts?" → check a teammate.
   - Then **Reset to whole team**. The toast reads "Invoice alerts go to the whole team".
   - Second phone: the row says "Whole team gets alerts".
3. **Stage window.**
   - House page → **Build** → **Schedule** → tap a stage's dates (calendar icon). The box reads "Planned start — <stage>", with "Leave the date empty to clear the planned window."
   - Clear the date → **Next**. The toast reads "Window cleared", and the chip is gone. Second phone: gone too.
4. **Airplane mode:** repeat step 1 with airplane mode on (the pill shows Offline · saved here). Turn it off and wait for **Saved · live**. The second phone has no contract total.
5. **Homeowner (QA homeowner):** open the plumbing crew instructions, sign, then tap the sign-off again to take it back. There is no "Not saved", and the builder still shows their own sign-off.

## Files
- `app/plumb.html` (= `app/index.html`, `cmp` clean), `app/sw.js`, `app/sim.js`, `app/dupdefs.js` (new), `scripts/netfake.cjs`, `clearreplay.js` (new), and this report (copy under `/workspace/home-redesign/consistency/dedupe-clear/`).
- **Version:** `PLUMB_VERSION` "2.580.0 - A cleared house field clears on every phone, and each function is defined once", `APP_VERSION` 1799466400000, `SW_CACHE_EXPECTED` and `sw.js` `CACHE` `plumb-v2.580.0`, and the 4 sim assert lines.
- **No production read or write.** No rules published, no `firebase deploy`, no login, no Functions. No workflow file touched; the check runs through `sim.js` in the existing ritual job.
- **Not touched:** L2–L7, R3, R4, S2, S5–S8, F1, qbCallback.
- **Process:** my HTTP servers were stopped by PID. Port 8791 was held by another process and left alone.

## Summary
- **Dead duplicates:** the three earlier copies are gone. The later ones were live, proven in jsdom. `dupdefs.js` fails on any new duplicate, with the tokenizer and V8 agreeing. It fails on main and passes here.
- **27 dead functions** are listed for Peter, not deleted.
- **Clears:** a cleared house field now leaves the server through one delete path, limited to what each role's rules allow, and leaves every other phone through the pull.
- **Offline:** a clear made offline goes once on reconnect.
- **Two homeowner saves** that 2.579.0 got refused now go through.
- **Proof:** the sim (30 new checks fail on 2.579.0) and the emulator under the live and main rules.
- **Fence:** nothing in money, rules or Functions changed.
