# 2.578.0: break-it fixes, run A (hard tier)

Date: 2026-12-07. Branch `claude/2.578.0-breakit-fixes`, based on main edafa2e (2.577.0).

Peter (12/7, 8:59 PM): run tonight and take the recommended option on every choice. This is one PR, version 2.578.0.

**Is this how Lauren Tan would fix it?** Yes. Each fix sits where the problem starts:
- one "received" figure that a void can no longer empty;
- a Void and a credit that refuse money they would strand;
- the merge that hands back payments the server's void cannot hold;
- the listener that already keeps both copies of notes and selections, now for bookings and stage dates too;
- the sign-out door itself.

Each kind of mistake has a check that fails on 2.577.0 (31 sim checks, plus 3 bug expectations on the emulator). The sign-out wording is tied to the code that makes it true, so a change there fails the sim until the wording is decided again.

**Constraint kept.** This PR changes no rules, no `functions/**`, no `firebase.json` and no workflow. Anything that needed one of those is under "Skipped (needs rules/Functions)", with its exact diff and the test that would prove it.

## Per item

| Item | Result |
|---|---|
| Run-1 L2 (contract total on the house record) | **Skipped:** needs rules |
| Run-1 L3 (member emails on the house record) | **Skipped:** needs Functions |
| Run-1 L4 (draft titles in history) | **Skipped:** needs Functions and rules |
| Run-1 L5 (QuickBooks connect binding) | **Skipped:** Functions, and it is the qbCallback item (do not touch) |
| Run-1 L6 (crew links after a delete) | **Skipped:** needs Functions |
| Run-1 L7 (change-order push audience) | **Skipped:** needs Functions |
| Run-2 R1 (payments on a void invoice) | **Fixed, all three parts.** Client only; the emulator proves it on the old and the new rules. |
| Run-2 R2 (credit larger than what is due) | **Fixed** |
| Run-2 R3 (duplicate "Approved" history line) | **Skipped:** needs Functions |
| Run-2 R4 (QuickBooks date) | **Skipped:** the server must change to honour a phone date |
| Run-4 B1, bookings | **Fixed.** Run-4 diff, with the dates printed as days. |
| Run-4 B1, stage dates | **Fixed**, but with no toast (copy needed, see below) |
| Run-4 builder-note numbering | **Fixed** |
| Run-4 sign-out confirm | **Fixed.** Agency row 14, word for word, with the second body (reasoning below). |

### Run-1 L2–L7: checked against the real code, and none can ship client-only
- **L2, `meta.contractC`.**
  - A client-only move would put the contract total in an existing builder-only record. The only candidate is a fake `draws` record (`drawShapeOk` would take `{amountC, title, status:'open'}`). Phones on 2.577.0 and older would show it as a payment stage called "Contract", and would keep writing `meta.contractC`. That is not safe on its own.
  - It needs the `drawShapeOk` exception or a new `money/house` record, which are rules.
- **L3:** the email is stamped by `functions/lib/claimStamp.js:118`, which is a Functions change.
- **L4:**
  - The line is written by `functions/lib/paperTrail.js` (`draftDeletedLine`, `:136`), and only the rules can hide it from the homeowner.
  - An app-side filter would not stop the read.
- **L5:** this is `qbConnect`/`qbCallback` in `functions/index.js`. It is the qbCallback item, which I was told not to touch.
- **L6:**
  - The rules (`packetPublisher`) let only the link's creator close it, so the phone cannot close a teammate's link.
  - The fix is the server trigger, which is a Functions change.
- **L7:** `functions/index.js:271`, `push.builderUids` → `push.moneyBuilderUids`. This is a Functions change.

### R1: payments on a void invoice (all three parts, client only)
1. **A live payment on a void invoice still counts as received.**
   - `sitePaidTotal` sums every invoice's live payments.
   - `billingSummary` gains `voidPaid`.
   - The ledger does not count that money as "paid outside invoices".
   - The Payments list, the Money sheet's "On invoices" list and the ledger name the payment `… · on void INV-001` (`invPayOn`).
   - The house record lists it in the builder copy and the homeowner copy.
   - This covers invoices voided before 2.578.0, and the race where a phone voids an invoice whose payment it never saw.
