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
| `npm run props` | ledger-props PASS, 4 properties on 35 functions; sync-props kept all four promises over 1,002 random sequences, 0 known failures |
| `npm run money:types` | PASS, 2 server files and 32 ledger functions, 0 errors |
| `node scripts/billingSettings.test.mjs` | 32 checks passed |
| `npm run rules` (Firestore and Storage emulators, no secrets) | Firestore: every case passed, billing cases included. Storage: 46 cases failed, all of them "allowed" cases, each with `Null value error` at `storage.rules:25` (the `firestore.get` of the house). That is this sandbox's Storage emulator failing to reach the Firestore emulator, not the rules: the `rules.yml` workflow passed on main today (run on 4f5343e, 02:15 UTC). So I could not check the Storage billing cases ("billing (6)") here. |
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

It then gets worse in the webhook. Each new plan overwrites the stored plan id (`functions/lib/stripeWebhook.js:62`). If the builder later cancels the newer plan, the "ended" notice is for the stored id, so `billing/{org}` goes to ended and every house but the first goes read-only, while the older plan keeps charging (`stripeWebhook.js:55` only skips an ended notice for a plan that is not the stored one).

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
2. The date passes. The app's plan line changes to "Plan ended. Your first house stays free. Tap to subscribe." (`billPlanState`, `app/plumb.html:8275`, `comp` past its date reads `ended`).
3. The houses stay open. `houseOpen()` would now say closed (P3: `houseOpen(second house) = false`), but the houses only get a new `bill.open` when `billing/{org}` is written (`billingReopen`, `functions/index.js:512-519`, and `billChanged`, `functions/lib/billing.js:242`). Nothing writes it when a date passes, and there is no scheduled function in `functions/index.js` (no `onSchedule`).

So a builder's screen says "Plan ended" while every house still works, and a pilot never ends unless Peter edits the record by hand. The reverse also holds for the promise "We email you 30 days before any change" (`BILL_WORDS.plan.startedFree`): no server code sends that email (`noticeEnds` and `compUntil` are only read in `billing.js:71-72`), so today it is Peter's manual job.

- **Who:** builder owner and teammates (app says ended), Peter (revenue). **Place:** office.
- **Launch blocker** for the pilot plan (go/no-go Jan 8) if pilot builders are given end dates. **Severity:** medium-high.
- **Confirmed:** P3 output, the lines above, and `grep -n onSchedule functions/index.js` finds nothing.
- **Files:** `functions/lib/billing.js`, `functions/index.js`.
- **Suggested fix (brief for Peter, billing):** a daily scheduled function that finds companies whose `compUntil` or `noticeEnds` passed since the last run and calls `restampHouses`, plus a list of companies whose date is 30 days out, sent to Peter (not to builders) until the notice email has Agency's words.
- **Acceptance test that fails today:** `functions/billingReopen.test.js`: a company `comp` with `compUntil` = yesterday and two counted houses, run the new daily job, the second house gets `bill.open:false`, the first stays open.
- **Tier:** hard.

### MB4. A builder whose plan ended can be told "No charge was made, check your connection" with no way forward

**What happens.**
1. A builder's card fails and the plan ends, or they pay on one phone and then tap Subscribe on another phone that still shows the old plan line.
2. They open Settings, tap the plan line, then tap **Subscribe**.
3. The server answers `already-subscribed` because Stripe still lists a subscription it counts as running: `RUNNING` includes `unpaid` and `incomplete` (`functions/lib/billingPay.js:9`, checks at `:45` and `:53`). Probe P2: billing state `ended` plus an old subscription in `unpaid` returns `{"error":"already-subscribed"}`.
4. The app treats every error the same (`billCheckout`, `app/plumb.html:8327-8330`) and shows "The payment page didn't open. No charge was made. Check your connection and try again." (`app/plumb.html:8237-8238`). **Try again** gives the same answer forever. Nothing in the app reads `already-subscribed` (grep finds it only in `billingPay.js`).

Peter's Stripe setting (cancel after the last failed retry) makes `unpaid` rare. `incomplete` (a first payment that needs a bank check and was left) is more likely, and so is the second-phone case, where the right answer is "You already have a plan" and a fresh read of the plan.

