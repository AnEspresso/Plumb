# Money tests: behavior tests, type checking, mutation testing (hard tier)

Date: 2026-12-10. Branch `claude/money-tests`, based on main 1609c99 (2.582.0).
Peter decided 12/9/2026: SitePlumb transactions have to be 100% right with a paper trail, so deterministic checks catch money mistakes instead of judgment.

**Is this how Lauren Tan would fix it?** Yes. The checks extend the harnesses we already have and drive the real code:

- **The real app** in `sim.js`, on its fake Firestore (`scripts/netfake.cjs`).
- **The real server trigger, `paperTrail.handle`.** It runs on every record the app writes.
- **The real receipt writer, `receipts.handle`.** It runs on every history line.

They assert what a person or the paper trail sees. Every repeated money mistake now has a check that fails on its own:

- **Type checking:** a misspelled field or a wrong-type amount fails `tsc`.
- **Mutation testing:** a planted bug the tests miss is listed by file, line and function.
- **KNOWN checks:** known bugs are pinned as KNOWN checks, so a fix cannot go unnoticed.

**Fence kept.** No change to money math, amount storage or ledger behavior; no rules or Functions behavior change; no customer-facing wording.

- **`app/plumb.html` and `app/index.html`:** only JSDoc comment lines were added. `index.html` is still byte-identical to `plumb.html`.
- **`functions/lib/paperTrail.js` and `receipts.js`:** only JSDoc comments, plus three line breaks that put a type comment on its own line.
- **Proof:** TypeScript's printer, with comments removed, produces the same code for all four files as on main.

Money bugs the tests found were **not fixed**. Each one is a KNOWN check (listed below), and each has a dated line in `/workspace/claude-problems.md`.

## What was built

### 1. Behavior tests: `app/moneyflows.js` (122 checks, 4 KNOWN)

It boots the real page in jsdom, as a builder (Dean Walsh, owner), a second builder (Pat Lee, Change orders & money) and the homeowner (Ana Ruiz), on a fake Firestore with a network.

- **After each step, the server runs.** Every changed `inv`, `co` or `pmts` record fires `paperTrail.handle` once, like `onDocumentWritten`.
- **Each new history line gets its receipt.** It fires `receipts.handle`, with the archive and email faked.
- **QuickBooks export** runs the real `exportCosts.js` against the same server, with a fake QuickBooks.

One firestore.rules clause the fake did not model (the cents-twin half of `invTotalOk`) is added through netfake's existing `F.refuse` hook.

