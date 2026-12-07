# Break-it run 4 of 5: offline and a bad signal (2.576.0)

Date: 2026-12-07. Branch `claude/2.576.0-breakit-offline`, based on main 2867f05 (2.575.0).
Goal: core jobsite work done on a bad signal works offline and syncs later. Nothing is lost, doubled or overwritten.

- **Run 5 (the customer-facing sweep) has not started.**
- **Not touched:** run-1 L2–L7, run-2 R1–R4, run-3 S2 and S5–S8, F1, and the qbCallback 400 item.
- **No change to:** `firestore.rules`, `storage.rules`, the `-next` rules, `functions/**`, `firebase.json`, or any workflow file.

**Is this how Lauren Tan would fix it?** Yes, in one line: each bug is fixed where it starts, and each kind that showed up twice now has a check that fails on it. The places are:
- one note numberer instead of `p.nextId++` in six places;
- the invoice merge used at the pull as well as the push;
- a payment found by its id, not its place in the list.

The checks:
- a source scan for counter bumps;
- every crew and homeowner note maker run through the push diff;
- the void box opened while the invoice is replaced under it.

All of it is proven on the real SDK against the old and the new rules.

## What I read first (the real code)
- **The north star:** "Works on a bad signal", the Lauren Tan test, and the shared words (outbox, last-write-wins, keep-both merge, idempotent).
- **Earlier reports:** run 1, run 2 (its "noted for run 4": void by position), 2.575.0 ("Found on the way", items 1 and 2), and `s1s3replay.js`.
- **The Data layer:** `Data.addItem`, `nextItemId`, `saveLog`, `updateItem`, `persist` (the local save and its full-phone path), and `load`.
- **The outbox and Sync:**
  - `queueSync` and its stuck guard; the `online`/`offline` events; `syncOnResume`;
  - `Sync._pushOne` (one push per house, `_pushAgain`, refusals as "Not saved", `_ownStamp`, members);
  - `_pmtPush`, `_invMergeWrite`, `invMergeServer`;
  - `diffSiteOps`, `metaOf`, `metaDelta`, the sync base (`_shadow`, `_saveBase`, per account);
  - the house listener (meta merge per field and per entry) and the record listener (`_ownEcho`, keep-both `_keepBoth` for notes, logs and selections);
  - `_canPush` (pull before push), `_cacheGuard`, `_storeOwnerCheck`, `storeKey`.
- **The pill:** `setSync` (Offline · saved here / Saving… / Saved · live / Not saved / Sign in again) and `unsentHouses`.
- **Photos:** `CloudFiles` (the upload queue, tries, retry).
- **The service worker and update flow:** `sw.js` and the `controllerchange` reload.
- **Money:** `invAddPayment`, `invVoidPayment`, `invVoid`, `InvNo.send` (an offline send becomes a draft), `CO.save`, `moneyUpdateGate`.
- **Sign-out:** `liveSignOut`.
- **The rules** for the house record (`crewHouseOk`, `clientHouseOk`), notes (`ownNewOk`, `crewItemOk`, `oldOwnOk`), and invoices and payments (`pmKept`, `invPaymentsOk`, `pmtUpdateOk`), in main's `firestore.rules` (new) and 2.574.0's (old, what is live).

## Cases tried (all from the real code)
1. **Note numbers across roles.**
   - A crew note, then the builder's next note.
   - A crew note, then the homeowner's next note with no builder in between.
   - A homeowner concern and idea.
   - Older notes from before 2.575.0, edited by the crew, the homeowner and the builder.
   - Phones already in the field: a builder phone holding two notes with one number; a homeowner's note refused under a crew note's number; a crew phone whose counter moved.
   - Each under the old (live) and the new rules.
2. **A note made with no signal, then reconnect:** synced once, and the pill moves from Offline · saved here to Saving… to Saved · live.
3. **A flaky signal:**
   - the ack never comes back (the write landed);
   - the same write is delivered twice;
   - the app is closed mid-save and reopened;
   - the app is killed while the write waits for signal.
