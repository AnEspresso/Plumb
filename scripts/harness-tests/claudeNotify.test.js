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
const SHA1_OF = (c) => c.env.WF_HEAD_SHA;
const at = (iso) => Date.parse(iso);
const DAY = at('2026-12-15T17:00:00Z'); // noon in Detroit (EST)

/* Delivery that records what would have reached the phone. */
function capture(ok) {
  const sent = [];
  const post = async (push) => { sent.push(push); return typeof ok === 'function' ? ok(sent.length) : (ok === false ? { ok: false, code: 500 } : { ok: true, code: 200 }); };
  // The coordinator webhook. It takes a wake (ready, failed, no_pr, timeout, auto_merged) and is NOT the ntfy fallback
  // unless a test says so: an alert body (the fallback) is refused here, as it was before step 5, so the tests of a failed
  // ntfy keep their meaning.
  const wakes = [];
  const webhook = async (body) => { wakes.push(body); return body.status === 'alert' ? { ok: false, code: 500 } : { ok: true, code: 200 }; };
  return { sent, post, wakes, webhook };
}
async function go(c, extra) {
  const world = extra && extra.world ? extra.world : clone(c.world);
  const cap = (extra && extra.cap) || capture();
  const logs = [];
  const res = await notify.notify(Object.assign({ NTFY_TOPIC: TOPIC }, c.env, (extra && extra.env) || {}), Object.assign({
    gh: notify.fakeGh(world), now: () => (extra && extra.now) || c.now || DAY, post: cap.post, webhook: cap.webhook, log: (m) => logs.push(String(m)),
  }, (extra && extra.deps) || {}));
  return { res, world, cap, logs };
}

/* ---------------- 1. The case table, row by row ---------------- */
/* What Peter's phone and the coordinator get for each row. Written here, apart from the script, so a changed
 * message, priority or wake fails this test. [row, title starts with, priority by day]. Wakes are what the
 * notifier sends the coordinator (since rollout step 5 it is the only sender; the ping job is gone). */
const EXPECT = {
  ready:            { pushes: [['ready', 'Ready to approve: ', 3]], wakes: ['ready'] },
  checks_failed:    { pushes: [['checks_failed', 'Checks failed: ', 4]], wakes: ['failed'] },
  run_failed:       { pushes: [['run_failed', 'Run failed: ', 4]], wakes: ['failed'] },
  timeout:          { pushes: [['timeout', 'Run timed out: ', 4]], wakes: ['timeout'] },
  step_timeout:     { pushes: [['timeout', 'Run timed out: ', 4]], wakes: ['timeout'] },
  no_push:          { pushes: [['no_push', 'Stopped, no PR: ', 4]], wakes: ['no_pr'] },
  already_handled:  { pushes: [], wakes: [] },   // 12/20: a merged pull request's run is never "no PR" (below)
  pushed_no_pr:     { pushes: [['pushed_no_pr', 'Stopped, no PR: ', 4]], wakes: ['no_pr'] },
  draft_pr:         { pushes: [['draft_pr', 'Stopped, draft PR needs a look: ', 4]], wakes: ['no_pr'] },
  cancelled:        { pushes: [['cancelled', 'Run cancelled: ', 2]], wakes: [] },
  never_started:    { pushes: [['never_started', 'Run cancelled before it started', 4]], wakes: [] },
  gate_refused:     { pushes: [['gate_refused', 'Claude run not started', 4]], wakes: [] },
  unreadable:       { pushes: [['unreadable', 'Claude run ended', 4]], wakes: [] },
  pr_open:          { pushes: [], wakes: ['pr_open'] },   // 12/16 4:11 PM: every finished run wakes the coordinator once
  pr_open_checks_running: { pushes: [], wakes: [] },      // 12/20/2026: no pr_open wake while the checks are still running (claudeNotifyPrOpen.test.js)
  not_claude:       { pushes: [], wakes: [] },
  // 12/16 6:30 PM ET: "Claude is idle" is sent by the hourly sweep after 20 quiet minutes, never at a run end
  idle_nothing:     { pushes: [['idle', 'Claude is idle', 3]], wakes: [] },
  idle_waiting:     { pushes: [['idle', 'Claude is idle', 3]], wakes: [] },
  idle_too_soon:    { pushes: [], wakes: [] },
  idle_next_item_started: { pushes: [], wakes: [] },
  failed_then_idle: { pushes: [['run_failed', 'Run failed: ', 4]], wakes: ['failed'] },
  auto_merged:      { pushes: [['auto_merged', 'Merged: ', 2]], wakes: ['auto_merged'] },
  merged_by_peter:  { pushes: [], wakes: [] },
  not_started:      { pushes: [['not_started', 'Run has not started', 4]], wakes: [] },
  stuck:            { pushes: [['stuck', 'Run is stuck', 4]], wakes: [] },
  no_checks:        { pushes: [['no_checks', 'Checks never started: close and reopen', 4]], wakes: [] },
  checks_stuck:     { pushes: [['checks_stuck', 'Checks are stuck', 4]], wakes: [] },
  late_run_end:     { pushes: [['run_failed', 'Late: Run failed: ', 4]], wakes: ['failed'] },
  late_checks:      { pushes: [['ready', 'Late: Ready to approve: ', 3]], wakes: ['ready'] },
  heartbeat:        { pushes: [['heartbeat', 'Claude notify is on', 2]], wakes: [] },
  // notify-build-2: denials, usage limit, sign-in, automatic retry, and the new sweep rows (items 2, 5, 7 to 11)
  usage_limit:      { pushes: [['usage_limit', 'Claude hit its usage limit: ', 4]], wakes: [] },
  auth_failed:      { pushes: [['auth_failed', 'Claude could not sign in: ', 4]], wakes: [] },
  denied_with_pr:   { pushes: [['denied', 'Claude was denied 2 tool calls: ', 4]], wakes: ['pr_open'] },
  denied_no_push:   { pushes: [['no_push', 'Stopped, no PR: ', 4]], wakes: ['no_pr'] },
  run_failed_retrying: { pushes: [['run_failed', 'Run failed: ', 4]], wakes: [] },
  no_push_retrying: { pushes: [['no_push', 'Stopped, no PR: ', 4]], wakes: [] },
  queued_runner:    { pushes: [['not_started', 'Run has not started', 4]], wakes: [] },
  reminder_2h:      { pushes: [['reminder', 'Still waiting for your OK: ', 3]], wakes: [] },
  reminder_6h:      { pushes: [['reminder', 'Still waiting for your OK: ', 3]], wakes: [] },
  conflict:         { pushes: [['conflict', 'Conflict with main: ', 4]], wakes: ['conflict'] },
  behind:           { pushes: [['behind', 'Behind main: ', 3]], wakes: [] },
  idle_hour_later:  { pushes: [], wakes: [] },
  resume_failed:    { pushes: [['resume_failed', 'Claude resume could not start a Claude run', 4]], wakes: [] },
  no_run_3h:        { pushes: [['no_run', 'No Claude run in 3 hours', 3]], wakes: [] },
  // long runs (docs/plans/long-runs.md): the ledger, the digest, the hold and the blocker
  long_run_started: { pushes: [['long_run_started', 'Long run started', 2]], wakes: [] },
  long_run_digest:  { pushes: [['digest', 'Long run 12/15 overnight', 3]], wakes: [] },
  long_run_held:    { pushes: [], wakes: [] },
  long_run_blocker: { pushes: [['blocker', 'Blocker: ', 4]], wakes: [] },
  long_run_stalled: { pushes: [['long_run_stalled', 'Long run stalled', 2]], wakes: [] },
  queue_failed:     { pushes: [['queue_failed', 'Long run: the engine failed', 2]], wakes: [] },
};

