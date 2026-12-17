# Nightly customer check and ledger canary (built, not wired)

One plain script, no AI. It acts like a customer on a dedicated TEST Firebase project and checks that Stripe, the invoice and the paper trail agree to the cent. The same core serves two jobs:

- **Nightly customer check:** run on a schedule, profile `nightly`.
- **Ledger canary:** run once after each deploy, profile `canary`. One fake payment, check the paper trail, alert loudly on a mismatch.

Files: `scripts/customer-check.mjs` (the command), `scripts/lib/customerCheck.cjs` (the shared core), `scripts/harness-tests/customerCheck.test.js` (the tests, no network, no secrets).

## Status: nothing runs it
No workflow, schedule or cron runs it. It has never run against the live app or live Stripe. Peter approves the check before it is ever scheduled.

2026-12-17 (ledger canary, batch 12/16c): the canary profile now has its own tests (pass on a matching paper trail, loud MISMATCH and exit 1 on a mismatched one, refusal of the production project). The after-deploy workflow step is not added yet, because the dedicated test project and its secrets below do not exist yet. Once they do, the next run adds the step and writes `recordPayment`.

## Safety, enforced in code and by the tests
1. The ledger is append-only, so a test row is permanent. The target must be a dedicated test project with the whole word `test` or `qa` in its id. The production project is always refused, and so is an app address on siteplumb.com.
2. Default is a dry run that sends nothing. A real run needs `SITEPLUMB_CHECK_RUN=yes`.
3. Stripe keys must start with `sk_test_`. Anything else is refused before any call. The fake payment is capped at 10000 cents.
4. Every output line passes through a redactor, so the QA password and any key never print. Errors carry the step and the status only.
5. If Stripe does not confirm a test-mode payment of the right amount, the run stops before the app is written to.
6. Exit 0 is a match or a dry run, 1 is a MISMATCH or a failure, 2 is a refusal.

## Not wired yet
The step that records the payment in the app on the test house (`recordPayment`) is deliberately not written. It is a money write, so it needs Peter's brief and the real test project to check against. Until then a real run refuses with `REFUSED` and sends nothing. The sign-in, Stripe, invoice-read and paper-trail-read steps are written and tested against a fake web layer only, so they have not yet touched a real Google or Stripe server.

## What has to exist first (Peter, once)
1. In the Firebase console, create a new project named for testing, for example `siteplumb-test`. It must be separate from `plumb-467a0`.
2. In that project turn on Email/Password sign-in, Firestore and Functions, then publish the same rules and functions the app uses (Peter publishes rules himself).
3. Create one QA builder account, one test house and one test invoice in that project.
4. Create a Stripe test-mode secret key (starts with `sk_test_`).
5. Add these GitHub secrets, names only: `SITEPLUMB_TEST_PROJECT`, `SITEPLUMB_TEST_API_KEY`, `SITEPLUMB_TEST_SITE_ID`, `SITEPLUMB_TEST_INVOICE_ID`, `SITEPLUMB_QA_EMAIL`, `SITEPLUMB_QA_PASSWORD`, `STRIPE_TEST_SECRET_KEY`. Do not reuse the live QA secrets (`QA_EMAIL`, `QA_PASSWORD`).

## How it would be wired later (after Peter approves)
- Nightly: a workflow on a schedule with `workflow_dispatch`, on `main` only, that passes the secrets above as environment variables and sets `SITEPLUMB_CHECK_RUN=yes` and `SITEPLUMB_CHECK_PROFILE=nightly`. A red run emails Peter.
- Canary: a job after the deploy workflow finishes, same secrets, `SITEPLUMB_CHECK_PROFILE=canary`.
- It must never run on a pull request, because a pull request cannot see the secrets and must not need them.
