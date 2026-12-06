# Break-it run 2 of 5: money edge cases (2.574.0)

Date: 2026-12-06. Branch `claude/2.574.0-breakit-money`, based on main 69c5c93 (2.573.0).
Goal: totals and history must never be wrong or doubled.

- Runs 3 to 5 (security rules and server code; offline and bad signal; the customer-facing Ink-style sweep) **have not started**.
- Run-1 items L2 to L7 **were not touched**. That covers `contractC` on the house record, member emails, the `draft_deleted` line, QuickBooks connect binding, crew links after a delete, the change-order notice audience, and Storage photo listing.
- One money finding sits next to L4 (both are server history lines). It is listed as R3 and was not coded.

**Is this how Lauren Tan would fix it?** Yes. Each fix is at the cause, not at the screen that showed the symptom:
- a lock where the second save started;
- one CSV money formatter instead of three;
- the edit box fed the same formatter as every other box.

The three kinds of mistake that showed up more than once are now automatic checks:
- a double tap that doubles money;
- a money export that skips the cents formatter;
- a money writer that skips the update gate.

Each check fails when a new screen forgets the rule. Every check was run against 2.573.0 to prove it fails there.

## What I read first
- **App (`app/plumb.html`):**
  - parser and formatter: `parseMoney`, `moneyRead`, `toC`/`fromC`/`fmtMoney`/`fmtPlain`, the M-1 cents stamp;
  - totals: `billingSummary`, `sitePaidTotal`, `clientLedger`, `coLedger`, `costLineRollup`, `costSummary`, `moneyTotHTML`, `moneyMore`;
  - invoices: `invSave`, `invAddPayment`, `invVoidPayment`, `invVoid`, `invAddAdjustment`, `invMergeServer`, `InvNo.send`;
  - payments, costs and stages: `addPayment`, `addBillingPayment`, `voidPayment`, `saveCostActual`, `caAddSave`, `deleteCostActual`, `saveCostLine`, `bgtQuickAdd`, draws (`drawSave`, `drawContractSave`, `drawBill`);
  - change orders and history: `CO`/`COH` (send, revise, withdraw, paper signature, approve, decline), `HIST`;
  - exports: `costsCsv`, `jobCostCsv`, `houseMoneyCsv`, `houseExportParts`;
  - QuickBooks: `qbExportNow`.
- **Server:** `functions/lib/exportCosts.js`, `qbo.js`, `paperTrail.js` (`linesFor`, cents), `receipts.js`, `archiveSite.js`, and `fncheck.js`.
- **Rules:** `firestore.rules` invoice and payment rules (`invLockedOk`, `invItemsOk`, `invTotalOk`, `invPaymentsOk`, `pmtUpdateOk`).
- **Existing sim money sections:** billing, csv + margin, M-1 parser table, 4a–4d change orders, #4 merge, house-export, and 2.529.0 draws.

## Cases tried (all from the real code)
1. **Odd amounts** on the real parser, 34 inputs:
   - cents and zero: `0.01`, `.5`, `0`, `007`;
   - pasted text, symbols, spaces and commas: `$ 1,234.56`, tabs and newlines;
   - huge: `999999999.99` and `1000000000`;
   - minus: `-5`, `−5`, `(500)`;
   - letters and formulas: `1e5`, `USD 5`, `5 USD`, `€5`, `£5`, `5k`, `12/5`, `=SUM(A1)`, `0.1+0.2`;
   - other symbol and spacing shapes: `$$5`, `5$`, a non-breaking space;
   - locale formats: `1 234,56`, `1.234,56`, `1,23`, `12,34.5`;
   - too many or trailing decimals: `1.999`, `2.`, `1,000.`;
   - other digit sets: full-width digits and Arabic-Indic digits.

   Also `$0`/`$0.00` where an amount must be more than zero, and the formatter on `0.1+0.2`, `-0.004`, `-1e-9`, a billion, and `fmtPlain` of float noise.
2. **Double taps on every money box in the app** (a table of 13 forms, plus the change-order form on the live stub):
   - invoice Add payment, Paid in full, Add credit;
   - Payments Add payment; Billing tab Add payment;
   - Log a cost, Add to contract, Add a budget line, desktop quick add;
   - new selection, Add stage, Save contract total, Send invoice;
   - Sign and send and Save draft on change orders.
