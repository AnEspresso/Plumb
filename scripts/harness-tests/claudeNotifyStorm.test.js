#!/usr/bin/env node
/* Tests for the 12/20 coordinator wake storm (scripts/claudeNotify.js).
 *
 * What happened: the hourly "Claude notify" sweep on 12/20 (run 50601127653, 3:19 to 3:22 AM ET) sent 17 separate "SitePlumb work
 * ready" wakes in two minutes, one for every open draft pull request (#332 to #348), though every run end had already been
 * delivered. Each wake spends Grok Bot usage, and the overnight batch was already finished.
 *
 * Root causes, each proved here:
 *   1. The sweep decided "was this run end already delivered?" from ONE page (the newest 100) of notify runs. Every check workflow
 *      that ends on a claude/ branch starts a notify run too, so an overnight batch pushed the run-end notify runs off that page,
 *      and every run that ended in the window looked undelivered.
 *   2. A labeled run ("Claude run <label>") was matched by its workflow name or by its label in the run title, so a run whose API
 *      name differs from its notify title was never found.
 *   3. The sweep sent one wake per missed item (an N-wake loop). It now sends at most ONE per sweep, a batched summary.
 *   4. The idle wake fired the moment a run ended or a pull request's checks finished, while the next run was about to start.
 *      Since 12/28/2026 there is no idle wake at all (the daily decision batches pick up what waits). The "Claude is idle"
 *      phone push is unchanged.
 *
 * No network, no real gh. Run: node scripts/harness-tests/claudeNotifyStorm.test.js
 */
'use strict';
const notify = require('../claudeNotify.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const MIN = 60000;
const NOW = Date.parse('2026-12-20T08:19:00Z');   // 3:19 AM in Detroit, the storm
const ago = (m) => new Date(NOW - m * MIN).toISOString();
const clone = (x) => JSON.parse(JSON.stringify(x));
const sha = (n) => (n.toString(16).padStart(2, '0') + 'ab').repeat(10).slice(0, 40);
const url = (n) => `https://github.com/o/r/pull/${n}`;
const realWakes = (hooks) => hooks.filter((b) => b.status !== 'alert');

function emptyWorld() {
  return { runs: {}, jobs: {}, refs: [], prs: [], checkRuns: {}, comments: {}, annotations: {}, compare: {}, ledgers: [], workflowRuns: { 'claude-run.yml': [], 'claude-issue.yml': [], 'claude-notify.yml': [], 'claude-resume.yml': [] } };
}
const addRun = (w, file, r) => { w.workflowRuns[file].push(r); w.runs[r.id] = r; };
const claudeRun = (id, label, m, o) => Object.assign({ id, name: 'Claude run', display_title: label ? `Claude run ${label}` : 'Claude run', status: 'completed', conclusion: 'success', run_attempt: 1, html_url: `https://github.com/o/r/actions/runs/${id}`, event: 'workflow_dispatch', created_at: ago(m + 50), run_started_at: ago(m + 48), updated_at: ago(m) }, o || {});
const claudeJob = (m) => ({ name: 'claude', status: 'completed', conclusion: 'success', started_at: ago(m + 48), completed_at: ago(m), steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, { name: 'Claude works on the run branch', status: 'completed', conclusion: 'success', started_at: ago(m + 46), completed_at: ago(m + 1) }] });
const prevSweep = (w) => addRun(w, 'claude-notify.yml', { id: 4999, name: 'Claude notify', event: 'schedule', status: 'completed', conclusion: 'success', display_title: 'Claude notify schedule', created_at: ago(60) });
const pending = (m) => [{ name: 'qa', status: 'in_progress', conclusion: null, started_at: ago(m) }];
const green = (m) => [{ name: 'qa', status: 'completed', conclusion: 'success', started_at: ago(m + 10), completed_at: ago(m) }];

/* One finished Claude run that opened a draft pull request: run id, label, minutes since it ended. The checks are still running, so
 * the pull request waits on nothing. `checks` (default: still running) gives its check runs. Since 12/20 a run end whose checks are
 * still running tells nobody. Since 12/28/2026 only a run that failed, timed out or left no pull request owes a wake, so the
 * tests that need one mark the run failed (failRun). */