- **Who:** builder owner. **Place:** office.
- **Polish before launch, launch blocker for the person it hits** (they cannot pay and are told it is their connection). **Severity:** medium.
- **Confirmed:** P2 output, `billingPay.js:9`, `app/plumb.html:8327-8330`.
- **Files:** `functions/lib/billingPay.js`, `app/plumb.html` (and `app/index.html` by the build).
- **Suggested fix (brief for Peter, billing):** (a) on `already-subscribed`, the app reloads the plan (`BillCo.load(true)`) and, if the plan is now active, says so; otherwise it opens the Stripe portal (`billingPortal`) so the builder can fix or cancel the stuck subscription. (b) Server: count only `active`, `trialing` and `past_due` as running for the "already" check, and cancel an `incomplete` subscription older than a day before making a new checkout. New words for (a) need Agency.
- **Acceptance test that fails today:** `functions/billingPay.test.js`: state `ended`, Stripe lists one `incomplete` subscription from two days ago, `checkout()` returns a URL (today: `already-subscribed`). App harness: `fnCall('billingCheckout')` resolves `{error:'already-subscribed'}`, the "payment page didn't open" sheet does not show.
- **Tier:** hard.

### MB5. A second house added with no signal goes in, then turns read-only, and the day's work on it is stuck on the phone

**What happens.**
1. Billing is live. A builder on a free plan is at a lot with no signal and taps **New house**.
2. The plan sheet should show. Instead, the server question fails offline and the app lets the house in: `ask().catch(()=>{billSecondGo(cont);})` (`app/plumb.html:8391`) and the same at `:8397` ("offline: the server still decides").
3. They log the day on it: notes, photos, costs.
4. Signal comes back. The house syncs, `billingHouseStarted` counts it as the second house and stamps `bill.open:false`. Every queued write is then refused by `sOpen()` (`firestore.rules:582`) and the photos by `houseOpen()` (`storage.rules:31`, used at `:97`). The builder sees "Not saved. This house is read-only. Your change is still on this phone." and the plan sheet comes only on the next New house tap.

- **Who:** builder (and any crew they added offline). **Place:** house.
- **Polish, but a trust hit at the worst moment** (first week on a paid plan question). **Severity:** medium.
- **Suspected** (reading only; I could not run the offline path without `npm run sim`).
- **Files:** `app/plumb.html` (`billSecondGate`, `BillCo`), `functions/lib/billing.js`.
- **Suggested fix (brief for Peter, offline and billing):** when the server cannot be asked, decide from the last plan the phone saw (`BillCo.d`): if it was `free` and the company already has a house, show the plan sheet with an offline line ("You can subscribe once you have signal") and do not add the house. If the phone has never seen the plan, keep today's behaviour. When a house is stamped read-only after a sync, show the plan sheet once, naming that house. Words need Agency.
- **Acceptance test that fails today:** app harness: `BillCo.d={state:'free',housesStarted:1}`, `fnCall` rejects (offline), `billSecondGate(cont)` must not call `cont` and must open the plan sheet.
- **Tier:** hard.

### MB6. After a plan lapses, the builder cannot record the homeowner's payment on a read-only house, but the homeowner can still approve the invoice

**What happens.**
1. A builder's plan ends. House two is read-only (by design, Peter Dec 13).
2. The homeowner opens the invoice the builder sent before the lapse and approves it (`clientInvOk()` still allowed, `firestore.rules:1115`), then pays by check.
3. The builder taps the invoice, then **Record payment**. Every builder write needs `sOpen()` (`firestore.rules:1102`, `:1108`), so the payment, a void or a correction is refused: "Not saved. This house is read-only."
4. The books for that house now show money owed that was paid, and the builder cannot even void a wrong invoice the homeowner can still approve.

This follows the rule as written, so it is a decision for Peter, not a bug. I recommend letting a builder record a payment and void an invoice on a read-only house (money coming in, never new charges), because it keeps the homeowner's account true and a lapsed builder still owes their client correct records.

- **Who:** builder with Money, homeowner. **Place:** book (invoices) and office.
- **Polish, decision before launch.** **Severity:** medium (wrong balance shown to a homeowner).
- **Confirmed** by the rules lines above; the `npm run rules` billing cases for Firestore passed, which shows the lock holds as designed.
- **Files:** `firestore.rules`, `rulescheck.js`, `app/plumb.html` (read-only banners).
- **Suggested fix (brief for Peter, rules and money):** in the records rule, let `sRole()=='builder' && moneyOk()` create a `pmts` record and set an invoice to void when `sOpen()` is false; nothing else. Publish only after Peter's yes. Banner words need Agency.
- **Acceptance test that fails today:** `rulescheck.js`: on `billLocked`, a builder with Money creates a `pmts` record linked to a sent invoice: allowed (today denied). Same builder creates a new invoice: still denied.
- **Tier:** hard.

