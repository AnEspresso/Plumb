#!/usr/bin/env node
/* Tests for scripts/workReadyPing.js: the one "done" ping.
 * No network beyond 127.0.0.1, no real webhook, no real gh. Run: node scripts/harness-tests/workReadyPing.test.js
 */
'use strict';
const http = require('http');
const ping = require('../workReadyPing.js');

let fails = 0;
const t = (label, ok) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) fails++; };
const SECRET = 'sekret-value-do-not-print-123';

/* A tiny webhook that records what it was sent. */
function server(status) {
  const hits = [];
  const srv = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => { data += c; });
    req.on('end', () => {
      hits.push({ method: req.method, auth: req.headers.authorization, type: req.headers['content-type'], body: data });
      res.statusCode = typeof status === 'function' ? status(hits.length) : status;
      res.end('{}');
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, hits, url: `http://127.0.0.1:${srv.address().port}/hook` })));
}

/* A fake gh. `st.checks` is a list of answers, one per `pr checks` call (the last one repeats). */
function fakeGh(st) {
  st.calls = [];
  st.comments = [];
  let n = 0;
  return (args) => {
    st.calls.push(args.join(' '));
    if (args[0] === 'pr' && args[1] === 'list') return JSON.stringify(st.pr ? [st.pr] : []);
    if (args[0] === 'pr' && args[1] === 'checks') {
      const a = st.checks[Math.min(n++, st.checks.length - 1)];
      // The real gh exits non-zero while checks are pending or failing, but still prints the JSON.
      if (a.some((c) => c.bucket !== 'pass' && c.bucket !== 'skipping')) { const e = new Error('exit 8'); e.stdout = JSON.stringify(a); e.status = 8; throw e; }
      return JSON.stringify(a);
    }
    if (args[0] === 'pr' && args[1] === 'view') return JSON.stringify({ files: (st.files || []).map((p) => ({ path: p })) });
    if (args[0] === 'pr' && args[1] === 'comment') { st.comments.push(args.join(' ')); return ''; }
    throw new Error('unexpected gh call: ' + args.join(' '));
  };
}

const PR = { number: 12, url: 'https://github.com/o/r/pull/12', headRefOid: 'abcdef1234567890' };
const baseEnv = (url, extra) => Object.assign({
  GH_TOKEN: 'x', REPO: 'o/r', BRANCH: 'claude/fix-thing-77', JOB_RESULT: 'success', TIMED_OUT: 'false', WIP_BRANCH: '',
  RUN_URL: 'https://github.com/o/r/actions/runs/77', SITEPLUMB_WORK_READY_SECRET: SECRET, PING_URL: url,
  WAIT_SECONDS: '60', POLL_SECONDS: '1', PR_FIND_SECONDS: '0',
}, extra || {});
const deps = (st, logs) => ({ gh: fakeGh(st), sleep: async () => {}, now: (() => { let x = 0; return () => (x += 1000); })(), log: (m) => logs.push(String(m)) });