3. **Payments:** partial, full, overpayment, the 21st payment (the rules hold 20), a payment on a void invoice, and voiding a payment on a paid invoice that the homeowner approved.
4. **Invoices:** draft and sent; void with and without payments; a credit larger than the invoice; a two-phone race (one phone pays while the other voids).
5. **Totals on every surface** through a seeded run of 160 actions: Money card, Payments list "Total received", and the house record "Paid". The actions were payments, payment voids, credits, charges, loose payments, voids and Paid in full.
6. **Exports:** cost CSV (accountant), cost report CSV, money CSV, and the printed house record, on a house loaded with float-noise amounts (100.10 + 200.20, a 0.10 contract with a 0.20 addition, a legacy 1.005 payment).
7. **QuickBooks** (stubbed only; no Intuit call):
   - editing an exported cost with a legacy float amount;
   - saving it unchanged;
   - turning an exported payment into a contract;
   - deleting it (warning text);
   - the date the server sends (`toISODate` on a UTC server) for a new cost and for an old late-evening timestamp;
   - Send new costs double tap (the existing `_qbBusy` lock holds).
8. **History** (server, pure functions):
   - a homeowner's first OK;
   - a 30-cent credit line;
   - approved → paid → payment voided → approved;
   - the cents reader on `0.1+0.2` and `1254.9199999999998`.
9. **Time zones.** Both sims run in TZ=UTC and TZ=America/Detroit. I also checked the "Yesterday" label on the payments list just after midnight following the spring clock change. Due dates, overdue (`invDueTs`, `dayStart`), `todayStr`, the cost date picker and the house-record dates (`_hxStamp` reads `YYYY-MM-DD` as a local day) were read and are local-day safe.
10. **Roles.** Crew and homeowner still see no builder money. `breakit.js` was re-run on 2.574.0, and the WebKit walk checked the crew house and homeowner money pages.

## Bugs found

| # | What | Evidence | Class |
|---|------|----------|-------|
| B1 | **A double tap on Sign and send made two change orders.** The second tap ran while the first waited on the server and claimed the next number: CO-001 and CO-002 for the same work, both sent to the homeowner to sign. Save draft made two drafts the same way. | Fake-server probe on 2.573.0: `sent:[1,2]`, `drafts:2`. Sim `double tap: Sign and send twice … makes ONE change order and ONE number claim` | **SAFE FIX, done** |
| B2 | **A double tap on an invoice's Add payment could pay the rest of the balance.** After a payment the invoice reopens with the remaining balance in the box and the same buttons. A second tap that lands on Add payment records that balance too: $500 typed, then $500 + $1,300 recorded, and the invoice marked Paid. | Sim `double tap: invoice: Add payment … records once` fails on 2.573.0 (`2 records`). In real WebKit (walk) the redraw moved the button down one payment row (23 px on a ~44 px button), so a double click at the same spot recorded once in the Example build. It lands on the button only on some layouts. The lock is cheap insurance. | **SAFE FIX, done** |
| B3 | **CSV exports carried float noise.** Cost report CSV TOTAL budget `656600.2999999999`, contracted `302500.3`; a contract plus addition `0.30000000000000004`; money CSV wrote a legacy 1.005 as `1.00` while the app shows `$1.01`. | Sim `CSV: …` (4 checks) fail on 2.573.0. Walk: `before-jobcost.csv` vs `after-jobcost.csv` | **SAFE FIX, done** |
| B4 | **An overpayment was cut to the balance without saying so.** $9,000 typed on a $1,800 balance recorded $1,800, and the toast said "INV-001 paid in full". | Sim `overpayment: …`. Walk `before/after-invoice-overpay-toast.png` | **SAFE FIX, done** (display only; still records the balance) |
| B5 | **Voiding an invoice with payments said nothing about them.** The payments then stop counting as received everywhere. | Sim `void with payments: the prompt says …`. Walk `after-invoice-void-prompt.png`. The behavior itself is R1. | **SAFE FIX, done** (wording) + R1 for Peter |
| B6 | **Editing an older cost with a float amount** opened the box as `1254.9199999999998`, and Save refused it ("Two decimals at most"), so not even a note could be changed. Saving such a cost unchanged would also have flagged it "edited after export". Turning an exported payment into a contract was not flagged. | Sim `QuickBooks cost: …` (3 checks) fail on 2.573.0 | **SAFE FIX, done** |
| B7 | **Add credit or charge on a sent invoice, and the Billing tab's Add payment, skipped the update gate.** Every other invoice and payment writer has it (`moneyUpdateGate`), so an outdated phone could still write money the rules then refuse. | Sim `lever: every function that records or voids homeowner money checks moneyUpdateGate` fails on 2.573.0 (`missing: addBillingPayment, invAddAdjustment`) | **SAFE FIX, done** |
| B8 | **The 21st payment on one invoice was taken on the phone, but the rules refuse it** (`invPaymentsOk`, at most 20). | Sim `20 payments: …` fails on 2.573.0 (`21`) | **SAFE FIX, done** |
| B9 | **"Yesterday" on the payments list was 24 hours back, not the day before.** In the hour after midnight following the spring clock change, Mar 7 read Yesterday and Mar 8 read "Sun, Mar 8". | Sim `dates: …` fails on 2.573.0 in America/Detroit (`["Sun, Mar 8","Yesterday","Today"]`) | **SAFE FIX, done** |
| R1 | **Payments on a void invoice stop counting as received anywhere:** Paid, Total received, the homeowner's "owed", and the house record. Voiding INV-001 on the Example build ($3,000 paid of $4,800) took Paid from $3,000 to $0 and "owed" from $4,825 to $7,825. Its selections are freed to be billed again, so the homeowner can be billed again for money already paid. The same thing happens in a two-phone race: one phone records a payment while the other voids, and the merge keeps the payment on the void invoice. | Sim GAP `GAP for Peter (R1): …` (two checks) | **RISKY**, for Peter |
| R2 | **A credit larger than the invoice is taken.** A $9,000 credit on a $4,800 invoice makes the total −$4,200, shown as Partial. A credit after full payment hides an overpayment (balance $0). | Sim GAP `GAP for Peter (R2): …` | **RISKY**, for Peter |
| R3 | **A duplicate "Approved" history line, attributed to the builder.** Steps: the homeowner approves INV-001, the builder records it paid, then voids that payment (status goes back to approved). The server writes a second "Approved" line by the builder, and with receipts on it would email both parties "<builder> approved invoice INV-001 for $1,000.00". | `functions/lib/paperTrail.js` `linesFor` (`as === 'approved' && bs !== 'approved'`). Sim GAP `GAP for Peter (R3): …` | **RISKY**, for Peter (server code; a `functions/**` change deploys on merge) |
| R4 | **The QuickBooks purchase date comes from the server clock (UTC).** A new cost is saved at local noon, so every US zone sends the right day; the sim checks this. An old cost with a late-evening timestamp (before the date picker) would send the next day: 9:30 PM Detroit on Dec 31 becomes Jan 1. | `exportCosts.toISODate`; checked with `TZ=UTC` | **RISKY (low)**, for Peter |