### MB7. QuickBooks export of a big house may stop part way, and the builder sees "busy" for 15 minutes

**What happens.**
1. A builder with a few hundred costs on one house taps **Send new costs to QuickBooks** the first time.
2. The export makes one QuickBooks call per cost, one after another (`functions/lib/exportCosts.js:94-111`), inside an `onRequest` function with no `timeoutSeconds` (`functions/index.js:136`; the global options at `:15` set only region and instances), so the default 60 seconds applies.
3. If it runs out of time, the request ends with no answer. The app shows "Export failed: ...". The costs it had claimed stay "pending", and the next tap reports them as busy (`LOCK_MS` is 15 minutes, `exportCosts.js:25`, `:37`).

The QuickBooks `requestid` (`qbo.js`) means no cost is sent twice, so this is about a confusing first export, not wrong books.

- **Who:** builder with Money. **Place:** office.
- **Polish.** **Severity:** low-medium.
- **Suspected** (no live QuickBooks call here; the timing is from reading).
- **Files:** `functions/index.js`, `functions/lib/exportCosts.js`.
- **Suggested fix (brief for Peter, functions):** set `timeoutSeconds: 300` on `qbExportCosts`, and have `exportCosts` stop taking new costs after about 240 seconds and return "N sent, M left, tap again". Words need Agency.
- **Acceptance test that fails today:** `functions/exportCosts.test.js` with a fake QuickBooks that takes 1 second a call and 400 costs and a fake clock: the result says how many are left and none stay "pending" (today the loop runs past any limit).
- **Tier:** normal.

### MB8. An expired QuickBooks connection still says Connected, and the export fails with "token refresh failed: 400"