(async () => {
  /* ---- checksVerdict ---- */
  t('checks: none at all', ping.checksVerdict([]) === 'none');
  t('checks: all pass', ping.checksVerdict([{ bucket: 'pass' }, { bucket: 'pass' }]) === 'pass');
  t('checks: skipping counts as pass', ping.checksVerdict([{ bucket: 'pass' }, { bucket: 'skipping' }]) === 'pass');
  t('checks: one fail is fail', ping.checksVerdict([{ bucket: 'pass' }, { bucket: 'fail' }]) === 'fail');
  t('checks: a cancelled check is fail', ping.checksVerdict([{ bucket: 'cancel' }]) === 'fail');
  t('checks: pending with a pass is pending', ping.checksVerdict([{ bucket: 'pass' }, { bucket: 'pending' }]) === 'pending');
  t('checks: a fail beats pending (no reason to keep waiting)', ping.checksVerdict([{ bucket: 'pending' }, { bucket: 'fail' }]) === 'fail');

  /* ---- decideStatus ---- */
  const ds = ping.decideStatus;
  t('status: timeout wins', ds({ jobResult: 'cancelled', timedOut: true, pr: PR, checks: 'pass' }) === 'timeout');
  t('status: success + no PR = no_pr', ds({ jobResult: 'success', timedOut: false, pr: null, checks: 'none' }) === 'no_pr');
  t('status: failed job + no PR = failed', ds({ jobResult: 'failure', timedOut: false, pr: null, checks: 'none' }) === 'failed');
  t('status: failed job + PR = failed', ds({ jobResult: 'failure', timedOut: false, pr: PR, checks: 'pass' }) === 'failed');
  t('status: PR with failing checks = failed', ds({ jobResult: 'success', timedOut: false, pr: PR, checks: 'fail' }) === 'failed');
  t('status: PR with passing checks = ready', ds({ jobResult: 'success', timedOut: false, pr: PR, checks: 'pass' }) === 'ready');
  t('status: PR with no checks = ready', ds({ jobResult: 'success', timedOut: false, pr: PR, checks: 'none' }) === 'ready');

  /* ---- buildBody ---- */
  const body = ping.buildBody({ source: 'github', item: 'fix-thing-77', status: 'ready', prUrl: PR.url, checks: 'pass', files: ['a.md'], runUrl: 'r' });
  t('body: the agreed keys', Object.keys(body).sort().join(',') === 'checks,files,item,pr_url,run_url,source,status');
  t('body: no pr_url is null, not missing', ping.buildBody({ source: 'github', item: 'x', status: 'no_pr', checks: 'none', files: [], runUrl: 'r' }).pr_url === null);
  t('body: files are capped at 50', ping.buildBody({ source: 'github', item: 'x', status: 'ready', checks: 'pass', files: Array.from({ length: 80 }, (_, i) => 'f' + i), runUrl: 'r' }).files.length === 50);
  t('body: a wip branch rides along only when there is one', ping.buildBody({ source: 'github', item: 'x', status: 'timeout', checks: 'none', files: [], runUrl: 'r', wipBranch: 'claude/wip-x' }).wip_branch === 'claude/wip-x'
    && !('wip_branch' in body));
  t('body: final_message rides along only when there is one', ping.buildBody({ source: 'github', item: 'x', status: 'failed', checks: 'none', files: [], runUrl: 'r', finalMessage: 'hi' }).final_message === 'hi' && !('final_message' in body));
  t('item name drops the claude/ prefix', ping.itemName('claude/fix-thing-77') === 'fix-thing-77' && ping.itemName('') === 'unknown');

  /* ---- post ---- */
  {
    const s = await server(200);
    const r = await ping.post({ url: s.url, secret: SECRET, body: { a: 1 } });
    t('post: 200 is ok', r.ok === true && r.code === 200);
    t('post: sends the Bearer header and JSON', s.hits[0].auth === 'Bearer ' + SECRET && /json/.test(s.hits[0].type) && s.hits[0].body === '{"a":1}');
    s.srv.close();
    const s2 = await server(500);
    const r2 = await ping.post({ url: s2.url, secret: SECRET, body: {} });
    t('post: 500 is not ok and says the code', r2.ok === false && r2.code === 500);
    s2.srv.close();
    const r3 = await ping.post({ url: 'http://127.0.0.1:1/none', secret: SECRET, body: {}, timeoutMs: 1000 });
    t('post: an unreachable webhook is not ok and never throws or leaks the secret', r3.ok === false && !JSON.stringify(r3).includes(SECRET));
    const r4 = await ping.post({ url: 'http://127.0.0.1:1/none', secret: '', body: {} });
    t('post: no secret means no post', r4.ok === false && /secret/.test(r4.why));
  }

  /* ---- run: the whole ping, as the workflow runs it ---- */
  {
    const s = await server(200); const st = { pr: PR, checks: [[{ bucket: 'pass' }]], files: ['TOOLS.md'] }; const logs = [];
    const code = await ping.run(baseEnv(s.url), deps(st, logs));
    const sent = JSON.parse(s.hits[0].body);
    t('run: a green PR sends exactly one ping', code === 0 && s.hits.length === 1);
    t('run: ready, pass, the PR url, the files, the run url, source github', sent.status === 'ready' && sent.checks === 'pass' && sent.pr_url === PR.url && sent.files[0] === 'TOOLS.md' && sent.run_url.endsWith('/77') && sent.source === 'github' && sent.item === 'fix-thing-77');
    t('run: leaves a marker comment on the PR for the sweep', st.comments.length === 1 && st.comments[0].includes('siteplumb-ping sha=abcdef1234567890'));
    t('run: the secret is never logged or put in a gh argument', !logs.join('\n').includes(SECRET) && !st.calls.join('\n').includes(SECRET));
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: PR, checks: [[{ bucket: 'pending' }], [{ bucket: 'pending' }], [{ bucket: 'pass' }]] }; const logs = [];
    const code = await ping.run(baseEnv(s.url), deps(st, logs));
    t('run: waits through pending checks, then pings once with the result', code === 0 && s.hits.length === 1 && JSON.parse(s.hits[0].body).checks === 'pass' && st.calls.filter((c) => /pr checks/.test(c)).length === 3);
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: PR, checks: [[{ bucket: 'pass' }, { bucket: 'fail' }]] }; const logs = [];
    await ping.run(baseEnv(s.url), deps(st, logs));
    const sent = JSON.parse(s.hits[0].body);
    t('run: failing checks ping failed with checks fail', sent.status === 'failed' && sent.checks === 'fail' && sent.pr_url === PR.url);
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: PR, checks: [[{ bucket: 'pending' }]] }; const logs = [];
    const code = await ping.run(baseEnv(s.url, { WAIT_SECONDS: '5' }), deps(st, logs));
    const sent = JSON.parse(s.hits[0].body);
    t('run: checks still running at the deadline still pings once, ready, with a note', code === 0 && s.hits.length === 1 && sent.status === 'ready' && sent.checks === 'none' && /still running/.test(sent.note));
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: null, checks: [[]] }; const logs = [];
    const code = await ping.run(baseEnv(s.url), deps(st, logs));
    const sent = JSON.parse(s.hits[0].body);
    t('run: a run that opened no PR pings no_pr', code === 0 && s.hits.length === 1 && sent.status === 'no_pr' && sent.pr_url === null && st.comments.length === 0);
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: null, checks: [[]] }; const logs = [];
    await ping.run(baseEnv(s.url, { JOB_RESULT: 'failure' }), deps(st, logs));
    t('run: a failed run with no PR pings failed', JSON.parse(s.hits[0].body).status === 'failed');
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: null, checks: [[]] }; const logs = [];
    await ping.run(baseEnv(s.url, { JOB_RESULT: 'failure', TIMED_OUT: 'true', WIP_BRANCH: 'claude/wip-fix-thing-77' }), deps(st, logs));
    const sent = JSON.parse(s.hits[0].body);
    t('run: a timed-out run pings timeout and names the saved work-in-progress branch', sent.status === 'timeout' && sent.wip_branch === 'claude/wip-fix-thing-77');
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: PR, checks: [[{ bucket: 'pass' }]] }; const logs = [];
    const FM = 'I fixed K1 but could not push. token ghp_' + 'Zx7'.repeat(12);
    await ping.run(baseEnv(s.url, { FINAL_MESSAGE: JSON.stringify(FM) }), deps(st, logs));
    const sent = JSON.parse(s.hits[0].body);
    t('run: the final message rides along as final_message, cleaned again', /could not push/.test(sent.final_message) && !sent.final_message.includes('ghp_Zx7'));
    t('run: every old field is still there with the final message added', ['source', 'item', 'status', 'pr_url', 'checks', 'files', 'run_url'].every((k) => k in sent));
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: null, checks: [[]] }; const logs = [];
    await ping.run(baseEnv(s.url, { JOB_RESULT: 'failure', FINAL_MESSAGE: '{not json "' }), deps(st, logs));
    const sent = JSON.parse(s.hits[0].body);
    t('run: a missing or broken final message still pings, with a plain placeholder', sent.status === 'failed' && typeof sent.final_message === 'string' && /no final message/i.test(sent.final_message));
    s.srv.close();
  }
  {
    const s = await server(500); const st = { pr: PR, checks: [[{ bucket: 'pass' }]] }; const logs = [];
    const code = await ping.run(baseEnv(s.url), deps(st, logs));
    t('run: a refused ping exits 1 (the job goes red) and leaves no marker, so the sweep retries it', code === 1 && st.comments.length === 0 && /500/.test(logs.join('\n')) && !logs.join('\n').includes(SECRET));
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: PR, checks: [[{ bucket: 'pass' }]] }; const logs = [];
    const code = await ping.run(baseEnv(s.url, { SITEPLUMB_WORK_READY_SECRET: '' }), deps(st, logs));
    t('run: no secret set exits 1 and sends nothing', code === 1 && s.hits.length === 0 && /secret/i.test(logs.join('\n')));
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: PR, checks: [[{ bucket: 'pass' }]] }; const logs = [];
    const code = await ping.run(baseEnv('', {}), deps(st, logs));
    t('run: no webhook address set exits 1 and names the repo variable to add', code === 1 && s.hits.length === 0 && /SITEPLUMB_WORK_READY_URL/.test(logs.join('\n')));
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: PR, checks: [[{ bucket: 'pass' }]] }; const logs = [];
    const code = await ping.run(baseEnv(s.url, { BRANCH: 'bad branch; rm -rf /' }), deps(st, logs));
    t('run: a branch name that is not a branch name is refused, not passed to gh', code === 1 && st.calls.length === 0);
    s.srv.close();
  }

  /* ---- item 15: the verdict comes from the required checks only ---- */
  {
    const NAMED = (list) => list.map(([name, bucket]) => ({ name, bucket }));
    t('checks: a report-only check (mutation) that is still running does not make the verdict pending', ping.checksVerdict(ping.requiredOnly(NAMED([['gitleaks', 'pass'], ['guard', 'pass'], ['mutation', 'pending']]))) === 'pass');
    t('checks: a report-only check that failed does not make the verdict fail', ping.checksVerdict(ping.requiredOnly(NAMED([['gitleaks', 'pass'], ['mutation', 'fail']]))) === 'pass');
    t('checks: a required check that failed still fails', ping.checksVerdict(ping.requiredOnly(NAMED([['mutation', 'pass'], ['guard', 'fail']]))) === 'fail');
    t('checks: the job is matched by name, with or without the workflow in front', ping.requiredOnly(NAMED([['Money checks / mutation', 'pending'], ['mutation', 'pending'], ['qa', 'pass']])).length === 1);
    t('checks: only report-only checks means "none" (nothing required reported yet), so the wait goes on', ping.checksVerdict(ping.requiredOnly(NAMED([['mutation', 'pending']]))) === 'none');
    const s = await server(200);
    const st = { pr: PR, checks: [[{ name: 'gitleaks', bucket: 'pass' }, { name: 'guard', bucket: 'pass' }, { name: 'mutation', bucket: 'pending' }]] };
    const logs = []; const naps = [];
    const d = deps(st, logs); d.sleep = async (ms) => { naps.push(ms); };
    const code = await ping.run(baseEnv(s.url), d);
    const sent = JSON.parse((s.hits[0] || { body: '{}' }).body);
    t('run: a green PR with a mutation check still running pings ready at once, with one look at the checks and no waiting (run 49598261630 waited 1,519 s)', code === 0 && sent.status === 'ready' && sent.checks === 'pass' && st.calls.filter((c) => /pr checks/.test(c)).length === 1 && naps.length === 0, JSON.stringify({ sent, naps, calls: st.calls }));
    s.srv.close();
  }
  {
    const s = await server(200);
    const st = { pr: PR, checks: [[{ name: 'gitleaks', bucket: 'pass' }, { name: 'mutation', bucket: 'fail' }]] };
    await ping.run(baseEnv(s.url), deps(st, []));
    const sent = JSON.parse((s.hits[0] || { body: '{}' }).body);
    t('run: a failed report-only check does not turn the ping into failed', sent.status === 'ready' && sent.checks === 'pass', JSON.stringify(sent));
    s.srv.close();
  }
  {
    const s = await server(200);
    const st = { pr: PR, checks: [[{ name: 'gitleaks', bucket: 'pass' }, { name: 'guard', bucket: 'pending' }, { name: 'mutation', bucket: 'pending' }], [{ name: 'gitleaks', bucket: 'pass' }, { name: 'guard', bucket: 'pass' }, { name: 'mutation', bucket: 'pending' }]] };
    await ping.run(baseEnv(s.url), deps(st, []));
    t('run: a required check still running is still waited for', st.calls.filter((c) => /pr checks/.test(c)).length === 2 && JSON.parse(s.hits[0].body).checks === 'pass');
    s.srv.close();
  }

  /* ---- item 2: if the coordinator ping fails, fall back to ntfy ---- */
  const TOPIC = 'topic-do-not-print-4d2b8e';
  {
    const hook = await server(500); const ntfy = await server(200);
    const st = { pr: PR, checks: [[{ name: 'gitleaks', bucket: 'pass' }]] }; const logs = [];
    const code = await ping.run(baseEnv(hook.url, { NTFY_TOPIC: TOPIC, NTFY_URL: ntfy.url.replace(/\/hook$/, '') }), deps(st, logs));
    const push = ntfy.hits[0] ? JSON.parse(ntfy.hits[0].body) : {};
    t('fallback: the coordinator refuses the ping, so ntfy is told once', ntfy.hits.length === 1 && push.topic === TOPIC);
    t('fallback: the push says the coordinator was not told, names the item and status, and links the pull request', /coordinator/i.test(push.title + push.message) && /fix-thing-77/.test(push.title + push.message) && /ready/.test(push.message) && push.click === PR.url, JSON.stringify(push));
    t('fallback: the ping job still exits 1 (a red job, no marker), so the sweep and GitHub mail also catch it', code === 1 && st.comments.length === 0);
    t('fallback: the topic and the secret are in no log line and no gh argument', !logs.join('\n').includes(TOPIC) && !logs.join('\n').includes(SECRET) && !st.calls.join('\n').includes(TOPIC));
    t('fallback: the push never carries the final message (the topic is public)', !JSON.stringify(push).includes('final'));
    hook.srv.close(); ntfy.srv.close();
  }
  {
    const hook = await server(200); const ntfy = await server(200);
    const st = { pr: PR, checks: [[{ name: 'gitleaks', bucket: 'pass' }]] };
    const code = await ping.run(baseEnv(hook.url, { NTFY_TOPIC: TOPIC, NTFY_URL: ntfy.url.replace(/\/hook$/, '') }), deps(st, []));
    t('fallback: a ping that was accepted sends nothing to ntfy', code === 0 && ntfy.hits.length === 0);
    hook.srv.close(); ntfy.srv.close();
  }
  {
    const ntfy = await server(200);
    const st = { pr: PR, checks: [[{ name: 'gitleaks', bucket: 'pass' }]] }; const logs = [];
    const code = await ping.run(baseEnv('http://127.0.0.1:1/none', { NTFY_TOPIC: TOPIC, NTFY_URL: ntfy.url.replace(/\/hook$/, '') }), deps(st, logs));
    t('fallback: an unreachable coordinator also falls back to ntfy', code === 1 && ntfy.hits.length === 1);
    ntfy.srv.close();
  }
  {
    const ntfy = await server(200);
    const st = { pr: PR, checks: [[{ name: 'gitleaks', bucket: 'pass' }]] };
    const code = await ping.run(baseEnv('', { SITEPLUMB_WORK_READY_SECRET: '', NTFY_TOPIC: TOPIC, NTFY_URL: ntfy.url.replace(/\/hook$/, '') }), deps(st, []));
    t('fallback: no coordinator secret or address set also falls back to ntfy', code === 1 && ntfy.hits.length === 1);
    ntfy.srv.close();
  }
  {
    const hook = await server(500); const ntfy = await server(500);
    const st = { pr: PR, checks: [[{ name: 'gitleaks', bucket: 'pass' }]] }; const logs = [];
    const code = await ping.run(baseEnv(hook.url, { NTFY_TOPIC: TOPIC, NTFY_URL: ntfy.url.replace(/\/hook$/, '') }), deps(st, logs));
    t('fallback: both refused exits 1 and says both failed, with no topic', code === 1 && /both/i.test(logs.join('\n')) && !logs.join('\n').includes(TOPIC));
    hook.srv.close(); ntfy.srv.close();
  }
  {
    const hook = await server(500);
    const st = { pr: PR, checks: [[{ name: 'gitleaks', bucket: 'pass' }]] }; const logs = [];
    const code = await ping.run(baseEnv(hook.url, { NTFY_TOPIC: 'bad/topic ' + TOPIC }), deps(st, logs));
    t('fallback: a malformed topic is not used and not printed', code === 1 && !logs.join('\n').includes(TOPIC));
    hook.srv.close();
  }
  {
    const hook = await server(500);
    const st = { pr: PR, checks: [[{ name: 'gitleaks', bucket: 'pass' }]] }; const logs = [];
    const code = await ping.run(baseEnv(hook.url, { NTFY_TOPIC: '' }), deps(st, logs));
    t('fallback: no topic set only logs that there was no second channel', code === 1 && /no NTFY_TOPIC|no second channel/i.test(logs.join('\n')));
    hook.srv.close();
  }

  /* ---- item 3, 7, 11: the ping says what the harness is doing about the stop ---- */
  {
    const s = await server(200); const st = { pr: null, checks: [[]] };
    await ping.run(baseEnv(s.url, { JOB_RESULT: 'failure', RETRY_KIND: 'retry' }), deps(st, []));
    const sent = JSON.parse(s.hits[0].body);
    t('note: an automatic retry is queued, and the coordinator is told not to relaunch', sent.status === 'failed' && /automatic retry/i.test(sent.note) && /not relaunch|do not launch/i.test(sent.note), sent.note);
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: null, checks: [[]] };
    await ping.run(baseEnv(s.url, { JOB_RESULT: 'failure', RETRY_KIND: 'blocked', STOP_REASON: 'usage_limit', BLOCKED_UNTIL: '2026-12-15T23:00:00.000Z' }), deps(st, []));
    const sent = JSON.parse(s.hits[0].body);
    t('note: a usage limit says when it starts again by itself and not to relaunch before then', /usage limit/i.test(sent.note) && /2026-12-15T23:00:00/.test(sent.note) && /not relaunch/i.test(sent.note), sent.note);
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: null, checks: [[]] };
    await ping.run(baseEnv(s.url, { JOB_RESULT: 'failure', STOP_REASON: 'auth', RETRY_KIND: 'none' }), deps(st, []));
    const sent = JSON.parse(s.hits[0].body);
    t('note: a sign-in error says Peter has to renew the login and that nothing was retried', /sign in|sign-in|login/i.test(sent.note) && /not retried/i.test(sent.note), sent.note);
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: null, checks: [[]] };
    await ping.run(baseEnv(s.url, { JOB_RESULT: 'failure', STOP_REASON: 'usage_limit; rm -rf', BLOCKED_UNTIL: 'x"y', RETRY_KIND: 'blocked' }), deps(st, []));
    const sent = JSON.parse(s.hits[0].body);
    t('note: odd values from the Claude job are ignored, not copied into the ping', !/rm -rf|x"y/.test(JSON.stringify(sent)), JSON.stringify(sent));
    s.srv.close();
  }
  {
    const s = await server(200); const st = { pr: PR, checks: [[{ name: 'gitleaks', bucket: 'pass' }]] };
    await ping.run(baseEnv(s.url, { RETRY_KIND: 'none' }), deps(st, []));
    t('note: a good run has no retry note', !('note' in JSON.parse(s.hits[0].body)));
    s.srv.close();
  }

  console.log(fails ? `\nworkReadyPing: FAIL (${fails})` : '\nworkReadyPing: PASS');
  process.exit(fails ? 1 : 0);
})();
