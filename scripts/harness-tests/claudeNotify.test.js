#!/usr/bin/env node
/* Tests for scripts/claudeNotify.js: every way a Claude run or pull request stops buzzes Peter's phone (ntfy).
 *
 * Why: on 12/15 from 1:47 to 2:20 PM ET no Claude run did any work and nothing told Peter. The only alert lived
 * inside the run it reported on, and only the coordinator bot heard it. This file proves, row by row, that the
 * notifier pushes for every stop in the case table (docs/plans/run-notifications.md), including the idle queue,
 * never sends twice, goes quiet (low priority, never held) from 10 PM to 6 AM Detroit, never prints the topic,
 * and that the hourly sweep catches what the event paths missed, once.
 *
 * No network beyond 127.0.0.1, no real gh, no real ntfy. Run: node scripts/harness-tests/claudeNotify.test.js
 */
'use strict';
const http = require('http');
const path = require('path');
const { spawnSync } = require('child_process');
const notify = require('../claudeNotify.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const TOPIC = 'topic-do-not-print-7f3a9c';
const clone = (x) => JSON.parse(JSON.stringify(x));
const at = (iso) => Date.parse(iso);
const DAY = at('2026-12-15T17:00:00Z'); // noon in Detroit (EST)

/* Delivery that records what would have reached the phone. */
function capture(ok) {
  const sent = [];
  const post = async (push) => { sent.push(push); return typeof ok === 'function' ? ok(sent.length) : (ok === false ? { ok: false, code: 500 } : { ok: true, code: 200 }); };
  return { sent, post };
}
async function go(c, extra) {
  const world = extra && extra.world ? extra.world : clone(c.world);
  const cap = (extra && extra.cap) || capture();
  const logs = [];
  const res = await notify.notify(Object.assign({ NTFY_TOPIC: TOPIC }, c.env, (extra && extra.env) || {}), Object.assign({
    gh: notify.fakeGh(world), now: () => (extra && extra.now) || c.now || DAY, post: cap.post, log: (m) => logs.push(String(m)),
  }, (extra && extra.deps) || {}));
  return { res, world, cap, logs };
}

/* ---------------- 1. The case table, row by row ---------------- */
/* What Peter's phone and the coordinator get for each row. Written here, apart from the script, so a changed
 * message, priority or wake fails this test. [row, title starts with, priority by day]. Wakes are what the
 * notifier would send the coordinator; in this rollout step the ping job in claude-run.yml still sends them. */
const EXPECT = {
  ready:            { pushes: [['ready', 'Ready to approve: ', 3]], wakes: ['ready'] },
  checks_failed:    { pushes: [['checks_failed', 'Checks failed: ', 4]], wakes: ['failed'] },
  run_failed:       { pushes: [['run_failed', 'Run failed: ', 4]], wakes: ['failed'] },
  timeout:          { pushes: [['timeout', 'Run timed out: ', 4]], wakes: ['timeout'] },
  step_timeout:     { pushes: [['timeout', 'Run timed out: ', 4]], wakes: ['timeout'] },
  no_push:          { pushes: [['no_push', 'Stopped, no PR: ', 4]], wakes: ['no_pr'] },
  pushed_no_pr:     { pushes: [['pushed_no_pr', 'Stopped, no PR: ', 4]], wakes: ['no_pr'] },
  draft_pr:         { pushes: [['draft_pr', 'Stopped, draft PR needs a look: ', 4]], wakes: ['no_pr'] },
  cancelled:        { pushes: [['cancelled', 'Run cancelled: ', 2]], wakes: [] },
  never_started:    { pushes: [['never_started', 'Run cancelled before it started', 4]], wakes: [] },
  gate_refused:     { pushes: [['gate_refused', 'Claude run not started', 4]], wakes: [] },
  unreadable:       { pushes: [['unreadable', 'Claude run ended', 4]], wakes: [] },
  pr_open:          { pushes: [], wakes: [] },
  not_claude:       { pushes: [], wakes: [] },
  idle_nothing:     { pushes: [['idle', 'Claude is idle', 3]], wakes: [] },
  idle_waiting:     { pushes: [['idle', 'Claude is idle', 3]], wakes: [] },
  failed_then_idle: { pushes: [['run_failed', 'Run failed: ', 4], ['idle', 'Claude is idle', 3]], wakes: ['failed'] },
  auto_merged:      { pushes: [['auto_merged', 'Merged: ', 2]], wakes: ['auto_merged'] },
  merged_by_peter:  { pushes: [], wakes: [] },
  not_started:      { pushes: [['not_started', 'Run has not started', 4]], wakes: [] },
  stuck:            { pushes: [['stuck', 'Run is stuck', 4]], wakes: [] },
  no_checks:        { pushes: [['no_checks', 'Checks never started: close and reopen', 4]], wakes: [] },
  checks_stuck:     { pushes: [['checks_stuck', 'Checks are stuck', 4]], wakes: [] },
  late_run_end:     { pushes: [['run_failed', 'Late: Run failed: ', 4]], wakes: ['failed'] },
  late_checks:      { pushes: [['ready', 'Late: Ready to approve: ', 3]], wakes: ['ready'] },
  heartbeat:        { pushes: [['heartbeat', 'Claude notify is on', 2]], wakes: [] },
};

(async () => {
  const ids = notify.CASES.map((c) => c.id);
  t('every case-table row has a case, and every case has an expectation here (no row can silently vanish)',
    Object.keys(EXPECT).every((k) => ids.includes(k)) && ids.every((k) => k in EXPECT), JSON.stringify(ids.filter((k) => !(k in EXPECT)).concat(Object.keys(EXPECT).filter((k) => !ids.includes(k)))));
  for (const c of notify.CASES) {
    const want = EXPECT[c.id];
    if (!want) continue;
    const { res } = await go(c);
    const got = res.pushes.map((p) => [p.row, p.title, p.priority]);
    const okPush = got.length === want.pushes.length && want.pushes.every((w, i) => got[i][0] === w[0] && got[i][1].startsWith(w[1]) && got[i][2] === w[2]);
    t(`row ${c.id}: ${want.pushes.length ? want.pushes.map((w) => `"${w[1].trim()}" p${w[2]}`).join(' + ') : 'no push'}`, okPush, JSON.stringify(got));
    const wakes = res.wakes.map((w) => w.status);
    t(`row ${c.id}: wake ${want.wakes.join(', ') || 'none'}`, JSON.stringify(wakes) === JSON.stringify(want.wakes), JSON.stringify(wakes));
    t(`row ${c.id}: exit 0, every push has a GitHub link and no topic`, res.code === 0 && res.pushes.every((p) => /^https:\/\/github\.com\//.test(p.click || '') && !JSON.stringify(p).includes(TOPIC)), JSON.stringify(res.pushes));
  }

  const idleNothing = await go(notify.CASES.find((c) => c.id === 'idle_nothing'));
  t('idle: says nothing is queued when there is nothing to wait on', /Nothing is queued/.test(idleNothing.res.pushes[0] && idleNothing.res.pushes[0].message));
  const idleWaiting = await go(notify.CASES.find((c) => c.id === 'idle_waiting'));
  t('idle: names the pull request that waits for Peter\'s OK', /#12 waiting for your OK/.test(idleWaiting.res.pushes[0] && idleWaiting.res.pushes[0].message), idleWaiting.res.pushes[0] && idleWaiting.res.pushes[0].message);
  const runFailed = notify.CASES.find((c) => c.id === 'run_failed');
  const rf = await go(runFailed);
  t('run failed: names the branch that holds the unfinished work', /claude\/wip-/.test(rf.res.pushes[0].message), rf.res.pushes[0].message);
  t('run failed: the push never carries Claude\'s final message (the topic is public)', !/FINAL-MESSAGE-SENTINEL/.test(JSON.stringify(rf.res.pushes)));

  /* A wake carries the coordinator body the bot already reads. */
  const ready = await go(notify.CASES.find((c) => c.id === 'ready'));
  const wb = ready.res.wakes[0] && ready.res.wakes[0].body;
  t('wake body: the agreed keys, built by workReadyPing.buildBody', wb && ['source', 'item', 'status', 'pr_url', 'checks', 'files', 'run_url'].every((k) => k in wb) && wb.status === 'ready' && wb.checks === 'pass');
  t('wakes are not sent in this rollout step (the ping job still wakes the coordinator)', ready.res.wakes.every((w) => w.sent === false));

  /* An event for a check workflow on main, or from a fork, is none of our business. */
  const onMain = await go(notify.CASES.find((c) => c.id === 'ready'), { env: { WF_HEAD_BRANCH: 'main' } });
  t('checks on main: no push', onMain.res.pushes.length === 0);
  const stale = await go(notify.CASES.find((c) => c.id === 'ready'), { env: { WF_HEAD_SHA: 'f'.repeat(40) } });
  t('checks for an older commit than the pull request head: no push', stale.res.pushes.length === 0);
  const pend = notify.CASES.find((c) => c.id === 'ready');
  const pw = clone(pend.world);
  pw.checkRuns[Object.keys(pw.checkRuns)[0]].push({ name: 'qa', status: 'in_progress', conclusion: null, started_at: '2026-12-15T16:55:00Z' });
  t('checks still running: no push yet', (await go(pend, { world: pw })).res.pushes.length === 0);

  /* ---------------- 2. Dedupe ---------------- */
  const rc = notify.CASES.find((c) => c.id === 'ready');
  const w1 = clone(rc.world);
  const a1 = await go(rc, { world: w1 });
  const a2 = await go(rc, { world: w1 });
  t('dedupe: same commit and verdict twice sends once', a1.res.pushes.length === 1 && a2.res.pushes.length === 0);
  t('dedupe: the marker is written after the send', JSON.stringify(w1.comments).includes(notify.MARKER(rc.env.WF_HEAD_SHA, 'pass')));

  const fc = notify.CASES.find((c) => c.id === 'checks_failed');
  const w2 = clone(fc.world);
  const r1 = await go(fc, { world: w2 });
  w2.checkRuns[fc.env.WF_HEAD_SHA] = w2.checkRuns[fc.env.WF_HEAD_SHA].map((x) => Object.assign({}, x, { conclusion: 'success' }));
  const r2 = await go(fc, { world: w2 });
  const r3 = await go(fc, { world: w2 });
  t('dedupe: red then green on one commit (a re-run) sends both, then nothing', r1.res.pushes[0].row === 'checks_failed' && r2.res.pushes.length === 1 && r2.res.pushes[0].row === 'ready' && r3.res.pushes.length === 0);

  const w3 = clone(rc.world);
  const bad = await go(rc, { world: w3, cap: capture(false) });
  t('dedupe: a refused send exits 1 and writes no marker', bad.res.code === 1 && !JSON.stringify(w3.comments).includes('siteplumb-notify'));
  const retry = await go(rc, { world: w3 });
  t('dedupe: so the next try sends it', retry.res.pushes.length === 1 && retry.res.code === 0);

  const w4 = clone(rc.world);
  await go(rc, { world: w4 });
  const newSha = '9'.repeat(40);
  w4.prs[0].headRefOid = newSha;
  w4.checkRuns[newSha] = clone(w4.checkRuns[rc.env.WF_HEAD_SHA]);
  t('dedupe: a new commit is a new thing to report', (await go(rc, { world: w4, env: { WF_HEAD_SHA: newSha } })).res.pushes.length === 1);

  const am = notify.CASES.find((c) => c.id === 'auto_merged');
  const w5 = clone(am.world);
  const m1 = await go(am, { world: w5 });
  const m2 = await go(am, { world: w5 });
  t('dedupe: an auto-merge is reported once', m1.res.pushes.length === 1 && m2.res.pushes.length === 0);

  /* ---------------- 3. Quiet hours (America/Detroit, daylight saving safe) ---------------- */
  const quiet = [
    ['winter 21:59', '2026-01-16T02:59:00Z', false], ['winter 22:00', '2026-01-16T03:00:00Z', true],
    ['winter 05:59', '2026-01-15T10:59:00Z', true], ['winter 06:00', '2026-01-15T11:00:00Z', false],
    ['summer 21:59', '2026-07-16T01:59:00Z', false], ['summer 22:00', '2026-07-16T02:00:00Z', true],
    ['summer 05:59', '2026-07-15T09:59:00Z', true], ['summer 06:00', '2026-07-15T10:00:00Z', false],
    ['spring forward day 01:59 EST', '2026-03-08T06:59:00Z', true], ['spring forward day 03:00 EDT', '2026-03-08T07:00:00Z', true],
    ['spring forward day 05:59', '2026-03-08T09:59:00Z', true], ['spring forward day 06:00', '2026-03-08T10:00:00Z', false],
    ['spring forward day 21:59', '2026-03-09T01:59:00Z', false], ['spring forward day 22:00', '2026-03-09T02:00:00Z', true],
    ['fall back day 01:30 EDT', '2026-11-01T05:30:00Z', true], ['fall back day 01:30 EST', '2026-11-01T06:30:00Z', true],
    ['fall back day 05:59', '2026-11-01T10:59:00Z', true], ['fall back day 06:00', '2026-11-01T11:00:00Z', false],
    ['fall back day 21:59', '2026-11-02T02:59:00Z', false], ['fall back day 22:00', '2026-11-02T03:00:00Z', true],
  ];
  quiet.forEach(([label, iso, q]) => {
    t(`quiet hours: ${label} Detroit is ${q ? 'quiet' : 'day'}`, notify.isQuiet(at(iso)) === q, `hour ${notify.detroitHour(at(iso))}`);
    t(`quiet hours: ${label} a failure goes at priority ${q ? 2 : 4}`, notify.priorityFor(4, at(iso)) === (q ? 2 : 4));
  });
  t('quiet hours: low stays low by day', notify.priorityFor(2, DAY) === 2);
  const night = await go(fc, { now: at('2026-12-16T04:30:00Z') }); // 11:30 PM Detroit
  t('quiet hours: a failure at 11:30 PM is still sent (never held), at low priority', night.res.pushes.length === 1 && night.res.pushes[0].priority === 2);

  /* ---------------- 4. The topic never leaks ---------------- */
  function ntfyServer(status) {
    const hits = [];
    const srv = http.createServer((req, res) => {
      let data = '';
      req.on('data', (c) => { data += c; });
      req.on('end', () => { hits.push({ url: req.url, method: req.method, type: req.headers['content-type'], auth: req.headers.authorization, body: data }); res.statusCode = status; res.end(JSON.stringify({ error: 'echo ' + data })); });
    });
    return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, hits, url: `http://127.0.0.1:${srv.address().port}` })));
  }
  const ok = await ntfyServer(200);
  const sent = await go(rc, { env: { NTFY_URL: ok.url }, deps: { post: undefined } });
  const hit = ok.hits[0] || { body: '{}' };
  const sentBody = JSON.parse(hit.body);
  t('ntfy: one JSON POST to the server root, the topic only inside the body (never the URL)', ok.hits.length === 1 && hit.method === 'POST' && hit.url === '/' && /json/.test(hit.type) && sentBody.topic === TOPIC);
  t('ntfy: title, message, priority and click are set, no Authorization header', sentBody.title && sentBody.message && sentBody.priority === 3 && /^https:\/\//.test(sentBody.click) && !hit.auth);
  t('ntfy: the topic is in no log line', sent.res.code === 0 && !sent.logs.join('\n').includes(TOPIC));
  ok.srv.close();
  const refuse = await ntfyServer(500);
  const r500 = await go(rc, { env: { NTFY_URL: refuse.url }, deps: { post: undefined } });
  t('ntfy refused: exit 1, the error names the HTTP code and not the topic (even when the server echoes it)', r500.res.code === 1 && /HTTP 500/.test(r500.logs.join('\n')) && !r500.logs.join('\n').includes(TOPIC));
  refuse.srv.close();
  const gone = await go(rc, { env: { NTFY_URL: 'http://127.0.0.1:9' }, deps: { post: undefined } });
  t('ntfy unreachable: exit 1, no topic in the error text', gone.res.code === 1 && !gone.logs.join('\n').includes(TOPIC));
  const odd = await go(rc, { env: { NTFY_TOPIC: 'bad/topic ' + TOPIC }, deps: { post: undefined } });
  t('a malformed topic: nothing sent, exit 1, and the value is not printed', odd.res.code === 1 && !odd.logs.join('\n').includes(TOPIC));
  const noTopic = await go(rc, { env: { NTFY_TOPIC: '' }, deps: { post: undefined } });
  t('no topic set: nothing sent and exit 1 (a red job, so GitHub emails Peter)', noTopic.res.code === 1 && /NTFY_TOPIC/.test(noTopic.logs.join('\n')));
  const calls = [];
  const spyWorld = clone(rc.world);
  const spy = notify.fakeGh(spyWorld);
  await go(rc, { world: spyWorld, deps: { gh: (args, input) => { calls.push(args.join(' ') + ' ' + (input || '')); return spy(args, input); } } });
  t('the topic is in no gh argument list or gh input', calls.length > 0 && calls.every((c) => !c.includes(TOPIC)));

  /* ---------------- 5. The hourly sweep window ---------------- */
  const lc = notify.CASES.find((c) => c.id === 'late_run_end');
  const prevAt = (w) => Date.parse(w.workflowRuns['claude-notify.yml'].find((r) => r.event === 'schedule').created_at);
  const endedAt = Date.parse(lc.world.runs[lc.env.LATE_RUN_ID || Object.keys(lc.world.runs)[0]].updated_at || '1970-01-01');
  t('sweep fixture: a run ended inside the window and its notify run failed', endedAt > 0 && prevAt(lc.world) > 0);
  const before = clone(lc.world);
  before.workflowRuns['claude-notify.yml'].find((r) => r.event === 'schedule').created_at = new Date(endedAt + 6 * 60000).toISOString();
  t('sweep: a threshold crossed before the previous sweep started does not alert again', (await go(lc, { world: before })).res.pushes.length === 0);
  t('sweep: one crossed after the previous sweep started alerts, labelled late', (await go(lc)).res.pushes.some((p) => /^Late: /.test(p.title)));
  const skipped = clone(lc.world);
  skipped.workflowRuns['claude-notify.yml'].find((r) => r.event === 'schedule').created_at = new Date(lc.now - 2 * 3600000 - 60000).toISOString();
  t('sweep: after a skipped sweep the next one still catches it', (await go(lc, { world: skipped })).res.pushes.length === 1);
  const after = clone(lc.world);
  after.workflowRuns['claude-notify.yml'].unshift({ id: 999, event: 'schedule', status: 'completed', conclusion: 'success', created_at: new Date(lc.now).toISOString(), display_title: 'Claude notify schedule' });
  t('sweep: and the sweep after that does not repeat it', (await go(lc, { world: after, now: lc.now + 3600000 })).res.pushes.length === 0);
  const okNotify = clone(lc.world);
  okNotify.workflowRuns['claude-notify.yml'].forEach((r) => { if (r.event === 'workflow_run') r.conclusion = 'success'; });
  t('sweep: a run end whose notify run succeeded is not repeated', (await go(lc, { world: okNotify })).res.pushes.length === 0);
  const ns = notify.CASES.find((c) => c.id === 'not_started');
  const busy = clone(ns.world);
  busy.workflowRuns['claude-run.yml'].push({ id: 4242, name: 'Claude run', status: 'in_progress', conclusion: null, created_at: new Date(ns.now - 20 * 60000).toISOString(), run_started_at: new Date(ns.now - 20 * 60000).toISOString(), updated_at: new Date(ns.now).toISOString(), html_url: 'https://github.com/o/r/actions/runs/4242', run_attempt: 1, event: 'workflow_dispatch', display_title: 'Claude run' });
  t('sweep: a run waiting behind one in progress is normal, not "has not started"', (await go(ns, { world: busy })).res.pushes.every((p) => p.row !== 'not_started'));
  const hb = notify.CASES.find((c) => c.id === 'heartbeat');
  t('sweep: the all-quiet line goes only in the 6 AM Detroit hour', (await go(hb, { now: hb.now + 3600000 })).res.pushes.length === 0);

  /* ---------------- 6. The dry run Peter can try ---------------- */
  const script = path.join(__dirname, '..', 'claudeNotify.js');
  const dry = spawnSync(process.execPath, [script, '--table'], { encoding: 'utf8', env: Object.assign({}, process.env, { NTFY_TOPIC: TOPIC, GH_TOKEN: '', NTFY_URL: 'http://127.0.0.1:9' }) });
  const out = (dry.stdout || '') + (dry.stderr || '');
  t('dry run --table: exits 0 and sends nothing', dry.status === 0 && /nothing was sent/i.test(out), out.slice(-400));
  t('dry run --table: prints every row of the case table', notify.CASES.every((c) => out.includes(`[${c.id}]`)));
  t('dry run --table: prints the push and the wake for the rows that have them, including the idle queue',
    /push: p3 "Ready to approve: /.test(out) && /wake: ready /.test(out) && /push: p3 "Claude is idle"/.test(out) && /push: p4 "Run timed out: /.test(out) && /wake: timeout /.test(out));
  t('dry run --table: the topic is never printed', !out.includes(TOPIC));
  const dryEvent = await go(rc, { env: { DRY_RUN: '1' }, cap: capture(), deps: { post: async () => { throw new Error('must not send'); } } });
  t('DRY_RUN=1 on a real event: decides and prints, sends nothing, writes no marker', dryEvent.res.code === 0 && dryEvent.res.pushes.length === 1 && dryEvent.res.pushes[0].sent === false && !JSON.stringify(dryEvent.world.comments).includes('siteplumb-notify') && /would push/.test(dryEvent.logs.join('\n')));

  /* ---------------- 7. Names the script relies on, read from the files that own them ---------------- */
  /* A rename in one of these files would quietly break an alert (a timeout read as a failure, a late alert sent
   * twice, a harness draft read as a normal PR), so each one fails here instead. */
  const fs = require('fs');
  const root = path.join(__dirname, '..', '..');
  const runYml = fs.readFileSync(path.join(root, '.github', 'workflows', 'claude-run.yml'), 'utf8');
  const notifyYml = fs.readFileSync(path.join(root, '.github', 'workflows', 'claude-notify.yml'), 'utf8');
  t('contract: claude-run.yml has the job named claude (how a run end finds the Claude job)', /^  claude:\s*$/m.test(runYml));
  t('contract: claude-run.yml names the Claude step "Claude works..." (how a 75 minute step timeout is told from a failure)', /^\s+- name: Claude works/m.test(runYml));
  t(`contract: claude-run.yml limits match the script (${notify.LIMIT.stepMin} minute step, ${notify.LIMIT.jobMin} minute job)`,
    new RegExp(`STEP_LIMIT_MIN: '${notify.LIMIT.stepMin}'`).test(runYml) && new RegExp(`\\n    timeout-minutes: ${notify.LIMIT.jobMin}\\n`).test(runYml));
  t('contract: claude-run.yml names the run branch claude/<slug>-<run id> (how a run end finds its branch)', /echo "name=claude\/\$SLUG-\$RUN_ID"/.test(runYml));
  t('contract: the notify run name carries the workflow name and run id (how the sweep knows a run end was sent)',
    /^run-name: Claude notify \$\{\{ github\.event_name == 'workflow_run' && format\('\{0\} \{1\}', github\.event\.workflow_run\.name, github\.event\.workflow_run\.id\)/m.test(notifyYml));
  t('contract: the harness draft title ends "(opened by the harness)" (how a held draft is told from a normal PR)',
    /\(opened by the harness\)/.test(fs.readFileSync(path.join(root, 'scripts', 'claudeRunOpenPr.js'), 'utf8')));

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL test crashed: ' + (e && e.stack || e)); process.exit(1); });
