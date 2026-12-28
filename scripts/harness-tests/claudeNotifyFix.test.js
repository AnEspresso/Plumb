#!/usr/bin/env node
/* Tests for the phone alerts and the wake on a fix/ pull request (scripts/claudeNotify.js). Pure Node, no network, no real webhook.
 * Run: node scripts/harness-tests/claudeNotifyFix.test.js   (also runs in workflow-guard.yml's harness loop)
 *
 * Why: the box sends its finish ping as soon as a run ends, usually while the checks are still running, and says pending.
 * GitHub has to say when they finish. A fix/ pull request's wake carries three things only: number, title and verdict.
 * #668: the phone hears directly too (ready, failed, stuck, conflict), once per commit, never naming the branch.
 * #675: a green one wakes nobody; a failed one goes in the hourly grouped wake, which only the sweep sends.
 */
'use strict';
const notify = require('../claudeNotify.js');
const ping = require('../workReadyPing.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };

const SHA = 'ab12'.repeat(10);
const BRANCH = 'fix/quiet-branch-name';
const env = (o) => Object.assign({ EVENT_NAME: 'workflow_run', REPO: 'o/r', WF_NAME: 'Workflow guard', WF_ID: '7001', WF_ATTEMPT: '1', WF_CONCLUSION: 'success', WF_HEAD_BRANCH: BRANCH, WF_HEAD_SHA: SHA, NTFY_TOPIC: 'test-topic', NOTIFY_RUN_ID: '5000' }, o || {});
const run = (conclusion, name) => ({ name: name || 'guard', status: conclusion ? 'completed' : 'in_progress', conclusion: conclusion || null });
const world = (checks, o) => Object.assign({ prs: [{ number: 31, url: 'https://github.com/o/r/pull/31', title: 'Tidy a label', isDraft: false, state: 'OPEN', headRefName: BRANCH, headRefOid: SHA }], checks, comments: {} }, o || {});

/* A gh that answers from the made-up world and records every call. */
function fakeGh(w, calls) {
  const j = (x) => JSON.stringify(x);
  return (args) => {
    calls.push(args.join(' '));
    if (args[0] === 'pr' && args[1] === 'list') return j(w.prs.filter((p) => !args.includes('--head') || p.headRefName === args[args.indexOf('--head') + 1]));
    if (args[0] === 'pr' && args[1] === 'comment') { const n = args[2]; (w.comments[n] = w.comments[n] || []).push({ body: args[args.indexOf('--body') + 1] }); return ''; }
    if (args[0] === 'api' && /\/check-runs\?/.test(args[1])) return j({ check_runs: w.checks });
    const c = args[0] === 'api' && /\/issues\/(\d+)\/comments/.exec(args[1]);
    if (c) return j(w.comments[c[1]] || []);
    return j([]);
  };
}
const NOW = '2026-12-16T17:00:00Z'; // noon in Detroit
const sent = [];                     // every push and wake body any pass tried to send
async function go(w, o) {
  const opt = o || {};
  const calls = []; const bodies = []; const pushes = []; const logs = [];
  const ledgers = (args) => (args[0] === 'issue' && args[1] === 'list' ? JSON.stringify(w.ledgers || []) : null);
  const inner = opt.gh || fakeGh(w, calls);
  const res = await notify.notify(env(opt.env), {
    gh: (args) => ledgers(args) || inner(args), now: () => Date.parse(opt.now || NOW), log: (m) => logs.push(m),
    post: async (p) => { pushes.push(p); sent.push(p); return opt.post || { ok: true, code: 200 }; },
    webhook: async (b) => { bodies.push(b); sent.push(b); if (opt.webhook) return opt.webhook(b); return opt.refuse && b.status !== 'alert' ? { ok: false, code: 500 } : { ok: true, code: 200 }; },
  });
  return { res, calls, bodies, pushes, logs };
}

(async () => {
  const ago = (min) => new Date(Date.parse(NOW) - min * 60000).toISOString();
  const done = (conclusion, min) => ({ name: 'guard', status: 'completed', conclusion, started_at: ago(min + 5), completed_at: ago(min) });
  const hourWorld = () => ({ 'claude-run.yml': [], 'claude-issue.yml': [], 'claude-notify.yml': [{ id: 4999, name: 'Claude notify', event: 'schedule', status: 'completed', conclusion: 'success', created_at: ago(60) }] });
  /* The hourly check over an event world (its checks ended before the last check, so only what is owed is picked up). */
  const hourly = (w, o) => {
    const sw = Object.assign(w, { checkRuns: { [SHA]: w.checks }, runs: {}, jobs: {}, refs: [], workflowRuns: hourWorld() });
    return go(sw, Object.assign({ gh: notify.fakeGh(sw), env: { EVENT_NAME: 'schedule' } }, o || {}));
  };

  const w = world([run('success'), run('success', 'engines')]);
  const a = await go(w);
  t('green checks on a fix/ pull request wake nobody', a.bodies.length === 0 && a.res.owed.length === 0 && a.res.code === 0, JSON.stringify(a.bodies));
  t('green checks buzz the phone once: Ready to approve, with the number and title', a.pushes.length === 1 && a.pushes[0].title === 'Ready to approve: Tidy a label' && /#31/.test(a.pushes[0].message) && a.pushes[0].priority === 3 && a.pushes[0].click === 'https://github.com/o/r/pull/31', JSON.stringify(a.pushes));
  const marks = (w.comments['31'] || []).map((c) => c.body).join('\n');
  t('the marker is left, and the old ping marker so the box sweep does not ping again', marks.includes(`sha=${SHA}`) && marks.includes(ping.MARKER(SHA)), marks);
  t('the marker comment does not name the branch', !marks.includes('quiet-branch-name'));
  const again = await go(w);
  t('a second check finishing on the same commit sends nothing', again.bodies.length === 0 && again.pushes.length === 0, JSON.stringify([again.bodies, again.pushes]));

  w.checks = [done('failure', 90)];
  const f = await go(w);
  t('a new verdict on the same commit is held for the grouped wake', f.bodies.length === 0 && f.res.owed.map((x) => x.status).join() === 'failed', JSON.stringify(f.res.owed));
  t('a failed check buzzes the phone at high priority', f.pushes.length === 1 && f.pushes[0].title === 'Checks failed: Tidy a label' && /#31/.test(f.pushes[0].message) && f.pushes[0].priority === 4, JSON.stringify(f.pushes));
  t('the failure is buzzed once', (await go(w)).pushes.length === 0);
  const h = await hourly(w);
  t('the hourly check sends it, and the body is exactly number, title and verdict', h.bodies.length === 1 && JSON.stringify(h.bodies[0]) === JSON.stringify({ number: 31, title: 'Tidy a label', checks: 'fail' }) && h.pushes.length === 0, JSON.stringify([h.bodies, h.pushes]));
  t('and only once', (await hourly(w)).bodies.length === 0);

  t('checks still running: nothing is sent', (await go(world([run('success'), run(null, 'engines')]))).bodies.length === 0);
  t('no checks at all: nothing is sent', (await go(world([]))).bodies.length === 0);
  const draft = world([run('success')]); draft.prs[0].isDraft = true;
  const dr = await go(draft);
  t('a draft fix/ pull request is reported too (nothing else would tell of it)', dr.pushes.length === 1 && dr.bodies.length === 0);
  const redDraft = world([done('failure', 90)]); redDraft.prs[0].isDraft = true;
  await go(redDraft);
  t('a failed draft fix/ pull request reaches the coordinator in the hourly check', (await hourly(redDraft)).bodies.length === 1);
  t('its push says draft and does not ask for an approval', dr.pushes.length === 1 && /draft/.test(dr.pushes[0].title) && !/Ready to approve/.test(dr.pushes[0].title), JSON.stringify(dr.pushes));
  t('checks of an older commit: nothing is sent', (await go(world([run('success')]), { env: { WF_HEAD_SHA: 'cd'.repeat(20) } })).bodies.length === 0);
  t('another branch prefix is still ignored', (await go(world([run('success')]), { env: { WF_HEAD_BRANCH: 'chore/x' } })).bodies.length === 0);

  const w2 = world([done('failure', 90)]);
  await go(w2);
  const bad = await hourly(w2, { refuse: true });
  const lost = bad.pushes.filter((p) => p.row === 'wake_failed');
  t('a refused wake turns the step red and tells the phone', bad.res.code === 1 && lost.length === 1, JSON.stringify(bad.pushes));
  t('the phone note names the number, never the branch', /#31/.test(lost[0] ? lost[0].title + lost[0].message : '') && !JSON.stringify(bad.pushes).includes('quiet-branch-name'), JSON.stringify(bad.pushes));
  const kept = (w2.comments['31'] || []).map((c) => c.body).join('\n');
  t('a refused wake leaves no wake marker', !kept.includes(notify.MARKER(SHA, 'fail')) && !kept.includes(ping.MARKER(SHA)), kept);
  const retry = await hourly(w2);
  t('so the wake is sent again, and the failed push is not repeated', retry.bodies.length === 1 && retry.pushes.length === 0, JSON.stringify([retry.bodies, retry.pushes]));

  // ntfy and its fallback refuse the push: it is tried again by the next pass, and the wake still goes once.
  const down = { post: { ok: false, code: 500 }, webhook: (b) => (b.status === 'alert' ? { ok: false, code: 500 } : { ok: true, code: 200 }) };
  const w3 = world([done('failure', 90)]);
  const noPush = await go(w3, down);
  t('a refused push turns the step red', noPush.res.code === 1);
  const second = await go(w3);
  t('a refused push is sent again by the next check, which sends no wake itself', second.pushes.length === 1 && second.bodies.length === 0, JSON.stringify([second.bodies, second.pushes]));
  const third = await hourly(w3);
  t('and the hourly check sends the wake once, with no second push', third.bodies.length === 1 && third.pushes.length === 0, JSON.stringify([third.bodies, third.pushes]));
  const w4 = world([done('failure', 90)]);
  await go(w4, down);
  const fourth = await hourly(w4);
  t('with no other check to finish, the hourly check sends both the refused push and the wake', fourth.pushes.length === 1 && fourth.bodies.length === 1, JSON.stringify([fourth.bodies, fourth.pushes]));

  const night = await go(world([run('failure')]), { now: '2026-12-16T04:00:00Z' });
  t('quiet hours: the push is low priority', night.pushes.length === 1 && night.pushes[0].priority === 2, JSON.stringify(night.pushes));

  const onHold = (checks) => { const x = world(checks); x.prs[0].labels = [{ name: 'hold' }]; return x; };
  t('hold label: the ready push still goes', (await go(onHold([run('success')]))).pushes.length === 1);
  t('hold label: the failed push still goes', (await go(onHold([run('failure')]))).pushes.length === 1);
  const longRun = notify.CASES.find((c) => c.id === 'long_run_held').world.ledgers;
  t('an open long run does not swallow a fix/ alert (its digest does not carry fix/ pull requests)', (await go(world([run('success')], { ledgers: longRun }))).pushes.length === 1);

  /* ---- the hourly sweep ---- */
  const sweepPr = (extra, n) => Object.assign({ number: n || 31, url: `https://github.com/o/r/pull/${n || 31}`, title: 'Tidy a label', isDraft: false, state: 'OPEN', headRefName: n ? `${BRANCH}-${n}` : BRANCH, headRefOid: SHA, createdAt: ago(400), mergeable: 'MERGEABLE', labels: [{ name: 'hold' }] }, extra || {});
  const sweepWorld = (prs, checks, o) => Object.assign({ prs, checkRuns: { [SHA]: checks }, comments: {}, runs: {}, jobs: {}, refs: [], workflowRuns: { 'claude-run.yml': [], 'claude-issue.yml': [], 'claude-notify.yml': [{ id: 4999, name: 'Claude notify', event: 'schedule', status: 'completed', conclusion: 'success', created_at: ago(60) }] } }, o || {});
  const sweep = (sw, o) => go(sw, Object.assign({ gh: notify.fakeGh(sw), env: { EVENT_NAME: 'schedule' } }, o || {}));
  const marksOf = (sw, n) => (sw.comments[n || 31] || []).map((c) => c.body).join('\n');

  const nc = sweepWorld([sweepPr({ createdAt: ago(20) })], []);
  const nc1 = await sweep(nc);
  t('sweep: no checks after 10 minutes buzzes once, high, even with hold', nc1.pushes.length === 1 && nc1.pushes[0].row === 'no_checks' && nc1.pushes[0].priority === 4 && /#31/.test(nc1.pushes[0].message) && /Tidy a label/.test(nc1.pushes[0].message) && nc1.bodies.length === 0, JSON.stringify([nc1.pushes, nc1.logs]));
  t('sweep: no checks leaves a marker, and the next sweep is quiet', marksOf(nc).includes(notify.STATE_MARKER(SHA, 'no_checks')) && (await sweep(nc)).pushes.length === 0, marksOf(nc));

  const st = sweepWorld([sweepPr()], [{ name: 'qa', status: 'in_progress', conclusion: null, started_at: ago(50) }]);
  const st1 = await sweep(st);
  t('sweep: checks pending over 45 minutes buzz once, high, even with hold', st1.pushes.length === 1 && st1.pushes[0].row === 'checks_stuck' && st1.pushes[0].priority === 4 && /#31/.test(st1.pushes[0].message) && /Tidy a label/.test(st1.pushes[0].message) && st1.bodies.length === 0, JSON.stringify([st1.pushes, st1.logs]));
  t('sweep: stuck checks leave a marker, and the next sweep is quiet', marksOf(st).includes(notify.STATE_MARKER(SHA, 'checks_stuck')) && (await sweep(st)).pushes.length === 0, marksOf(st));

  const cf = sweepWorld([sweepPr({ mergeable: 'CONFLICTING' })], [done('success', 300)]);
  const cf1 = await sweep(cf);
  t('sweep: a conflict buzzes once, high, even with hold', cf1.pushes.length === 1 && cf1.pushes[0].row === 'conflict' && cf1.pushes[0].priority === 4 && /#31/.test(cf1.pushes[0].message) && /Tidy a label/.test(cf1.pushes[0].title + cf1.pushes[0].message) && cf1.bodies.length === 0, JSON.stringify([cf1.pushes, cf1.bodies, cf1.logs]));
  t('sweep: the conflict marker stops a second push', marksOf(cf).includes(notify.STATE_MARKER(SHA, 'conflicting')) && (await sweep(cf)).pushes.length === 0, marksOf(cf));

  const lp = sweepWorld([sweepPr()], [done('success', 18)]);
  const lp1 = await sweep(lp);
  t('sweep: green checks the notifier missed are buzzed late and wake nobody', lp1.pushes.length === 1 && lp1.pushes[0].title === 'Late: Ready to approve: Tidy a label' && lp1.bodies.length === 0, JSON.stringify([lp1.pushes, lp1.bodies, lp1.logs]));
  const lp2 = await sweep(lp);
  t('sweep: the late pass is sent once', lp2.pushes.length === 0 && lp2.bodies.length === 0, JSON.stringify([lp2.pushes, lp2.bodies]));
  const lf = await sweep(sweepWorld([sweepPr()], [done('failure', 18)]));
  t('sweep: a failed check the notifier missed is buzzed late, high', lf.pushes.length === 1 && lf.pushes[0].title === 'Late: Checks failed: Tidy a label' && lf.pushes[0].priority === 4 && lf.bodies.length === 1, JSON.stringify(lf.pushes));

  const two = sweepWorld([sweepPr(), sweepPr({}, 32)], [done('failure', 18)]);
  const tw = await sweep(two);
  t('sweep: two missed fix/ pull requests buzz twice and wake the coordinator once', tw.pushes.length === 2 && tw.bodies.length === 1 && /#31/.test(tw.bodies[0].note) && /#32/.test(tw.bodies[0].note), JSON.stringify([tw.pushes, tw.bodies]));
  t('sweep: both get the wake marker once that one wake is accepted', marksOf(two).includes(ping.MARKER(SHA)) && marksOf(two, 32).includes(ping.MARKER(SHA)), marksOf(two, 32));

  const cl = await sweep(sweepWorld([sweepPr({ headRefName: 'claude/held-one', mergeable: 'CONFLICTING' })], [done('success', 300)]));
  t('sweep: a claude/ pull request labeled hold still gets no conflict alert', cl.pushes.length === 0 && cl.bodies.length === 0, JSON.stringify(cl.pushes));

  const said = JSON.stringify(sent) + JSON.stringify([w, w2, w3, nc, st, cf, lp, two].map((x) => x.comments));
  t('no phone push, wake or marker ever names the branch', sent.length > 10 && !said.includes('quiet-branch-name'));

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})();
