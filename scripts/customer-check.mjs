#!/usr/bin/env node
/* The nightly customer check and the post-release ledger canary (one shared core: scripts/lib/customerCheck.cjs).
 * Plain code, no AI. Built and tested only: nothing schedules it and nothing runs it against the live app or live Stripe.
 * Default is refuse or dry run. See docs/customer-check.md for what it needs and how it would be wired later.
 * Env (all read from the environment, never from a file, never printed):
 *   SITEPLUMB_TEST_PROJECT, SITEPLUMB_TEST_API_KEY, SITEPLUMB_TEST_SITE_ID, SITEPLUMB_TEST_INVOICE_ID,
 *   SITEPLUMB_QA_EMAIL, SITEPLUMB_QA_PASSWORD, STRIPE_TEST_SECRET_KEY (sk_test_ only),
 *   SITEPLUMB_CHECK_RUN=yes (a real run), SITEPLUMB_CHECK_PROFILE=nightly|canary.
 * Exit: 0 match or dry run, 1 mismatch or failure, 2 refused. */
import { createRequire } from 'module';
const require = createRequire(import.meta.url);
const { main } = require('./lib/customerCheck.cjs');

process.exitCode = await main({ env: process.env });
