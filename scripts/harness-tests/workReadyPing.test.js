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

  console.log(fails ? `\nworkReadyPing: FAIL (${fails})` : '\nworkReadyPing: PASS');
  process.exit(fails ? 1 : 0);
})();