### Not bugs (checked)
- **The parser:**
  - reads every odd amount exactly or refuses it with a reason;
  - `\d` never matches other digit sets;
  - no minus is accepted;
  - the most it takes is $999,999,999.99.
- **The formatter** rounds float noise and never prints "−$0.00".
- **Change-order totals:** only approved change orders count (`coLedger`); sent ones show as "waiting on the homeowner"; declined and withdrawn count nowhere. A change order on a non-void invoice, draft included, is not offered again.
- **Draws:** a billed stage cannot be edited or deleted until its invoice is voided or its draft deleted.
- **Other double taps:** the remaining forms clear their box or close their sheet, so a second tap is refused or lands elsewhere (13-form table, all one record).
- **The homeowner's** invoice Approve and change-order Approve already had busy locks.
- **Totals agree:** Money card, Payments list and house record Paid stay equal to the cent through 160 seeded actions, and every invoice whose payments cover its total reads Paid.
- **QuickBooks:**
  - Send new costs has a busy lock;
  - the server export is once per cost (`qbExports` lock plus `requestid`);
  - an edited exported cost is flagged and warned;
  - a deleted one warns "delete it in QuickBooks too".

  SitePlumb never changes the QuickBooks copy. That is by design and said on screen.
- **Server cents** (`dollarsToCents`) read `0.1+0.2` as 30 and `1254.9199999999998` as 125492. A credit line is its own history line with the new total. A retried event cannot double a line (same event id).
- **No payment against a deleted invoice:** only never-sent drafts can be deleted, and drafts take no payments (a draft opens in the composer).
- **No money for crew or homeowner:** `breakit.js` (2,001 doors) passes on 2.574.0. The walk's crew house and homeowner money pages show only the homeowner's own upgrade prices.

