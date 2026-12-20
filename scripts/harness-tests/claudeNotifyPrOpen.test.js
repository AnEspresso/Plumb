#!/usr/bin/env node
/* Tests for the run-end pr_open wake while the checks are still running (scripts/claudeNotify.js).
 *
 * Why (Peter, 12/20/2026): a run that ends with a pull request usually ends while CI is still running, so the pr_open wake said
 * checks "none". Each of those wakes spends Grok Bot usage, and the coordinator could do nothing useful with it: the checks path
 * (ready or failed) or the idle wake tells it once the checks are done. So:
 *   - a run-end pr_open wake whose checks value is "none" is NOT sent (the pull request is not lost, see section 3);
 *   - a pr_open wake whose checks are already pass or fail is still sent, once per run id;
 *   - every run-end FAILURE wake (failed, timeout, no_pr) is unchanged.
 *
 * No network, no real gh. Run: node scripts/harness-tests/claudeNotifyPrOpen.test.js
 */
'use strict';
const notify = require('../claudeNotify.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const MIN = 60000;
const NOW = Date.parse('2026-12-20T17:00:00Z');   // noon in Detroit: a normal daytime push priority
const ago = (m) => new Date(NOW - m * MIN).toISOString();
const sha = (n) => (n.toString(16).padStart(2, '0') + 'ab').repeat(10).slice(0, 40);
const url = (n) => `https://github.com/o/r/pull/${n}`;
const realWakes = (hooks) => hooks.filter((b) => b.status !== 'alert');

function emptyWorld() {
  return { runs: {}, jobs: {}, refs: [], prs: [], checkRuns: {}, comments: {}, annotations: {}, compare: {}, ledgers: [], workflowRuns: { 'claude-run.yml': [], 'claude-issue.yml': [], 'claude-notify.yml': [], 'claude-resume.yml': [] } };
}
const addRun = (w, file, r) => { w.workflowRuns[file].push(r); w.runs[r.id] = r; };
const claudeRun = (id, m, o) => Object.assign({ id, name: 'Claude run', display_title: 'Claude run', status: 'completed', conclusion: 'success', run_attempt: 1, html_url: `https://github.com/o/r/actions/runs/${id}`, event: 'workflow_dispatch', created_at: ago(m + 50), run_started_at: ago(m + 48), updated_at: ago(m) }, o || {});
const claudeJob = (m, o) => Object.assign({ name: 'claude', status: 'completed', conclusion: 'success', started_at: ago(m + 48), completed_at: ago(m), steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, { name: 'Claude works on the run branch', status: 'completed', conclusion: 'success', started_at: ago(m + 46), completed_at: ago(m + 1) }] }, o || {});
const prevSweep = (w) => addRun(w, 'claude-notify.yml', { id: 4999, name: 'Claude notify', event: 'schedule', status: 'completed', conclusion: 'success', display_title: 'Claude notify schedule', created_at: ago(60) });
const pending = (m) => [{ name: 'qa', status: 'in_progress', conclusion: null, started_at: ago(m) }];
const green = (m) => [{ name: 'qa', status: 'completed', conclusion: 'success', started_at: ago(m + 10), completed_at: ago(m) }];
const red = (m) => [{ name: 'qa', status: 'completed', conclusion: 'failure', started_at: ago(m + 10), completed_at: ago(m) }];

/* One finished Claude run that opened a pull request. `checks` are its check runs (the default: still running). */
function addRunWithPr(w, id, m, o) {
  const opt = o || {};
  addRun(w, 'claude-run.yml', claudeRun(id, m));
  w.jobs[id] = [Object.assign(claudeJob(m), opt.job || {})];
  const branch = `claude/fix-${id}`;
  w.refs.push(branch);
  const n = id - 100;
  const pr = { number: n, url: url(n), title: `Item ${id}`, isDraft: !!opt.draft, state: 'OPEN', headRefName: branch, headRefOid: sha(n), createdAt: ago(m + 2), mergeable: 'MERGEABLE', labels: [] };
  w.prs.push(pr);
  w.checkRuns[pr.headRefOid] = opt.checks === undefined ? pending(m) : opt.checks;
  w.comments[n] = [];
  return pr;
}
async function go(env, w) {
  const hooks = []; const posts = []; const logs = [];
  const res = await notify.notify(Object.assign({ NTFY_TOPIC: 'test_topic_1', REPO: 'o/r', NOTIFY_RUN_ID: '5000', SITEPLUMB_WORK_READY_SECRET: 'x', PING_URL: 'https://example.invalid/h' }, env), {
    gh: notify.fakeGh(w), now: () => NOW, log: (m) => logs.push(String(m)),
    post: async (p) => { posts.push(p); return { ok: true, code: 200 }; },
    webhook: async (b) => { hooks.push(b); return { ok: true, code: 200 }; },
  });
  return { res, hooks, posts, logs, wakes: realWakes(hooks) };
}
const runEnd = (w, id) => go({ EVENT_NAME: 'workflow_run', WF_NAME: 'Claude run', WF_ID: String(id), WF_ATTEMPT: '1', WF_CONCLUSION: 'success', WF_HEAD_BRANCH: 'main', WF_HEAD_SHA: sha(1) }, w);
const checksDone = (w, pr) => go({ EVENT_NAME: 'workflow_run', WF_NAME: 'SitePlumb QA', WF_ID: '7001', WF_ATTEMPT: '1', WF_CONCLUSION: 'success', WF_HEAD_BRANCH: pr.headRefName, WF_HEAD_SHA: pr.headRefOid }, w);
const sweep = (w) => go({ EVENT_NAME: 'schedule' }, w);
const notified = (logs) => logs.filter((l) => /^::notice title=siteplumb-notified::/.test(l));

