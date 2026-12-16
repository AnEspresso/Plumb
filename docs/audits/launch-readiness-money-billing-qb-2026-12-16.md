# Launch readiness: builder money, billing and QuickBooks (2026-12-16)

Audit only. No app, rules, Functions, workflow or settings change. Base: `main` at 3970771. Written by a Duet chat while two other chats audit the other areas.

## What earlier audits already cover for this Area

Break-it run 2 (`RESULTS-BREAKIT-RUN2-MONEY.md`) tested odd amounts, double taps on every money box, payments, voids, credits, totals on every screen, CSV exports, and a stubbed QuickBooks export. Its four risky items are now mostly closed: R1 (payments on a void invoice) and R2 (credit cap) were fixed in 2.578.0, R3 (duplicate Approved line) in PR #205. Run 4 fixed offline invoice payments and void by payment id. Run 1 checked that crews and homeowners never see money. `RESULTS-BILLING-RULES.md` and PRs #217 to #227 built and tested billing. Nothing in those files covers Stripe Checkout races, plan end dates, QuickBooks reachability for a paying builder, or what a lapse does to recording money, so this file looks there. Still open from the earlier runs, and not repeated here beyond one line each: run 1 L2, L4, L5, L7 and run 2 R4 (see "Still open from earlier audits").

## How to read a finding

Each finding has: what a builder, crew or homeowner would hit (numbered taps), who, which place (book, house, office), launch blocker or polish, severity, Confirmed (file:line or command output) or Suspected (reading only), files, a suggested fix, an acceptance test that fails first, and a tier. Anything that touches money, sync, rules, auth or offline has its fix written as a short brief for Peter to approve. Any new customer words need Agency's approval first.

## Evidence I ran

| Command | Result |
|---|---|
| `npm ci` (with `PUPPETEER_SKIP_DOWNLOAD=1`, so no browser download) and `npm ci` in `functions/` | Installed |
| `npm run suppressions` | ok (emptyCatch 1898, no new suppressions) |
| `npm run harness` | Exit 0, 1,522 ok lines |
| `node scripts/workflowGuard.test.js` | PASS |
| `node functions/runtests.js` | 19 of 19 server test files pass (billing, billingAccounts, billingNext, billingPay, billingReopen, billingWebhook, exportCosts, qbCallback, qbEnv, paperTrail, receipts and others) |
| `node app/moneyflows.js` | PASS, 166 passed, 0 known money bugs |
| `npm run props` (ledger part) | ledger-props PASS, 4 properties on 35 functions |
| `node scripts/billingSettings.test.mjs` | see the end of this file |
| `npm run rules` (Firestore and Storage emulators, no secrets) | see the end of this file |
| A probe script outside the repo (`/tmp/probes/probe.js`) that calls the real `functions/lib` code with a fake database and a fake Stripe | Output quoted in the findings below as P1, P2, P3, P5 |

Not run, as asked: `npm run sim`. No secret, key, live data, Stripe setting or billing setting was read or changed.

## Findings

### MB1. A paying builder cannot connect QuickBooks

**What a builder hits.**
1. Open the website. It says "Invoices, then QuickBooks" (`index.html:679`) and the pitch pages say "QuickBooks when you want it".
2. In the app, open **Settings**. There is no QuickBooks row.
3. The only **Connect QuickBooks** button is in the Workbench panel (`app/plumb.html:5190-5191`). The Workbench row shows only when `devAllowed()` is true (`app/plumb.html:9255`), which is Peter's account, the QA family, or an email Peter granted (`app/plumb.html:5341-5344`). Anyone else who reaches `openDev()` gets "Workbench is limited to the owner account" (`app/plumb.html:25368`).
4. Both help texts send the builder to that panel: the app toast "Connect QuickBooks first (Settings → Workbench)" (`app/plumb.html:24714`) and the server's failed-connect page "In Plumb, open Settings, then Workbench." (`functions/index.js:72`). That page also still says "Plumb", not "SitePlumb".

- **Who:** builder owner and any builder with the Invoices (money) gate.
- **Place:** office.
- **Launch blocker** (the site sells it). **Severity:** high.
- **Confirmed** by reading the lines above.
- **Files:** `app/plumb.html` (Workbench markup 5190, `qbRenderLine` 16325, `QB_NOT_CONNECTED` 24714, Settings list 9255), `functions/index.js:72`.
- **Also check before launch:** the server answers in sandbox unless the `QB_ENV` secret is exactly `production` and the production key pair is set (`functions/lib/qbo.js:9`, `.github/workflows/deploy-functions.yml:40-44`). While it is sandbox, the export line says "Goes to the QuickBooks test company (sandbox), not your real books." (`app/plumb.html:24717`). I did not read the secrets. Intuit also has to approve the app for production keys.
- **Suggested fix (brief for Peter, it is the QuickBooks sign-in):** show the QuickBooks line in Settings (under Company, or its own "QuickBooks" row) for anyone `qbEligible()` lets in. Keep it out of the Workbench. Change both help texts to the new place and to "SitePlumb". New row label and help words need Agency.
- **Acceptance test that fails today:** sim, live builder who is not the owner or QA, with the Invoices gate: `renderSettings()` output contains a QuickBooks row with Connect QuickBooks. Second check: `functions/qbCallback.test.js` expects the try-again steps to name SitePlumb and not Workbench.
- **Tier:** normal (app plus one server text, but it is the OAuth entry point, so Peter approves the brief).