| Flow | What is asserted |
|---|---|
| **Typing an amount** (first) | 27 inputs. The line under the money box reads back what the app understood, or says why it is refused. Saved amounts open in the edit box as typed (1254.9199999999998 opens as 1254.92). A $0.00 payment is refused. |
| **Create: an invoice is sent** | Toast "INV-001 sent — $18,495.05". The server record is sent, INV-001, 1849505 cents. The server's own check (`verifyInvoice`) agrees with the app. The number is claimed once. **Paper trail:** one Sent line by Dean Walsh. **Receipt to Ana:** "Dean Walsh sent invoice INV-001 for $18,495.05 on 7 Ledger Ln.", with the PDF archived and its fingerprint on the line and in the email. The invoice page and the History list show it. |
| **Sign-off: the homeowner approves** | The server holds approved, the total she saw and her name. **Paper trail:** one Approved line by Ana Ruiz. Both parties get a receipt. Her History shows it. |
| **Edit: payments on the invoice** | A part payment (500000 cents): toast, server, Payment line, receipt. A void with a reason: it stays on the record, crossed out, with a Payment voided line. Paid in full: exactly the balance, then Paid and Payment lines. Voiding the full payment reopens the invoice. |
| **Edit: credit and charge** | **With conversion off** (the default): KNOWN bug, see below. **With conversion on:** the credit lands (-25010 cents, the total and its twin agree), then the charge. **Paper trail:** Credit added and Charge added lines with the new totals. The invoice page and History show them, the credit as −$250.10. |
| **Create: payments outside invoices** | Each payment is recorded, voided and recorded again, on the server and the paper trail, with the receipt. "Total received" follows to the cent. |
| **Draft deleted, invoice voided** | A draft is on the server with no number and no line. Deleting it writes one Draft deleted line. The next invoice is INV-002. Voiding INV-002 keeps the record, marked void with its reason, with Voided line and receipt. |
| **Change order: send, revise, sign-off** | CO-001 is sent and the number claimed. The server's check stamps the revision. Revision 2 is re-stamped. Ana sees "This adds $3,250.00 to your contract." She agrees to sign electronically, then approves. **Paper trail:** Sent, Updated, then Approved (revision 2, signed by Ana Ruiz, with the sentence). The builder's receipt says "What was agreed: …". Money counts it once. |
| **Create and edit: costs** | A budget line, a contract and a payment, each on the server in whole cents. They write no history line (job costs are not the homeowner's money). The line's "left" amount follows an edit. |
| **Cleared stays cleared after sync** | **Contract total:** set, seen on the second builder's phone, cleared. Then it is gone from the server and from both phones. It stays gone after the second phone saves the house with its old copy. **Projected cost on a budget line:** cleared, and the other phone is back to projecting the budget (one KNOWN bug, below). The phone does not keep re-sending (no write loop). |
| **Older-phone amounts** | 0.285 and 1.005 saved in dollars show as $0.29 and $1.01 on the Payments list and in the money CSV, and count in whole cents. |
| **Export: CSV files and the house record** | **Cost CSV and cost report:** two decimals, no float noise. **Money CSV:** each invoice and each live payment. **Paid agrees everywhere:** Money, the Payments list, the house record, the server records and the paper trail (payments minus voids). Balance due is right. |
| **Export: QuickBooks** | One purchase for the payment ($12,000.30). The signed contract is not exported. The server marks the payment as in QuickBooks, with its amount untouched. The phone shows "Already in QuickBooks". A second export sends nothing. No history line. |
| **The whole paper trail** | Every line has a server time, kind, record and source, and no two lines share an id. INV-001's story is in order. Every line that takes a receipt has one, archived and fingerprinted. No receipt goes to anyone but the homeowner and the builders with money. |
| **Two phones on a bad signal** | Each case happens while this phone has no signal: **A:** another phone records a payment while this phone records one; both land once each, the other phone's first. **B:** this phone voids the other phone's payment while that phone records another; the void and the new payment both stand. **C:** this phone pays in full while the homeowner approves; her OK is kept and the invoice is paid. **E:** each phone pays part; together they pay it off, so it is paid on the server and reads Paid. **F:** another phone adds a credit while this phone records a payment; both stand. **D:** another phone voids an invoice this phone just paid; the money is kept once, outside invoices, as "check 2210 · INV-006". Plus a Past due invoice. Each case is checked on the screen, on the server and on the paper trail. |

It runs three ways:

- **In the sim:** the new section `money flows (behavior)` in `app/sim.js`, so the deploy ritual runs it. The section passes the sim's `t`, so every check counts there.
- **Alone:** `node app/moneyflows.js` (exit 1 on a failure), in the new `Money checks` workflow.
- **Under Stryker,** once per planted bug.

### 2. Server paper-trail stories: `functions/moneyTrail.test.js` (~140 assertions, 2 KNOWN)

They are picked up by `functions/runtests.js`, so they also run before every Functions deploy and in rules.yml. Each story writes records as the app does, one write per trigger event, on an in-memory Firestore. Like Firestore, that store refuses `undefined` values. Then it runs the real history and receipt writers.

- **Change orders:** sent → updated → signed on paper, with the exact receipt sentences and who is emailed (not a super without money, not the crew). A receipt for a replaced revision is marked superseded and never sent. Declined and withdrawn.
- **The server's check:** a change order whose amount does not match its kind is never stamped, gets a "needs a check" line, and its receipt is held. The builder's re-check of a stuck change order is covered too: who may, which house, and the line it writes.
- **Older records:** an invoice from an older phone (dollars only, float noise) reads in whole cents everywhere. A legacy `num` field is read as the number.
- **Retries and flags:** a retried trigger writes no second line and sends no second email. Flags and resolves become lines.
- **The switch:** with it off, invoices and payments still get lines; change orders and receipts wait.
- **400 seeded invoice stories:** the history adds up to the record. Payments minus voids equal the live payments. Credits and charges equal the change in the total. One line per payment, ever.
- **No doubled history:** a write that changes nothing about where a record stands writes no line (13 cases).
- **Every line kind:** its exact fields (kind, record, who, amount, number, note, revision, sentence).
- **The cents readers, the formatter, and the receipt PDF:** deterministic, with the amount and the server time.

### 3. Type checking: `money-checks/types.cjs` (`tsc --noEmit`, TypeScript 5.9.3)

**Server money code:** `functions/lib/paperTrail.js` and `functions/lib/receipts.js`.

- Each file is marked `// @ts-check` and has JSDoc types: the stored record, a history line, a trigger event, a receipt line, the injected dependencies.
- Checked in full strict mode: 0 errors.

**App ledger:** the 31 functions listed in `money-checks/ledger.cjs`. They are found by name with TypeScript's parser, so a rename fails the check instead of shrinking it.

- They are copied, with the one-line JSDoc added above each in `plumb.html`, into a scratch file.
- `money-checks/ledger-globals.d.ts` describes what an invoice, payment, item, cost and house hold, and which of the page's other globals the ledger reads.
- Checked strict, except `noImplicitAny` and `strictBindCallApply`. The page's one-line bodies leave no place for a type comment on an inner variable without changing code, and its `[].concat.apply([], …)` idiom is not typed. Parameters and returns are typed.

**Proof it bites:**

- A misspelled `inv.totla` in `invBalance` fails with "Property 'totla' does not exist on type 'Invoice'. Did you mean 'total'?".
- A string amount on a Paid line fails with "Type 'string' is not assignable to type 'number'".

### 4. Mutation testing (Stryker 10.1.1, command runner, report only)

- **`money-checks/stryker.paper.mjs`:** mutates `functions/lib/paperTrail.js` and runs `paperTrail.test.js` and `moneyTrail.test.js`.
- **`money-checks/stryker.ledger.mjs`:** mutates only the 31 ledger functions inside `app/plumb.html` (mutate ranges from `ledger.cjs`) and runs `app/moneyflows.js`.
  - The text inside those functions is screen wording, so `StringLiteral` mutants are excluded.
  - Stryker 10 reads a range in an `.html` file as lines of its `<script>` block. `ledger.cjs` converts, and fails if another block could share the range.
  - In mutation mode the flows stop at the first failed check. A run that never goes quiet, or runs past three times the first replay's own time, counts as caught (`money-checks/ledger-replay.cjs`, #589; it was a fixed 45 s). The job fails first if four correct replays side by side do not pass that limit.
- **`money-checks/mutation-report.cjs`:** prints each score, the survivors by function, and every surviving planted bug (file:line, function, what was changed). In CI it writes the same to the job summary. It exits 0 whatever the score.

**Scores on this box:**

| Target | Score | Notes |
|---|---|---|
| Server paper trail (`paperTrail.js`), 903 mutants | **90.81%** (820 caught, 83 survived) | Started at 74.75% with the existing tests. The survivors left are mostly equivalent mutants (for example `!isFinite` before a regex that already refuses `Infinity`) and event-shape guards. |
| App ledger: cents math, parser and formatters (172 mutants) | **94.19%** (162 caught, 10 survived) | Started at 83.14%. The typing table and the minus-sign checks were added after reading the survivors. |
| App ledger: one invoice, and the two-phone merge (229 mutants) | **55.90%** before the two-phone scenarios E and F and the Paid checks were added (39.30% before scenarios A to D) | Most survivors were in `invMergeServer`. |
| Whole app ledger (960 mutants) | Run in CI | See the PR and the `Money checks` run's job summary. |

The full ledger run takes about 40 minutes on a GitHub runner, so it runs in CI (`money.yml`, job `mutation`, 90-minute limit), not on every local run.

### 5. CI: `.github/workflows/money.yml` (new)

It runs on a push that touches the money code, the money checks, `package.json` or the workflow, or by hand. It uses no secrets and deploys nothing.

| Job | What it does | Blocks? |
|---|---|---|
| **`flows`** | `node app/moneyflows.js`, `node functions/moneyTrail.test.js`, `node functions/runtests.js` | Yes |
| **`types`** | `node money-checks/types.cjs` | Yes |
| **`mutation`** | Both Stryker runs, then the report in the log, the job summary and an artifact | **Report only** (a low score never fails it). It fails only if Stryker cannot run. |

The required checks for merging stay engines, ritual and gitleaks. `qa.yml` runs because `app/` changed.

## Money bugs found (not fixed: KNOWN checks, listed for Peter)

A KNOWN check states the right behavior and is expected to fail today. It does not fail the run. It **fails the run once it passes** ("fixed? make it a normal check"), so a fix is promoted on purpose.

| # | Bug | Where it is pinned | Evidence |
|---|---|---|---|
| **K1 (new)** | **Add credit / Add charge on a sent invoice never reaches the server from a phone with whole-cents conversion off (the default).** Send stamps the cents twin `totalC`. `invAddAdjustment` changes `total` but not `totalC`, and with conversion off nothing restamps it. The write carries totalC 1849505 with total 18244.95, and `firestore.rules` `invTotalOk` refuses it (rulescheck.js has the case: "a cents twin that disagrees with the total - DENIED"). The credit stays on the builder's phone only, so the homeowner never sees it and the paper trail never records it. With conversion on (Workbench > Money conversion) the same credit lands. | `app/moneyflows.js` "conversion off: a credit added to a sent invoice reaches the server" | The fake server refuses the write twice. The phone holds total 18244.95 / totalC 1849505. |
| **K2 (fixed in 2.584.0)** | **A cleared projected cost leaves its cents twin on the server.** Cost records are written with merge. When the stamp drops `expectC` on the phone, the merge never deletes it, so the server keeps expectC 4150000 next to `expect: ""`. Every screen reads the dollars, so nothing shows wrong today; anything that reads the twin reads $41,500.00. | `app/moneyflows.js` "the projected cost's cents twin leaves the server too" | Server record `{expect:"", expectC:4150000}` |
| **K3 (new, paper-trail gap)** | **A payment receipt does not say which invoice it was paid on.** `linesFor` puts no invoice number on `payment` and `payment_voided` lines. The receipt reads "Dean Walsh recorded a payment on invoice for $5,000.00 on 7 Ledger Ln.", and its subject has no number. | `app/moneyflows.js` and `functions/moneyTrail.test.js` | Email text |
| **R3 (known since run 2)** | Voiding a payment on a paid invoice the homeowner approved writes a second "Approved" line, by the builder, and emails a receipt "Dean Walsh approved invoice INV-001". | Both files | Approved lines by uH and uB |

**Recommended fixes, for Peter (not coded; each is a money behavior change or a server change):**

- **K1:** in `invAddAdjustment`, set `inv.totalC = toC(inv.total)` whenever the invoice already has a `totalC`, the same as `moneyStampProject` does with conversion on. This is an app change; the K1 check flips.
- **K2:** for `costs`, write a deleted twin as `fbDelete()`, the same way `docs` records do. Or never remove a twin, set it to null. This is an app change.
  - **Done (2.584.0):** the cost write deletes the twin of a blank amount, and `Data.updateCost` moves each twin with its amount (`costSetTwins`), so with conversion off an edited or cleared amount no longer keeps a twin another phone stamped. The K2 check is a normal check, with conversion on and off, and after every step a blank amount beside a cents twin fails the run.
- **K3:** add `no: a.no || a.num` to the two payment lines in `linesFor`. This is a server change (deploys Functions); receipt words change.
- **R3:** as in RESULTS-BREAKIT-RUN2-MONEY.md: write `approved` only on the first approval.

**Observations (not bugs, no check flips):**

- A credit or charge added after the homeowner approved sends no receipt (receipts cover sent, approved, paid, voided and payments).
- The money CSV leaves out voided payments; they are on the paper trail and the invoice page.
- A payment outside invoices is described as "recorded a payment on payment".

## Results

| Check | Result |
|---|---|
| `node app/moneyflows.js` | PASS, 122 checks, 4 KNOWN, ~26 s |
| `node functions/moneyTrail.test.js` | PASS, 2 KNOWN |
| `node functions/runtests.js` | 12/12 test files pass (11 before + `moneyTrail.test.js`) |
| `node money-checks/types.cjs` | PASS: server strict 0 errors, ledger 0 errors |
| Sim section `money flows (behavior)` | PASS (mini sim). The full `node sim.js` runs in CI ritual; this box's full sim now passes 10 minutes and was run detached (see the PR). |
| Code unchanged | TypeScript printer, comments removed: `plumb.html`, `index.html`, `paperTrail.js`, `receipts.js` identical to main. `cmp app/index.html app/plumb.html` clean. |

## Things Peter should know

- **Merging redeploys Functions with identical code.** The PR touches `functions/**`: JSDoc comments, a new test file. So `deploy-functions.yml` runs on merge, and it runs `npm test` (now including `moneyTrail.test.js`) first. The behavior is unchanged (printer-checked). The task allowed these files; if a deploy is unwanted now, the functions part can wait for another PR.
- **The page is published with comments only and no version bump.** `app/plumb.html` and `index.html` gain 31 JSDoc comment lines. `sw.js` was not in the allowed files, so there is no version bump. Pages publishes comment-only bytes under 2.582.0. No behavior changes, so a cached copy is equivalent.
- **Lockfile change.** New dev dependencies, pinned exactly: `@stryker-mutator/core` 10.1.1, `typescript` 5.9.3, `jsdom` 31.1.0, `@types/node` 26.6.5 (the version already in the lock). Adding them moved one transitive dev package: `google-logging-utils` was hoisted at 1.2.0 and is now nested at 1.1.3, which matches its dependents' pins. Nothing ships from the root `package.json`.
- **rules.yml runs on this PR** (functions/** and package.json changed); nothing in it changed.
- **Nothing was deployed, published or dispatched to production.** No production data was read.

## Files

- **New:**
  - `app/moneyflows.js`
  - `functions/moneyTrail.test.js`
  - `money-checks/ledger.cjs`, `types.cjs`, `ledger-globals.d.ts`, `stryker.paper.mjs`, `stryker.ledger.mjs`, `mutation-report.cjs`
  - `.github/workflows/money.yml`
  - this report
- **Changed:**
  - `app/sim.js` (one section)
  - `app/plumb.html` = `app/index.html` (JSDoc comment lines)
  - `functions/lib/paperTrail.js`, `functions/lib/receipts.js` (`@ts-check`, JSDoc)
  - `package.json`, `package-lock.json` (dev dependencies, scripts: `moneyflows`, `moneytrail`, `money:types`, `money:mutation`)