4. **Two phones change the same note and the same day's log with no signal** (keep-both).
5. **A booking** changed with no signal while the crew confirmed it (see B1).
6. **Money with no signal:**
   - a double tap on Add payment;
   - two phones each record a payment on one invoice;
   - another phone's payment arrives while the Void box is open;
   - a void made with no signal, then reconnect;
   - a void that another phone already made;
   - the update gate arriving while the box is open;
   - an older payment with no id;
   - the void write delivered twice.
7. **A full phone:** local storage refuses the save.
8. **Sign-out with unsent work:** the houses, the sync base and the upload queue across accounts on one phone.
9. **An app update** landing while a note or a void reason is being typed.
10. **Clock skew, out-of-order acks, a corrupted local store, an invoice sent on a bad signal, and the photo upload queue's tries:** read in the code (see "Not bugs").

## Bugs found

| # | What | Evidence | Class |
|---|------|----------|-------|
| N1 | **The builder's next note after a crew or homeowner note took that note's number and never reached the server.** Only builders may save the house record, so the counter (`nextId`) a crew phone moved never got there. The builder phone then held two notes numbered alike, and the push diff (keyed by number) sent only one. The builder's note stayed on that one phone: other builders never saw it, and nor did the crew or the homeowner when it was shared. A later edit of the crew's note on that phone could overwrite the builder's copy. Found in this run; it is on main today. | Sim `old/new rules · builder's next note after a crew note…`; replay `BUG on 2.575.0 (N1)` (old and new rules) | **SAFE FIX, done** |
| (1) | **A crew's or homeowner's phone tried to save the house record after every note.** `Data.addItem` moved `p.nextId`, `crewHouseOk`/`clientHouseOk` refused the write, and the pill sat on "Not saved" with the toast "Not saved. You don't have access to change this." The note itself was saved. | Sim `crew New entry: the phone never tries the house record…`; replay `BUG on 2.575.0 (issue 1)`; walk `before-live-crew-after-send` (pill "Not saved", house write REFUSED) vs `after-…` ("Saved · live", no house write) | **SAFE FIX, done** |
| (2) | **A homeowner's next note took the number of a crew note the homeowner cannot see, and was refused as an edit of it.** It stayed on the homeowner's phone and was refused again at every app open. Same with the roles swapped. | Sim `issue 2: crew note then homeowner idea…`; replay `BUG on 2.575.0 (issue 2): the homeowner's idea takes the crew note's number (10) and is refused` (old and new rules) | **SAFE FIX, done** |
| M1 | **A payment recorded with no signal was lost when another phone changed the same invoice meanwhile.** That could be a payment from the office or the homeowner's OK. On reconnect the pull runs before the push (`_canPush`), and the invoice listener replaced the phone's copy with the server's. The #4 merge (2.511.0) only ran at push time, so the phone's payment was gone before it could merge. No toast. Found in this run. | Sim `offline money: two phones each record a payment…`; replay `BUG on 2.575.0: signal back, the pull replaced the invoice and the $300 recorded with no signal is gone (phone and server)` (old and new rules); walk `before-live-after-void` (payments 500, 700; the $300 is gone) | **SAFE FIX, done** |
| A | **Void payment worked by position (run 2's item).** The box remembered the list position and the objects on screen when it opened. A sync that replaced the invoice while the box was open left the void on a copy no longer on the phone. The void was lost while the toast said "Payment voided", and a reorder could put another payment at that position. Also: an older payment with **no id**, voided through the merge, came back as a second, voided copy, and the original still counted as paid. | Sim `A · …` (6 checks, all fail on 2.575.0); replay `BUG on 2.575.0: voiding a payment with no id adds a voided copy (3 payments)` (old and new rules) | **SAFE FIX, done** |
| Q1 | **A full phone dropped the change from the cloud too.** When local storage refused the save, `persist()` toasted "out of space" and skipped `queueSync()`. The change then lived only in memory and was gone when the app closed. | Sim `a full phone (storage refuses the save)…` fails on 2.575.0 | **SAFE FIX, done** |
| U1 | **An app update reloaded over words being typed.** On a bad signal the new version lands seconds after the app opens, often while a note is being typed. The `controllerchange` handler reloaded at once and the words were lost. | Sim `update: waits while words are typed…` (fails on 2.575.0) | **SAFE FIX, done** |
| P1 | **The photo upload list is one per phone, not per account.** A photo queued by an account that signed out before it went up was uploaded by the next account signed in on that phone. It went up under that account's name, or was refused and used up its tries until marked "didn't upload". | Sim `sign-out with an unsent photo…` fails on 2.575.0 (`phA2 as uB9`) | **SAFE FIX, done** |
| B1 | **Bookings are last-write-wins** (server wins). A builder changes a booking's dates with no signal while the crew confirms the same booking. On reconnect the server's copy replaces the builder's dates without a word. The same holds for a stage date both phones changed (`schedule` entry). | Sim `GAP for Peter (B1)…` (pins today's behaviour) | **RISKY / behaviour, for Peter** |

## Safe fixes made (2.576.0, one PR)
1. **One note numberer, `noteNewId`** (`app/plumb.html:21591`), used everywhere a note is made: New entry, Field Notes, a concern, an idea, keep-both copies, Decisions, forwarded photos, the tour and `Data.nextItemId`.
   - A builder's note takes the house counter, moved past every note the phone holds.
   - A crew's or homeowner's note takes a number from its own range: the time in ms × 1000 plus three digits from the signed-in uid, never below `OWN_NOTE_ID_MIN = 1e15` and past their own.
   - It never touches the house record and cannot be a builder's number. Two accounts clash only with the same millisecond and the same three uid digits.
   - Nothing about a note they cannot see is read or learned.
   - Older notes keep their numbers.
   - Numbers stay safe integers until the year 2255. Note numbers are never shown to people (only the event log), and pins compare them as strings.
2. **The house counter is the builders'.**
   - `metaOf` leaves `nextId` out for a crew or homeowner phone, so a phone that moved it before 2.576.0 stops trying.
   - The pull always takes the server's counter on those phones (`:12813`).
3. **Phones already in the field heal:**
   - `Sync._noteDupFix` (`:12340`): two notes on one phone with one number. The one the server has keeps the number, and the other goes up under a new one. Two identical copies of one note become one.
   - `Sync._noteRenum` (`:12353`): a crew's or homeowner's own unsent note with a builder-range number that the server refused takes a number from their own range once and goes up again. A note already in the sync base is never renumbered.
4. **Sent invoices merge at the pull** (`:12978`), on a phone that sends invoices (a builder with Money); any other phone takes the server's copy as before. A sent invoice this phone changed and has not sent yet is merged with the server's copy by `invMergeServer`, the same merge its push uses: the server's payments first, this phone's added, a void carried over. It is never replaced. The merged copy goes up with the next push.
5. **Void payment by id** (`invPayKey`/`invPayFind`, `:18785`; `invVoidPayment`, `:18791`).
   - The button carries the payment's key.
   - On OK the invoice and the payment are looked up again as they are now.
   - Already voided on another phone: "This payment was already voided on another phone. Nothing was changed."
   - Gone: "This payment is no longer open to void. Nothing was changed."
   - The update gate is asked again at OK.
   - An older caller's list position still works; it is read once, at open.
   - **Older payments with no id** are found by what they hold (amount, cents, date, note) and which of the same they are. `invMergeServer` matches them the same way, so the void carries over and no copy is added. **Nothing is stamped on them**, so the stored shape does not change. The rules keep payments exactly as they are (`pmKept`), so stamping an id would be refused anyway.
   - Every invoice payment since 2.387.0 has an id; no-id payments are expected only in very old data.
6. **A full phone still sends the change:** `persist()` calls `queueSync()` after the "out of space" toast (`:6382`).
7. **Updates wait for typing** (`swTypingOpen`, `:24671`). The `controllerchange` reload waits while the last box the person typed in (an `input` event; boxes the app prefilled do not count) is in an open sheet or box and holds words. It checks every 2 s and reloads once that is closed. What was saved is never at risk.
8. **Uploads wait for their own account:** an upload entry carries its uploader's uid (`CloudFiles._others`, `:13125`). Older entries without one go as before.
9. **Version 2.576.0** everywhere it is checked:
   - `PLUMB_VERSION`: `2.576.0 - Notes and payments made with no signal sync later, once`
   - `APP_VERSION` 1799200000000
   - `SW_CACHE_EXPECTED` and `app/sw.js` `CACHE` = `plumb-v2.576.0`
   - the 4 sim version and cache asserts
   - `app/index.html` = `app/plumb.html` (`cmp` clean)

No CSS changed. No stored data shape changed. No rules, Functions or workflow changed.

### Deterministic checks added
**Sim section `break-it run 4: offline and a bad signal (2.576.0)`** (`app/sim.js:9454`), 46 checks. It uses a fresh app on `scripts/netfake.cjs`, a fake Firestore with a network:
- writes are held offline and sent on reconnect;
- server changes made while offline arrive when the signal returns;
- an ack can be lost and a write can be delivered twice;
- phones are closed and reopened with their own houses and sync base;
- the note, house and positional-payment rules are modelled for crews and homeowners, old and new.

Levers:
- **Source scan:** nothing moves a note counter but `noteNewId` and the two load defaults (fails on any new `p.nextId++`).
- **Every crew and homeowner note maker** (New entry, Field Notes, keep-both, `Data.nextItemId`, concern, idea, homeowner keep-both) must number from their own range and leave nothing for the house record. **Every builder maker** must take the counter past every note it holds.
- **The void box** is opened and the invoice replaced and reordered under it, with signal and without.

**Proof the checks bite:** run against 2.575.0, this section fails **30** checks; on 2.576.0 all pass. The GAP line passes on both (it pins B1).

**`offline4replay.js`** (new, repo root, run like `s1s3replay.js`): the real app on the Firestore emulator through the real SDK, with airplane mode (`navigator.onLine` plus `disableNetwork`/`enableNetwork`) and a real `runTransaction`.

**`s1s3replay.js`:** its pinned "the crew's house write is refused" line now expects no house write from 2.576.0. An older app still expects the refusal.

## Emulator proof (Firestore emulator, `demo-plumb-rules`, JDK `/workspace/jdk`; no login, nothing live)
"Old" rules = `firestore.rules` at 2.574.0 (f6785dd), what is live today. "New" = main's `firestore.rules` (2.575.0, merged, not yet published). Logs: `/workspace/home-redesign/consistency/breakit-run4/replay/`.

| Rules | App | `offline4replay.js` |
|---|---|---|
| old (live) | **2.576.0** | **14/14 PASS.** Every write accepted. The crew note has no house write; the homeowner idea right after it is accepted under its own number; the builder's next note is on the server; both field repairs are accepted. With no signal, $300 plus a $700 from the teammate gives 500, 700, 300 on the server. The void lands on the $300 by id. The no-id void gives 2 payments, 1 voided. Nothing left "Not saved". |
| new | **2.576.0** | **14/14 PASS**, the same. |
| old (live) | 2.575.0 | 10/10 bug expectations hold: issue 1 refused house write; issue 2 idea refused under the crew's number 10; N1 builder's note never on the server; the $300 gone after reconnect; the no-id void leaves 3 payments. |
| new | 2.575.0 | 10/10, the same bugs. |

`s1s3replay.js` (the run-3 lever) with 2.576.0: old rules **26/26 PASS**, new rules **26/26 PASS**. Its crew line now expects no house write at all.

The rules suite (`npm run rules`, `npm run rules:next`): **PASS**, 996 invariants + 27 gaps on both profiles. `npm run fncheck`: **PASS**, 38 checks. The rules files are unchanged; these ran because this change alters which writes phones send.

## Proposed for Peter (not coded)
**Rules and Functions: none needed for this run.** Issues (1) and (2) were fixable on the phone and are proven against both rule sets. For reference: the alternative, letting crews and homeowners write `nextId` on the house record (`crewHouseOk`/`clientHouseOk` + `'nextId'`), was rejected. It widens what they may write on the record every member reads, and two phones would still draw the same number from a shared counter.

- **B1. Bookings, and a stage date changed on two phones, are last-write-wins** (server wins, silently). The keep-both merge covers notes, daily logs and selections, not bookings or schedule entries.
  - Recommended (client only, but it changes behaviour, so it is your call): do what selections do. When the server's copy replaces a booking this phone changed and had not sent, keep the server's and save the phone's version as a builders-only Field Note, with the toast "Someone else changed this booking too. Your dates are saved in Field Notes."
  - Exact proposed change in `Sync._attachColls`' record listener (`app/plumb.html`, the keep-both condition):
    ```diff
    -            if(idx>=0&&(c.sub==='logs'||c.sub==='items'||c.sub==='sel')){const _l=p[c.f][idx];
    +            if(idx>=0&&(c.sub==='logs'||c.sub==='items'||c.sub==='sel'||c.sub==='bk')){const _l=p[c.f][idx];
    ```
  - In `_keepBoth`, before the selection branch:
    ```js
    if(c.sub==='bk'){conf.add.push(ownRecStamp(p,{id:noteNewId(p,conf.add.concat([srv])),cap:'Your version: '+String(loc.subName||'Booking')+' '+String(loc.start||'')+(loc.end&&loc.end!==loc.start?' to '+loc.end:'')+(loc.status?' · '+loc.status:''),area:'Whole House',crew:'',issue:false,sw:'dove',t:Date.now(),day:0,share:false,by:noteByName(p)}));conf.bk=true;return;}
    ```
  - Plus the toast next to the other two:
    ```js
    if(conf.bk)toast('Someone else changed this booking too. Your dates are saved in Field Notes.');
    ```
  - Then flip the sim's GAP (B1). Schedule entries would need the same idea in the house listener's per-entry merge.
- **Sign-out with unsent changes says nothing.** The changes stay on the phone under that account (its own store and sync base), go up the next time it signs in there, and never reach another account (checked). If that account never signs in on that phone again, they are lost.
  - Recommended: on **Sign out**, when `Sync.unsentHouses().length > 0`, ask first: "Some changes on this phone have not reached SitePlumb yet. They will be sent the next time you sign in here. Sign out anyway?"
  - It changes the sign-out flow, so it is your call.
- **Two builder phones that each number a new note alike with no signal** still get the 2.530.0 keep-both: the second is saved as "Your version: …" with the toast "Someone else changed this note too." Nobody changed it; two different notes shared a number.
  - The sim pins this as your 2.530.0 plan, so it was left alone.
  - Option: when the two copies were made at different times (`t` differs), keep the second as an ordinary note under a new number, with no prefix and no toast.

Reminder: rules changes need Peter's **Publish rules**. A `functions/**` change deploys Functions on merge. Neither is in this PR.

## Not bugs (checked)
- **The same write twice, a lost ack, an app closed mid-save:** records are written by id with merge, invoice payments are merged by id, and a payment resend with the same data is allowed (`pmtUpdateOk`, no change). Sim and replay: one note, one payment, no "Your version" copy.
- **Out-of-order acks:** one push per house at a time (`_pushing`/`_pushAgain`), so a later write from a phone never lands before its earlier one.
- **Clock skew:** no sync decision uses a phone's clock.
  - Conflicts are found by content fingerprints (the sync base).
  - Money records carry the server's time (`at`).
  - Daily logs are keyed by their date.
  - The crew and homeowner note range uses time, but it is bumped past the account's own numbers and salted by uid.
- **A corrupted local store:** `load()` falls back to an empty state and the houses come back from the server; the sync base is separate. A change only in the corrupted store is lost; nothing can recover that.
- **Sign-out and sign-in:**
  - houses and the sync base are per account (`storeKey`, `_baseKey`);
  - another account's houses are dropped on connect (`_storeOwnerCheck`);
  - Firestore's own cache is cleared when another account connects (`_cacheGuard`).
  - Unsent work never reaches another account. The upload list was the one shared list (P1, fixed).
- **An invoice sent on a bad signal:**
  - with no signal it is saved as a draft ("Saved as a draft — sending needs a bar of signal");
  - on a weak one the send and its number claim are one batch;
  - a killed send completes from the SDK's queue, and the pull takes the server's sent copy.
- **Double taps with no signal:** the run-2 locks are time and button based, not network based. Add payment twice with no signal records once (sim and replay); `CO.save` holds its lock while it waits.
- **Photos with no signal:** offline waits do not count as tries; five real failures stop with a retry tap (2.513.0).
- **2.568–2.575 guards still hold.** They are asserted by the sim and ritual sections, which pass:
  - `openChoice` `.own-panel`, the qa.js clipped-header check (CI engines), the Field Notes i;
  - no `backdrop-filter`, `#topInset`, `--top-soft`/`--top-edge`;
  - the sign-out push token, the money-sheet role backstop;
  - `breakit.js`, the run-2 money levers, the run-3 byUid levers;
  - `s1s3replay`.

## Local suite (final code, 2.576.0)
| Check | Result |
|---|---|
| `node subfilter.js` | PASS |
| `TZ=UTC node sim.js` | PASS, RESULT_SIM_UTC |
| `TZ=America/Detroit node sim.js` | PASS, RESULT_SIM_DET |
| The run-4 section against 2.575.0 | 30 checks fail (the bugs); GAP B1 passes on both |
| `node app/breakit.js` | PASS, 25 crews and 10 homeowners, 2001 doors |
| `node functions/runtests.js` | 11/11 |
| `npm run fncheck` | PASS, 38 checks (run from a /tmp copy of the repo: `fncheck.js` loads `./functions/node_modules`, and the worktree has none) |
| `npm run rules`, `npm run rules:next` | PASS, 996 invariants + 27 gaps each |
| `offline4replay.js` ×4, `s1s3replay.js` ×2 | above |

No pixel baseline was blessed. No CSS changed.

## Playwright walk (WebKit, 390×844)
Shots and notes: `/workspace/home-redesign/consistency/breakit-run4/walk/`, copied to `/workspace/home-redesign/consistency/2.576.0/walk/`. Script: `walk-offline.cjs`. `after-*` is this branch on port 8775; `before-*` is 2.575.0 on port 8776.

Every Google and Firebase host is blocked in the browser, so nothing reached production: no sign-in, no anonymous sign-in, no write. The live screens run the real app in real mode with its own Sync wired to `scripts/netfake.cjs` inside the page. **Playwright's own offline switch** drives `navigator.onLine` and the online/offline events. The server there is the fake, not Firestore; the emulator replay covers Firestore.
- **Local build** (`/app/`): opens as 2.576.0.
- **Example build** (`/app/?demo=1`): invoice INV-001 → **Void payment** → the box "Void payment" ("$600.00 recorded … It stays on the invoice, crossed out…") → reason → **Void payment** → toast "Payment voided — $1,200.00 left". The button now carries the payment id (`invVoidPayment('p1','inv_p1_1','id:ip1')`).
- **A note with no signal:** offline → **Field Notes** → type → save. The pill reads "Offline · saved here" and the server has 0 copies. Online: "Saving…", then "Saved · live", and the server has it once (`after-live-offline-note-saved`, `after-live-back-online`).
- **Void from the prompt with no signal:**
  1. With no signal, $300 → **Add payment**. Another phone pays $700 meanwhile.
  2. **Void payment** on the $300.
  3. Signal back while the box is open, then "Typed the wrong amount" → **Void payment**.
  4. **After:** phone and server read 500, 700, 300 voided; toast "Payment voided — $800.00 left" (`after-live-after-void`).
  5. **Before:** phone and server read 500, 700. The $300 was gone, and the toast still said "Payment voided — $1,500.00 left" (`before-live-after-void`).
- **Crew Field Notes → Post an update → Send to builder:**
  - **after:** toast "Added to the record", pill "Saved · live", no house write, note numbered in the crew range with `byUid`;
  - **before:** pill "Not saved", toast "Not saved. You don't have access to change this.", house write REFUSED.
- 0 page errors in both.

I looked at the shots: the pill, the void box and the crossed-out $300 read as described.

## iPhone steps (labels checked in code)
Use the QA accounts on a test house.
1. **Crew phone:** open the test house → **Field Notes** ("Post an update") → type → **Send to builder**. You see "Added to the record". The pill stays **Saved · live** and never shows **Not saved** (before 2.576.0 it did).
2. **Homeowner phone, right after step 1 with no builder action in between:** home → **Raise a concern** (or **Share an idea**) → type → **Send to builder**. You see "Sent to your builder", and no "Not saved".
3. **Builder phone:** open the house → **Field Notes** → type → save. On a second builder phone, all three notes from steps 1–3 are there, each once.
4. **No signal:**
   - airplane mode on → **Field Notes** → a note → save. The pill reads **Offline · saved here**.
   - Airplane mode off: **Saving…**, then **Saved · live**. On another phone the note is there once.
5. **Money with no signal** (builder with Money):
   - airplane mode on → open a sent invoice → under **Record a payment** type 300 → **Add payment**;
   - on a second builder phone with signal, add a payment of 700 to the same invoice;
   - back on the first phone tap **Void payment** on the $300 row; with the box open, turn airplane mode off;
   - type a reason and tap **Void payment**.
   - Both phones show the 700 payment and the 300 crossed out "Voided: …". Paid counts the other payments only.
6. **Update while typing:** after 2.576.0 is live and the next version ships, open the app with a weak signal and start a note. The app does not reload while you type; it updates after you save or close the sheet.

## Decisions taken
- **Issues (1) and (2) were fixed on the phone** (one numberer plus two field repairs), not in the rules. The fix is proven against the live rules and the new rules on the emulator, so it ships safely before or after Peter publishes the 2.575.0 rules.
- **No id is stamped on older payments.** The rules keep payments exactly as they are (`pmKept`), so stamping would be a stored-shape change the server refuses. Older ones are matched by what they hold.
- **Crew and homeowner numbers:** a separate numeric range (not strings). Every code path keeps numbers numeric (`i.id===id`, `Number(id)`), and pins compare strings. A uid-salted time number needs no server round trip, works offline, and never uses or reveals a note they cannot see. Collision-retry alone could not work offline and would leak existence by refusal on every note; it is kept only as the one-time repair for notes numbered before 2.576.0.
- **The invoice pull merge** reuses the push's own merge (`invMergeServer`), so the pull and the push agree. Drafts are untouched (still this phone's whole record).
- **Keep-both and the 2.530.0 "Your version" wording were left as Peter's plan**; bookings (B1) and the sign-out prompt are proposals, not code.
- **`scripts/bad-signal-walk.mjs` was not run:** it signs in to the live site and writes houses.
- **A process slip, no harm done.** While stopping my own background sims I ran `pkill -f "node sim.js"`. That pattern also matches this run's launcher (its command line quotes the task text). The run survived, and the sims were then stopped with TaskStop and rerun in full on the final code. It is saved as a memory so it does not happen again.
- No production read or write, no rules published, no Functions deployed, no `firebase deploy`, no firebase login, no workflow that touches production. No pixel baseline blessed.

## Files
- `app/plumb.html` (= `app/index.html`), `app/sw.js`, `app/sim.js`
- `scripts/netfake.cjs` (new), `offline4replay.js` (new), `s1s3replay.js`
- this report (copy under `/workspace/home-redesign/consistency/breakit-run4/`)

**Run 5 has not started. L2–L7, R1–R4, S2, S5–S8, F1 and the qbCallback item were not touched.**