(async () => {
  /* ---------------- 1. The run end, checks still running: no wake ---------------- */
  { const w = emptyWorld(); prevSweep(w); addRunWithPr(w, 601, 2);
    const r = await runEnd(w, 601);
    t('run end, pull request open, checks still running: NO coordinator wake', r.wakes.length === 0, JSON.stringify(r.wakes.map((b) => b.status + ' checks=' + b.checks)));
    t('and no phone push (the checks path sends those)', r.posts.length === 0, JSON.stringify(r.posts.map((p) => p.title)));
    t('and nothing is recorded as notified, so a later real wake for this run is not blocked', notified(r.logs).length === 0, JSON.stringify(notified(r.logs))); }
  { const w = emptyWorld(); prevSweep(w); addRunWithPr(w, 602, 2, { checks: [] });
    const r = await runEnd(w, 602);
    t('run end, pull request open, no check has started yet: NO coordinator wake', r.wakes.length === 0, JSON.stringify(r.wakes.map((b) => b.status + ' checks=' + b.checks))); }
  { const w = emptyWorld(); prevSweep(w); addRunWithPr(w, 603, 2, { draft: true });
    const r = await runEnd(w, 603);
    t('run end, draft pull request, checks running: NO coordinator wake', r.wakes.length === 0, JSON.stringify(r.wakes.map((b) => b.status))); }
  { // the denied-tool-calls row keeps its phone push; only its wake is dropped while the checks run
    const w = emptyWorld(); prevSweep(w); addRunWithPr(w, 604, 2, { job: { id: 8604 } });
    w.annotations[8604] = [{ title: 'siteplumb-run', message: 'denials=2 stop=none until=none blocker=false', annotation_level: 'notice', path: '.github' }];
    const r = await runEnd(w, 604);
    t('run end with denied tool calls and checks running: the phone push stays, the coordinator wake is dropped',
      r.posts.some((p) => p.row === 'denied') && r.wakes.length === 0, JSON.stringify({ posts: r.posts.map((p) => p.row), wakes: r.wakes.map((b) => b.status) })); }

  /* ---------------- 2. A terminal checks value still wakes, and every failure wake is kept ---------------- */
  { const w = emptyWorld(); prevSweep(w); addRunWithPr(w, 611, 30, { checks: green(25) });
    const r = await runEnd(w, 611);
    t('run end with the checks already passed: one pr_open wake, checks pass', r.wakes.length === 1 && r.wakes[0].status === 'pr_open' && r.wakes[0].checks === 'pass', JSON.stringify(r.wakes));
    t('and it is recorded as notified once (the second pass for this run would send none)', notified(r.logs).length === 1, JSON.stringify(notified(r.logs))); }
  { const w = emptyWorld(); prevSweep(w); addRunWithPr(w, 612, 30, { checks: red(25) });
    const r = await runEnd(w, 612);
    t('run end with a failed check: one pr_open wake, checks fail', r.wakes.length === 1 && r.wakes[0].status === 'pr_open' && r.wakes[0].checks === 'fail', JSON.stringify(r.wakes)); }
  { // the run itself failed: failed, timeout and no_pr wakes are untouched, even with the checks still running
    const w = emptyWorld(); prevSweep(w); addRunWithPr(w, 621, 2, { job: { conclusion: 'failure' } }); w.runs[621].conclusion = 'failure';
    const r = await runEnd(w, 621);
    t('run failed (a pull request exists, checks running): the failed wake is kept', r.wakes.length === 1 && r.wakes[0].status === 'failed', JSON.stringify(r.wakes.map((b) => b.status)));
    const w2 = emptyWorld(); prevSweep(w2); addRun(w2, 'claude-run.yml', claudeRun(622, 2)); w2.jobs[622] = [claudeJob(2)];
    w2.refs.push('claude/wip-fix-622');
    const r2 = await runEnd(w2, 622);
    t('run ended with no branch and no pull request: the no_pr wake is kept', r2.wakes.length === 1 && r2.wakes[0].status === 'no_pr', JSON.stringify(r2.wakes.map((b) => b.status)));
    const w3 = emptyWorld(); prevSweep(w3); addRunWithPr(w3, 623, 2); w3.runs[623].conclusion = 'timed_out'; w3.jobs[623][0].conclusion = 'timed_out';
    const r3 = await runEnd(w3, 623);
    t('run timed out: the timeout wake is kept', r3.wakes.length === 1 && r3.wakes[0].status === 'timeout', JSON.stringify(r3.wakes.map((b) => b.status)));
    const w4 = emptyWorld(); prevSweep(w4); const pr4 = addRunWithPr(w4, 624, 2, { draft: true }); pr4.title = 'Item 624 (opened by the harness)';
    const r4 = await runEnd(w4, 624);
    t('the harness opened a draft because Claude did not: the no_pr wake is kept', r4.wakes.length === 1 && r4.wakes[0].status === 'no_pr', JSON.stringify(r4.wakes.map((b) => b.status))); }

  /* ---------------- 3. The pull request is never lost: the checks path or the idle wake still tells the coordinator, once ---------------- */
  { // a ready (non-draft) pull request: run end sends nothing, then the checks passing sends exactly one ready wake
    const w = emptyWorld(); prevSweep(w); const pr = addRunWithPr(w, 631, 2);
    const a = await runEnd(w, 631);
    w.checkRuns[pr.headRefOid] = green(1);
    const b = await checksDone(w, pr);
    const c = await checksDone(w, pr);
    t('ready pull request: run end sends none, the checks passing sends exactly one wake (ready), a repeat sends none',
      a.wakes.length === 0 && b.wakes.length === 1 && b.wakes[0].status === 'ready' && b.wakes[0].pr_url === pr.url && c.wakes.length === 0, JSON.stringify({ a: a.wakes.map((x) => x.status), b: b.wakes.map((x) => x.status), c: c.wakes.map((x) => x.status) })); }
  { // a ready pull request whose checks fail: exactly one failed wake
    const w = emptyWorld(); prevSweep(w); const pr = addRunWithPr(w, 632, 2);
    const a = await runEnd(w, 632);
    w.checkRuns[pr.headRefOid] = red(1);
    const b = await checksDone(w, pr);
    const c = await checksDone(w, pr);
    t('ready pull request: the checks failing sends exactly one wake (failed), a repeat sends none',
      a.wakes.length === 0 && b.wakes.length === 1 && b.wakes[0].status === 'failed' && c.wakes.length === 0, JSON.stringify({ a: a.wakes.map((x) => x.status), b: b.wakes.map((x) => x.status), c: c.wakes.map((x) => x.status) })); }
  { // a draft, checks pass, nothing runs for 20+ minutes: the idle wake names it, once
    const w = emptyWorld(); prevSweep(w); const pr = addRunWithPr(w, 641, 30, { draft: true });
    const a = await runEnd(w, 641);
    w.checkRuns[pr.headRefOid] = green(1);
    const b = await checksDone(w, pr);
    const c = await checksDone(w, pr);
    t('draft: run end sends none, the checks passing wakes the coordinator exactly once (idle, naming the draft), a repeat sends none',
      a.wakes.length === 0 && b.wakes.length === 1 && b.wakes[0].status === 'idle' && /#541/.test(b.wakes[0].note || '') && c.wakes.length === 0, JSON.stringify({ a: a.wakes.map((x) => x.status), b: b.wakes.map((x) => x.status + ' ' + x.note), c: c.wakes.map((x) => x.status) })); }
  { // a draft whose checks fail: the idle wake names it too
    const w = emptyWorld(); prevSweep(w); const pr = addRunWithPr(w, 642, 30, { draft: true });
    await runEnd(w, 642);
    w.checkRuns[pr.headRefOid] = red(1);
    const b = await checksDone(w, pr);
    t('draft whose checks fail: exactly one wake (idle, naming it as failed)', b.wakes.length === 1 && b.wakes[0].status === 'idle' && /#542 has failed checks/.test(b.wakes[0].note || ''), JSON.stringify(b.wakes)); }
  { // a draft turns green only 5 minutes after the run ended (the next item may start): not yet, and the hourly sweep sends the one wake
    const w = emptyWorld(); prevSweep(w); const pr = addRunWithPr(w, 651, 5, { draft: true });
    // the run end's own notify run already succeeded and sent no wake: that is what the dropped wake leaves behind
    addRun(w, 'claude-notify.yml', { id: 3651, name: 'Claude notify', event: 'workflow_run', status: 'completed', conclusion: 'success', run_attempt: 1, display_title: 'Claude notify Claude run 651', created_at: ago(4) });
    w.jobs[3651] = [{ id: 36510, name: 'notify', status: 'completed', conclusion: 'success', steps: [] }];
    w.checkRuns[pr.headRefOid] = green(1);
    const b = await checksDone(w, pr);
    t('draft green 5 minutes after the run ended: no wake yet (the next item may be about to start)', b.wakes.length === 0, JSON.stringify(b.wakes.map((x) => x.status)));
    const later = await go({ EVENT_NAME: 'schedule' }, w);
    t('and the hourly sweep sends no wake for the run end it already delivered', later.wakes.filter((x) => x.status === 'pr_open').length === 0, JSON.stringify(later.wakes.map((x) => x.status))); }

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL test crashed: ' + (e && e.stack || e)); process.exit(1); });