2. **Void is refused while the invoice has live payments.** The toast is "Void its payments first, or add a credit" (`INV_VOID_PAID`).
   - It is asked again at OK, on the invoice as it is then: a payment that arrives by sync while the box is open stops the void.
   - The update gate is asked again at OK.
   - The 2.574.0 warning sentence in the Void box ("…was paid on this invoice. Once it is void…") is gone. It can no longer be reached.
3. **When the server voided an invoice that this phone just paid, the payment becomes a loose payment.**
   - `invMergeServer(loc, srv, strays)` keeps the payments only this phone has off a server-void invoice and hands them back.
   - `invKeepLoose` saves each one as a `pmts` record (the same record Record a payment writes), with:
     - the label `"<note or Payment> · INV-006"`;
     - the same amount, cents and date;
     - a voided state carried over, if it had one;
     - an id made from the invoice payment's id, so a second merge never adds it twice.
   - It runs at the pull (the inv listener, `_held` then flush) and at the push (`_invMergeWrite`, then `_pushAgain`).
   - A line goes to the activity log (`paymentKeptLoose`). There is no toast: no sentence is approved (see "Copy needed").

### R2: credit cap
In `invAddAdjustment`, a credit larger than `invBalance(inv)` is refused with "A credit can be at most $X, what is still due. Put the rest on the next invoice." (X = `fmtMoney(balance)`).
- A credit of exactly what is due is taken.
- A charge is never capped.
- On a paid invoice, X is $0.00, which is the option Peter took.

### B1: bookings and stage dates keep both
- **Bookings (the run-4 diff).**
  - The record listener's keep-both list now includes `bk`. It applies on a builder phone, and only when the two copies' dates differ (`bkDatesDiffer`).
  - `_keepBoth` saves this phone's version as a builders-only Field Note: `Your version: Clearwater Plumbing Dec 21 to Dec 22 · requested`. It has `share:false`, so on the server `see:[]`.
  - The toast is "Someone else changed this booking too. Your dates are saved in Field Notes."
  - The server's booking stays as it is.
  - One change from the run-4 diff: the dates print through `invDueText` ("Dec 21"), not raw `2026-12-21`. Raw dates were run 5's mistake class, so I did not repeat it.
  - A booking that only the other phone changed is replaced quietly, as before.
  - Known limit: the sync base keeps one fingerprint per booking, not its old dates. If this phone changed only a booking's status while the other phone moved its dates, the note still records this phone's (older) dates. Nothing is lost; it is one extra note.
  - In `invMergeServer`, payments come off a server-void invoice only when the caller takes them back (the two Sync merges pass `strays`). Any other caller keeps the old behaviour, so nothing is ever dropped.