### MB2. Two Subscribe taps on two screens can bill a builder twice

**What a builder hits.**
1. On the phone, **Settings → Your plan → Subscribe → Subscribe**. Stripe's payment page opens. The builder does not finish, or the phone locks.
2. Later, on the laptop, the same steps. A second, separate payment page opens.
3. Both pages are payable. If the builder pays on both (or uses the phone's Back history to finish the first one after paying the second), Stripe makes two monthly plans for one company.

The server checks only for an existing plan, not for a payment page that is still open (`functions/lib/billingPay.js:45` and `:53`). The probe: two `checkout()` calls for one company with no plan yet both returned a page, `cs_1` and `cs_2` (P1). The Subscribe button has no busy lock (`app/plumb.html:8318`, `billCheckout` at `:8327`).

It then gets worse in the webhook. Each new plan overwrites the stored plan id (`functions/lib/stripeWebhook.js:61`). If the builder later cancels the newer plan, the "ended" notice is for the stored id, so `billing/{org}` goes to ended and every house but the first goes read-only, while the older plan keeps charging (`stripeWebhook.js:55` only skips an ended notice for a plan that is not the stored one).

- **Who:** builder owner. **Place:** office.
- **Launch blocker** (charges a customer twice). **Severity:** high.
- **Confirmed:** P1 output and the lines above. The cancel path is from reading (Suspected for the exact Stripe notice order).
- **Files:** `functions/lib/billingPay.js`, `functions/lib/stripeWebhook.js`, `app/plumb.html` (`billSubHTML`, `billCheckout`).
- **Suggested fix (brief for Peter, money):**
  1. `checkout()` keeps the open payment page in `billingPrivate/{org}` (`checkoutId`, `url`, `expiresAt`). While it is still open in Stripe (`GET checkout/sessions/{id}` says `open`), it returns that same page instead of making a new one.
  2. The webhook, when a plan becomes active and the company already has another running plan, cancels the newer one at once, refunds its first payment, and writes a `billingFlags` record so Peter sees it. It never moves the stored plan id to a plan it just cancelled.
  3. The Subscribe button ignores a second tap for a few seconds (the same pattern as `moneyTapBusy`).
- **Acceptance tests that fail today:** `functions/billingPay.test.js`: two `checkout()` calls for one company make one `POST checkout/sessions` and return the same address. `functions/billingWebhook.test.js`: a second `customer.subscription.created` for the same customer calls `DELETE subscriptions/{second}` and leaves `billing/o1.state` subscribed.
- **Tier:** hard.

### MB3. A plan with an end date never closes houses when the date passes

**What happens.**
1. Peter gives a pilot builder a free plan until a date (`billing/{org}.state = 'comp'`, `compUntil`), or a "started while free" builder gets a notice end date (`noticeEnds`).
2. The date passes. The app's plan line changes to "Plan ended. Your first house stays free. Tap to subscribe." (`billPlanState`, `app/plumb.html` near 8259, `comp` past its date reads `ended`).
3. The houses stay open. `houseOpen()` would now say closed (P3: `houseOpen(second house) = false`), but the houses only get a new `bill.open` when `billing/{org}` is written (`billingReopen`, `functions/index.js:512-519`, and `billChanged`, `functions/lib/billing.js:242`). Nothing writes it when a date passes, and there is no scheduled function in `functions/index.js` (no `onSchedule`).

So a builder's screen says "Plan ended" while every house still works, and a pilot never ends unless Peter edits the record by hand. The reverse also holds for the promise "We email you 30 days before any change" (`BILL_WORDS.plan.startedFree`): no server code sends that email (`noticeEnds` and `compUntil` are only read in `billing.js:71-72`), so today it is Peter's manual job.

- **Who:** builder owner and teammates (app says ended), Peter (revenue). **Place:** office.
- **Launch blocker** for the pilot plan (go/no-go Jan 8) if pilot builders are given end dates. **Severity:** medium-high.
- **Confirmed:** P3 output, the lines above, and `grep -n onSchedule functions/index.js` finds nothing.
- **Files:** `functions/lib/billing.js`, `functions/index.js`.
- **Suggested fix (brief for Peter, billing):** a daily scheduled function that finds companies whose `compUntil` or `noticeEnds` passed since the last run and calls `restampHouses`, plus a list of companies whose date is 30 days out, sent to Peter (not to builders) until the notice email has Agency's words.
- **Acceptance test that fails today:** `functions/billingReopen.test.js`: a company `comp` with `compUntil` = yesterday and two counted houses, run the new daily job, the second house gets `bill.open:false`, the first stays open.
- **Tier:** hard.
