#!/usr/bin/env node
/* Tests for what a run end with a pull request sends the coordinator (scripts/claudeNotify.js).
 *
 * Why (Peter, 12/20 and 12/28/2026): each wake spends Grok Bot usage, and a run that ended with a pull request gives the
 * coordinator nothing to do. So:
 *   - no run end sends a pr_open wake, whatever its checks say (running, passed or failed);
 *   - a pull request whose checks fail is not lost: the checks path leaves it for the hourly grouped wake, sent once;
 *   - every run-end FAILURE wake (failed, timeout, no_pr) is kept, for that grouped wake.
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

  /* ---------------- 2. Finished checks wake nobody at a run end, and every failure wake is kept ---------------- */
  const owed = (r) => r.res.owed.map((x) => x.status).join();
  { const w = emptyWorld(); prevSweep(w); addRunWithPr(w, 611, 30, { checks: green(25) });
    const r = await runEnd(w, 611);
    t('run end with the checks already passed: no pr_open wake, sent or held', r.wakes.length === 0 && r.res.owed.length === 0, JSON.stringify([r.wakes, r.res.owed])); }
  { const w = emptyWorld(); prevSweep(w); addRunWithPr(w, 612, 30, { checks: red(25) });
    const r = await runEnd(w, 612);
    t('run end with a failed check: no pr_open wake, sent or held (the checks path holds the failed one)', r.wakes.length === 0 && r.res.owed.length === 0, JSON.stringify([r.wakes, r.res.owed])); }
  { // the run itself failed: failed, timeout and no_pr are kept, even with the checks still running
    const w = emptyWorld(); prevSweep(w); addRunWithPr(w, 621, 2, { job: { conclusion: 'failure' } }); w.runs[621].conclusion = 'failure';
    const r = await runEnd(w, 621);
    t('run failed (a pull request exists, checks running): the failed wake is kept', owed(r) === 'failed', owed(r));
    const w2 = emptyWorld(); prevSweep(w2); addRun(w2, 'claude-run.yml', claudeRun(622, 2)); w2.jobs[622] = [claudeJob(2)];
    w2.refs.push('claude/wip-fix-622');
    const r2 = await runEnd(w2, 622);
    t('run ended with no branch and no pull request: the no_pr wake is kept', owed(r2) === 'no_pr', owed(r2));
    const w3 = emptyWorld(); prevSweep(w3); addRunWithPr(w3, 623, 2); w3.runs[623].conclusion = 'timed_out'; w3.jobs[623][0].conclusion = 'timed_out';
    const r3 = await runEnd(w3, 623);
    t('run timed out: the timeout wake is kept', owed(r3) === 'timeout', owed(r3));
    const w4 = emptyWorld(); prevSweep(w4); const pr4 = addRunWithPr(w4, 624, 2, { draft: true }); pr4.title = 'Item 624 (opened by the harness)';
    const r4 = await runEnd(w4, 624);
    t('the harness opened a draft because Claude did not: the no_pr wake is kept', owed(r4) === 'no_pr', owed(r4)); }

  /* ---------------- 3. A failed pull request is never lost: held by the checks path, sent once by the hourly check ---------------- */
  const sent = (r) => r.wakes.map((x) => x.status).join();
  { // ready pull request that passes: nobody is woken, at any step
    const w = emptyWorld(); prevSweep(w); const pr = addRunWithPr(w, 631, 2);
    const a = await runEnd(w, 631);
    w.checkRuns[pr.headRefOid] = green(1);
    const b = await checksDone(w, pr);
    const c = await sweep(w);
    t('ready pull request whose checks pass: run end, checks and hourly check send and hold no wake',
      [a, b, c].every((r) => r.wakes.length === 0 && r.res.owed.length === 0), JSON.stringify([a, b, c].map((r) => [sent(r), owed(r)]))); }
  for (const draft of [false, true]) {
    const w = emptyWorld(); prevSweep(w); const pr = addRunWithPr(w, draft ? 642 : 632, 30, { draft });
    const a = await runEnd(w, pr.number + 100);
    w.checkRuns[pr.headRefOid] = red(1);
    const b = await checksDone(w, pr);
    const c = await sweep(w);
    const d = await sweep(w);
    t(`${draft ? 'draft' : 'ready pull request'} whose checks fail: the checks path holds it, the hourly check sends exactly one failed wake, a repeat sends none`,
      a.wakes.length === 0 && b.wakes.length === 0 && owed(b) === 'failed' && sent(c) === 'failed' && c.wakes[0].pr_url === pr.url && d.wakes.length === 0, JSON.stringify({ a: sent(a), b: owed(b), c: sent(c), d: sent(d) })); }
  { // a draft turns green: no idle wake, and the run end the notify run already saw is not replayed
    const w = emptyWorld(); prevSweep(w); const pr = addRunWithPr(w, 651, 5, { draft: true });
    addRun(w, 'claude-notify.yml', { id: 3651, name: 'Claude notify', event: 'workflow_run', status: 'completed', conclusion: 'success', run_attempt: 1, display_title: 'Claude notify Claude run 651', created_at: ago(4) });
    w.jobs[3651] = [{ id: 36510, name: 'notify', status: 'completed', conclusion: 'success', steps: [] }];
    w.checkRuns[pr.headRefOid] = green(1);
    const b = await checksDone(w, pr);
    const later = await sweep(w);
    t('draft that turns green: no wake from the checks path or the hourly check', b.wakes.length === 0 && later.wakes.length === 0, JSON.stringify([sent(b), sent(later)])); }

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL test crashed: ' + (e && e.stack || e)); process.exit(1); });
