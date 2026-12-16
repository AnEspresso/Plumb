#!/usr/bin/env node
/* One automatic retry of a failed Claude run, and the "blocked until" request for a usage limit.
 *
 * claude-run.yml runs this in its own job (`retry`, a fresh runner, no secrets, read-only token) after the Claude
 * job and the openpr job. It only DECIDES and writes a request file; it never starts a run. claude-resume.yml
 * (its own small token, GitHub starts it when a run ends) reads the file and dispatches the new run. Plain Node.
 *
 * Rules (Peter, 12/15, items 3, 7 and 11):
 *   - the Claude job failed, or it ended with no pull request and no "Blocked:" line: retry once, same inputs,
 *     retry=true;
 *   - a run that already has retry=true is never retried;
 *   - a usage limit is never retried. It becomes a "blocked until T" request that the hourly resume starts at T;
 *   - a sign-in (auth) error is never retried: the token needs Peter;
 *   - a timeout (it would time out again; the work is on claude/wip-*) and a run a person cancelled are not retried;
 *   - a review (LABEL starts with pm-plan-review) is never retried: it opens no pull request on purpose, so "no pull
 *     request" is not a failure, and a retry would wake the coordinator a second time. After a usage limit it starts
 *     again once with retry=true, so that run is never retried either.
 *
 * Reads from the environment, never the command line:
 *   GH_TOKEN, REPO, BRANCH (the run branch), JOB_RESULT, TIMED_OUT, STOP_REASON, BLOCKED_UNTIL, HAS_BLOCKER,
 *   RETRY (the input), LABEL (the run label input), PROMPT, MODEL, EFFORT, BASE, RUN_ID, RUN_URL, OUT_DIR, GITHUB_OUTPUT.
 * GITHUB_OUTPUT gets only `kind=` and `reason=` (fixed words). The brief is never printed or put in an output.
 * It prints one fixed line "::notice title=siteplumb-retry::kind=.. reason=.." that becomes a job annotation, which
 * claude-notify.yml reads. Exit 0 always (a decision is not a failure).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ping = require('./workReadyPing.js');
const request = require('./lib/claudeRequest.js');

/* A comment-only review (run title "Claude run pm-plan-review...") opens no pull request on purpose, and a retry of a
 * failed one cannot be told apart from a finished review afterwards, so neither is retried (Peter, 12/16 8:33 AM ET).
 * The label arrives as data in the LABEL env var and is only compared to this pattern; it is never run or printed. */
const REVIEW_LABEL = /^pm-plan-review/;

/* The decision. Returns { kind: none|retry|blocked, reason, until? }. `reason` is a fixed word. */
function decide(f) {
  if (f.stop === 'usage_limit') {
    if (request.ISO_OK.test(String(f.blockedUntil || '')) && Number.isFinite(Date.parse(f.blockedUntil))) return { kind: 'blocked', reason: 'usage_limit', until: f.blockedUntil };
    return { kind: 'none', reason: 'usage_limit_no_time' };
  }
  if (f.stop === 'auth') return { kind: 'none', reason: 'auth' };
  if (f.jobResult === 'cancelled') return { kind: 'none', reason: 'cancelled' };
  if (f.timedOut) return { kind: 'none', reason: 'timed_out' };
  if (f.jobResult === 'skipped') return { kind: 'none', reason: 'skipped' };
  const failed = f.jobResult !== 'success';
  const noPrNoBlocker = !failed && !f.prExists && !f.hasBlocker;
  if (!failed && !noPrNoBlocker) return { kind: 'none', reason: 'ok' };
  if (REVIEW_LABEL.test(String(f.label || ''))) return { kind: 'none', reason: 'review_not_retried' };
  if (f.retry) return { kind: 'none', reason: 'already_a_retry' };
  return { kind: 'retry', reason: failed ? 'failed' : 'no_pr_no_blocker' };
}

async function run(env, deps) {
  const d = Object.assign({ gh: ping.realGh, log: (m) => console.log(m), now: Date.now }, deps || {});
  const out = (kind, reason) => {
    if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, `kind=${kind}\nreason=${reason}\n`);
    d.log(`::notice title=siteplumb-retry::kind=${kind} reason=${reason}`);
    d.log(`retry: ${kind} (${reason})`);
    return 0;
  };
  const retryFlag = env.RETRY === 'true';
  const f = {
    jobResult: env.JOB_RESULT || '', timedOut: env.TIMED_OUT === 'true', stop: env.STOP_REASON || '', blockedUntil: env.BLOCKED_UNTIL || '',
    hasBlocker: env.HAS_BLOCKER === 'true', retry: retryFlag, prExists: true, label: env.LABEL || '',
  };
  const isReview = REVIEW_LABEL.test(f.label);
  const branch = env.BRANCH || '';
  // Only a run that ended "success" needs the pull request question answered.
  const asks = f.jobResult === 'success' && !f.stop && !f.timedOut && !f.hasBlocker && !f.retry && !isReview;
  // A review needs no pull request, so nobody asks GitHub: it is treated as having none, and decide() names the reason.
  if (isReview && f.jobResult === 'success') f.prExists = false;
  if (asks) {
    if (!/^[A-Za-z0-9._/-]{1,200}$/.test(branch) || !/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(env.REPO || '')) return out('none', 'bad_branch');
    try {
      const list = JSON.parse(d.gh(['pr', 'list', '--repo', env.REPO, '--head', branch, '--state', 'all', '--json', 'number', '--limit', '1']) || '[]');
      f.prExists = Array.isArray(list) && list.length > 0;
    } catch (e) {
      d.log('retry: could not ask GitHub whether a pull request exists, so nothing is retried');
      return out('none', 'unknown_pr');
    }
  }
  const dec = decide(f);
  if (dec.kind === 'none') return out('none', dec.reason);
  const v = request.validate({
    kind: dec.kind, prompt: env.PROMPT, model: env.MODEL, effort: env.EFFORT, branch: env.BASE || 'main',
    retry: dec.kind === 'retry' || isReview ? true : retryFlag, until: dec.until, from_run: env.RUN_ID || '',
  });
  if (!v.ok) { d.log('retry: the request was refused (' + v.why + '), so nothing is requested'); return out('none', 'bad_request'); }
  const dir = env.OUT_DIR || path.join(env.RUNNER_TEMP || '.', 'claude-request');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, request.FILE), JSON.stringify(v.req));
  return out(dec.kind, dec.reason);
}

if (require.main === module) {
  run(process.env).then((c) => process.exit(c), (e) => { console.log('retry: failed unexpectedly: ' + String(e && e.message || e)); process.exit(0); });
}
module.exports = { decide, run };
