#!/usr/bin/env node
/* Tests for the coordinator wake rules of 12/28/2026 (issue #675, scripts/claudeNotify.js):
 *   - GitHub sends NO coordinator wake for routine good news: ready, pr_open, auto_merged, idle. The phone pushes are unchanged.
 *   - failed, conflict, timeout and no_pr still wake it, grouped: only the hourly check sends, at most one wake an hour.
 *   - nothing held for that wake is lost or repeated, and a refused wake is tried again.
 *   - the Monday test of the routine is unchanged, and the 6 AM line names every pull request that waits for Peter.
 *
 * The passes here share one made-up GitHub that keeps what the real one keeps between them: the notify runs, their notice
 * annotations (at most 10 per step, as GitHub does) and the pull request comments.
 *
 * No network, no real gh. Run: node scripts/harness-tests/claudeNotifyHourly.test.js
 */
'use strict';
const notify = require('../claudeNotify.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const MIN = 60000;
const NOON = Date.parse('2026-12-15T17:00:00Z');   // noon on a Tuesday in Detroit
const iso = (ms) => new Date(ms).toISOString();
const sha = (n) => (n.toString(16).padStart(4, '0') + 'ab').repeat(7).slice(0, 40);
const url = (n) => `https://github.com/o/r/pull/${n}`;
const clone = (x) => JSON.parse(JSON.stringify(x));
const QUIET = ['ready', 'pr_open', 'auto_merged', 'idle'];

/* ---------------- the made-up GitHub ---------------- */
function github() {
  const w = { runs: {}, jobs: {}, refs: [], prs: [], checkRuns: {}, comments: {}, annotations: {}, compare: {}, ledgers: [], workflowRuns: { 'claude-run.yml': [], 'claude-issue.yml': [], 'claude-notify.yml': [], 'claude-resume.yml': [] } };
  addNotifyRun(w, { id: 4000, event: 'schedule', at: NOON - 43 * MIN, title: 'Claude notify schedule', logs: [] });
  return w;
}
function addNotifyRun(w, { id, event, at, title, logs, code }) {
  const run = { id, name: 'Claude notify', event, status: 'completed', conclusion: code ? 'failure' : 'success', run_attempt: 1, display_title: title, created_at: iso(at) };
  w.workflowRuns['claude-notify.yml'].unshift(run);
  w.runs[id] = run;
  w.jobs[id] = [{ id: id * 10, name: 'notify', status: 'completed', conclusion: run.conclusion, steps: [] }];
  w.annotations[id * 10] = logs.map((l) => /^::notice title=([^:]+)::(.*)$/.exec(l)).filter(Boolean).slice(0, 10).map((m) => ({ title: m[1], message: m[2], annotation_level: 'notice', path: '.github' }));
}
let nextPass = 5000;
/* One notify pass, then what GitHub keeps of it. o.refuse: the coordinator webhook refuses a wake. */
async function pass(w, at, env, o) {
  const opt = o || {};
  const id = nextPass++;
  const hooks = []; const posts = []; const logs = [];
  const res = await notify.notify(Object.assign({ NTFY_TOPIC: 'test_topic_1', REPO: 'o/r', NOTIFY_RUN_ID: String(id), SITEPLUMB_WORK_READY_SECRET: 'x', PING_URL: 'https://example.invalid/h' }, env), {
    gh: notify.fakeGh(w), now: () => at, log: (m) => logs.push(String(m)),
    post: async (p) => { posts.push(p); return { ok: true, code: 200 }; },
    webhook: async (b) => { hooks.push(b); return opt.refuse && b.status !== 'alert' && b.source !== 'heartbeat' ? { ok: false, code: 502 } : { ok: true, code: 200 }; },
  });
  const title = env.EVENT_NAME === 'workflow_run' ? `Claude notify ${env.WF_NAME} ${env.WF_ID}` : `Claude notify ${env.EVENT_NAME}`;
  addNotifyRun(w, { id, event: env.EVENT_NAME, at, title, logs, code: res.code });
  return { res, hooks, posts, logs, wakes: hooks.filter((b) => b.status !== 'alert' && b.source !== 'heartbeat') };
}
const sweep = (w, at, o) => pass(w, at, { EVENT_NAME: 'schedule' }, o);
const runEnd = (w, at, id, o) => pass(w, at, { EVENT_NAME: 'workflow_run', WF_NAME: 'Claude run', WF_ID: String(id), WF_ATTEMPT: '1', WF_CONCLUSION: w.runs[id].conclusion, WF_HEAD_BRANCH: 'main', WF_HEAD_SHA: sha(1) }, o);
const checksEnd = (w, at, pr) => pass(w, at, { EVENT_NAME: 'workflow_run', WF_NAME: 'SitePlumb QA', WF_ID: '7001', WF_ATTEMPT: '1', WF_CONCLUSION: 'success', WF_HEAD_BRANCH: pr.headRefName, WF_HEAD_SHA: pr.headRefOid });

/* A finished Claude run. kind: 'failed', 'timeout', 'no_pr' or 'pr' (ended well with the pull request `pr`). */
function addRun(w, id, endedAt, kind, pr) {
  const ago = (m) => iso(endedAt - m * MIN);
  const conclusion = kind === 'failed' ? 'failure' : kind === 'timeout' ? 'timed_out' : 'success';
  const run = { id, name: 'Claude run', display_title: 'Claude run', status: 'completed', conclusion, run_attempt: 1, html_url: `https://github.com/o/r/actions/runs/${id}`, event: 'workflow_dispatch', created_at: ago(30), run_started_at: ago(29), updated_at: iso(endedAt) };
  w.workflowRuns['claude-run.yml'].unshift(run);
  w.runs[id] = run;
  w.jobs[id] = [{ name: 'claude', status: 'completed', conclusion, started_at: ago(29), completed_at: iso(endedAt), steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }, { name: 'Claude works on the run branch', status: 'completed', conclusion, started_at: ago(28), completed_at: ago(1) }] }];
  if (pr) w.refs.push(pr.headRefName);
}
const green = (at) => [{ name: 'qa', status: 'completed', conclusion: 'success', started_at: iso(at - 9 * MIN), completed_at: iso(at - MIN) }];
const red = (at) => [{ name: 'qa', status: 'completed', conclusion: 'failure', started_at: iso(at - 9 * MIN), completed_at: iso(at - MIN) }];
function addPr(w, n, checks, o) {
  const pr = Object.assign({ number: n, url: url(n), title: `Item ${n}`, isDraft: false, state: 'OPEN', headRefName: `claude/item-${n}`, headRefOid: sha(n), createdAt: iso(NOON - 40 * MIN), mergeable: 'MERGEABLE', labels: [] }, o || {});
  w.prs.push(pr);
  w.checkRuns[pr.headRefOid] = checks;
  w.comments[n] = w.comments[n] || [];
  return pr;
}
const statuses = (r) => r.wakes.map((b) => b.status || `fix:${b.checks}`).join();