- **Stage dates (the house listener's per-entry merge for `schedule`).**
  - A stage window that both builder phones changed keeps the server's dates. This phone's dates become the same kind of builders-only note: `Your version: Framing & Dry-In Jun 3, 2031 to Jun 12, 2031` (`schedKeepNote`).
  - **No toast.** The booking sentence says "booking", and a stage window is not a booking, so the sentence is not accurate there. No other existing sentence fits. It is listed under "Copy needed".
- Both kinds of note go up on the next flush (`_held`). The emulator shows the booking note accepted under both rule sets.

### Builder-note numbering
`_keepBoth` now takes a `never` flag: this phone never had the server's record under that number.
- **Two copies made at different times** (`t` differs, and they do not share a photo): two phones numbered two NEW notes alike. This phone's note is kept as it is under a new number, with no "Your version:" prefix and no toast.
- **A real edit of the same note on two phones** (the phone had it before, or the same `t`): the 2.530.0 keep-both is unchanged.
- I added `never` because `t` alone is not safe. Re-saving a note through the sheet moves it to the top with `t = now` (`plumb.html:15610`), so a real edit can differ in `t`.

### Sign-out confirm, and which body is true
`liveSignOut(sure)` asks first when `Sync.unsentHouses().length > 0`. Every Sign out button goes through it: Settings, the signed-in splash, and `logout()`.
- Title: "Sign out?"
- Buttons: **Stay signed in** (primary) and **Sign out anyway**.
- A tap outside the box or on the grip also stays signed in. `openConfirm` gained `onSecondary`, which runs only on a tap on the secondary button.

**Body: Agency's second one**, "Some changes on this phone haven't reached SitePlumb yet. If you sign out now, they may be lost." The apostrophe is the app's curly one, as the run-5 check requires.

The first body ("They'll be sent the next time you sign in on this phone") is **not true in every case**. From the code:
- The unsent changes live in this account's own store and sync base. The key is `storeKey()`: `plumb.state.real.<uid>.v1`, and `Sync._baseKey` includes the uid. They go up only when this same account signs in on this phone again.
- When a different person signs in next:
  - `Sync._storeOwnerCheck` gives them their own store, so they never send the first account's changes;
  - `Sync._cacheGuard` sees a new uid and runs `db.clearPersistence()`, which deletes any writes still queued in Firestore's offline cache.
  - If the first account never comes back to that phone, the changes are lost.

A sim lever pins this reasoning. If `storeKey` stops being per account, or `_cacheGuard` stops clearing the cache, the check fails and the body has to be decided again.

## Decisions taken (each recommended option)
1. R1 part 1: count live payments on a void invoice as received ("on void INV-001").
2. R1 part 2: refuse Void while the invoice has live payments, with "Void its payments first, or add a credit".
3. R1 part 3: in the two-phone race, keep the payment as a loose payment.
4. R2: refuse a credit larger than the balance due, with the run report's sentence.
5. B1: keep both. The server's copy wins, and the phone's version is saved as a builders-only Field Note.
   - Bookings get the run-4 toast.
   - Stage dates get the note only (copy needed).
6. Note numbering: when `t` differs, keep the second note as an ordinary note under a new number, with no prefix and no toast.
7. Sign-out: confirm when `unsentHouses() > 0`, Agency row 14 word for word, with the second body.
8. L2–L7, R3 and R4 are skipped, each with its diff below.
9. R1 strings: the void toast is used exactly as written in the run report, so it has no closing period.

**My own calls:**
- The booking and stage notes print dates as days (`invDueText`).
- The note-numbering rule also needs `never`, for safety (above).
- `invKeepLoose` is the one checked exemption from the money update-gate lever. It re-files, from sync, a payment that was gated when it was tapped. A box popping up from a listener would be wrong. The sim asserts that only the two Sync merges call it, never a button.

## Deterministic checks (repeat mistakes → checks)
**Sim, new section `break-it fixes A (2.578.0)`.** The probes catch their own errors, so an old app fails a check instead of stopping the sim. It covers:
- R1: Paid and owed after a void; "on void" on the Payments list, the record and the ledger; Void refused; Void refused at OK when a payment arrives while the box is open.
- R2: one cent over; exactly what is due; a charge is not capped.
- Sign-out: the title and body word for word; the buttons; Stay, a tap outside and Anyway; nothing unsent; the body-truth lever.
- `openConfirm` `onSecondary`.
- The B1 keep-both lever.
- Note numbering: different times, the same time, and a note the phone had before.

**Updated in place.** Earlier GAP lines flip on purpose, to the fixed behaviour:
- run 2: `FIXED (R1)`, `FIXED (R1, two phones)`, `FIXED (R2)`, and the void-prompt line;
- run 4 (netfake network): `FIXED (B1)`, plus new booking, stage-date and R1-on-the-network checks;
- bad-signal 2.530.0: the "same number on two phones" pair now expects two ordinary notes, plus a new "same time keeps the 2.530.0 keep-both" guard.

**Proof the checks bite.** The final `sim.js` against 2.577.0's `app/index.html` (a clean worktree at edafa2e):
- **31 checks fail**: 4 version lines and 27 behaviour lines.
- The guards pass on both versions:
  - a charge is not capped;
  - a booking only the other phone changed;
  - the same-time keep-both;
  - nothing refused;
  - no booking toast for a stage window.

**`offline4replay.js`, new 2.578.0 section** (real SDK, real `runTransaction`, airplane mode):
- the R1 void race;
- the B1 booking;
- two new notes numbered 500.

On a 2.577.0 app it expects the bugs.

## Emulator proof (Firestore emulator `demo-plumb-rules`, JDK at /workspace/jdk, no login, nothing live)
- "Old" rules = `firestore.rules` at f6785dd (live today).
- "New" rules = main's `firestore.rules` (2.575.0, unpublished).
- Logs: `/workspace/home-redesign/consistency/breakit-fixes/replay/`.

| Replay | Rules | App | Result |
|---|---|---|---|
| `offline4replay.js` | old (live) | **2.578.0** | **21/21 PASS** |
| `offline4replay.js` | new | **2.578.0** | **21/21 PASS** |
| `offline4replay.js` | old | 2.577.0 | 21/21: the three 2.578.0 lines hold as bugs |
| `offline4replay.js` | new | 2.577.0 | 21/21, the same |
| `s1s3replay.js` | old | 2.578.0 | **26/26 PASS** |
| `s1s3replay.js` | new | 2.578.0 | **26/26 PASS** |

What 2.578.0 does on the real rules:
- **R1 race:** the teammate's Void is accepted. On reconnect, `inv/vR` stays void with no payments. The $250 is `pmts/pmv_vR_<id>`, labelled "check 3300 · INV-006", and every write is accepted (the pmts create with the money stamp, and the inv merge transaction).
- **B1:** the booking stays confirmed (May 1). The note "Your version: Clearwater Plumbing May 8, 2031 to May 9, 2031 · requested" is on the server with `see:[]`, and was accepted. The toast showed.
- **Notes:** the teammate's note is 500 and this phone's is 501, with no "Your version" and no toast. Both were accepted.
- Nothing is left "Not saved".

The 2.577.0 bugs on the same rules:
- the $250 lands on the void invoice (accepted) and stops counting;
- the booking dates are dropped with no word;
- the note goes up as "Your version: …" with "Someone else changed this note too."

Rules suites: `npm run rules` and `npm run rules:next` both **PASS**, 996 invariants + 27 gaps. The rules files are unchanged; the suites ran because the writes phones send changed.

## Local suite (final code)
| Check | Result |
|---|---|
| `node subfilter.js` | PASS |
| `TZ=UTC node sim.js` | **PASS, 3171 checks** |
| `TZ=America/Detroit node sim.js` | **PASS, 3171 checks** |
| `node app/breakit.js` | PASS: 25 crews and 10 homeowners, 2,001 doors, raw-date scan included |
| `node functions/runtests.js` | 11/11 |
| `npm run rules`, `npm run rules:next` | PASS (996 + 27 each) |
| `offline4replay.js` ×4, `s1s3replay.js` ×2 | above |

The earlier guards still pass. They are asserted in their sim sections:
- `openChoice` `.own-panel`, the Field Notes i, no `backdrop-filter`, `#topInset`, `--top-soft`/`--top-edge`;
- the sign-out push token (`liveSignOut` still calls `Notify.forgetToken` before Firebase signs out, on the confirmed path), and the money-sheet role backstop;
- `breakit.js` with its raw-date scan;
- the run-2 money levers: the gate lever, with its one checked exemption;
- the run-3 byUid levers and `s1s3replay`;
- the run-4 note numberer and void-by-id, and `offline4replay`;
- the run-5 hit44 rule.

The qa.js clipped-header check and `qa-tapsize.js` run in the CI engines job. No CSS changed, and the new box uses the existing confirm sheet. No pixel baseline was blessed.

## Playwright walk (WebKit, iPhone 13 profile, 390×844)
- **Where:** `/workspace/home-redesign/consistency/breakit-fixes/walk/` (copy in `/workspace/home-redesign/consistency/2.578.0/walk/`). The script is `walk-fixA.cjs`. `after-*` is this branch; `before-*` is 2.577.0.
- **Safety:** every Google, Firebase and siteplumb.com host was blocked. There were 0 page errors in both walks.
- **Which build:**
  - The Example build (`?demo=1`) for void, credit and Payments.
  - The local build in real mode with the sim's fake Firestore (`scripts/netfake.cjs`) for sign-out, booking and notes. Playwright's offline switch drove the signal.

| Screen | After (2.578.0) | Before (2.577.0) |
|---|---|---|
| INV-001 ($600 paid of $1,200), tap **Void this invoice** | toast "Void its payments first, or add a credit"; no box; still Sent | Void box with the warning |
| **Credit or charge**: 9000, **Add credit** | toast "A credit can be at most $600.00, what is still due. Put the rest on the next invoice."; total stays $1,200 | "Credit added", total −$7,800 |
| Payments with an invoice voided before 2.578.0 | row "Upgrade deposit · on void INV-001"; Total received $600.00 = Paid | no row; $0.00 |
| Offline note, then Settings → **Sign out** | box "Sign out?" with the second body; **Sign out anyway** / **Stay signed in** (primary); Stay keeps you in | signed straight out |
| Booking: new dates offline while the crew confirms | toast "Someone else changed this booking too. Your dates are saved in Field Notes."; the note "Your version: Clearwater Plumbing Dec 21 to Dec 22 · requested" on the house page and on the server (`see:[]`) | nothing |
| Two new notes numbered 500 | 500 "Dumpster swap Friday" and 501 "Window delivery moved to Tuesday", no toast | 501 "Your version: Window delivery…" + toast |

I looked at the after shots: the sign-out box, the void toast and the booking note read as described.

## Skipped (needs rules/Functions): the exact diffs and the test that would prove each
- **L2, contract total off the house record (rules + app).**
  - Diff: add a builder-money record. Either a `drawShapeOk` exception (`recordColl != 'draws' || docId == 'contract' || …`), or a new `money/house` record under `moneyOk()` read and write, in `firestore.rules`/`-next`.
  - Then the app moves `contractC` there and writes `meta.contractC` as an explicit delete.
  - Test: remove `contractC` from the sim's `KNOWN_FOR_PETER`, and flip the rulescheck GAP `BREAK-IT 1: a crew reads the house doc…` to a DENY.
- **L3, member emails (Functions).**
  - Diff: in `functions/lib/claimStamp.js:118`, stop writing `email` into `memberInfo[uid]`. Keep it in `invs` or a builder-only team record, plus a one-time cleanup like `restamp-crew-names`.
  - Test: flip the rulescheck GAP `BREAK-IT 1: …memberInfo`, and add a `claimStamp` unit case asserting no `email`.
- **L4, draft titles in history (Functions + rules).**
  - Diff: in `paperTrail.handle`, skip the `draft_deleted` line, or write it with `aud:'builder'`. Rules refuse `hist` reads with `aud == 'builder'` for the homeowner.
  - Test: flip the GAP `BREAK-IT 1: a homeowner reads a draft_deleted…`.
- **L5, QuickBooks binding (Functions; the qbCallback item, not touched).**
  - Diff: `qbCallback` stores no tokens. It posts `code` back to the app origin, and a new callable `qbFinish(code, state, realmId)` binds only when `state.uid == caller`.
  - Test: an emulator case where user B finishes A's link and nothing is bound to A.
- **L6, crew links after a delete (Functions).**
  - Diff: `onDocumentUpdated('sites/{id}')` on the tombstone, plus `deleteAccount`, set `revoked/siteDeleted` on every packet with that `siteId` (Admin SDK).
  - Test: an fncheck case where a teammate's packet is revoked after a house delete.
- **L7, change-order check push (Functions).**
  - Diff: `functions/index.js:271`, `push.builderUids(...)` → `push.moneyBuilderUids(...)`.
  - Test: a runtests case where a builder without Money gets no change-order push.
- **R3, duplicate Approved line (Functions).**
  - Diff: `functions/lib/paperTrail.js:81`, `if (as === 'approved' && bs !== 'approved' && !(b && b.approvedAt != null)) out.push(…)`. The same guard goes on `:72` for change orders, if wanted.
  - Test: a `functions/paperTrail.test.js` case, and flip the sim GAP `GAP for Peter (R3)` (still pinned).
- **R4, QuickBooks date (Functions).**
  - The server reads only `a.rec.t` (`functions/lib/exportCosts.js:114`, `toISODate`), so a phone-sent date would be ignored.
  - Diff: `dateISO: (typeof a.rec.date === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(a.rec.date)) ? a.rec.date : toISODate(a.rec.t)`, with the app stamping `date` on each cost. Or format `t` in America/Detroit on the server.
  - Test: a runtests case where a cost at 9:30 PM Detroit on Dec 31 sends `2026-12-31`.

## Copy needed (old text left)
1. **Stage window keep-both toast.** There is no accurate existing sentence, so no toast ships; the note itself is saved.
   - Proposed, by the booking pattern: "Someone else changed this stage too. Your dates are saved in Field Notes."
2. **R1 two-phone race.** When this phone's payment is kept as a loose payment because another phone voided the invoice, nothing is said. There is an activity-log line only.
   - It needs a sentence, for example: "INV-006 was voided on another phone. Your $250.00 payment is kept under Payments."

## Exact iPhone steps (labels checked in code)
Use the QA builder on a test house that has a sent invoice with one payment recorded.
1. **Void refused.** Money → **Invoices** → open the invoice → **Void this invoice**.
   - The toast reads "Void its payments first, or add a credit", and no box opens.
   - Tap **Void payment** on its payment, give a reason, then **Void this invoice** again. The box opens as before.
2. **Credit cap.** Open a part-paid invoice → under **Credit or charge** type more than the balance due in **Amount** → **Add credit**.
   - The toast reads "A credit can be at most $X, what is still due. Put the rest on the next invoice.", and the total is unchanged.
   - Type exactly the balance due → **Add credit**: it is added and the invoice reads Paid.
3. **Money on a void invoice.** On a test house with an invoice voided while it still had a payment (from before 2.578.0), open Money → **More** → **Record a payment**. The list shows the payment as "… · on void INV-00N" under "From invoices", and **Total received** matches Paid.
4. **Two phones, void race** (two builder phones with Money):
   - Phone A in airplane mode → open a sent invoice with no payments → **Add payment**.
   - Phone B → the same invoice → **Void this invoice** → a reason → **Void invoice**.
   - Phone A airplane off: the invoice is Void with no payment. Money → **More** → **Record a payment** lists the payment as "Payment · INV-00N" with the payments outside invoices. Phone B shows the same after a moment.
5. **Booking keep-both** (two builder phones):
   - Phone A in airplane mode → calendar → the booking → change its dates (**Choose dates**).
   - Phone B changes the same booking.
   - Phone A airplane off: the toast reads "Someone else changed this booking too. Your dates are saved in Field Notes." The booking shows phone B's version, and Field Notes has "Your version: <crew> <dates> · <status>". The crew and the homeowner do not see that note.
6. **Two new notes** (two builder phones, both in airplane mode): each adds a Field Note, then both go online. Both notes are on both phones, with no "Your version" and no "Someone else changed this note too."
7. **Sign-out:**
   - Airplane mode on → add a Field Note → Settings → **Sign out**. The box reads "Sign out?" with "Some changes on this phone haven't reached SitePlumb yet. If you sign out now, they may be lost.", and the buttons **Stay signed in** / **Sign out anyway**.
   - **Stay signed in** keeps you in. Turn airplane mode off, wait for **Saved · live**, then **Sign out** signs out with no box.

## Files
- `app/plumb.html` (= `app/index.html`, `cmp` clean), `app/sw.js`, `app/sim.js`, `offline4replay.js`, and this report (copy under `/workspace/home-redesign/consistency/breakit-fixes/`).
- Version: `PLUMB_VERSION` "2.578.0 - Money paid always counts and two phones keep both dates", `APP_VERSION` 1799372800000, `SW_CACHE_EXPECTED` and `sw.js` `CACHE` `plumb-v2.578.0`, and the 4 sim assert lines.
- No production read or write. No rules published, no `firebase deploy`, no firebase login, no Functions deploy, no workflow touching production.
- Not touched: S2, S5–S8, F1, the qbCallback item, and Agency rows 1–13.
- Process: no broad `pkill`. My two local HTTP servers were stopped by PID.
