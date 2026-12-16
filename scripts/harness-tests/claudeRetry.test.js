#!/usr/bin/env node
/* Tests for scripts/claudeRetry.js: one automatic retry of a failed Claude run, and the "blocked until" marker
 * for a usage limit (items 3, 7 and 11 of the notify-build-2 brief).
 *
 * The job that runs this script (claude-run.yml, job `retry`) only DECIDES and writes a request file. Starting
 * the new run is done by claude-resume.yml, a separate workflow with its own small permissions.
 * No network, no real gh. Run: node scripts/harness-tests/claudeRetry.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const retry = require('../claudeRetry.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };

const base = { jobResult: 'success', timedOut: false, stop: '', hasBlocker: false, retry: false, prExists: true };
const d = (o) => retry.decide(Object.assign({}, base, o));

/* ---- the decision, row by row ---- */
t('a run that ended with a pull request is not retried', d({}).kind === 'none');
t('the Claude job failed: retry once', d({ jobResult: 'failure' }).kind === 'retry');
t('success but no pull request and no blocker line: retry once', d({ prExists: false }).kind === 'retry');
t('success, no pull request, but the final message has a blocker line: no retry (Claude said why it stopped)', d({ prExists: false, hasBlocker: true }).kind === 'none');
t('a run that already has retry=true is never retried, even when it fails', d({ jobResult: 'failure', retry: true }).kind === 'none' && /already/.test(d({ jobResult: 'failure', retry: true }).reason));
t('a run that already has retry=true and no pull request is never retried', d({ prExists: false, retry: true }).kind === 'none');
t('a usage limit is never retried; it is blocked until the reset time', d({ jobResult: 'failure', stop: 'usage_limit', blockedUntil: '2026-12-15T23:00:00.000Z' }).kind === 'blocked' && d({ jobResult: 'failure', stop: 'usage_limit', blockedUntil: '2026-12-15T23:00:00.000Z' }).until === '2026-12-15T23:00:00.000Z');
t('a usage limit that ends "success" with no PR is still blocked, not retried', d({ prExists: false, stop: 'usage_limit', blockedUntil: '2026-12-15T23:00:00.000Z' }).kind === 'blocked');
t('a usage limit with no usable time is not blocked "until nothing": it falls back to no retry', d({ stop: 'usage_limit', blockedUntil: 'garbage' }).kind === 'none');
t('a sign-in (auth) error is never retried', d({ jobResult: 'failure', stop: 'auth' }).kind === 'none' && /auth|sign-in/i.test(d({ jobResult: 'failure', stop: 'auth' }).reason));
t('a run that timed out is not retried (it would time out again; the work is saved on claude/wip-*)', d({ jobResult: 'failure', timedOut: true }).kind === 'none');
t('a run a person cancelled is not retried', d({ jobResult: 'cancelled' }).kind === 'none');
t('a job that was skipped is not retried', d({ jobResult: 'skipped' }).kind === 'none');
/* Peter, 12/16 8:33 AM ET: a comment-only review (run title pm-plan-review...) opens no pull request on purpose, so it is never "no pull request, so retry". */
const REV = 'pm-plan-review-271';
t('a successful pm-plan-review run that opened no pull request is NOT retried', d({ prExists: false, label: REV }).kind === 'none' && d({ prExists: false, label: REV }).reason === 'review_not_retried', JSON.stringify(d({ prExists: false, label: REV })));
t('a pm-plan-review run whose Claude job failed is not retried either (a retry cannot be told apart from a finished review, so none is made)', d({ jobResult: 'failure', label: REV }).kind === 'none');
t('a pm-plan-review run that hit the usage limit is still blocked until the reset (it starts again once, not as a retry)', d({ jobResult: 'failure', stop: 'usage_limit', blockedUntil: '2026-12-15T23:00:00.000Z', label: REV }).kind === 'blocked');
t('a failed run that is not a review still gets its one retry', d({ jobResult: 'failure', label: 'step5-coordinator-wake' }).kind === 'retry' && d({ jobResult: 'failure', label: '' }).kind === 'retry');
t('a no-PR run whose label only contains the words (not at the start) is still retried', d({ prExists: false, label: 'x-pm-plan-review' }).kind === 'retry');
t('a retry that fails stops there: no loop', d({ jobResult: 'failure', retry: true, stop: '' }).kind === 'none');