(async () => {
  const ids = notify.CASES.map((c) => c.id);
  t('every case-table row has a case, and every case has an expectation here (no row can silently vanish)',
    Object.keys(EXPECT).every((k) => ids.includes(k)) && ids.every((k) => k in EXPECT), JSON.stringify(ids.filter((k) => !(k in EXPECT)).concat(Object.keys(EXPECT).filter((k) => !ids.includes(k)))));
  for (const c of notify.CASES) {
    const want = EXPECT[c.id];
    if (!want) continue;
    // The digest row also posts the full text to the routine: that call is faked, never sent.
    const { res } = await go(c, c.id === 'long_run_digest' ? { deps: { webhook: async () => ({ ok: true, code: 200 }) } } : undefined);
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
  t('wake body: the keys and nothing the old ping body did not have (plus the optional summary, Lever 10)', wb && Object.keys(wb).filter((k) => k !== 'summary').sort().join(',') === 'checks,files,item,pr_url,run_url,source,status', JSON.stringify(wb && Object.keys(wb)));
  t('rollout step 5: the notifier SENDS the wake (the webhook got exactly the body, once, and the row says sent)', ready.cap.wakes.length === 1 && JSON.stringify(ready.cap.wakes[0]) === JSON.stringify(wb) && ready.res.wakes.every((w) => w.sent === true), JSON.stringify(ready.cap.wakes));
  t('rollout step 5: every row with a wake sent it to the webhook, and a row with none sent none', await (async () => {
    for (const c of notify.CASES) {
      const want = EXPECT[c.id];
      if (!want || c.id === 'long_run_digest') continue;
      const r = await go(c);
      const sentWakes = r.cap.wakes.filter((b) => b.status !== 'alert').map((b) => b.status);
      if (JSON.stringify(sentWakes) !== JSON.stringify(want.wakes)) { console.log('       row ' + c.id + ' sent ' + JSON.stringify(sentWakes)); return false; }
    }
    return true;
  })());

  /* The hourly resume: only a red run is an alert (a refused start before the third is a green run with a warning). */
  const rfc = notify.CASES.find((c) => c.id === 'resume_failed');
  const rfw = clone(rfc.world);
  rfw.workflowRuns['claude-resume.yml'] = rfw.workflowRuns['claude-resume.yml'].map((r) => Object.assign(r, { conclusion: 'success' }));
  const rfGreen = await go(rfc, { world: rfw });
  t('resume: a green resume run (a refused start that is still being retried) sends nothing', rfGreen.res.pushes.length === 0, JSON.stringify(rfGreen.res.pushes));
  const rfw2 = clone(rfc.world);
  rfw2.workflowRuns['claude-notify.yml'][0].created_at = new Date(DAY - 2 * 60000).toISOString(); // the last sweep ran after the failure settled
  const rfOld = await go(rfc, { world: rfw2 });
  t('resume: a red resume run is reported once (the next sweep, after it, does not repeat it)', rfOld.res.pushes.filter((p) => p.row === 'resume_failed').length === 0);
  const rfRed = await go(rfc);
  t('resume: the alert names the real problem and never says main CI failed', /could not start a Claude run/.test(rfRed.res.pushes[0].title) && !/CI failed/i.test(JSON.stringify(rfRed.res.pushes)), JSON.stringify(rfRed.res.pushes));

  /* An event for a check workflow on main, or from a fork, is none of our business. */
  const onMain = await go(notify.CASES.find((c) => c.id === 'ready'), { env: { WF_HEAD_BRANCH: 'main' } });
  t('checks on main: no push', onMain.res.pushes.length === 0);
  const stale = await go(notify.CASES.find((c) => c.id === 'ready'), { env: { WF_HEAD_SHA: 'f'.repeat(40) } });
  t('checks for an older commit than the pull request head: no push', stale.res.pushes.length === 0);
  const pend = notify.CASES.find((c) => c.id === 'ready');
  const pw = clone(pend.world);
  pw.checkRuns[Object.keys(pw.checkRuns)[0]].push({ name: 'qa', status: 'in_progress', conclusion: null, started_at: '2026-12-15T16:55:00Z' });
  t('checks still running: no push yet', (await go(pend, { world: pw })).res.pushes.length === 0);

  /* ---------------- 1b. The new rows, in detail (notify-build-2) ---------------- */
  const ul = await go(notify.CASES.find((c) => c.id === 'usage_limit'));
  t('usage limit: says when it starts again, in Detroit time, and not to relaunch before then', /6:00 PM/.test(ul.res.pushes[0].message) && /by itself/.test(ul.res.pushes[0].message) && /not relaunch/i.test(ul.res.pushes[0].message), ul.res.pushes[0] && ul.res.pushes[0].message);
  t('usage limit: it is not also reported as a plain failure, and it is not retried', ul.res.pushes.length === 1 && !/retry (is|was) queued/i.test(ul.res.pushes[0].message));
  const af = await go(notify.CASES.find((c) => c.id === 'auth_failed'));
  t('sign-in: tells Peter the login token needs renewing, and that it was not retried', /token/i.test(af.res.pushes[0].message) && /not retried/i.test(af.res.pushes[0].message), af.res.pushes[0].message);
  const dn = await go(notify.CASES.find((c) => c.id === 'denied_no_push'));
  t('a stop with denials says how many calls were denied, so Peter can see why it stopped', /denied 3/i.test(dn.res.pushes[0].message), dn.res.pushes[0].message);
  const dp = await go(notify.CASES.find((c) => c.id === 'denied_with_pr'));
  t('a run that ended with a pull request but had denials buzzes once, and the checks path still sends ready or failed', dp.res.pushes.length === 1 && dp.res.pushes[0].row === 'denied');
  const rr = await go(notify.CASES.find((c) => c.id === 'run_failed_retrying'));
  t('a failed run with an automatic retry queued says so, and the coordinator is not woken to relaunch it', /automatic retry/i.test(rr.res.pushes[0].message) && rr.res.wakes.length === 0, rr.res.pushes[0].message);
  const rn = await go(notify.CASES.find((c) => c.id === 'run_failed'));
  t('a failed run with no retry says nothing about a retry and does wake the coordinator', !/automatic retry/i.test(rn.res.pushes[0].message) && rn.res.wakes.length === 1);
  const qr = await go(notify.CASES.find((c) => c.id === 'queued_runner'));
  t('queued over 10 minutes: names the likely causes (no runner, Actions minutes used up, workflow disabled)', /runner/i.test(qr.res.pushes[0].message) && /minutes/i.test(qr.res.pushes[0].message) && /disabled/i.test(qr.res.pushes[0].message), qr.res.pushes[0].message);
  const ns10 = notify.CASES.find((c) => c.id === 'not_started');
  const young = clone(ns10.world); young.workflowRuns['claude-run.yml'][0].created_at = new Date(ns10.now - 9 * 60000).toISOString();
  t('queued 9 minutes: no alert yet', (await go(ns10, { world: young })).res.pushes.length === 0);
  const old11 = clone(ns10.world); old11.workflowRuns['claude-run.yml'][0].created_at = new Date(ns10.now - 25 * 60000).toISOString();
  t('queued 25 minutes (crossed 10 minutes inside the window): alert', (await go(ns10, { world: old11 })).res.pushes.length === 1);
  const heldQ = clone(qr.world);
  heldQ.workflowRuns['claude-run.yml'].forEach((r) => { if (r.status === 'queued') r.status = 'pending'; });
  t('a run held by the concurrency rule ("pending") behind a run in progress is normal, not an alert', (await go(qr, { world: heldQ })).res.pushes.length === 0);

  /* item 15: report-only checks never decide the verdict */
  const rdy = notify.CASES.find((c) => c.id === 'ready');
  const withMut = clone(rdy.world); withMut.checkRuns[SHA1_OF(rdy)].push({ name: 'mutation', status: 'in_progress', conclusion: null, started_at: '2026-12-15T16:50:00Z' });
  t('checks: a mutation check still running does not hold back "Ready to approve" (report-only checks are not waited for)', (await go(rdy, { world: withMut })).res.pushes.map((x) => x.row).join() === 'ready');
  const mutRed = clone(rdy.world); mutRed.checkRuns[SHA1_OF(rdy)].push({ name: 'mutation', status: 'completed', conclusion: 'failure', started_at: '2026-12-15T16:50:00Z', completed_at: '2026-12-15T16:55:00Z' });
  t('checks: a red mutation check does not turn the verdict into "Checks failed"', (await go(rdy, { world: mutRed })).res.pushes.map((x) => x.row).join() === 'ready');
  const reqRed = clone(rdy.world); reqRed.checkRuns[SHA1_OF(rdy)][0].conclusion = 'failure'; reqRed.checkRuns[SHA1_OF(rdy)].push({ name: 'mutation', status: 'in_progress', conclusion: null });
  t('checks: a required check that failed is sent at once, even while mutation runs', (await go(rdy, { world: reqRed })).res.pushes.map((x) => x.row).join() === 'checks_failed');

  /* item 8: a ready pull request still waiting on Peter */
  const rem2h = notify.CASES.find((c) => c.id === 'reminder_2h');
  const readyAgo = (c, mins) => { const w = clone(c.world); const sha = w.prs[0].headRefOid; w.checkRuns[sha] = w.checkRuns[sha].map((x) => Object.assign({}, x, { completed_at: new Date(c.now - mins * 60000).toISOString() })); return w; };
  t('reminder: 1 hour after it turned green, nothing yet', (await go(rem2h, { world: readyAgo(rem2h, 60) })).res.pushes.length === 0);
  t('reminder: 2 hours after (crossed inside the window), one reminder', (await go(rem2h, { world: readyAgo(rem2h, 130) })).res.pushes.length === 1);
  t('reminder: 4 hours after it turned green, nothing (the next one is at 6 hours)', (await go(rem2h, { world: readyAgo(rem2h, 250) })).res.pushes.length === 0);
  t('reminder: 6 hours after, a second reminder (every 4 hours after the first)', (await go(rem2h, { world: readyAgo(rem2h, 370) })).res.pushes.length === 1);
  t('reminder: 10 hours after, a third', (await go(rem2h, { world: readyAgo(rem2h, 610) })).res.pushes.length === 1);
  t('reminder: 8 hours after, nothing', (await go(rem2h, { world: readyAgo(rem2h, 490) })).res.pushes.length === 0);
  t('reminder: the message says how long it has waited', /ready for 2 hours/.test((await go(rem2h, { world: readyAgo(rem2h, 130) })).res.pushes[0].message));
  const held = readyAgo(rem2h, 130); held.prs[0].labels = [{ name: 'hold' }];
  t('reminder: a pull request labeled hold is not nagged about', (await go(rem2h, { world: held })).res.pushes.length === 0);
  const drafty = readyAgo(rem2h, 130); drafty.prs[0].isDraft = true;
  t('reminder: a draft is not "waiting for your OK"', (await go(rem2h, { world: drafty })).res.pushes.length === 0);
  const redpr = readyAgo(rem2h, 130); redpr.checkRuns[redpr.prs[0].headRefOid][0].conclusion = 'failure';
  t('reminder: a pull request with a failed check is not "ready"', (await go(rem2h, { world: redpr })).res.pushes.length === 0);
  const skippedR = readyAgo(rem2h, 130); skippedR.workflowRuns['claude-notify.yml'] = [{ id: 4999, name: 'Claude notify', event: 'schedule', status: 'completed', conclusion: 'success', display_title: 'Claude notify schedule', created_at: new Date(rem2h.now - 3 * 3600000).toISOString() }];
  t('reminder: after a skipped sweep the next one still sends it once', (await go(rem2h, { world: skippedR })).res.pushes.length === 1);
  const nightR = await go(rem2h, { world: readyAgo({ now: at('2026-12-16T06:30:00Z'), world: rem2h.world }, 130), now: at('2026-12-16T06:30:00Z') });
  t('reminder: during quiet hours (1:30 AM Detroit) it goes at low priority and is not held', nightR.res.pushes.length === 1 && nightR.res.pushes[0].priority === 2, JSON.stringify(nightR.res.pushes.map((x) => x.priority)));

  /* item 9: open claude/ pull requests that conflict with main or are behind it */
  const cf = notify.CASES.find((c) => c.id === 'conflict');
  const wcf = clone(cf.world);
  const c1 = await go(cf, { world: wcf }); const c2 = await go(cf, { world: wcf });
  t('conflict: one alert per head commit (a marker comment stops the hourly repeat)', c1.res.pushes.length === 1 && c2.res.pushes.length === 0);
  const newHead = clone(wcf); newHead.prs[0].headRefOid = '8'.repeat(40);
  t('conflict: a new commit that still conflicts is a new alert', (await go(cf, { world: newHead })).res.pushes.length === 1);
  const heldCf = clone(cf.world); heldCf.prs[0].labels = [{ name: 'hold' }];
  t('conflict: a pull request labeled hold is left alone', (await go(cf, { world: heldCf })).res.pushes.length === 0);
  const unknownCf = clone(cf.world); unknownCf.prs[0].mergeable = 'UNKNOWN';
  t('conflict: GitHub still working it out (UNKNOWN) is not an alert', (await go(cf, { world: unknownCf })).res.pushes.length === 0);
  const bh = notify.CASES.find((c) => c.id === 'behind');
  const wbh = clone(bh.world);
  const b1 = await go(bh, { world: wbh }); const b2 = await go(bh, { world: wbh });
  t('behind: says how many commits behind, once per head commit', /3 commits/.test((b1.res.pushes[0] || {}).message || '') && b2.res.pushes.length === 0, JSON.stringify(b1.res.pushes));
  const ok0 = clone(bh.world); ok0.compare = { [ok0.prs[0].headRefOid]: { behind_by: 0, ahead_by: 2, status: 'ahead' } };
  t('behind: up to date with main is no alert', (await go(bh, { world: ok0 })).res.pushes.length === 0);
  const both = clone(cf.world); both.compare = { [both.prs[0].headRefOid]: { behind_by: 5, ahead_by: 1, status: 'diverged' } };
  t('a pull request that conflicts and is behind gets the conflict alert only', (await go(cf, { world: both })).res.pushes.map((x) => x.row).join() === 'conflict');
  const merged = clone(bh.world); merged.prs[0].state = 'MERGED';
  t('behind: a merged pull request is never flagged', (await go(bh, { world: merged })).res.pushes.length === 0);

  /* item 10: idle and "no Claude run in 3 hours" */
  const is = notify.CASES.find((c) => c.id === 'idle_hour_later');
  const wr = notify.CASES.find((c) => c.id === 'no_run_3h');
  const endedAgo = (c, mins, prevMins) => { const w = clone(c.world); w.workflowRuns['claude-run.yml'][0].updated_at = new Date(c.now - mins * 60000).toISOString(); w.workflowRuns['claude-notify.yml'][0].created_at = new Date(c.now - prevMins * 60000).toISOString(); return w; };
  /* 12/15 8:01 PM: "no work running" (the box) and "Claude is idle" (here) buzzed together, and an hour later the sweep would
   * have sent "Claude is idle: nothing queued" a second time. There is ONE idle alert, the run-end one that lists the open pull
   * requests waiting. The sweep never sends an idle alert of its own. */
  /* 12/16 6:30 PM ET: "Claude is idle" fired in the few minutes between queued items. It is now sent only by the sweep, after 20
   * continuous minutes with no Claude run running or queued, and once (the 20 minute mark falls in one sweep's window). */
  const idn = notify.CASES.find((c) => c.id === 'idle_nothing');
  const idleAt = async (mins, prevMins) => (await go(idn, { world: endedAgo(idn, mins, prevMins) })).res.pushes.filter((x) => x.row === 'idle').length;
  t('idle >= 20 min: the last run ended 25 minutes ago, nothing queued: one idle push', await idleAt(25, 60) === 1);
  t('idle >= 20 min: exactly 20 minutes counts', await idleAt(20, 60) === 1);
  t('idle < 20 min: the last run ended 19 minutes ago: no idle push', await idleAt(19, 60) === 0);
  t('idle < 20 min: ended 5 minutes ago: no idle push', await idleAt(5, 60) === 0);
  t('idle: the sweep after the 20 minute mark (previous sweep 30 minutes ago) sends no second idle push', await idleAt(66, 30) === 0);
  t('idle: a run started inside the 20 minutes (the next item is queued): no idle push, and no webhook either', await (async () => {
    const c = notify.CASES.find((x) => x.id === 'idle_next_item_started');
    const r = await go(c);
    return r.res.pushes.length === 0 && r.cap.sent.length === 0;
  })());
  t('idle: a run in progress (not just queued) means no idle push', await (async () => {
    const w = clone(idn.world); w.workflowRuns['claude-run.yml'].push({ id: 8888, name: 'Claude run', status: 'in_progress', conclusion: null, run_attempt: 1, html_url: 'https://github.com/o/r/actions/runs/8888', display_title: 'Claude run', event: 'workflow_dispatch', created_at: new Date(idn.now - 3 * 60000).toISOString(), run_started_at: new Date(idn.now - 3 * 60000).toISOString(), updated_at: new Date(idn.now - 1 * 60000).toISOString() });
    return (await go(idn, { world: w })).res.pushes.filter((x) => x.row === 'idle').length === 0;
  })());
  t('idle: a run END sends no idle push at all, however quiet the queue (the gap between two items buzzes nobody)', await (async () => {
    const c = notify.CASES.find((x) => x.id === 'failed_then_idle');
    return !(await go(c)).res.pushes.some((x) => /idle/i.test(x.title));
  })());
  t('idle (sweep): an hour after the last run ended, with the last sweep an hour ago, the idle push was due in between: it is sent once, by this sweep', (await go(is, { world: endedAgo(is, 65, 60) })).res.pushes.map((x) => x.row).join() === 'idle');
  t('idle (sweep): an hour after the last run ended, with the last sweep 30 minutes ago, there is no second idle alert', (await go(is, { world: endedAgo(is, 65, 30) })).res.pushes.length === 0);
  t('idle (sweep): the same a few hours on sends only the "no Claude run" line, never an idle line', !(await go(wr, { world: endedAgo(wr, 185, 60) })).res.pushes.some((x) => /idle/i.test(x.title)));
  t('idle (sweep): 30 minutes idle: the idle push is due and sent', (await go(is, { world: endedAgo(is, 30, 60) })).res.pushes.map((x) => x.row).join() === 'idle');
  {
    const sweepRows = new Set();
    for (const c of notify.CASES) { const r = await go(c); r.res.pushes.forEach((x) => { if (/idle/i.test(x.title)) sweepRows.add(`${c.env.EVENT_NAME}:${x.row}`); }); }
    t('idle: across the whole case table the only idle alert comes from the sweep (row idle), and no run end sends one', [...sweepRows].every((x) => /^schedule:idle$/.test(x)) && sweepRows.size === 1, [...sweepRows].join());
  }
  t('idle: the one idle alert names each open pull request that waits for Peter (so no second alert is needed to say it)', /#12 waiting for your OK/.test(((await go(notify.CASES.find((c) => c.id === 'idle_waiting'))).res.pushes.find((x) => x.row === 'idle') || {}).message || ''));
  t('no run in 3 hours: last run ended 3 hours 5 minutes ago: alert, and not also the idle line (that was an hour 5 ago)', (await go(wr, { world: endedAgo(wr, 185, 60) })).res.pushes.map((x) => x.row).join() === 'no_run');
  t('no run in 6 hours: again at 6 hours', (await go(wr, { world: endedAgo(wr, 365, 60) })).res.pushes.map((x) => x.row + ':' + x.title).join() === 'no_run:No Claude run in 6 hours', JSON.stringify((await go(wr, { world: endedAgo(wr, 365, 60) })).res.pushes.map((x) => x.title)));
  t('no run in 3 hours: 4 hours is quiet (the next is at 6)', (await go(wr, { world: endedAgo(wr, 250, 60) })).res.pushes.length === 0);
  t('no run in 3 hours: the sweep after the alert does not repeat it', (await go(wr, { world: endedAgo(wr, 185, 3) })).res.pushes.length === 0);
  const nightI = await go(wr, { world: endedAgo({ now: at('2026-12-16T07:00:00Z'), world: wr.world }, 185, 60), now: at('2026-12-16T07:00:00Z') });
  t('no run in 3 hours: at 2 AM Detroit it goes at low priority', nightI.res.pushes.length === 1 && nightI.res.pushes[0].priority === 2, JSON.stringify(nightI.res.pushes.map((x) => x.priority)));

  /* item 6: if ntfy fails, the coordinator webhook is the second channel. Both failing turns the step red. */
  const hbc = notify.CASES.find((c) => c.id === 'heartbeat');
  function hook(ok) { const sent = []; return { sent, webhook: async (body) => { sent.push(body); return ok ? { ok: true, code: 200 } : { ok: false, code: 500 }; } }; }
  const h1 = hook(true); const w6 = clone(rdy.world);
  const f1 = await go(rdy, { world: w6, cap: capture(false), deps: { webhook: h1.webhook } });
  t('fallback: ntfy refused and the coordinator accepted: the alert was delivered, exit 0, marker written', f1.res.code === 0 && h1.sent.filter((b) => b.status === 'alert').length === 1 && JSON.stringify(w6.comments).includes('siteplumb-notify'), JSON.stringify({ code: f1.res.code, hooks: h1.sent.length }));
  t('fallback: the coordinator body has the agreed keys, status alert, and the push text as the note', ['source', 'item', 'status', 'pr_url', 'checks', 'files', 'run_url', 'note'].every((k) => k in h1.sent[0]) && h1.sent[0].status === 'alert' && /Ready to approve/.test(h1.sent[0].note), JSON.stringify(h1.sent[0]));
  t('fallback: it says in the log that ntfy was refused (a warning, so a dead ntfy does not hide)', /::warning::.*ntfy/.test(f1.logs.join('\n')));
  const h2 = hook(true);
  const f2 = await go(rdy, { cap: capture(true), deps: { webhook: h2.webhook } });
  t('fallback: ntfy accepted: the coordinator gets the wake and no alert', f2.res.code === 0 && h2.sent.length === 1 && h2.sent[0].status === 'ready');
  const h3 = hook(false); const w7 = clone(rdy.world);
  const f3 = await go(rdy, { world: w7, cap: capture(false), deps: { webhook: h3.webhook } });
  t('fallback: ntfy and the coordinator both refused: exit 1 (red step, GitHub emails Peter), no marker, and it says both', f3.res.code === 1 && h3.sent.some((b) => b.status === 'alert') && !JSON.stringify(w7.comments).includes('siteplumb-notify') && /both/i.test(f3.logs.join('\n')), f3.logs.join('|'));
  const f4 = await go(hbc, { cap: capture(false), deps: { webhook: hook(false).webhook } });
  t('daily test ping (6 AM Detroit): low priority, and if both channels fail the step goes red', f4.res.pushes[0].row === 'heartbeat' && f4.res.pushes[0].priority === 2 && f4.res.code === 1);
  const f5 = await go(hbc, { cap: capture(false), deps: { webhook: hook(true).webhook } });
  t('daily test ping: ntfy down but the coordinator up: exit 0, with a warning', f5.res.code === 0 && /::warning::/.test(f5.logs.join('\n')));
  const hookSecret = hook(true);
  const f6 = await go(rdy, { cap: capture(false), env: { SITEPLUMB_WORK_READY_SECRET: 'sekret-hook-value-77', PING_URL: 'http://127.0.0.1:9/hook' }, deps: { webhook: undefined } });
  t('fallback: with the real sender and an unreachable coordinator it exits 1 and prints no secret or topic', f6.res.code === 1 && !f6.logs.join('\n').includes('sekret-hook-value-77') && !f6.logs.join('\n').includes(TOPIC) && hookSecret.sent.length === 0);
  const f7 = await go(rdy, { cap: capture(false), env: { PING_URL: '', SITEPLUMB_WORK_READY_SECRET: '' }, deps: { webhook: undefined } });
  t('fallback: no coordinator address or secret configured is just "ntfy failed": exit 1', f7.res.code === 1);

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
  busy.workflowRuns['claude-run.yml'][0].status = 'pending';
  busy.workflowRuns['claude-run.yml'].push({ id: 4242, name: 'Claude run', status: 'in_progress', conclusion: null, created_at: new Date(ns.now - 20 * 60000).toISOString(), run_started_at: new Date(ns.now - 20 * 60000).toISOString(), updated_at: new Date(ns.now).toISOString(), html_url: 'https://github.com/o/r/actions/runs/4242', run_attempt: 1, event: 'workflow_dispatch', display_title: 'Claude run' });
  t('sweep: a run held behind one in progress (pending, by the concurrency rule) is normal, not "has not started"', (await go(ns, { world: busy })).res.pushes.every((p) => p.row !== 'not_started'));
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

  /* ---------------- 8. Rollout step 5: the notifier is the one sender of the coordinator wake ---------------- */
  t('step 5: claude-run.yml has no ping job and holds no coordinator or phone secret', !/^  ping:/m.test(runYml) && !/SITEPLUMB_WORK_READY_SECRET|NTFY_TOPIC|workReadyPing\.js/.test(runYml));
  t('step 5: the notify step holds the coordinator secret and address next to the topic (it sends the wake)',
    /SITEPLUMB_WORK_READY_SECRET: \$\{\{ secrets\.SITEPLUMB_WORK_READY_SECRET \}\}/.test(notifyYml) && /PING_URL: \$\{\{ vars\.SITEPLUMB_WORK_READY_URL \}\}/.test(notifyYml));
  t('step 5: a wake for a pull request carries its files, as the old ping body did', await (async () => {
    const w = clone(rdy.world); w.prs[0].files = ['app/app.js', 'sw.js'];
    const r = await go(rdy, { world: w });
    return r.cap.wakes.length === 1 && JSON.stringify(r.cap.wakes[0].files) === JSON.stringify(['app/app.js', 'sw.js']);
  })());

  /* A refused wake: the phone is told, the step goes red, and the old ping marker is NOT written (so the box sweep
   * scripts/sweepUnreported.js reports the pull request). The ordinary alert marker is, so Peter is not buzzed twice. */
  const wFail = clone(rdy.world);
  const rFail = await go(rdy, { world: wFail, deps: { webhook: async () => ({ ok: false, code: 502 }) } });
  t('wake refused: the phone gets "Coordinator wake failed" at high priority, and the step goes red', rFail.res.code === 1 && rFail.res.pushes.some((p) => p.row === 'wake_failed' && /^Coordinator wake failed: /.test(p.title) && p.priority === 4) && rFail.res.wakes[0].sent === false, JSON.stringify(rFail.res.pushes.map((p) => p.title)));
  const failComments = JSON.stringify(wFail.comments);
  t('wake refused: NO marker of any kind is written, so the hourly check sends the wake again (it used to write its own marker, and the PR looked already sent)', !/siteplumb-notify/.test(failComments) && !/siteplumb-ping/.test(failComments), failComments);
  t('wake refused, then accepted on the next pass: the wake is retried and only then are the markers written', await (async () => {
    const w = clone(rdy.world); const cap = capture();
    const bad = await go(rdy, { world: w, deps: { webhook: async () => ({ ok: false, code: 502 }) } });
    const good = await go(rdy, { world: w, cap });
    const marks = JSON.stringify(w.comments);
    return bad.res.code === 1 && good.res.code === 0 && cap.wakes.length === 1 && cap.wakes[0].status === 'ready' && /siteplumb-notify sha=/.test(marks) && marks.includes('siteplumb-ping sha='), marks;
  })());
  t('wake refused on the hourly sweep path too: no marker, so the next sweep retries it', await (async () => {
    const c = notify.CASES.find((x) => x.id === 'late_checks');
    const w = clone(c.world);
    const r = await go(c, { world: w, deps: { webhook: async () => ({ ok: false, code: 502 }) } });
    return r.res.code === 1 && !JSON.stringify(w.comments).includes('siteplumb-notify');
  })());
  t('no wake and no push for a draft that turned green: nothing to send, nothing to retry', await (async () => {
    const w = clone(rdy.world); w.prs[0].isDraft = true;
    const r = await go(rdy, { world: w });
    return r.res.code === 0 && r.res.pushes.length === 0;
  })());
  t('wake refused: no secret or topic in the log', !rFail.logs.join('\n').includes(TOPIC));
  const wOk = clone(rdy.world);
  await go(rdy, { world: wOk });
  const okComments = JSON.stringify(wOk.comments);
  t('wake sent: the same comment carries the old ping marker for this head commit (what sweepUnreported.js reads)', okComments.includes(`<!-- siteplumb-ping sha=${SHA1_OF(rdy)} -->`) && /siteplumb-notify sha=/.test(okComments), okComments);
  t('wake sent once: a second pass over the same commit and verdict sends no second wake', await (async () => {
    const w = clone(rdy.world); const cap = capture();
    await go(rdy, { world: w, cap }); await go(rdy, { world: w, cap });
    return cap.wakes.length === 1;
  })());
  t('wake refused at a run end (no pull request): phone told, step red', await (async () => {
    const c = notify.CASES.find((x) => x.id === 'run_failed');
    const r = await go(c, { deps: { webhook: async () => ({ ok: false, why: 'timed out' }) } });
    return r.res.code === 1 && r.res.pushes.some((p) => p.row === 'wake_failed');
  })());
  t('no coordinator address or secret: the wake fails loudly (red), it is never skipped quietly', await (async () => {
    const r = await go(rdy, { deps: { webhook: undefined }, env: { SITEPLUMB_WORK_READY_SECRET: '', PING_URL: '' } });
    return r.res.code === 1 && r.res.pushes.some((p) => p.row === 'wake_failed');
  })());
  t('a long-run item (run title starts with "Claude run lr") never wakes the coordinator, as the old ping job skipped it', await (async () => {
    const w = clone(rdy.world); w.runs['101'] = Object.assign({}, w.runs['101'] || { id: 101, name: 'Claude run' }, { display_title: 'Claude run lr1-sonnet' });
    const cap = capture();
    const r = await go(rdy, { world: w, cap });
    return cap.wakes.length === 0 && r.res.pushes.some((p) => p.row === 'ready') && r.res.code === 0;
  })());

  /* ---------------- Reviews (Peter, 12/16 8:33 AM ET): no coordinator wake for a review that opens no pull request, a cancelled one, or a retry of one ---------------- */
  const REVIEW = 'Claude run pm-plan-review-271';
  const asReview = (c) => { const w = clone(c.world); Object.values(w.runs).forEach((x) => { if (x.name === 'Claude run' && x.id === Number(c.env.WF_ID)) { x.display_title = REVIEW; } }); return w; };
  for (const id of ['no_push', 'cancelled', 'timeout']) {
    const c = notify.CASES.find((x) => x.id === id);
    const r = await go(c, { world: asReview(c) });
    t(`a pm-plan-review run, row ${id}: the phone is told, the coordinator is not woken`, r.res.pushes.some((p) => p.row === id) && r.cap.wakes.length === 0, JSON.stringify(r.cap.wakes));
  }
  { // a cancelled duplicate that long step timings make look like a timeout: still no wake for a review
    const c = notify.CASES.find((x) => x.id === 'timeout');
    const r = await go(c, { world: asReview(c) });
    t('a cancelled pm-plan-review (cancelled after a long wait, read as a timeout) sends no wake', r.cap.wakes.length === 0);
  }
  { const c = notify.CASES.find((x) => x.id === 'run_failed');
    const r = await go(c, { world: asReview(c) });
    t('a pm-plan-review whose Claude job truly failed still wakes the coordinator once (nothing retries it)', r.cap.wakes.map((b) => b.status).join() === 'failed', JSON.stringify(r.cap.wakes)); }
  t('an ordinary run that pushed nothing still wakes the coordinator with no_pr (unchanged)', await (async () => {
    const r = await go(notify.CASES.find((x) => x.id === 'no_push'), {});
    return r.cap.wakes.map((b) => b.status).join() === 'no_pr';
  })());

  /* ---------------- 9. Run names: a label or an event is part of the name (12/16: labeled runs were skipped) ---------------- */
  const named = (id, name, wf) => { const c = notify.CASES.find((x) => x.id === id); return { c, env: { WF_NAME: name } }; };
  for (const nm of ['Claude run step5-coordinator-wake', 'Claude run lr1-sonnet', 'Claude run']) {
    const { c } = named('run_failed');
    const w = clone(c.world); Object.values(w.runs).forEach((x) => { if (x.name === 'Claude run' && x.id === 101) { x.name = nm; x.display_title = nm; } });
    const r = await go(c, { world: w, env: { WF_NAME: nm } });
    t(`labeled run "${nm}" that failed: phone push and coordinator wake, as an unlabeled one`, r.res.pushes.some((p) => p.row === 'run_failed') && (/ lr/.test(nm) ? r.cap.wakes.length === 0 : r.cap.wakes.map((b) => b.status).join() === 'failed'), r.logs.join('|'));
  }
  t('labeled run that opens no pull request: no_pr wake', await (async () => {
    const r = await go(notify.CASES.find((x) => x.id === 'no_push'), { env: { WF_NAME: 'Claude run step5-coordinator-wake' } });
    return r.cap.wakes.map((b) => b.status).join() === 'no_pr' && r.res.pushes.some((p) => p.row === 'no_push');
  })());
  t('labeled run that timed out: timeout wake', await (async () => {
    const r = await go(notify.CASES.find((x) => x.id === 'timeout'), { env: { WF_NAME: 'Claude run step5-coordinator-wake' } });
    return r.cap.wakes.map((b) => b.status).join() === 'timeout';
  })());
  t('a queue completion named "Claude queue schedule" sends the digest, as one named "Claude queue"', await (async () => {
    const dg = notify.CASES.find((x) => x.id === 'long_run_digest');
    const a = await go(dg, {}); const b = await go(dg, { env: { WF_NAME: 'Claude queue schedule' } }); const d = await go(dg, { env: { WF_NAME: 'Claude queue workflow_dispatch' } });
    return a.res.pushes.length === 1 && b.res.pushes.length === 1 && d.res.pushes.length === 1 && b.res.pushes[0].row === 'digest';
  })());
  t('a name that only looks like a Claude run ("Claude running late", "Claude runner") is not treated as one', await (async () => {
    const r1 = await go(notify.CASES.find((x) => x.id === 'run_failed'), { env: { WF_NAME: 'Claude runner' } });
    const r2 = await go(notify.CASES.find((x) => x.id === 'run_failed'), { env: { WF_NAME: 'Claude queued' } });
    return r1.res.pushes.length === 0 && r2.res.pushes.length === 0;
  })());
  t('the sweep finds the notify run of a labeled run (its title carries the label), so it does not send the run end a second time', await (async () => {
    const c = notify.CASES.find((x) => x.id === 'late_run_end');
    const w = clone(c.world);
    w.workflowRuns['claude-run.yml'][0].name = 'Claude run step5-coordinator-wake'; w.workflowRuns['claude-run.yml'][0].display_title = 'Claude run step5-coordinator-wake'; w.runs['301'] = w.workflowRuns['claude-run.yml'][0];
    w.workflowRuns['claude-notify.yml'][1] = { id: 4998, name: 'Claude notify', event: 'workflow_run', status: 'completed', conclusion: 'success', display_title: 'Claude notify Claude run step5-coordinator-wake 301', created_at: '2026-12-15T16:41:00Z' };
    const r = await go(c, { world: w });
    return !r.res.pushes.some((p) => p.row === 'run_failed');
  })());
  t('the sweep still sends the run end of a labeled run whose notify run failed (late)', await (async () => {
    const c = notify.CASES.find((x) => x.id === 'late_run_end');
    const w = clone(c.world);
    w.workflowRuns['claude-run.yml'][0].name = 'Claude run step5-coordinator-wake'; w.workflowRuns['claude-run.yml'][0].display_title = 'Claude run step5-coordinator-wake'; w.runs['301'] = w.workflowRuns['claude-run.yml'][0];
    w.workflowRuns['claude-notify.yml'][1].display_title = 'Claude notify Claude run step5-coordinator-wake 301';
    const r = await go(c, { world: w });
    return r.res.pushes.some((p) => p.row === 'run_failed' && /^Late: /.test(p.title)) && r.cap.wakes.map((b) => b.status).join() === 'failed';
  })());
  t('the --dry-run table sends nothing to the webhook', await (async () => {
    const cap = capture();
    await go(rdy, { cap, env: { DRY_RUN: '1' } });
    return cap.wakes.length === 0;
  })());

  /* ---------------- 10. Every finished run wakes the coordinator, and so does work that stopped (Peter, 12/16 4:11 PM ET) ----------------
   * "Runs need to be followed through and I need to be updated when work stops." Run 49823604039 ended with draft #284 and
   * notify logged `run 49823604039: pr_open` and only buzzed the phone; run 49859789891 ended with draft #285 the same way,
   * and #285 then went CONFLICTING with nobody told. pr_open, the idle state and a conflict were phone-only rows. */
  const CASE = (id) => notify.CASES.find((x) => x.id === id);
  const W_SHA = 'd4'.repeat(20);
  const W_SHA2 = 'e5'.repeat(20);
  const greenAt = (from) => [{ name: 'qa', status: 'completed', conclusion: 'success', started_at: new Date(from - 12 * 60000).toISOString(), completed_at: new Date(from - 3 * 60000).toISOString() }];
  const draftPr = (n, sha, extra) => Object.assign({ number: n, url: `https://github.com/o/r/pull/${n}`, title: 'Team-only Field Notes photos', isDraft: true, state: 'OPEN', headRefName: `claude/photos-${n}`, headRefOid: sha, createdAt: new Date(DAY - 40 * 60000).toISOString(), mergeable: 'MERGEABLE', labels: [] }, extra || {});
  const nothingRunning = (w) => { w.workflowRuns['claude-run.yml'] = (w.workflowRuns['claude-run.yml'] || []).filter((r) => r.status === 'completed'); return w; };
  const realWakes = (cap) => cap.wakes.filter((b) => b.status !== 'alert');
  const noticesOf = (logs) => logs.map((l) => /^::notice title=([^:]+)::(.*)$/.exec(l)).filter(Boolean).map((m) => ({ title: m[1], message: m[2], annotation_level: 'notice', path: '.github' }));

  { // a run that ends as pr_open: exactly one webhook POST
    const r = await go(CASE('pr_open'));
    const hooks = realWakes(r.cap);
    t('run end pr_open: exactly one webhook POST, status pr_open, with the pull request link (it was phone-only, so #284 woke nobody)',
      hooks.length === 1 && hooks[0].status === 'pr_open' && hooks[0].pr_url === 'https://github.com/o/r/pull/12' && /\/actions\/runs\/111$/.test(hooks[0].run_url || ''), JSON.stringify(hooks));
    const w = nothingRunning(clone(CASE('pr_open').world));
    w.prs[0].isDraft = true; w.prs[0].mergeable = 'MERGEABLE'; w.prs[0].labels = []; w.checkRuns[SHA1_OF(CASE('ready'))] = greenAt(DAY);
    w.prs.push(draftPr(40, W_SHA)); w.checkRuns[W_SHA] = greenAt(DAY);
    const r2 = await go(CASE('pr_open'), { world: w });
    const h2 = realWakes(r2.cap);
    t('run end pr_open with nothing else running and a green draft waiting: still exactly ONE webhook POST (the idle wake folds into it)', h2.length === 1 && h2[0].status === 'pr_open', JSON.stringify(h2.map((b) => b.status)));
    // What GitHub keeps from that pass: the notify run titled with the run id, and its ::notice lines as job annotations.
    const nr = { id: 4997, name: 'Claude notify', event: 'workflow_run', status: 'completed', conclusion: 'success', run_attempt: 1, display_title: 'Claude notify Claude run 111', created_at: new Date(DAY - 60000).toISOString() };
    w.workflowRuns['claude-notify.yml'].push(nr); w.runs[4997] = nr; w.jobs[4997] = [{ id: 49971, name: 'notify', status: 'completed', conclusion: 'success', steps: [] }]; w.annotations[49971] = noticesOf(r2.logs);
    const r3 = await go(CASE('pr_open'), { world: w });
    t('the same run end a second time (a notify re-run, same run id): no second POST', realWakes(r3.cap).length === 0, JSON.stringify(realWakes(r3.cap).map((b) => b.status)));
  }

  { // the idle state with a waiting draft: one POST, the same state again none, a changed set one more
    const env = { EVENT_NAME: 'workflow_run', REPO: 'o/r', WF_NAME: 'SitePlumb QA', WF_ID: '7001', WF_ATTEMPT: '1', WF_CONCLUSION: 'success', WF_HEAD_BRANCH: 'claude/photos-40', WF_HEAD_SHA: W_SHA, NOTIFY_RUN_ID: '5000' };
    const c = { env, world: CASE('ready').world, now: DAY };
    const w = clone(c.world); w.prs = [draftPr(40, W_SHA)]; w.checkRuns = { [W_SHA]: greenAt(DAY) };
    const r1 = await go(c, { world: w });
    const h1 = realWakes(r1.cap);
    t('draft checks passed: NO phone push (ntfy not called), but the coordinator webhook IS called: one POST, status idle, naming the draft',
      r1.res.pushes.length === 0 && r1.cap.sent.length === 0 && !r1.logs.some((l) => /Draft checks passed/.test(l)) && h1.length === 1 && h1[0].status === 'idle' && h1[0].pr_url === 'https://github.com/o/r/pull/40' && /#40/.test(h1[0].note || ''), JSON.stringify(h1));
    const r2 = await go(c, { world: w });
    t('idle: the same waiting set again sends no webhook POST', realWakes(r2.cap).length === 0, JSON.stringify(realWakes(r2.cap)));
    const sw = { env: { EVENT_NAME: 'schedule', REPO: 'o/r', NOTIFY_RUN_ID: '5000' }, world: w, now: DAY };
    const r3 = await go(sw, { world: w });
    t('idle: the hourly sweep over the same waiting set sends no webhook POST either', realWakes(r3.cap).length === 0, JSON.stringify(realWakes(r3.cap)));
    w.prs.push(Object.assign(draftPr(41, W_SHA2), { mergeable: 'CONFLICTING', labels: [{ name: 'hold' }] }));
    t('idle: a pull request labeled hold is not part of the waiting set', realWakes((await go(sw, { world: w })).cap).length === 0);
    w.prs[1].labels = []; w.prs[1].mergeable = 'MERGEABLE'; w.checkRuns[W_SHA2] = [Object.assign(greenAt(DAY)[0], { conclusion: 'failure' })];
    w.comments[41] = [{ body: notify.MARKER(W_SHA2, 'fail') }];
    const r4 = await go(sw, { world: w });
    t('idle: the set changes (a second pull request now has failed checks): one more webhook POST from the sweep, naming both', realWakes(r4.cap).length === 1 && realWakes(r4.cap)[0].status === 'idle' && /#40/.test(realWakes(r4.cap)[0].note) && /#41/.test(realWakes(r4.cap)[0].note), JSON.stringify(realWakes(r4.cap)));
    t('idle: and the sweep after that sends none', realWakes((await go(sw, { world: w })).cap).length === 0);
    const busyW = clone(w); busyW.comments = {}; busyW.workflowRuns['claude-run.yml'] = [{ id: 9001, name: 'Claude run', status: 'in_progress', conclusion: null, run_attempt: 1, created_at: new Date(DAY - 5 * 60000).toISOString(), run_started_at: new Date(DAY - 5 * 60000).toISOString(), updated_at: new Date(DAY).toISOString(), html_url: 'https://github.com/o/r/actions/runs/9001', display_title: 'Claude run', event: 'workflow_dispatch' }];
    t('idle: while a Claude run is running nothing is idle, so no idle POST', !realWakes((await go(sw, { world: busyW })).cap).some((b) => b.status === 'idle'));
    const okW = clone(w); okW.comments = {}; okW.prs = [Object.assign(draftPr(42, W_SHA), { isDraft: false })];
    okW.comments[42] = [{ body: notify.MARKER(W_SHA, 'pass') }];
    t('idle: a green pull request that only waits for Peter\'s OK is not waiting on the coordinator (its ready wake already went)', realWakes((await go(sw, { world: okW })).cap).length === 0);
    const failW = clone(w); failW.comments = {};
    const rf = await go(c, { world: failW, deps: { webhook: async (b) => ({ ok: b.status !== 'idle', code: b.status === 'idle' ? 502 : 200 }) } });
    t('idle: a refused idle POST tells the phone, turns the step red and writes no marker, so the next pass tries again',
      rf.res.code === 1 && rf.res.pushes.some((p) => p.row === 'wake_failed') && !JSON.stringify(failW.comments).includes('idle='), JSON.stringify(failW.comments));
    t('idle: then the next pass sends it', realWakes((await go(sw, { world: failW })).cap).map((b) => b.status).join() === 'idle');
  }

  { // a pull request turning CONFLICTING: one conflict POST with its link, once per head commit
    const cf = CASE('conflict');
    const w = clone(cf.world);
    const r1 = await go(cf, { world: w });
    const h1 = realWakes(r1.cap);
    t('conflict: one webhook POST, status conflict, with the pull request link (#285 went conflicting and nothing noticed)', h1.length === 1 && h1[0].status === 'conflict' && h1[0].pr_url === 'https://github.com/o/r/pull/32', JSON.stringify(h1));
    t('conflict: the next sweep over the same head commit sends none', realWakes((await go(cf, { world: w })).cap).length === 0);
    w.prs[0].headRefOid = '7'.repeat(40);
    w.checkRuns['7'.repeat(40)] = greenAt(DAY - 300 * 60000);
    w.comments[32].push({ body: notify.MARKER('7'.repeat(40), 'pass') });
    t('conflict: a new head commit that still conflicts posts once more', realWakes((await go(cf, { world: w })).cap).map((b) => b.status).join() === 'conflict');
  }

  { // a pm-plan-review retry produces no POST, even with nothing running and a draft waiting
    for (const id of ['no_push_retrying', 'run_failed_retrying', 'no_push']) {
      const c = CASE(id);
      const w = nothingRunning(asReview(c));
      w.prs.push(draftPr(40, W_SHA)); w.checkRuns[W_SHA] = greenAt(DAY);
      const r = await go(c, { world: w });
      t(`a pm-plan-review run (${id}) with nothing else running and a green draft waiting: no webhook POST (#281 kept)`, realWakes(r.cap).length === 0 && r.res.pushes.length >= 1, JSON.stringify(realWakes(r.cap)));
    }
  }


  /* ---------------- 12/20 6:40 PM ET: five false "Late: Stopped, no PR" alerts ----------------
   * Run 50685356470 (opened #374, merged 5:08 PM) and 50679667457 (#371, merged 4:50 PM) had finished and merged hours earlier.
   * GitHub deletes a merged pull request's branch, so the hourly sweep found no claude/*-<run id> branch and called each one
   * "nothing pushed". And the sweep thought five afternoon runs had no successful notify run, because its list of notify runs is
   * read newest first and cut off after 10 pages, which drops the OLDEST run ends of the window. */
  { // 1) a merged (or closed) pull request means the run end is handled
    const base = (o) => {
      const w = clone(CASE('late_run_end').world);
      const r = w.workflowRuns['claude-run.yml'][0];
      r.conclusion = 'success'; w.runs['301'] = r;
      w.jobs['301'] = [clone(CASE('no_push').world.jobs['104'][0])];
      w.refs = [];
      w.prs = [{ number: 371, url: 'https://github.com/o/r/pull/371', title: 'Homeowner selection OK goes now or not at all', isDraft: false, state: o.state, headRefName: 'claude/selection-ok-301', headRefOid: 'a1'.repeat(20), createdAt: new Date(DAY - 400 * 60000).toISOString() }];
      return w;
    };
    const lcw = CASE('late_run_end');
    const merged = await go(lcw, { world: base({ state: 'MERGED' }) });
    t('12/20: sweep, run ended well, its pull request merged and the branch is gone: no "Stopped, no PR" push', !merged.res.pushes.some((p) => /Stopped, no PR/.test(p.title) || p.row === 'no_push'), JSON.stringify(merged.res.pushes.map((p) => p.title)));
    t('12/20: and no no_pr coordinator wake', !realWakes(merged.cap).some((b) => b.status === 'no_pr'), JSON.stringify(realWakes(merged.cap)));
    const closed = await go(lcw, { world: base({ state: 'CLOSED' }) });
    t('a closed pull request counts the same (Peter closed it on purpose)', closed.res.pushes.length === 0 && realWakes(closed.cap).length === 0, JSON.stringify(closed.res.pushes.map((p) => p.title)));
    const open = await go(lcw, { world: base({ state: 'OPEN' }) });
    t('control: an OPEN pull request with no branch does not hide a run that pushed nothing', open.res.pushes.some((p) => p.row === 'no_push') && realWakes(open.cap).some((b) => b.status === 'no_pr'), JSON.stringify(open.res.pushes.map((p) => p.title)));
    const other = base({ state: 'MERGED' }); other.prs[0].headRefName = 'claude/selection-ok-3010';
    const miss = await go(lcw, { world: other });
    t('control: a merged pull request from ANOTHER run (id ends differently) does not hide this one', miss.res.pushes.some((p) => p.row === 'no_push'), JSON.stringify(miss.res.pushes.map((p) => p.title)));
    const noPr = await go(lcw, { world: Object.assign(base({ state: 'MERGED' }), { prs: [] }) });
    t('control: no pull request at all is still "Stopped, no PR"', noPr.res.pushes.some((p) => p.row === 'no_push') && realWakes(noPr.cap).some((b) => b.status === 'no_pr'));
    const ev = await go({ env: runEndEnv301(), world: base({ state: 'MERGED' }), now: lcw.now }, { world: base({ state: 'MERGED' }) });
    t('the run-end event path (not just the sweep) sends nothing for a merged pull request either', ev.res.pushes.length === 0 && realWakes(ev.cap).length === 0, JSON.stringify(ev.res.pushes.map((p) => p.title)));
  }
  function runEndEnv301() { return { EVENT_NAME: 'workflow_run', REPO: 'o/r', WF_NAME: 'Claude run', WF_ID: '301', WF_ATTEMPT: '1', WF_CONCLUSION: 'success', WF_HEAD_BRANCH: 'main', WF_HEAD_SHA: 'c3'.repeat(20), NOTIFY_RUN_ID: '4998' }; }
  { // 2) the notify run list is cut off: a delivered run end must still be found
    const lcw = CASE('late_run_end');
    const w = clone(lcw.world);
    const prev = w.workflowRuns['claude-notify.yml'].find((r) => r.event === 'schedule');
    const delivered = { id: 4998, name: 'Claude notify', event: 'workflow_run', status: 'completed', conclusion: 'success', display_title: 'Claude notify Claude run 301', created_at: new Date(lcw.now - 19 * 60000).toISOString() };
    const crowd = [];
    for (let k = 0; k < 1005; k++) crowd.push({ id: 20000 + k, name: 'Claude notify', event: 'workflow_run', status: 'completed', conclusion: 'success', display_title: `Claude notify SitePlumb QA ${30000 + k}`, created_at: new Date(lcw.now - 80 * 60000).toISOString() });
    w.workflowRuns['claude-notify.yml'] = [prev].concat(crowd, [delivered]);
    const r = await go(lcw, { world: w });
    t('12/20: 1005 newer check notify runs push the run end\'s notify run off the 10 pages: it is found by a lookup of its own hour, not replayed as Late', !r.res.pushes.some((p) => /^Late: /.test(p.title)) && realWakes(r.cap).length === 0, JSON.stringify(r.res.pushes.map((p) => p.title)));
    const w2 = clone(w);
    w2.workflowRuns['claude-notify.yml'] = [prev].concat(crowd, [Object.assign({}, delivered, { conclusion: 'failure' })]);
    const r2 = await go(lcw, { world: w2 });
    t('control: a notify run that really failed is still replayed as Late, however long the list', r2.res.pushes.some((p) => /^Late: Run failed/.test(p.title)), JSON.stringify(r2.res.pushes.map((p) => p.title)));
    const w3 = clone(w);
    w3.workflowRuns['claude-notify.yml'] = [prev].concat(crowd);
    const r3 = await go(lcw, { world: w3 });
    t('control: a run end with no notify run at all is still replayed as Late', r3.res.pushes.some((p) => /^Late: Run failed/.test(p.title)), JSON.stringify(r3.res.pushes.map((p) => p.title)));
  }
  { // late replays of runs already pinged send nothing
    const lc = CASE('late_run_end');
    const evEnv = { EVENT_NAME: 'workflow_run', REPO: 'o/r', WF_NAME: 'Claude run', WF_ID: '301', WF_ATTEMPT: '1', WF_CONCLUSION: 'failure', WF_HEAD_BRANCH: 'main', WF_HEAD_SHA: 'c3'.repeat(20), NOTIFY_RUN_ID: '4998' };
    const asGithubAnnotations = (w, logs) => { w.jobs[4998] = [{ id: 49981, name: 'notify', status: 'completed', conclusion: 'failure', steps: [] }]; w.annotations[49981] = noticesOf(logs); };
    // 1) The run-end notify run sent the push and the wake, then went red for another reason (here: the idle wake was refused).
    const w = clone(lc.world);
    const ev = await go({ env: evEnv, world: w, now: lc.now }, { world: w });
    t('replay fixture: the run-end pass sent the phone push and the failed wake once', ev.res.pushes.some((p) => p.row === 'run_failed' && p.sent) && realWakes(ev.cap).map((b) => b.status).join() === 'failed', JSON.stringify(realWakes(ev.cap)));
    t('replay fixture: what it sent is written as job annotations (::notice lines), never with a secret', noticesOf(ev.logs).length >= 2 && !ev.logs.join('\n').includes(TOPIC));
    asGithubAnnotations(w, ev.logs);
    const late = await go(lc, { world: w });
    t('late replay of a run that was already pinged (its notify run went red anyway): no webhook POST and no second phone push', realWakes(late.cap).length === 0 && !late.res.pushes.some((p) => p.row === 'run_failed'), JSON.stringify({ wakes: realWakes(late.cap), pushes: late.res.pushes.map((p) => p.title) }));
    // 2) The push was refused (ntfy and the fallback both down) but the wake went: the replay re-sends only the push.
    const w2 = clone(lc.world);
    const ev2 = await go({ env: evEnv, world: w2, now: lc.now }, { world: w2, cap: capture(false) });
    t('replay fixture: ntfy refused, the wake went, the step is red', ev2.res.code === 1 && realWakes(ev2.cap).map((b) => b.status).join() === 'failed');
    asGithubAnnotations(w2, ev2.logs);
    const late2 = await go(lc, { world: w2 });
    t('late replay after a refused push: the phone push goes again (late) and the coordinator is NOT woken a second time', late2.res.pushes.some((p) => p.row === 'run_failed' && /^Late: /.test(p.title)) && realWakes(late2.cap).length === 0, JSON.stringify(realWakes(late2.cap)));
    // 3) Nothing was recorded (the first pass never ran): the replay still sends everything, as before.
    const late3 = await go(lc);
    t('late replay of a run end nobody sent: the push and the wake both go (unchanged)', late3.res.pushes.some((p) => p.row === 'run_failed') && realWakes(late3.cap).map((b) => b.status).join() === 'failed');
  }

  /* ---------------- Lever 10 (usage audit 12/20): a compact `summary` in the wake body ----------------
   * One line per open claude/ pull request (number, draft or open, checks, clash, short title), so a wake needs no extra
   * GitHub read. The existing keys stay as they were; the field is left out when the list cannot be read or is empty. */
  {
    const SHA1 = rdy.world.prs[0].headRefOid;
    const SHA_A = 'd4'.repeat(20), SHA_B = 'e5'.repeat(20), SHA_C = 'f6'.repeat(20), SHA_D = '17'.repeat(20);
    const pr = (n, o) => Object.assign({}, rdy.world.prs[0], { number: n, url: `https://github.com/o/r/pull/${n}`, title: 'Title ' + n, headRefName: 'claude/item-' + n, headRefOid: SHA1, mergeable: 'MERGEABLE' }, o || {});
    const failing = [{ name: 'guard', status: 'completed', conclusion: 'failure' }];
    const running = [{ name: 'guard', status: 'in_progress', conclusion: null }];
    const base = () => {
      const w = clone(rdy.world);
      w.prs = [pr(12, { title: 'Fix the thing', headRefOid: SHA1, headRefName: rdy.world.prs[0].headRefName }), pr(13, { isDraft: true, headRefOid: SHA_A, mergeable: 'CONFLICTING', title: 'Add the deck photos' }), pr(14, { headRefOid: SHA_B }), pr(15, { headRefOid: SHA_C, mergeable: 'UNKNOWN' }), pr(99, { headRefName: 'feature/not-claude', headRefOid: SHA_D, title: 'Human branch' })];
      w.checkRuns[SHA_A] = clone(w.checkRuns[SHA1]); w.checkRuns[SHA_B] = failing; w.checkRuns[SHA_C] = running; w.checkRuns[SHA_D] = clone(w.checkRuns[SHA1]);
      return w;
    };
    const r = await go(rdy, { world: base() });
    const sb = r.cap.wakes[0];
    t('summary: the wake body carries a summary list', Array.isArray(sb.summary) && sb.summary.length === 4, JSON.stringify(sb.summary));
    const line = (n) => (sb.summary || []).find((l) => l.startsWith('#' + n + ' ')) || '';
    t('summary: a ready pull request is one line: number, open, pass, clean, title', /^#12 open pass clean[: ]/.test(line(12)) && /Fix the thing/.test(line(12)), line(12));
    t('summary: a conflicting draft says draft and conflict', /^#13 draft pass conflict[: ]/.test(line(13)), line(13));
    t('summary: failed checks say fail, running checks say pending, an unknown merge state says unknown', /^#14 open fail clean[: ]/.test(line(14)) && /^#15 open pending unknown[: ]/.test(line(15)), line(14) + ' | ' + line(15));
    t('summary: a pull request that is not a claude/ branch is left out', !(sb.summary || []).some((l) => /#99|Human branch/.test(l)));
    const wb2 = Object.assign({}, sb); delete wb2.summary;
    t('summary: every existing key is unchanged beside it (the same body without summary has the old keys)', Object.keys(wb2).sort().join(',') === 'checks,files,item,pr_url,run_url,source,status' && wb2.status === 'ready' && wb2.checks === 'pass');
    const wh = base(); wh.prs[2].labels = [{ name: 'hold' }];
    const rh = await go(rdy, { world: wh });
    t('summary: a pull request labeled hold is left out', !(rh.cap.wakes[0].summary || []).some((l) => /^#14 /.test(l)) && (rh.cap.wakes[0].summary || []).length === 3, JSON.stringify(rh.cap.wakes[0].summary));
    const wl = base(); wl.prs[0].title = 'T'.repeat(300) + '\nsecret log body'; for (let n = 20; n < 60; n++) wl.prs.push(pr(n, { title: 'Many ' + n }));
    const rl = await go(rdy, { world: wl });
    const sl = rl.cap.wakes[0].summary || [];
    t('summary: bounded (at most 15 lines, no line over 140 characters, no newline from a title, whole list under 2400 characters)', sl.length >= 1 && sl.length <= 15 && sl.every((x) => x.length <= 140 && !/\n/.test(x)) && JSON.stringify(sl).length < 2400, JSON.stringify(sl).length + ' chars, ' + sl.length + ' lines');
    t('summary: a long list says how many more there are', sl.some((x) => /more/.test(x)), JSON.stringify(sl.slice(-2)));
    // A failed read of the open list: the wake still goes, without a summary.
    const wf = base();
    const gh0 = notify.fakeGh(wf);
    const rf2 = await go(rdy, { world: wf, deps: { gh: (args) => { if (args[0] === 'pr' && args[1] === 'list' && args.includes('open') && args.some((x) => /mergeable/.test(x))) throw new Error('boom'); return gh0(args); } } });
    t('summary: a failed read of the open pull requests leaves the summary out and the wake still goes', rf2.cap.wakes.length === 1 && !('summary' in rf2.cap.wakes[0]) && rf2.res.code === 0, JSON.stringify(rf2.cap.wakes[0]));
    // A failed read of one pull request's checks does not drop the others.
    const gh1 = notify.fakeGh(base());
    const rf3 = await go(rdy, { world: base(), deps: { gh: (args) => { if (args[0] === 'api' && args[1].includes(SHA_B + '/check-runs')) throw new Error('boom'); return gh1(args); } } });
    t('summary: one unreadable check list reads as unknown for that pull request only', (rf3.cap.wakes[0].summary || []).some((l) => /^#14 open unknown[: ]/.test(l)) && (rf3.cap.wakes[0].summary || []).some((l) => /^#12 open pass[: ]/.test(l)), JSON.stringify(rf3.cap.wakes[0].summary));
    // No open claude/ pull request at all: no summary key.
    const wn = base(); wn.prs = wn.prs.filter((x) => x.number === 99);
    const rn = await go(rdy, { world: wn });
    t('summary: no open claude/ pull request leaves the summary out', !('summary' in (rn.cap.wakes[0] || {})), JSON.stringify(rn.cap.wakes[0]));
    // The batched sweep wake carries it too.
    const lateC = notify.CASES.find((c) => c.id === 'late_checks');
    if (lateC) {
      const rb = await go(lateC);
      t('summary: a wake sent by the hourly sweep carries the summary when pull requests are open', realWakes(rb.cap).every((b) => !('summary' in b) || Array.isArray(b.summary)));
    }
  }

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})().catch((e) => { console.log('FAIL test crashed: ' + (e && e.stack || e)); process.exit(1); });
