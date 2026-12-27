#!/usr/bin/env node
/* Tests for the wake on a fix/ pull request (scripts/claudeNotify.js). Pure Node, no network, no real webhook.
 * Run: node scripts/harness-tests/claudeNotifyFix.test.js   (also runs in workflow-guard.yml's harness loop)
 *
 * Why: the box sends its finish ping as soon as a run ends, usually while the checks are still running, and says pending.
 * GitHub has to say when they finish. A fix/ pull request's wake carries three things only: number, title and verdict.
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
async function go(w, o) {
  const calls = []; const bodies = []; const pushes = []; const logs = [];
  const res = await notify.notify(env((o || {}).env), {
    gh: fakeGh(w, calls), now: () => Date.parse('2026-12-16T17:00:00Z'), log: (m) => logs.push(m),
    post: async (p) => { pushes.push(p); return { ok: true, code: 200 }; },
    webhook: async (b) => { bodies.push(b); return (o || {}).refuse ? { ok: false, code: 500 } : { ok: true, code: 200 }; },
  });
  return { res, calls, bodies, pushes, logs };
}

(async () => {
  const w = world([run('success'), run('success', 'engines')]);
  const a = await go(w);
  t('green checks on a fix/ pull request wake the coordinator once', a.bodies.length === 1 && a.res.code === 0, JSON.stringify(a.bodies));
  t('the body is exactly number, title and verdict', JSON.stringify(a.bodies[0]) === JSON.stringify({ number: 31, title: 'Tidy a label', checks: 'pass' }), JSON.stringify(a.bodies[0]));
  t('no phone push for it', a.pushes.length === 0);
  const marks = (w.comments['31'] || []).map((c) => c.body).join('\n');
  t('the marker is left, and the old ping marker so the box sweep does not ping again', marks.includes(`sha=${SHA}`) && marks.includes(ping.MARKER(SHA)), marks);
  t('the marker comment does not name the branch', !marks.includes('quiet-branch-name'));
  t('a second check finishing on the same commit sends nothing', (await go(w)).bodies.length === 0);

  w.checks = [run('failure')];
  const f = await go(w);
  t('a new verdict on the same commit is sent', f.bodies.length === 1 && f.bodies[0].checks === 'fail', JSON.stringify(f.bodies));

  t('checks still running: nothing is sent', (await go(world([run('success'), run(null, 'engines')]))).bodies.length === 0);
  t('no checks at all: nothing is sent', (await go(world([]))).bodies.length === 0);
  const draft = world([run('success')]); draft.prs[0].isDraft = true;
  t('a draft fix/ pull request is reported too (nothing else would tell of it)', (await go(draft)).bodies.length === 1);
  t('checks of an older commit: nothing is sent', (await go(world([run('success')]), { env: { WF_HEAD_SHA: 'cd'.repeat(20) } })).bodies.length === 0);
  t('another branch prefix is still ignored', (await go(world([run('success')]), { env: { WF_HEAD_BRANCH: 'chore/x' } })).bodies.length === 0);

  const w2 = world([run('success')]);
  const bad = await go(w2, { refuse: true });
  t('a refused wake turns the step red and tells the phone', bad.res.code === 1 && bad.pushes.length === 1);
  t('the phone note names the number, never the branch', /#31/.test(bad.pushes[0].title + bad.pushes[0].message) && !JSON.stringify(bad.pushes).includes('quiet-branch-name'), JSON.stringify(bad.pushes));
  t('a refused wake leaves no marker, so it can be sent again', !(w2.comments['31'] || []).length && (await go(w2)).bodies.length === 1);

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})();