(async () => {
  /* ---------------- 1. Routine good news wakes nobody; the phone is told as before ---------------- */
  { const w = github(); const pr = addPr(w, 12, green(NOON));
    const a = await checksEnd(w, NOON, pr);
    const b = await sweep(w, NOON + 17 * MIN);
    t('ready: the phone gets "Ready to approve", and the coordinator is never woken', a.posts.some((p) => /^Ready to approve: /.test(p.title)) && a.wakes.length === 0 && b.wakes.length === 0, statuses(a) + ' | ' + statuses(b));
    t('ready: the old ping marker is still left, so the box backstop sweep does not ping for it either', w.comments[12].some((c) => c.body.includes(`<!-- siteplumb-ping sha=${pr.headRefOid} -->`)), JSON.stringify(w.comments[12])); }
  { const w = github(); const pr = addPr(w, 13, green(NOON), { headRefName: 'claude/item-601' }); addRun(w, 601, NOON - 2 * MIN, 'pr', pr);
    const a = await runEnd(w, NOON, 601);
    const b = await sweep(w, NOON + 17 * MIN);
    t('pr_open: a run that ends with checks already green wakes nobody, at its end or in the hourly check', a.wakes.length === 0 && b.wakes.length === 0, statuses(a) + ' | ' + statuses(b)); }
  { const w = github();
    w.prs.push({ number: 14, url: url(14), title: 'Tidy the docs', state: 'MERGED', headRefName: 'claude/docs-77', mergedAt: iso(NOON - 3 * MIN), mergedBy: { login: 'app/github-actions' } });
    const a = await pass(w, NOON, { EVENT_NAME: 'workflow_run', WF_NAME: 'Claude auto-merge', WF_ID: '7100', WF_ATTEMPT: '1', WF_CONCLUSION: 'success', WF_HEAD_BRANCH: 'main', WF_HEAD_SHA: sha(1) });
    t('auto_merged: the phone gets "Merged", and the coordinator is not woken', a.posts.some((p) => /^Merged: /.test(p.title)) && a.hooks.length === 0, statuses(a)); }
  { const w = github(); addPr(w, 15, green(NOON - 120 * MIN), { isDraft: true, headRefName: 'claude/item-602' }); addRun(w, 602, NOON - 30 * MIN, 'pr', w.prs[0]);
    await runEnd(w, NOON - 29 * MIN, 602);
    const a = await sweep(w, NOON);
    t('idle: a green draft with nothing running for 30 minutes wakes nobody, and the "Claude is idle" phone push is unchanged', a.wakes.length === 0 && a.posts.some((p) => p.title === 'Claude is idle' && /#15 draft needs a look/.test(p.message)), statuses(a) + ' | ' + a.posts.map((p) => p.title).join()); }
  { const w = github(); const pr = addPr(w, 16, green(NOON), { headRefName: 'fix/label' });
    const a = await checksEnd(w, NOON, pr);
    const b = await sweep(w, NOON + 17 * MIN);
    t('fix/ pull request that turns green: the phone is told and the coordinator is not woken', a.posts.some((p) => /^Ready to approve: /.test(p.title)) && a.hooks.length === 0 && b.hooks.length === 0, JSON.stringify([a.hooks, b.hooks])); }
  for (const c of notify.CASES) {
    const got = [];
    const res = await notify.notify(Object.assign({ NTFY_TOPIC: 'test_topic_1', SITEPLUMB_WORK_READY_SECRET: 'x', PING_URL: 'https://example.invalid/h' }, c.env), { gh: notify.fakeGh(clone(c.world)), now: () => c.now, log: () => {}, post: async () => ({ ok: true, code: 200 }), webhook: async (b) => { got.push(b); return { ok: true, code: 200 }; } });
    const bad = got.filter((b) => QUIET.includes(b.status)).map((b) => b.status).concat((res.owed || []).filter((o) => QUIET.includes(o.status)).map((o) => 'owed ' + o.status));
    if (bad.length) t(`case table row ${c.id}: no wake with a routine status`, false, bad.join());
  }
  t('every case-table row was checked for a routine wake', notify.CASES.length > 40);

  /* ---------------- 2. What still wakes it: held for the hourly check, one wake, nothing lost or repeated ---------------- */
  { const w = github();
    addRun(w, 611, NOON - 8 * MIN, 'failed'); addRun(w, 612, NOON - 7 * MIN, 'timeout'); addRun(w, 613, NOON - 6 * MIN, 'no_pr');
    const pr = addPr(w, 21, red(NOON)); const draft = addPr(w, 22, red(NOON), { isDraft: true });
    const events = [await runEnd(w, NOON - 7 * MIN, 611), await runEnd(w, NOON - 6 * MIN, 612), await runEnd(w, NOON - 5 * MIN, 613), await checksEnd(w, NOON, pr), await checksEnd(w, NOON, draft)];
    t('failed, timeout, no_pr and failed checks: no event pass wakes the coordinator on its own', events.every((r) => r.wakes.length === 0), events.map(statuses).join('|'));
    t('and the phone pushes go at once, as before', events.map((r) => r.posts.map((p) => p.title.split(':')[0]).join()).join('|') === 'Run failed|Run timed out|Stopped, no PR|Checks failed|Checks failed', events.map((r) => r.posts.map((p) => p.title)).join('|'));
    const s = await sweep(w, NOON + 17 * MIN);
    const note = (s.wakes[0] || {}).note || '';
    t('the hourly check sends ONE wake for all of them, led by failed', s.wakes.length === 1 && s.wakes[0].status === 'failed', statuses(s));
    t('the one wake names every held event, a draft with failed checks included', ['611', '612', '613', 'item-21', 'item-22'].every((x) => note.includes(x)), note);
    t('and repeats no phone push', !s.posts.some((p) => /failed|timed out|no PR/i.test(p.title)), s.posts.map((p) => p.title).join());
    const s2 = await sweep(w, NOON + 77 * MIN);
    const s3 = await sweep(w, NOON + 137 * MIN);
    t('the next hourly checks send none of them again', s2.wakes.length === 0 && s3.wakes.length === 0, statuses(s2) + ' | ' + statuses(s3)); }

  { // At most one wake an hour: an extra check (a late one followed by an on-time one, or one run by hand) holds what it finds.
    const w = github();
    addRun(w, 621, NOON - 8 * MIN, 'failed'); await runEnd(w, NOON - 7 * MIN, 621);
    const a = await sweep(w, NOON);
    addRun(w, 622, NOON + 5 * MIN, 'no_pr'); await runEnd(w, NOON + 6 * MIN, 622);
    const b = await sweep(w, NOON + 30 * MIN);
    const c = await pass(w, NOON + 45 * MIN, { EVENT_NAME: 'workflow_dispatch', MODE: 'sweep' });
    const d = await sweep(w, NOON + 90 * MIN);
    t('a second check 30 minutes after a wake, and a manual one at 45, send no wake', a.wakes.length === 1 && b.wakes.length === 0 && c.wakes.length === 0, [a, b, c].map(statuses).join('|'));
    t('the event they held is delivered by the next grouped wake, once', d.wakes.length === 1 && d.wakes[0].status === 'no_pr' && /622/.test(d.wakes[0].item), JSON.stringify(d.wakes));
    t('and not again after that', (await sweep(w, NOON + 150 * MIN)).wakes.length === 0); }

  { // A wake a manual check sent counts too: the next scheduled check neither repeats it nor sends inside the hour.
    const w = github();
    addRun(w, 625, NOON - 8 * MIN, 'failed'); await runEnd(w, NOON - 7 * MIN, 625);
    const a = await pass(w, NOON, { EVENT_NAME: 'workflow_dispatch', MODE: 'sweep' });
    const b = await sweep(w, NOON + 17 * MIN);
    const c = await sweep(w, NOON + 77 * MIN);
    t('a manual check that sent the wake is not repeated by the scheduled ones', a.wakes.length === 1 && b.wakes.length === 0 && c.wakes.length === 0, [a, b, c].map(statuses).join('|')); }

  { // A refused wake is tried again, hours later, for a run end, failed checks and a conflict.
    const w = github();
    addRun(w, 631, NOON - 8 * MIN, 'no_pr'); await runEnd(w, NOON - 7 * MIN, 631);
    const pr = addPr(w, 23, red(NOON)); await checksEnd(w, NOON, pr);
    addPr(w, 24, green(NOON - 300 * MIN), { mergeable: 'CONFLICTING' });
    const a = await sweep(w, NOON + 17 * MIN, { refuse: true });
    const b = await sweep(w, NOON + 77 * MIN, { refuse: true });
    const c = await sweep(w, NOON + 137 * MIN);
    const d = await sweep(w, NOON + 197 * MIN);
    t('a refused grouped wake: one try per check, the phone is told and the step is red', a.wakes.length === 1 && b.wakes.length === 1 && a.res.code === 1 && a.posts.some((p) => /^Coordinator wake failed/.test(p.title)), statuses(a) + ' | ' + a.posts.map((p) => p.title).join());
    t('it is tried again until accepted, with every event still in it', c.wakes.length === 1 && ['631', 'item-23', 'item-24'].every((x) => (c.wakes[0].note || '').includes(x)), JSON.stringify(c.wakes));
    t('the pull request pushes are not repeated by the retries', ![b, c].some((r) => r.posts.some((p) => /^(Late: )?(Checks failed|Conflict with main)/.test(p.title))), [b, c].map((r) => r.posts.map((p) => p.title).join()).join('|'));
    t('once accepted it is not sent again', d.wakes.length === 0, statuses(d)); }

  { // The run-end notify run never worked: the hourly check sends the push late, holds the wake inside the hour, and still delivers it.
    const w = github();
    addRun(w, 640, NOON - 8 * MIN, 'failed'); await runEnd(w, NOON - 7 * MIN, 640);
    await sweep(w, NOON);
    addRun(w, 641, NOON + 3 * MIN, 'failed');
    const a = await sweep(w, NOON + 30 * MIN);
    const b = await sweep(w, NOON + 90 * MIN);
    t('a missed run end found inside the hour: the late phone push goes, its wake is held', a.posts.some((p) => /^Late: Run failed/.test(p.title)) && a.wakes.length === 0, a.posts.map((p) => p.title).join() + ' | ' + statuses(a));
    t('and the next grouped wake delivers it without a second push', b.wakes.length === 1 && b.wakes[0].status === 'failed' && /641/.test(b.wakes[0].item) && !b.posts.some((p) => /Run failed/.test(p.title)), JSON.stringify(b.wakes) + b.posts.map((p) => p.title).join()); }

  { // Many at once: GitHub keeps only 10 notices per step, and the check's own record must survive that.
    const w = github();
    for (let i = 0; i < 14; i++) addRun(w, 650 + i, NOON - 20 * MIN + i * MIN, 'failed');   // none delivered by a run-end pass
    const a = await sweep(w, NOON);
    const b = await sweep(w, NOON + 60 * MIN);
    t('14 missed run ends: one wake, and the next hour repeats none of them', a.wakes.length === 1 && /14/.test(a.wakes[0].note || '') && b.wakes.length === 0, statuses(a) + ' | ' + statuses(b)); }

  { // While a long run is open no wake goes; what was already owed is delivered after it, not lost.
    const L = require('../lib/longRunLedger.js');
    const state = { v: 1, id: 300, title: 'Long run', kind: 'overnight', status: 'open', createdAt: NOON, windowEnd: NOON + 600 * MIN, quietStartHour: 22, weeklyMinutes: 1000, lastActivityAt: NOON, limit: null, overlaps: [], items: [] };
    const w = github();
    addRun(w, 660, NOON - 8 * MIN, 'failed'); await runEnd(w, NOON - 7 * MIN, 660);
    w.ledgers = [{ number: 300, state: 'OPEN', body: L.render(state), createdAt: iso(NOON), updatedAt: iso(NOON) }];
    w.comments[300] = [{ body: '<!-- siteplumb-notify long-run started -->' }];
    const a = await sweep(w, NOON + 17 * MIN);
    w.ledgers = [];
    const b = await sweep(w, NOON + 137 * MIN);
    t('a run that failed just before a long run opened: held while it is open, delivered after', a.wakes.length === 0 && b.wakes.length === 1 && /660/.test(b.wakes[0].item), statuses(a) + ' | ' + JSON.stringify(b.wakes)); }

  { // Both phone channels down when the checks failed, and the hourly check comes hours late: the push and the wake both still go.
    const w = github(); const pr = addPr(w, 27, red(NOON));
    const logs = [];
    await notify.notify({ NTFY_TOPIC: 'test_topic_1', REPO: 'o/r', EVENT_NAME: 'workflow_run', WF_NAME: 'SitePlumb QA', WF_ID: '7001', WF_HEAD_BRANCH: pr.headRefName, WF_HEAD_SHA: pr.headRefOid, SITEPLUMB_WORK_READY_SECRET: 'x', PING_URL: 'https://example.invalid/h' }, { gh: notify.fakeGh(w), now: () => NOON, log: (m) => logs.push(m), post: async () => ({ ok: false, code: 500 }), webhook: async () => ({ ok: false, code: 502 }) });
    const a = await sweep(w, NOON + 200 * MIN);
    t('failed checks whose push was refused are not lost: a late hourly check sends the push and the wake', a.wakes.length === 1 && a.wakes[0].status === 'failed' && a.posts.some((p) => /Checks failed/.test(p.title)), statuses(a) + ' | ' + a.posts.map((p) => p.title).join()); }

  { // One run cannot be read for a while: the others are delivered once, not again every hour, and it follows when it can be read.
    const w = github();
    addRun(w, 680, NOON - 9 * MIN, 'failed'); await runEnd(w, NOON - 8 * MIN, 680);
    addRun(w, 681, NOON - 7 * MIN, 'no_pr'); await runEnd(w, NOON - 6 * MIN, 681);
    const hidden = w.runs[681]; delete w.runs[681];
    const a = await sweep(w, NOON);
    const b = await sweep(w, NOON + 60 * MIN);
    const c = await sweep(w, NOON + 120 * MIN);
    w.runs[681] = hidden;
    const d = await sweep(w, NOON + 180 * MIN);
    t('the readable run is woken for once, however long the other stays unreadable', a.wakes.length === 1 && /680/.test(a.wakes[0].item) && b.wakes.length === 0 && c.wakes.length === 0, JSON.stringify([a, b, c].map((r) => r.wakes.map((x) => x.item))));
    t('and the unreadable one is delivered once it can be read', d.wakes.length === 1 && /681/.test(d.wakes[0].item), JSON.stringify(d.wakes.map((x) => x.item))); }

  { // GitHub does not answer for the annotations once: the owed wake is kept for the next check, not read as "nothing owed".
    const w = github(); addRun(w, 690, NOON - 8 * MIN, 'failed'); await runEnd(w, NOON - 7 * MIN, 690);
    const kept = w.annotations; const wrote = {}; w.annotations = new Proxy(wrote, { get: () => { throw new Error('502'); } });
    const a = await sweep(w, NOON);
    w.annotations = Object.assign(kept, wrote);   // what that check itself wrote is kept
    const b = await sweep(w, NOON + 60 * MIN);
    t('annotations unreadable for one check: the wake comes with the next one', a.wakes.length === 0 && b.wakes.length === 1 && /690/.test(b.wakes[0].item), JSON.stringify([a.wakes.map((x) => x.item), b.wakes.map((x) => x.item)])); }

  { // A held event that no longer needs anyone is dropped: the repo is the truth.
    const w = github(); const pr = addPr(w, 25, red(NOON)); await checksEnd(w, NOON, pr);
    w.checkRuns[pr.headRefOid] = green(NOON + 10 * MIN);
    const a = await sweep(w, NOON + 17 * MIN);
    t('failed checks that were re-run green before the hourly check wake nobody', a.wakes.length === 0, statuses(a)); }

  { // A draft labeled hold waits for a person, not the coordinator (as before).
    const w = github(); const pr = addPr(w, 26, red(NOON), { isDraft: true, labels: [{ name: 'hold' }] });
    await checksEnd(w, NOON, pr);
    t('a draft labeled hold with failed checks wakes nobody', (await sweep(w, NOON + 17 * MIN)).wakes.length === 0); }

  /* ---------------- 3. The Monday test of the routine is unchanged ---------------- */
  const MONDAY = Date.parse('2026-12-14T11:17:00Z');   // 6:17 AM in Detroit
  const TUESDAY = MONDAY + 24 * 60 * MIN;
  const morning = (w, at) => { w.workflowRuns['claude-notify.yml'][0].created_at = iso(at - 60 * MIN); return w; };
  { const w = morning(github(), MONDAY); const r = await sweep(w, MONDAY);
    const want = { source: 'heartbeat', item: 'claude-notify', status: 'test', pr_url: null, checks: 'none', files: [], run_url: 'https://github.com/o/r/actions/workflows/claude-notify.yml', note: 'Weekly test of the work-ready routine. Stay silent unless this webhook failed.' };
    t('Monday 6 AM: exactly the same heartbeat body as before', r.hooks.length === 1 && JSON.stringify(r.hooks[0]) === JSON.stringify(want), JSON.stringify(r.hooks)); }
  { const w = morning(github(), MONDAY); addRun(w, 670, MONDAY - 8 * MIN, 'failed');
    const r = await sweep(w, MONDAY);
    t('the heartbeat still goes beside a grouped wake (it is a test of the routine, not a wake about work)', r.wakes.length === 1 && r.hooks.filter((h) => h.source === 'heartbeat').length === 1, JSON.stringify(r.hooks.map((h) => h.status))); }

  /* ---------------- 4. The 6 AM line names everything that waits for Peter ---------------- */
  const line = (r) => (r.posts.find((p) => p.title === 'Claude notify is on') || {}).message || '';
  { const w = morning(github(), TUESDAY);
    addPr(w, 31, green(TUESDAY - 90 * MIN));
    addPr(w, 32, green(TUESDAY - 90 * MIN), { isDraft: true });
    addPr(w, 33, red(TUESDAY - 90 * MIN), { isDraft: true, labels: [{ name: 'hold' }] });
    addPr(w, 34, green(TUESDAY - 90 * MIN), { headRefName: 'fix/quiet-branch', isDraft: true });
    addPr(w, 35, red(TUESDAY - 90 * MIN));
    addPr(w, 36, [{ name: 'qa', status: 'in_progress', conclusion: null, started_at: iso(TUESDAY - 10 * MIN) }]);
    const m = line(await sweep(w, TUESDAY));
    t('the 6 AM line lists a ready pull request and a green draft', /#31 ready for your OK: Item 31/.test(m) && /#32 green draft: Item 32/.test(m), m);
    t('a held one and a green fix/ draft too, without naming a branch', /#33 held for your review/.test(m) && /#34 green draft: Item 34/.test(m) && !/quiet-branch|claude\//.test(m), m);
    t('failed or running checks that are not held are not waiting on Peter', !/#35|#36/.test(m), m);
    t('it keeps the daily test words', /Daily test: the hourly check ran/.test(m) && /the hourly check is down/.test(m), m); }
  { const w = morning(github(), TUESDAY);
    addPr(w, 37, green(TUESDAY - 90 * MIN));
    const read = w.checkRuns; w.checkRuns = new Proxy(read, { get: () => { throw new Error('502'); } });
    const m = line(await sweep(w, TUESDAY));
    t('checks that cannot be read: the pull request is still named, not left out', /#37 checks could not be read/.test(m), m); }
  { const w = morning(github(), TUESDAY);
    for (let n = 100; n < 160; n++) addPr(w, n, green(TUESDAY - 90 * MIN), { isDraft: true, title: 'A long plain title that goes on for a while, item ' + n });
    const m = line(await sweep(w, TUESDAY));
    let all = true;
    for (let n = 100; n < 160; n++) if (!new RegExp('#' + n + '(?!\\d)').test(m)) all = false;
    t('60 waiting pull requests: every number is still named, inside the ntfy message size', all && Buffer.byteLength(m) < 4000, Buffer.byteLength(m) + ' bytes'); }
  { const w = morning(github(), TUESDAY);
    t('nothing waiting: it says so', /No pull request waits on you/.test(line(await sweep(w, TUESDAY)))); }

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL test crashed: ' + (e && e.stack || e)); process.exit(1); });