**What happens.**
1. A builder connected QuickBooks, then did not export for over 100 days (Intuit's refresh token life), or disconnected Plumb inside QuickBooks.
2. Settings still shows QuickBooks connected: `statusFor` checks only that a refresh token is stored (`functions/lib/qbo.js:33-36`).
3. They tap **Send new costs to QuickBooks**. `freshTokens` throws (`qbo.js:66`, called from `exportCosts.js:60`), the function answers 500, and the toast reads "Export failed: token refresh failed: 400" (`app/plumb.html:16370`). There is no "Reconnect QuickBooks" step.

Two exports at the same moment (two phones) can also both refresh the same token; Intuit rotates it, so the slower one can save a dead token (`qbo.js:77-86` reads, refreshes and writes with no transaction).

- **Who:** builder with Money. **Place:** office.
- **Polish.** **Severity:** medium (books stop matching with an error the builder cannot act on).
- **Suspected** (reading only, no live Intuit call).
- **Files:** `functions/lib/qbo.js`, `functions/lib/exportCosts.js`, `app/plumb.html`.
- **Suggested fix (brief for Peter, auth):** when the refresh answers 400 with `invalid_grant`, delete the stored tokens and return `not-connected`, so the app shows its existing connect step; do the refresh inside a Firestore transaction (or re-read and retry once) so two exports cannot lose the rotated token.
- **Acceptance test that fails today:** `functions/exportCosts.test.js`: fake refresh answers 400 `invalid_grant`; result is `{ok:false, reason:'not-connected'}` and `qb/{uid}` is gone (today: throws).
- **Tier:** normal.

### MB9. QuickBooks belongs to one login, not the company

**What happens.**
1. The owner connects QuickBooks. Their bookkeeper (a builder with Money) taps a house, then **Send new costs to QuickBooks**: the item does not show for them, or they are told to connect first, because tokens are stored per login (`qb/{uid}`, `functions/index.js:114`) and the export uses the caller's own (`exportCosts.js:60`).
2. If the bookkeeper connects too, each login sends to whatever QuickBooks company it connected, and each keeps its own "already sent" record per cost only through the shared lock, which is per cost, so the two cannot double-send, but the books can end up in two different QuickBooks companies.
3. If the person who connected leaves the company, exports stop with no message to anyone else.

- **Who:** builder teams with more than one money person. **Place:** office.
- **Polish** (fine for a one-person pilot builder). **Severity:** low-medium.
- **Confirmed:** `functions/index.js:114`, `exportCosts.js:60`.
- **Files:** `functions/index.js`, `functions/lib/qbo.js`, `functions/lib/exportCosts.js`, `app/plumb.html`, `firestore.rules`.
- **Suggested fix (brief for Peter, auth):** store the connection on the company (`qb/{orgId}`), let any builder with Money export, show "Connected by {name}" in Settings. Words need Agency. After launch is fine if the pilot builder has one money person.
- **Acceptance test that fails today:** `functions/exportCosts.test.js`: owner connected, second builder with Money in the same company exports; costs go to the owner's QuickBooks company.
- **Tier:** hard.

### MB10. QuickBooks gets the cost amount as a float, and the date from the server's clock

**What happens.**
1. A builder enters a cost of $1,254.92 that was built from adds or splits in the app.
2. They send it to QuickBooks. The amount sent is `Number(a.rec.amount)` (`functions/lib/exportCosts.js:114`); probe P5 sent `1254.9199999999998` for such a cost. QuickBooks rounds it, so the books are almost always right, but this breaks the project's own money rule (whole cents) and can be off by a cent on some sums.
3. The cost date is made with the server's local date (`toISODate`, `exportCosts.js:52-55`, Cloud Functions run in UTC), so a cost entered after 7 PM in Michigan lands on the next day in QuickBooks. This is break-it run 2 R4, still open.

- **Who:** builder with Money, their bookkeeper. **Place:** office.
- **Polish.** **Severity:** low.
- **Confirmed:** P5 output and the lines above.
- **Files:** `functions/lib/exportCosts.js`, `functions/lib/qbo.js`.
- **Suggested fix (brief for Peter, money):** send `Math.round(amount*100)/100` built from cents (or the record's cents field if one is added), and date the cost in the builder's time zone (send the phone's zone with the request, default America/Detroit).
- **Acceptance test that fails today:** `functions/exportCosts.test.js`: cost `amount: 1254.9199999999998`, `t` = Dec 16 2026 23:30 Detroit; the Purchase sent has `TotalAmt: 1254.92` and `TxnDate: '2026-12-16'`.
- **Tier:** small (but it is money code, so it goes as a brief).

### MB11. A vendor name with a backslash can break the QuickBooks lookup

**What happens.** A cost payee typed as `A\B Lumber` goes into a QuickBooks query where only the quote is escaped (`qEsc`, `functions/lib/qbo.js:111`). The query fails and that cost lands in "failed". Break-it run 3 low, still open.

- **Who:** builder with Money. **Place:** office. **Polish.** **Severity:** low. **Confirmed** by reading `qbo.js:111`.
- **Files:** `functions/lib/qbo.js`.
- **Suggested fix:** escape backslash before quote: `.replace(/\\/g,'\\\\').replace(/'/g,"\\'")`.
- **Acceptance test that fails today:** `functions/qbEnv.test.js` (or a new qbo test): `qEsc("A\\B's")` returns `A\\\\B\\'s`.
- **Tier:** small.

### MB12. Smaller things found on the way

- **Customer record key reused with new details.** `checkout` makes the Stripe customer with the fixed key `'siteplumb-customer-'+orgId` (`billingPay.js:49-50`). If the first try fails after Stripe saw it, and the owner's email or company name changes within 24 hours, Stripe refuses the second try (same key, different details) and the builder sees "The payment page didn't open". Suspected, low, small (brief: add a hash of the details to the key).
- **"Plumb Clearing" is a Bank account in QuickBooks** (`exportCosts.js:88`) and every Purchase is paid from it, so it never reconciles against a real bank. A bookkeeper will ask about it. Polish, design choice for Peter; a words line in the QuickBooks help would do for launch.
- **QuickBooks may still be in test mode at launch.** `QB_ENV` defaults to sandbox (`functions/lib/qbo.js:9`, set in `deploy-functions.yml:40-44`), and the app labels it as a test company (`app/plumb.html:24717`). Already part of MB1's brief.

## Still open from earlier audits (checked again today, not new)

None of these regressed; they were left open on purpose and are still open on main 3970771.

- **Run 2 R4, QuickBooks date from the server clock.** Still `toISODate` with the server's local date (`functions/lib/exportCosts.js:52-55`). Folded into MB10.
- **Run 1 L2, contract total on the house doc a crew can read.** `meta.contractC` is still on `sites/{id}`; `npm run rules` lists it as a known residual ("a crew reads the house doc, and with it meta.contractC").
- **Run 1 L4, a deleted draft invoice's title reaches the homeowner's history.** `draftDeletedLine` still copies the draft's title into `note` (`functions/lib/paperTrail.js:178-181`); `npm run rules` lists it as a known residual.
- **Run 1 L5, the QuickBooks connect link is not tied to the browser that started it.** `qbConnect` stores only `{uid, ts}` for the state (`functions/index.js:53-54`) and `qbCallback` trusts it (`:94-114`). If a builder opens a connect link someone else started (sent in a text, say), their QuickBooks company is joined to the other person's login. This is not the "qbCallback 400s" work being fixed tonight. Hard (auth).
- **Run 1 L7, "A change order needs a check" goes to every builder on the house, not only builders with Money.** `notify` uses `push.builderUids` (`functions/index.js:437`) where the other money notices use `moneyBuilderUids` (`functions/lib/push.js:100`). Small, but it is a push about money, so a brief.
- **Run 3 low, backslash in QuickBooks names.** MB11.
- **Run 5, budget peek mismatch.** Fixed (`app/plumb.html:11252`), no regression.
- **Run 2 R1, R2 (fixed 2.578.0) and R3 (fixed PR #205).** `node app/moneyflows.js` and `npm run props` still pass, so no regression seen.

## Top 10 in fix order

Each line can be pasted as a long-run item. "Brief" means it touches money, sync, rules, auth or offline and waits on Peter's yes.

1. **MB1, QuickBooks Connect for paying builders** (normal, brief: auth). Move Connect QuickBooks, its status and Disconnect from Workbench into Settings for builders with Money; fix the "Settings, then Workbench" words in `QB_NOT_CONNECTED` and `QB_TRY_AGAIN`; decide sandbox or production for launch. Files: `app/plumb.html`, `app/index.html` (build), `functions/index.js`. Words: Agency.
2. **MB2, stop double billing from two Subscribe taps** (hard, brief: money). Reuse an open Checkout Session stored in `billingPrivate/{org}`; lock the Subscribe button while it waits; in the webhook, when a second running subscription appears for one company, cancel it with a full refund and flag it for Peter. Files: `functions/lib/billingPay.js`, `functions/lib/stripeWebhook.js`, `app/plumb.html`, tests in `functions/billingPay.test.js` and `functions/billingWebhook.test.js`.
3. **MB3, close houses when a comp or notice date passes** (hard, brief: money). Daily scheduled function that re-stamps houses for companies whose `compUntil` or `noticeEnds` passed, plus a 30-days-out list for Peter. Files: `functions/lib/billing.js`, `functions/index.js`, `functions/billingReopen.test.js`.
4. **MB4, "already subscribed" handled** (hard, brief: money). App reloads the plan or opens the Stripe portal on `already-subscribed`; server counts only active, trialing and past_due as running and clears stale `incomplete` ones. Files: `functions/lib/billingPay.js`, `app/plumb.html`. Words: Agency.
5. **MB8, expired QuickBooks connection** (normal, brief: auth). On `invalid_grant`, delete stored tokens and return `not-connected`; refresh in a transaction. Files: `functions/lib/qbo.js`, `functions/lib/exportCosts.js`, `functions/exportCosts.test.js`.
6. **MB6, payments and voids on a read-only house** (hard, brief: rules and money; decision first). Let a builder with Money record a payment and void an invoice when `bill.open` is false. Files: `firestore.rules`, `rulescheck.js`, `app/plumb.html`. Words: Agency.
7. **MB5, second house added offline** (hard, brief: offline and billing). Decide from the last plan the phone saw when the server cannot be asked; show the plan sheet once when a house turns read-only after sync. Files: `app/plumb.html`, harness test. Words: Agency.
8. **MB10, QuickBooks amount in whole cents and date in the builder's zone** (small, brief: money). Files: `functions/lib/exportCosts.js`, `functions/exportCosts.test.js`, `app/plumb.html` (send the zone).
9. **MB7, QuickBooks export time limit** (normal, brief: functions). `timeoutSeconds: 300` and a stop-and-report after about 240 seconds. Files: `functions/index.js`, `functions/lib/exportCosts.js`, `functions/exportCosts.test.js`. Words: Agency.
10. **L5, tie the QuickBooks connect link to the builder who started it** (hard, brief: auth). Set a short-lived cookie or a one-time code in the app that `qbCallback` must see with the state. Files: `functions/index.js`, `functions/qbCallback.test.js`, `app/plumb.html`.

Next after these: MB9 (company-wide QuickBooks), L7 (change order push to Money builders only), MB11 (backslash), MB12 items.

## Not covered

- No live Stripe or Intuit call, no real payment, no real QuickBooks company. Everything about Stripe and QuickBooks answers is from code and fakes.
- No real-phone walk, no offline run, and `npm run sim` not run (as asked). MB5 is Suspected for that reason.
- Storage rules billing cases ("billing (6)"): the Storage emulator here could not reach Firestore, so I relied on main's `rules.yml` pass.
- Stripe dashboard settings (portal, retries, tax, receipts) and the live `settings/billing` values: not read, as asked.
- Sales tax (Stripe Tax), founding price end, refunds and receipts email delivery.
- Production QuickBooks keys and Intuit's app review.
- Homeowner payment screens beyond reading the rules, CSV exports beyond reading, and anything in estimating, takeoff, CRM, POs, time tracking and bill capture.
- The items being fixed tonight (false "Not saved" pill, note numbers, non-main deploys, qbCallback 400s, problem reports) and the known billing items (change email, phone provider, HMAC, weekly flag report, portal pause, PR #151).

## Looks solid

- **Webhook trust.** Signature checked with a constant-time compare and a 5-minute window; each event stored once (`stripeEvents`) and the subscription re-read from Stripe instead of trusting the event body; a customer that does not match the company is refused.
- **Plan data is server-only.** `billingPrivate` and `stripeEvents` are closed to phones (`firestore.rules:1294-1299`), and `billingKeys`, `billingFlags`, `billingUsers` and `billingHouses` have no rule at all, so phones are refused; a house's `bill` field cannot be written or created by a phone (`firestore.rules` billing lines, `npm run rules` Firestore cases pass).
- **House counting.** Counted in a transaction, the count never goes down (finished and deleted houses still count), and a second company record on the same login gets no second free house (`billingUsers/{uid}.firstHouse`, `functions/lib/billing.js:122-131`). I looked for a way to get two free houses by starting the first house before the company record exists and did not find one.
- **Homeowners on a read-only house** keep approving, replying, flagging and adding photos; crews never see plan words.
- **Stripe pages.** The app only leaves for `https://checkout.stripe.com/` and `https://billing.stripe.com/` (`app/plumb.html:8328`, `:8332`); deleting an account ends its plans, and a failed cancel does not block the delete.
- **Money math in the app.** `node app/moneyflows.js` 166 passed, ledger and sync properties pass, money types pass.
- **QuickBooks sending.** One lock per cost with a 15-minute takeover and Intuit's `requestid`, so a cost is never sent twice; tokens from the other mode (sandbox or production) are never used.
- **Billing settings workflow.** 32 checks pass; dry run by default, main only, price checked with Stripe.

## Fix plans for the top 3

Each plan is written so a fixing session can follow it step by step. Each one starts with the test that fails today, and each needs Peter's yes before merge (and, for MB2 and MB3, before the Functions deploy).

### Plan for MB1 (QuickBooks Connect for paying builders), normal tier

1. **Test first.** In the app harness, sign in as a builder who passes `qbEligible()` (`app/plumb.html:16319`) and is not the owner account. Open Settings. Expect a QuickBooks row. Today it fails: the only QuickBooks block is `#qbLine` inside the Workbench (`app/plumb.html:5190-5191`), and the Workbench row needs `devAllowed()` (`:9255`).
2. **Add a Settings row** for builders with `qbEligible()`: "QuickBooks", sub line from the existing `qbSendSub(_qbState)` (connected company and sandbox note) or "Not connected". Tapping it opens a small sheet that reuses the Workbench's connect, status and Disconnect calls (`qbConnect`, `qbStatus`, `qbDisconnect`). Leave the Workbench copy in place for Peter.
3. **Fix the words that send people to the Workbench:** `QB_NOT_CONNECTED` (`app/plumb.html:24714`) and `QB_TRY_AGAIN` in `functions/index.js:72`, and check the website line at `index.html:679`. All new words go to Agency first; the fixing session uses placeholders marked for Agency until then.
4. **Sandbox or production.** Ask Peter which QuickBooks mode the pilot uses. My recommendation: keep sandbox until Intuit's production review is done, and hide the Settings row for pilot builders until then, because a real builder connecting a test company would think their books are syncing.
5. **Build** `app/index.html` from `app/plumb.html` with the repo's build step, bump the version as CLAUDE.md says, run `npm run harness` and `node functions/runtests.js`.
6. **Done when** the new harness test passes, a builder without Money sees no row, and a crew and a homeowner never see it.

### Plan for MB2 (no double bill from two Subscribe taps), hard tier, money

1. **Tests first.**
   - `functions/billingPay.test.js`: call `checkout()` twice for one company with a fake Stripe; expect the same URL both times and one `checkout/sessions` create (today P1: two sessions, `cs_1` and `cs_2`).
   - `functions/billingWebhook.test.js`: the company already has running subscription `sub_A` stored; a `customer.subscription.created` for `sub_B` (same customer, running) arrives; expect `sub_B` canceled, its first payment refunded, a `billingFlags` entry for Peter, and `billingPrivate.subscriptionId` still `sub_A` (today it becomes `sub_B`, `stripeWebhook.js:62`).
2. **Reuse an open session.** In `checkout()` (`functions/lib/billingPay.js:28-60`), before creating a session, read `billingPrivate/{org}.checkout` (`{id, url, expiresAt}`); if it has not expired, ask Stripe for it (`checkout/sessions/{id}`) and return its URL when its status is `open`. After creating a session, store `{id, url, expiresAt}` there. Pass `expires_at` = now + 30 minutes (Stripe's shortest) so a left session does not block for 24 hours. Do the read and the store in a Firestore transaction so two calls at the same moment cannot both create one.
3. **Lock the button.** In `billCheckout` (`app/plumb.html:8327`), ignore taps while a call is in flight, the same way `_qbBusy` does for QuickBooks.
4. **Safety net in the webhook.** In `applySub` (`functions/lib/stripeWebhook.js:46-64`), when `priv.subscriptionId` is a different subscription that Stripe still lists as running, cancel the new one, refund its latest paid invoice in full, write a flag for Peter, and do not overwrite `subscriptionId`. This is the server moving money (a refund), so Peter decides whether the webhook refunds by itself or only flags it for him to refund by hand. My recommendation: refund by itself, because a builder charged twice should never have to ask, and the refund only ever returns their own money.
5. **Check with fakes only.** `node functions/runtests.js`, then a dry walk in Stripe test mode only after Peter's yes, since the QA retest walk is using test mode now.
6. **Done when** both new tests pass, existing billing tests pass, and the Functions deploy is on Peter's word.

### Plan for MB3 (end dates close houses), hard tier, money

1. **Test first.** `functions/billingReopen.test.js`: company `comp` with `compUntil` = yesterday, two counted houses (first house and a second); run the new daily job with a fixed clock; expect the second house `bill.open:false` and the first still open. Same for `startedWhileFree` with `noticeEnds` = yesterday. Today there is no job to run.
2. **Add the job.** In `functions/index.js`, an `onSchedule('every day 03:00', {timeZone:'America/Detroit', retryCount: 3})` function that queries `billing` where `compUntil` or `noticeEnds` falls between the last run and now (store the last run time in `settings/billingJob`), and calls the existing `billing.restampHouses(db, orgId, bill, {})` for each. Keep the query and the per-company work in `functions/lib/billing.js` so the test can call it with a fake database.
3. **Peter's 30-day list.** The same job writes the companies whose date is 31 to 29 days away to `billingFlags` (kind `notice-due`) so Peter can send the promised notice by hand until there are Agency words and a sending path. Do not email builders from this job.
4. **Deploy needs force** (a new scheduled function), so the fixing session asks Peter for the force deploy, as with `billingReopen` on Dec 14.
5. **Done when** the new tests pass, `node functions/runtests.js` passes, and after deploy one manual run of the job on a test company with a past date closes its second house.