function addRunWithDraft(w, i, label, m, checks) {
  const id = 600 + i;
  addRun(w, 'claude-run.yml', claudeRun(id, label, m));
  w.jobs[id] = [claudeJob(m)];
  const branch = `claude/fix-${i}-${id}`;
  w.refs.push(branch);
  const pr = { number: 331 + i, url: url(331 + i), title: `Overnight item ${i}`, isDraft: true, state: 'OPEN', headRefName: branch, headRefOid: sha(i), createdAt: ago(m + 2), mergeable: 'MERGEABLE', labels: [] };
  w.prs.push(pr);
  w.checkRuns[pr.headRefOid] = checks ? checks(m) : pending(m);
  w.comments[pr.number] = [];
  return { id, pr };
}
function failRun(w, id) { w.runs[id].conclusion = 'failure'; w.jobs[id][0].conclusion = 'failure'; }
/* The notify run GitHub started when that run ended, and the annotation it wrote after the wake was accepted. */
function addDelivered(w, id, runName, m) {
  const nid = 3000 + id;
  addRun(w, 'claude-notify.yml', { id: nid, name: 'Claude notify', event: 'workflow_run', status: 'completed', conclusion: 'success', run_attempt: 1, display_title: `Claude notify ${runName} ${id}`, created_at: ago(m - 1) });
  w.jobs[nid] = [{ id: nid * 10, name: 'notify', status: 'completed', conclusion: 'success', steps: [] }];
  w.annotations[nid * 10] = [{ title: 'siteplumb-notified', message: `run=${id} attempt=1 what=wake`, annotation_level: 'notice', path: '.github' }];
}
/* A busy night: every check workflow that ends on a claude/ branch starts its own notify run, newer than the run ends. */
function addCheckNotifyRuns(w, n) {
  for (let k = 0; k < n; k++) {
    addRun(w, 'claude-notify.yml', { id: 8000 + k, name: 'Claude notify', event: 'workflow_run', status: 'completed', conclusion: 'success', run_attempt: 1, display_title: `Claude notify SitePlumb QA ${9000 + k}`, created_at: ago(1 + (k % 4)) });
  }
}
async function sweep(w, o) {
  const opt = o || {};
  const hooks = []; const posts = []; const logs = [];
  const res = await notify.notify({ NTFY_TOPIC: 'test_topic_1', EVENT_NAME: 'schedule', REPO: 'o/r', NOTIFY_RUN_ID: '5000', SITEPLUMB_WORK_READY_SECRET: 'x', PING_URL: 'https://example.invalid/h' }, {
    gh: notify.fakeGh(w), now: () => (opt.now || NOW), log: (m) => logs.push(String(m)),
    post: async (p) => { posts.push(p); return { ok: true, code: 200 }; },
    webhook: async (b) => { hooks.push(b); return opt.hookFail ? { ok: false, code: 500 } : { ok: true, code: 200 }; },
  });
  return { res, hooks, posts, logs, wakes: realWakes(hooks) };
}
async function run(env, w, o) {
  const opt = o || {};
  const hooks = []; const posts = []; const logs = [];
  const res = await notify.notify(Object.assign({ NTFY_TOPIC: 'test_topic_1', REPO: 'o/r', NOTIFY_RUN_ID: '5000', SITEPLUMB_WORK_READY_SECRET: 'x', PING_URL: 'https://example.invalid/h' }, env), {
    gh: notify.fakeGh(w), now: () => NOW, log: (m) => logs.push(String(m)),
    post: async (p) => { posts.push(p); return { ok: true, code: 200 }; },
    webhook: async (b) => { hooks.push(b); return { ok: true, code: 200 }; },
  });
  return { res, hooks, posts, logs, wakes: realWakes(hooks) };
}