/* ---- the whole script ---- */
const PROMPT = 'Fix the thing.\nSecond line with "quotes" and $(dollars) and `ticks`.';
function envFor(dir, extra) {
  return Object.assign({
    GH_TOKEN: 'x', REPO: 'o/r', BRANCH: 'claude/fix-the-thing-900', JOB_RESULT: 'failure', TIMED_OUT: 'false', STOP_REASON: '', BLOCKED_UNTIL: '', HAS_BLOCKER: 'false',
    RETRY: 'false', PROMPT, MODEL: 'sonnet', EFFORT: 'high', BASE: 'main', RUN_ID: '900', RUN_URL: 'https://github.com/o/r/actions/runs/900',
    OUT_DIR: path.join(dir, 'req'), GITHUB_OUTPUT: path.join(dir, 'out.txt'),
  }, extra || {});
}
const fakeGh = (st) => (args) => {
  st.calls.push(args.join(' '));
  if (args[0] === 'pr' && args[1] === 'list') { if (st.ghFails) throw new Error('boom'); return JSON.stringify(st.prs || []); }
  throw new Error('unexpected gh call ' + args.join(' '));
};
async function go(extra, st) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'retry-'));
  fs.writeFileSync(path.join(dir, 'out.txt'), '');
  const state = Object.assign({ calls: [] }, st || {});
  const logs = [];
  const code = await retry.run(envFor(dir, extra), { gh: fakeGh(state), log: (m) => logs.push(String(m)), now: () => Date.parse('2026-12-15T20:30:00Z') });
  const outText = fs.readFileSync(path.join(dir, 'out.txt'), 'utf8');
  const file = path.join(dir, 'req', 'request.json');
  return { code, logs, outText, req: fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : null, state };
}