## Safe fixes made (2.574.0, one PR)
1. **`CO.save` is one save at a time** (`_saving`; the body moved to `CO._save`). It covers Sign and send, Sign and send update, and Save draft. (B1)
2. **Invoice Add payment and Paid in full answer once:**
   - `moneyTapBusy`/`moneyTapDone` ignore the same button on the same invoice within 1 s;
   - only a recorded payment arms the lock, so a refused tap leaves the next one free;
   - Paid in full right after Add payment is a different button and goes through. (B2)
3. **One CSV money formatter, `csvMoney`** (whole cents, two decimals, plain minus), used by `costsCsv`, `jobCostCsv` and `houseMoneyCsv`. Cost CSV amounts now read `16800.00` instead of `16800`. (B3)
4. **Overpayment toast:** "Recorded $1,800.00, the balance due. The other $7,200.00 was not recorded." What is recorded is unchanged. (B4)
5. **Void prompt with payments** adds: "$3,000.00 was paid on this invoice. Once it is void, that money no longer counts as received. To keep it, add a credit instead of voiding." With no payments the prompt is unchanged. (B5)
6. **Cost edit:**
   - the box uses `fmtPlain`;
   - the "Already in QuickBooks" check compares whole cents;
   - a kind change (payment to contract) asks first and is flagged. (B6)
7. **`moneyUpdateGate`** added to `invAddAdjustment` and `addBillingPayment`. (B7)
8. **`INV_MAX_PAYMENTS = 20`:** the 21st payment is refused with "This invoice already has 20 payments, the most one invoice holds. Record this one with Record a payment under More." (B8)
9. **`fmtLogDate`:** "Yesterday" is the calendar day before. (B9)

No stored data shape changed. No payment or billing behavior changed: an overpayment still records the balance, and void still voids. No rules or Functions were changed. No CSS changed.

### Deterministic checks added (sim section `break-it run 2: money (2.574.0)`, 43 checks)
- **Odd-amount table** (34 inputs) and **formatter edges**.
- **The double-tap table** (13 forms) and **the change-order double tap** (3 checks, on the existing live change-order stub).
- **Lever:** every money box in the app (each `data-money` input and each `moneyRead('id')`, 16 today) must be in the double-tap table, or the sim fails and names the box.
- **Lever:** every `*Csv` builder writes amounts through `csvMoney` and never `toFixed`.
- **Lever:** every function that records or voids homeowner money (found by scanning the source for payment and void writes) calls `moneyUpdateGate`.
- **Totals:** a seeded run of 160 actions keeps Paid equal on Money, Payments and the house record.
- **Overpayment, 20 payments, void wording, QuickBooks cost edit, new-cost noon date, DST Yesterday.**
- **GAP checks** pin today's behavior on R1 (two), R2 and R3, so a fix flips them on purpose. Server history checks run on the pure `paperTrail.js` functions, required from `app/sim.js`, so nothing under `functions/` changed and nothing deploys.

**Proof the checks catch the bugs.** Run against 2.573.0, the run-2 section fails 13 checks in UTC and 14 in America/Detroit (the extra one is the DST check). The change-order double tap fails on 2.573.0 in a fake-server probe (`sent:[1,2]`). On 2.574.0 everything passes.

### Version 2.574.0 everywhere it is checked
- `PLUMB_VERSION`: `2.574.0 - Money buttons answer once and exports keep whole cents`
- `APP_VERSION`: 1799000000000
- `SW_CACHE_EXPECTED` and `sw.js` `CACHE`: `plumb-v2.574.0`
- the 4 sim version and cache asserts
- `app/index.html` is a copy of `app/plumb.html` (`cmp` clean)

### Local suite (final code)
- `node subfilter.js`: PASS
- `TZ=UTC node sim.js`: PASS, 3068 checks (3025 before + 43 new), 229 s
- `TZ=America/Detroit node sim.js`: PASS, 3068 checks, 229 s
- `node breakit.js`: PASS, 25 crews and 10 homeowners, 2,001 doors, 44 s
- `fncheck.js`: not run. Nothing under `functions/` changed, and it needs the Firestore emulator (no Java on this box).
- **The 2.568–2.573 guards:** `openChoice`, the Field Notes i, no `backdrop-filter`, `#topInset`, `--top-edge`, the sign-out push token, the money-sheet role backstop, and `breakit.js` are asserted in their sim sections and pass. The qa.js clipped-header check runs in CI (engines). No CSS changed.
- **PR and CI:** see the PR for this branch; its body has the CI status on the final head.