(async () => {
  const N = 17;

  /* ---------------- 1. Already delivered: zero wakes ---------------- */
  { // 12/20: 17 labeled runs, every one delivered, but 130 check notify runs are newer. Page one of the list no longer shows the run ends.
    const w = emptyWorld(); prevSweep(w);
    addCheckNotifyRuns(w, 130);
    for (let i = 0; i < N; i++) { const { id } = addRunWithDraft(w, i, `overnight-${i}`, 10 + i * 2); addDelivered(w, id, `Claude run overnight-${i}`, 10 + i * 2); }
    const r = await sweep(w);
    t('12/20: 17 delivered labeled runs behind 130 newer check notify runs: the sweep sends ZERO coordinator wakes', r.wakes.length === 0, JSON.stringify(r.wakes.map((b) => b.status + ' ' + b.item)));
    t('12/20: and no phone push either', r.posts.length === 0, JSON.stringify(r.posts.map((p) => p.title)));
  }
  { // The run title carries the label but the API name does not, and nothing is crowded out: still found by the run id.
    const w = emptyWorld(); prevSweep(w);
    for (let i = 0; i < N; i++) { const { id } = addRunWithDraft(w, i, `overnight-${i}`, 10 + i * 2); addDelivered(w, id, `Claude run overnight-${i}`, 10 + i * 2); w.runs[id].name = 'Claude run'; }
    // The wake annotation is lost (a notify run whose annotations cannot be read), so only the run id in the title says it was delivered.
    Object.keys(w.annotations).forEach((k) => { w.annotations[k] = []; });
    const r = await sweep(w);
    t('labeled runs (API name "Claude run", notify title "Claude notify Claude run <label> <id>") that went green are not replayed as missed', r.wakes.length === 0 && r.posts.length === 0, JSON.stringify(r.wakes.map((b) => b.status + ' ' + b.item)));
  }
  { // Still delivered when the notify list needs a third page.
    const w = emptyWorld(); prevSweep(w);
    addCheckNotifyRuns(w, 230);
    for (let i = 0; i < N; i++) { const { id } = addRunWithDraft(w, i, `overnight-${i}`, 10 + i * 2); addDelivered(w, id, `Claude run overnight-${i}`, 10 + i * 2); }
    const r = await sweep(w);
    t('230 newer notify runs (three pages): still zero wakes', r.wakes.length === 0, JSON.stringify(r.wakes.map((b) => b.status)));
  }

  /* ---------------- 2. Genuinely missed: at most one wake ---------------- */
  { // Nothing delivered for any of the 17 runs: the sweep still wakes the coordinator, ONCE, naming them.
    const w = emptyWorld(); prevSweep(w);
    for (let i = 0; i < N; i++) failRun(w, addRunWithDraft(w, i, `overnight-${i}`, 10 + i * 2, green).id);
    const r = await sweep(w);
    t('17 run ends the notifier really missed: exactly ONE coordinator wake (a batched summary), never 17', r.wakes.length === 1, JSON.stringify(r.wakes.map((b) => b.status + ' ' + b.item)));
    const b = r.wakes[0] || {};
    t('the one wake says how many were missed and names the items, so the routine knows what to read', /17/.test(b.note || '') && /fix-0-600/.test(b.note || '') && /fix-16-616/.test(b.note || ''), JSON.stringify(b));
    t('the one wake carries a status the routine already knows', ['pr_open', 'ready', 'failed', 'no_pr', 'timeout', 'conflict', 'idle', 'auto_merged'].includes(b.status), b.status);
    const logged = r.logs.filter((l) => /^::notice title=siteplumb-notified::/.test(l));
    t('after the one wake was accepted, every run it covered is recorded as notified (so the next sweep skips them)', logged.length === N, String(logged.length));
  }
  { // The one wake is refused: nothing is recorded, the phone is told once, and the next sweep tries again.
    const w = emptyWorld(); prevSweep(w);
    for (let i = 0; i < 3; i++) failRun(w, addRunWithDraft(w, i, `overnight-${i}`, 10 + i * 2, green).id);
    const r = await sweep(w, { hookFail: true });
    t('a refused batched wake: one attempt, the phone is told once, the step turns red, nothing is recorded as notified',
      r.hooks.length === 1 && r.posts.filter((p) => /Coordinator wake failed/.test(p.title)).length === 1 && r.res.code === 1 && !r.logs.some((l) => /^::notice title=siteplumb-notified::/.test(l)), JSON.stringify({ hooks: r.hooks.length, posts: r.posts.map((p) => p.title), code: r.res.code }));
  }
  { // Different kinds at once: two conflicts and a failed run. One wake, and the worst status leads.
    const w = emptyWorld(); prevSweep(w);
    for (let i = 0; i < 2; i++) { const { pr } = addRunWithDraft(w, i, `x-${i}`, 30); addDelivered(w, 600 + i, `Claude run x-${i}`, 30); pr.mergeable = 'CONFLICTING'; w.checkRuns[pr.headRefOid] = green(200); w.comments[pr.number] = [{ body: notify.MARKER(pr.headRefOid, 'pass') }]; }
    const id = 650;
    addRun(w, 'claude-run.yml', claudeRun(id, 'late-fail', 25, { conclusion: 'failure' }));
    w.jobs[id] = [Object.assign(claudeJob(25), { conclusion: 'failure' })];
    const r = await sweep(w);
    t('two conflicts and a failed run in one sweep: ONE coordinator wake', r.wakes.length === 1, JSON.stringify(r.wakes.map((b) => b.status)));
    t('the one wake leads with the most urgent status (failed)', (r.wakes[0] || {}).status === 'failed', JSON.stringify(r.wakes[0]));
    t('the phone pushes are unchanged: a conflict push per pull request and the late failed-run push', r.posts.filter((p) => /^Conflict with main/.test(p.title)).length === 2 && r.posts.some((p) => /Late: Run failed/.test(p.title)), JSON.stringify(r.posts.map((p) => p.title)));
  }
  { // A single missed item still sends its own, unchanged body (not a batch summary).
    const w = emptyWorld(); prevSweep(w);
    failRun(w, addRunWithDraft(w, 0, 'solo', 20, green).id);
    const r = await sweep(w);
    t('one missed run end: one wake with its own item and pull request link, as before', r.wakes.length === 1 && r.wakes[0].status === 'failed' && r.wakes[0].pr_url === url(331), JSON.stringify(r.wakes));
  }

  /* ---------------- 3. Idle: never a coordinator wake ---------------- */
  const idleWorld = (endedMinutesAgo, extra) => {
    const w = emptyWorld(); prevSweep(w);
    const pr = { number: 40, url: url(40), title: 'Team-only Field Notes photos', isDraft: true, state: 'OPEN', headRefName: 'claude/photos-40', headRefOid: sha(40), createdAt: ago(300), mergeable: 'MERGEABLE', labels: [] };
    w.prs.push(pr); w.checkRuns[pr.headRefOid] = green(200);
    if (endedMinutesAgo !== null) { addRun(w, 'claude-run.yml', claudeRun(700, null, endedMinutesAgo)); addDelivered(w, 700, 'Claude run', endedMinutesAgo); }
    (extra || []).forEach((r) => addRun(w, 'claude-run.yml', r));
    return w;
  };
  const none = (r) => r.wakes.length === 0;
  t('idle: the last run ended 5 minutes ago, a green draft waits: no wake', none(await sweep(idleWorld(5))));
  t('idle: ended 19 minutes ago: no wake', none(await sweep(idleWorld(19))));
  { const w = idleWorld(25); const r = await sweep(w); const r2 = await sweep(w);
    t('idle: ended 25 minutes ago, nothing queued: no wake, and the "Claude is idle" phone push goes as before', none(r) && r.posts.some((p) => p.title === 'Claude is idle'), JSON.stringify([r.wakes, r.posts.map((p) => p.title)]));
    t('idle: the next sweep over the same waiting set sends none', none(r2), JSON.stringify(r2.wakes)); }
  t('idle: a run queued means no wake, however long ago the last one ended', none(await sweep(idleWorld(25, [claudeRun(701, null, 0, { status: 'queued', conclusion: null, created_at: ago(3), run_started_at: null, updated_at: ago(3) })]))));
  t('idle: a run in progress means no wake', none(await sweep(idleWorld(25, [claudeRun(702, null, 0, { status: 'in_progress', conclusion: null, updated_at: ago(0) })]))));
  { // checks finishing on a draft
    const env = { EVENT_NAME: 'workflow_run', WF_NAME: 'SitePlumb QA', WF_ID: '7001', WF_ATTEMPT: '1', WF_CONCLUSION: 'success', WF_HEAD_BRANCH: 'claude/photos-40', WF_HEAD_SHA: sha(40) };
    t('idle: a draft whose checks just finished, a run ended 5 minutes ago: no wake', none(await run(env, idleWorld(5))));
    t('idle: the same checks finishing 30 minutes after the last run: no wake either', none(await run(env, idleWorld(30))));
  }
  { // a run end whose own decision sends no wake (a person cancelled it)
    const w = idleWorld(null);
    addRun(w, 'claude-run.yml', claudeRun(710, null, 1, { conclusion: 'cancelled' }));
    w.jobs[710] = [Object.assign(claudeJob(1), { conclusion: 'cancelled' })];
    const env = { EVENT_NAME: 'workflow_run', WF_NAME: 'Claude run', WF_ID: '710', WF_ATTEMPT: '1', WF_CONCLUSION: 'cancelled', WF_HEAD_BRANCH: 'main', WF_HEAD_SHA: sha(1) };
    const r = await run(env, w);
    t('idle: a run that just ended (cancelled by a person) with a green draft waiting: no wake, none held', r.wakes.length === 0 && r.res.owed.length === 0, JSON.stringify(r.wakes.map((b) => b.status)));
  }

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL test crashed: ' + (e && e.stack || e)); process.exit(1); });