(async () => {
  const a = await go({});
  t('a failed run: exit 0, kind=retry, one request file', a.code === 0 && /^kind=retry$/m.test(a.outText) && a.req && a.req.kind === 'retry', a.outText);
  t('the request carries the same inputs and asks for retry=true', a.req && a.req.prompt === PROMPT && a.req.model === 'sonnet' && a.req.effort === 'high' && a.req.branch === 'main' && a.req.retry === true && a.req.from_run === '900', JSON.stringify(a.req));
  t('the output lines are fixed keys with plain values (the brief never goes to GITHUB_OUTPUT)', a.outText.trimEnd().split('\n').every((l) => /^(kind|reason)=[A-Za-z0-9_.:-]*$/.test(l)) && !a.outText.includes('Fix the thing'));
  t('a failed run does not need to look for a pull request', !a.state.calls.some((c) => /^pr list/.test(c)));

  const b = await go({ JOB_RESULT: 'success' }, { prs: [] });
  t('success with no pull request: looks for one on the run branch, then retries', b.req && b.req.kind === 'retry' && b.state.calls.some((c) => /^pr list .*--head claude\/fix-the-thing-900/.test(c)), JSON.stringify(b.state.calls));
  const c = await go({ JOB_RESULT: 'success' }, { prs: [{ number: 5 }] });
  t('success with a pull request: nothing to do, no request file', c.code === 0 && c.req === null && /^kind=none$/m.test(c.outText));
  const e = await go({ JOB_RESULT: 'success', HAS_BLOCKER: 'true' }, { prs: [] });
  t('success, no pull request, blocker line: no request file', e.req === null && /^kind=none$/m.test(e.outText));
  const f = await go({ JOB_RESULT: 'success' }, { ghFails: true });
  t('success and gh cannot say whether a pull request exists: no retry (guessing could burn a run), and it says so', f.req === null && /could not|cannot/i.test(f.logs.join('\n')), f.logs.join('|'));
  const rv = await go({ JOB_RESULT: 'success', LABEL: REV }, { prs: [] });
  t('whole script: a finished pm-plan-review with no pull request writes no request file and says review_not_retried', rv.code === 0 && rv.req === null && /^kind=none$/m.test(rv.outText) && /^reason=review_not_retried$/m.test(rv.outText), rv.outText);
  const rf = await go({ JOB_RESULT: 'failure', LABEL: REV });
  t('whole script: a failed pm-plan-review writes no request file', rf.req === null && /^kind=none$/m.test(rf.outText), rf.outText);
  const rl = await go({ JOB_RESULT: 'failure', LABEL: REV, STOP_REASON: 'usage_limit', BLOCKED_UNTIL: '2026-12-15T23:00:00.000Z' });
  t('whole script: a pm-plan-review at the usage limit is blocked until the reset, and the resumed run is marked retry=true so it is never retried', rl.req && rl.req.kind === 'blocked' && rl.req.retry === true, JSON.stringify(rl.req));
  const rn = await go({ JOB_RESULT: 'failure', LABEL: 'step5-coordinator-wake' });
  t('whole script: a failed run with an ordinary label still gets its retry', rn.req && rn.req.kind === 'retry', rn.outText);
  const g = await go({ RETRY: 'true' });
  t('retry=true on the input: never a second retry', g.req === null && /^kind=none$/m.test(g.outText) && /^reason=already_a_retry$/m.test(g.outText), g.outText);
  const h = await go({ STOP_REASON: 'usage_limit', BLOCKED_UNTIL: '2026-12-15T23:00:00.000Z' });
  t('usage limit: a blocked request with the time, and the retry flag of the original run kept', h.req && h.req.kind === 'blocked' && h.req.until === '2026-12-15T23:00:00.000Z' && h.req.retry === false && /^kind=blocked$/m.test(h.outText), JSON.stringify(h.req));
  const i = await go({ STOP_REASON: 'usage_limit', BLOCKED_UNTIL: '2026-12-15T23:00:00.000Z', RETRY: 'true' });
  t('usage limit on a run that was itself a retry: still blocked, and it resumes as retry=true (so there is still only one retry)', i.req && i.req.kind === 'blocked' && i.req.retry === true, JSON.stringify(i.req));
  const j = await go({ STOP_REASON: 'auth' });
  t('auth error: no request, reason says sign-in', j.req === null && /^reason=auth$/m.test(j.outText));
  const k = await go({ TIMED_OUT: 'true' });
  t('timed out: no request', k.req === null);
  const l = await go({ JOB_RESULT: 'cancelled' });
  t('cancelled by a person: no request', l.req === null);

  /* untrusted inputs */
  const m = await go({ MODEL: 'gpt', JOB_RESULT: 'failure' });
  t('an unknown model is refused, nothing is requested, exit 0', m.req === null && m.code === 0);
  const n = await go({ BASE: 'bad branch;rm -rf' });
  t('a base branch with odd characters is refused', n.req === null);
  const o = await go({ BLOCKED_UNTIL: 'x', STOP_REASON: 'usage_limit' });
  t('a blocked time that is not an ISO time is refused', o.req === null);
  const p = await go({ PROMPT: '' });
  t('an empty brief cannot be retried', p.req === null);
  const q = await go({ PROMPT: 'x'.repeat(65536) });
  t('a brief too long for a workflow input is not requested', q.req === null);
  const r = await go({ BRANCH: 'claude/ok-1 ;evil', JOB_RESULT: 'success' });
  t('a run branch with odd characters never reaches gh', r.req === null && r.state.calls.length === 0);

  /* the script never prints the brief */
  t('the brief is not printed to the log', !a.logs.join('\n').includes('Second line'));

  /* the notice the notifier reads */
  t('it prints one fixed notice line for the notifier (no free text)', a.logs.filter((l) => /^::notice /.test(l)).length === 1 && /^::notice title=siteplumb-retry::kind=retry reason=failed$/.test(a.logs.find((l) => /^::notice /.test(l))), JSON.stringify(a.logs));

  console.log(fails ? `\nclaudeRetry: FAIL (${fails})` : '\nclaudeRetry: PASS');
  process.exit(fails ? 1 : 0);
})().catch((x) => { console.log('FAIL test crashed: ' + (x && x.stack || x)); process.exit(1); });