## Risky items for Peter (not coded)
- **R1. Payments on a void invoice.** Recommended:
  - Count live payments on a void invoice as received ("Paid") and show them on the Payments list as "on void INV-001". A homeowner's money never disappears.
  - Stop the void path from leaving them stranded: refuse Void while the invoice has live payments, with "Void its payments first, or add a credit". The credit route keeps the money where it is.
  - For the two-phone race: when a merge finds the server voided an invoice that this phone just paid, keep the payment as a loose payment.

  This is a billing behavior change, so it is your choice. Until then, the void prompt now warns.
- **R2. A credit larger than what is due.** Recommended: refuse a credit larger than the balance due, with "A credit can be at most $X, what is still due. Put the rest on the next invoice." It changes what a builder can do on a paid invoice (no credit there), so it is your choice.
- **R3. The duplicate "Approved" line.** Recommended: in `paperTrail.linesFor` for `inv`, write `approved` only on the first approval: `as === 'approved' && bs !== 'approved' && !(b && b.approvedAt != null)`. Add a `functions/paperTrail.test.js` case and flip the sim GAP. A `functions/**` change deploys Functions on merge, which is why it is not in this PR.
- **R4. The QuickBooks date.** Recommended: send the cost's local day from the app (a `date: 'YYYY-MM-DD'` the server prefers over `t`), or format `t` in America/Detroit on the server. It only affects old costs with an evening timestamp.
- **Noted for run 4 (bad signal), not a money bug today.** Voiding an invoice payment is chosen by position (`invVoidPayment(…, idx)`). If a sync merge reorders payments while the void prompt is open, the wrong payment could be voided, or the void could land on a replaced copy and be lost. The prompt shows the amount it will void. Recommended: void by payment id.

## Decisions taken
- **Fixed only app-side, display, guard and lock items.** Payment and billing behavior (R1, R2), server history (R3) and the server date (R4) are for Peter.
- **Nothing under `functions/` changed.** A `functions/**` change deploys Functions on merge (`deploy-functions.yml`), and run 3 is the server run. Server checks run from the sim on the pure library functions.
- **The overpayment cut stays**; it now says what happened.
- **The void-with-payments behavior stays**; it now warns.
- **Same kind of bug twice became checks, not notes:**
  - double-tap doubling (B1, B2): the double-tap table, with every money box required to be in it;
  - money exports skipping cents (three CSV builders): the `csvMoney` lever;
  - writers skipping the update gate (two functions): the gate lever.
- **The invoice tap lock is 1 s and per button.** Long enough for a double tap or a quick second tap; it never blocks a deliberate different button.
- **No test houses were walked.** No QA sign-ins on this box, so the walk is the Example build only. Change orders need a live sign-in, so they are not in the Example build's Money menu (walk note `change-orders: allowed false`); they were tested on the sim's live change-order stub.
- **No production data was read or written.** No rules published, no Functions deployed, no `firebase deploy`, no Intuit call.
- **No pixel baselines were blessed.**

## iPhone / manual check (2.574.0)
Labels checked in code.
1. **Invoice payment.** On a test house: Money → More → **Send an invoice**, send one, then open it.
   - Under **Record a payment**, type a part of the balance and double-tap **Add payment**. One payment is added and the toast says "Payment recorded — $X left".
   - Then type more than the balance and tap **Add payment**. The balance is recorded and the toast says "Recorded $X, the balance due. The other $Y was not recorded."
2. **Void warning.** On an invoice with a payment, tap **Void this invoice**. The box says how much was paid and "To keep it, add a credit instead of voiding." Tap **Cancel**.
3. **Change order** (live test house, change orders on). Money → More → **Change orders** → **New change order**, fill it in, and tap **Sign and send** twice quickly. Only one change order (one CO number) appears under "Waiting on the homeowner".
4. **CSVs.** Money → More → **Download costs for your accountant** and **Cost report**. The amounts read like `16800.00`, with no long decimals.
5. **An exported cost.** Open a cost marked QB✓ and tap **Save** without changing anything. It saves with no "Already in QuickBooks" question.

## Files
- **Code:** `app/plumb.html` (= `app/index.html`), `app/sw.js`, `app/sim.js`.
- **Walk:** `/workspace/home-redesign/consistency/breakit-run2/walk/`, copied to `/workspace/home-redesign/consistency/2.574.0/walk/`. It holds:
  - before (2.573.0) and after shots;
  - `*-notes.json`;
  - the three CSVs, before and after;
  - `walk2.cjs`.

Runs 3–5 have not started. Run-1 L2–L7 were not touched.
