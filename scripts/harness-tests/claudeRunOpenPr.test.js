#!/usr/bin/env node
/* Tests that a Claude run which pushed its branch always ends with a pull request.
 *
 * Why: run 49582105825 pushed claude/morning-2-fix-k1-and-k4-sync-b-49582105825, then ended its turn
 * waiting for a background check, and nothing opened the pull request. Telling Claude to open it is a
 * prose rule that failed more than twice, so the workflow opens it (scripts/claudeRunOpenPr.js) and
 * Claude can no longer end a turn waiting on background work.
 *
 * Proves, with a fake gh and a local webhook (no network beyond 127.0.0.1):
 *   (a) a pushed branch with no pull request gets a pull request against main, labeled hold, whose body holds
 *       Claude's final message and says the harness opened it because Claude did not. It is a real (not draft)
 *       pull request when the Claude job finished, also when Claude's own `gh pr create` was refused with a 401
 *       (the sign-in stops working 60 minutes into a run), and a draft when the Claude job did not finish;
 *   (b) the done ping that follows carries that pull request's URL;
 *   (c) claude-run.yml denies the background-wait tools and tells Claude to run every check in the
 *       foreground, and the step runs in its own job (openpr, never on Claude's runner) with the push token
 *       (github.token as fallback), from main's checkout, before the ping job.
 * Run: node scripts/harness-tests/claudeRunOpenPr.test.js
 */
'use strict';
const fs = require('fs');
const http = require('http');
const path = require('path');

let fails = 0;
const t = (label, ok) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) fails++; };

const ROOT = path.join(__dirname, '..', '..');
const YML = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'claude-run.yml'), 'utf8');
let open;
try { open = require('../claudeRunOpenPr.js'); } catch (e) { open = null; }
let ping;
try { ping = require('../workReadyPing.js'); } catch (e) { ping = null; }
t('scripts/claudeRunOpenPr.js exists', !!open && typeof open.run === 'function');

const BRANCH = 'claude/morning-2-fix-k1-and-k4-sync-b-49582105825';
// Built at run time so the file holds no key-shaped string for gitleaks to flag.
const FAKE_BLOB = ['abcd1234', 'efgh5678'].join('');
const FINAL = 'Nothing yet. Waiting for the monitor\'s notification. cc @someone';

/* A fake gh. `st.pushed`: the branch is on origin. `st.prs`: open pull requests for the branch.
 * `pr create` records its arguments and its body (read from stdin), then the new PR shows up in `pr list`. */
function fakeGh(st) {
  st.calls = [];
  st.created = [];
  return (args, input) => {
    st.calls.push(args.join(' '));
    if (args[0] === 'api') {
      if (st.pushed) return '{}';
      const e = new Error('Not Found (HTTP 404)'); e.status = 1; throw e;
    }
    if (args[0] === 'pr' && args[1] === 'list') return JSON.stringify(st.prs.map((p) => ({ number: p.number, url: p.url, headRefOid: 'abc123' })));
    if (args[0] === 'pr' && args[1] === 'create') {
      if (st.createFails) { const e = new Error('gh: could not create'); e.status = 1; throw e; }
      const pr = { number: 77, url: 'https://github.com/o/r/pull/77' };
      st.created.push({ args, body: String(input || ''), arg: (n) => args[args.indexOf(n) + 1] });
      st.prs.push(pr);
      return pr.url + '\n';
    }
    // The checks of a pull request: st.rollup is the list `gh pr view --json statusCheckRollup` gives (empty: none started).
    // st.startOnReopen: checks appear after the reopen, as they do with the push token. st.reopenFails: reopen fails that many times.
    if (args[0] === 'pr' && args[1] === 'view') return JSON.stringify({ statusCheckRollup: st.rollup || [] });
    if (args[0] === 'pr' && args[1] === 'close') { if (st.closeFails) { const e = new Error('gh: could not close'); e.status = 1; throw e; } st.closed = true; return ''; }
    if (args[0] === 'pr' && args[1] === 'reopen') {
      if (st.reopenFails > 0) { st.reopenFails--; const e = new Error('gh: could not reopen'); e.status = 1; throw e; }
      st.closed = false; st.reopened = (st.reopened || 0) + 1; if (st.startOnReopen) st.rollup = [{ name: 'gitleaks' }]; return '';
    }
    throw new Error('unexpected gh call: ' + args.join(' '));
  };
}
const noSleep = async () => {};
const env = (extra) => Object.assign({ GH_TOKEN: 'x', REPO: 'o/r', BRANCH, JOB_RESULT: 'success', FINAL_MESSAGE: JSON.stringify(FINAL), RUN_URL: 'https://github.com/o/r/actions/runs/49582105825' }, extra || {});

function webhook() {
  const hits = [];
  const srv = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => { data += c; });
    req.on('end', () => { hits.push(JSON.parse(data)); res.statusCode = 200; res.end('{}'); });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, hits, url: `http://127.0.0.1:${srv.address().port}/hook` })));
}

(async () => {
  /* ---- (a) the pull request ---- */
  if (open) {
    const st = { pushed: true, prs: [] };
    const logs = [];
    const code = await open.run(env(), { gh: fakeGh(st), log: (m) => logs.push(String(m)), sleep: noSleep });
    const c = st.created[0];
    t('a pushed branch with no pull request gets exactly one pull request', st.created.length === 1 && code === 0);
    t('a finished run gets a real pull request, not a draft', !!c && !c.args.includes('--draft'));
    t('and its body does not call it a draft', !!c && !/draft/i.test(c.body));
    t('it is against main, from the run branch', !!c && c.arg('--base') === 'main' && c.arg('--head') === BRANCH);
    t('it is labeled hold, so auto-merge skips it', !!c && c.arg('--label') === 'hold');
    t('it is opened for this repository', !!c && c.arg('--repo') === 'o/r');
    t('the body holds Claude\'s final message', !!c && c.body.includes('Waiting for the monitor'));
    t('the body says the harness opened it because Claude did not', !!c && /harness opened this pull request because Claude did not/i.test(c.body));
    t('the body links the run', !!c && c.body.includes('actions/runs/49582105825'));
    t('the final message is fenced so an @name in it notifies no one', !!c && /~~~text\n[\s\S]*@someone[\s\S]*\n~~~/.test(c.body));
    t('the body is passed on stdin, never inside a command line', !!c && !c.args.join(' ').includes('Waiting for the monitor') && c.args.includes('--body-file'));
    t('the log says which pull request it opened', logs.some((l) => l.includes('https://github.com/o/r/pull/77')));

    const s2 = { pushed: true, prs: [{ number: 5, url: 'https://github.com/o/r/pull/5' }] };
    await open.run(env(), { gh: fakeGh(s2), log: () => {}, sleep: noSleep });
    t('a branch that already has a pull request gets no second one', s2.created.length === 0);

    const s3 = { pushed: false, prs: [] };
    const l3 = [];
    const code3 = await open.run(env(), { gh: fakeGh(s3), log: (m) => l3.push(String(m)), sleep: noSleep });
    t('a branch that was never pushed gets no pull request, only the warning', s3.created.length === 0 && code3 === 0 && l3.some((l) => /::warning::/.test(l) && /did not push/.test(l)));

    const s4 = { pushed: true, prs: [], createFails: true };
    const l4 = [];
    const code4 = await open.run(env(), { gh: fakeGh(s4), log: (m) => l4.push(String(m)), sleep: noSleep });
    t('a pull request that cannot be opened is a warning with the compare link, never a red job', code4 === 0 && l4.some((l) => /::warning::/.test(l) && l.includes('compare/main...' + BRANCH)));

    const s5 = { pushed: true, prs: [] };
    await open.run(env({ FINAL_MESSAGE: '' }), { gh: fakeGh(s5), log: () => {}, sleep: noSleep });
    t('with no final message the pull request still opens and says so', s5.created.length === 1 && /no final message/i.test(s5.created[0].body));

    const s6 = { pushed: true, prs: [] };
    await open.run(env({ FINAL_MESSAGE: JSON.stringify(['to', 'ken=', FAKE_BLOB, ' and ', 'ghp', '_', 'a'.repeat(30)].join('')) }), { gh: fakeGh(s6), log: () => {}, sleep: noSleep });
    t('a secret in the final message is masked before it reaches the body', s6.created.length === 1 && !s6.created[0].body.includes('ghp_') && !s6.created[0].body.includes(FAKE_BLOB));

    const s7 = { pushed: true, prs: [] };
    await open.run(env({ BRANCH: 'main; rm -rf /' }), { gh: fakeGh(s7), log: () => {}, sleep: noSleep });
    t('a strange branch name opens nothing', s7.created.length === 0 && s7.calls.length === 0);

    /* ---- the expired sign-in (#551, #719): the branch was pushed, then Claude's own `gh pr create` got a 401 ---- */
    {
      const st = { pushed: true, prs: [] };
      const harnessGh = fakeGh(st);
      // One GitHub, two sign-ins: the App one Claude holds has expired, the one the openpr job holds has not.
      const ghAs = (token) => (args, input) => {
        if (token === 'expired-app-sign-in') { const e = new Error('HTTP 401: Bad credentials'); e.status = 1; throw e; }
        return harnessGh(args, input);
      };
      let refused = '';
      try { ghAs('expired-app-sign-in')(['pr', 'create', '--base', 'main', '--head', BRANCH, '--label', 'hold']); } catch (e) { refused = e.message; }
      t('expired sign-in: Claude\'s own gh pr create is refused with 401 and opens nothing', /401/.test(refused) && st.prs.length === 0);
      const blocked = 'Blocked: the work is finished and pushed, but GitHub rejected this run\'s sign-in (HTTP 401: Bad credentials).';
      await open.run(env({ GH_TOKEN: 'push-sign-in', FINAL_MESSAGE: JSON.stringify(blocked) }), { gh: ghAs('push-sign-in'), log: () => {}, sleep: noSleep });
      const c401 = st.created[0];
      t('expired sign-in: the harness still opens one real, non-draft pull request', st.created.length === 1 && !c401.args.includes('--draft'));
      t('expired sign-in: that pull request has the hold label', !!c401 && c401.arg('--label') === 'hold');
    }

    /* ---- a Claude job that did not finish keeps its draft: the pushed work may be half done ---- */
    for (const result of ['failure', 'cancelled', 'skipped', '']) {
      const st = { pushed: true, prs: [] };
      await open.run(env({ JOB_RESULT: result }), { gh: fakeGh(st), log: () => {}, sleep: noSleep });
      const c = st.created[0];
      t(`a Claude job result of "${result}" still opens a draft labeled hold`, !!c && c.args.includes('--draft') && c.arg('--label') === 'hold' && /This is a draft/.test(c.body));
    }

    /* ---- item 7: a pull request opened by a bot token still gets its checks (close and reopen once) ---- */
    const idx = (calls, re) => calls.findIndex((c) => re.test(c));
    const k1 = { pushed: true, prs: [], rollup: [{ name: 'gitleaks' }] };
    await open.run(env(), { gh: fakeGh(k1), log: () => {}, sleep: noSleep });
    t('checks that start on their own are left alone (no close, no reopen)', k1.created.length === 1 && !k1.calls.some((c) => /^pr (close|reopen)/.test(c)));
    const k2 = { pushed: true, prs: [], rollup: [], startOnReopen: true };
    const kl = [];
    await open.run(env(), { gh: fakeGh(k2), log: (m) => kl.push(String(m)), sleep: noSleep });
    const ci = idx(k2.calls, /^pr close 77 --repo o\/r$/), ri = idx(k2.calls, /^pr reopen 77 --repo o\/r$/);
    t('no checks after the wait: the new pull request is closed and reopened once, in that order', ci > 0 && ri > ci && k2.calls.filter((c) => /^pr (close|reopen)/.test(c)).length === 2 && k2.reopened === 1 && k2.closed === false);
    t('it waits for the checks before it closes anything', k2.calls.filter((c) => /^pr view 77 /.test(c)).length === 6 && idx(k2.calls, /^pr view 77 /) < ci);
    t('and the log says it did so', kl.some((l) => /closes and reopens it once/.test(l)) && kl.some((l) => /Reopened #77/.test(l)));
    const k3 = { pushed: true, prs: [{ number: 5, url: 'https://github.com/o/r/pull/5' }], rollup: [] };
    await open.run(env(), { gh: fakeGh(k3), log: () => {}, sleep: noSleep });
    t('a pull request Claude opened itself is never closed or reopened', !k3.calls.some((c) => /^pr (close|reopen|view)/.test(c)));
    const k4 = { pushed: true, prs: [], rollup: [], reopenFails: 2, startOnReopen: true };
    await open.run(env(), { gh: fakeGh(k4), log: () => {}, sleep: noSleep });
    t('a reopen that fails twice is tried again and the pull request ends up open', k4.reopened === 1 && k4.closed === false);
    const k5 = { pushed: true, prs: [], rollup: [], reopenFails: 99 };
    const l5 = [];
    const code5 = await open.run(env(), { gh: fakeGh(k5), log: (m) => l5.push(String(m)), sleep: noSleep });
    t('a pull request that cannot be reopened is a loud warning with its link, never a red job', code5 === 0 && k5.closed === true && l5.some((l) => /::warning::/.test(l) && /could not be reopened/.test(l) && l.includes('https://github.com/o/r/pull/77')));
    const k6 = { pushed: true, prs: [], rollup: [], closeFails: true };
    const l6 = [];
    await open.run(env(), { gh: fakeGh(k6), log: (m) => l6.push(String(m)), sleep: noSleep });
    t('if it cannot close the pull request it does not try to reopen it', !k6.calls.some((c) => /^pr reopen/.test(c)) && l6.some((l) => /::warning::could not close #77/.test(l)));
    t('the body no longer asks Peter to close and reopen it first', !/To start them, close the pull request and reopen it\./.test(k2.created[0].body) && /closes and reopens a pull request it opened/.test(k2.created[0].body));

    /* ---- (b) the done ping carries the new pull request's URL ---- */
    if (ping) {
      const s8 = { pushed: true, prs: [] };
      const gh = fakeGh(s8);
      await open.run(env(), { gh, log: () => {}, sleep: noSleep });
      const wh = await webhook();
      // The ping job's own fake gh: it sees the pull request the open step made.
      const pingGh = (args) => {
        if (args[0] === 'pr' && args[1] === 'list') return JSON.stringify(s8.prs.map((p) => ({ number: p.number, url: p.url, headRefOid: 'abc123' })));
        if (args[0] === 'pr' && args[1] === 'checks') return JSON.stringify([{ name: 'gitleaks', bucket: 'pass' }]);
        if (args[0] === 'pr' && args[1] === 'view') return JSON.stringify({ files: [{ path: 'scripts/x.js' }] });
        if (args[0] === 'pr' && args[1] === 'comment') return '';
        throw new Error('unexpected gh call: ' + args.join(' '));
      };
      const pe = { GH_TOKEN: 'x', REPO: 'o/r', BRANCH, JOB_RESULT: 'success', TIMED_OUT: 'false', WIP_BRANCH: '', RUN_URL: 'https://github.com/o/r/actions/runs/1',
        SITEPLUMB_WORK_READY_SECRET: 'sekret-value-do-not-print-123', PING_URL: wh.url, WAIT_SECONDS: '5', POLL_SECONDS: '1', PR_FIND_SECONDS: '0' };
      await ping.run(pe, { gh: pingGh, sleep: async () => {}, now: (() => { let x = 0; return () => (x += 1000); })(), log: () => {} });
      wh.srv.close();
      t('the done ping carries the pull request the harness opened', wh.hits.length === 1 && wh.hits[0].pr_url === 'https://github.com/o/r/pull/77' && wh.hits[0].status === 'ready');
    }
  }

  /* ---- (c) the workflow ---- */
  const deny = (YML.match(/--disallowedTools\s+"([^"]*)"/) || [, ''])[1].split(',').map((s) => s.trim());
  ['BashOutput', 'KillShell', 'KillBash', 'Monitor', 'TaskOutput', 'TaskStop'].forEach((tool) => {
    t(`claude-run.yml denies ${tool}, so Claude cannot end a turn waiting on background work`, deny.includes(tool));
  });
  const flat = YML.replace(/\s+/g, ' ');
  t('the prompt tells Claude every check runs in the foreground and the turn ends only after the push and the PR',
    /Run every check in the foreground/i.test(flat) && /turn ends only after the push and the pull request/i.test(flat));
  t('background tasks are switched off for the Claude step', /CLAUDE_CODE_DISABLE_BACKGROUND_TASKS:\s*'?1'?/.test(YML));

  /* The open step runs in its own job (openpr) on a fresh runner, with the push token so the harness pull request
   * gets checks. Never in the Claude job: Claude's step can write GITHUB_ENV and GITHUB_PATH or replace the node
   * binary, and every later step on that runner would run what it left, holding a token that can edit workflows. */
  const lines = YML.split('\n');
  const jobAt = lines.findIndex((l) => /^  openpr:\s*$/.test(l));
  const stepAt = lines.findIndex((l) => /^\s+id:\s*openpr\s*$/.test(l));
  const nextJobAt = lines.findIndex((l, i) => i > jobAt && /^  [A-Za-z0-9_-]+:\s*$/.test(l));
  const claudeAt = lines.findIndex((l) => /uses:\s*anthropics\/claude-code-action@/.test(l));
  t('claude-run.yml has the openpr job, with the open-the-pull-request step (id: openpr) in it', jobAt > 0 && stepAt > jobAt && (nextJobAt < 0 || stepAt < nextJobAt));
  const jobEnd = lines.findIndex((l, i) => i > jobAt && /^  [A-Za-z0-9_-]+:\s*$/.test(l));
  const job = jobAt > 0 ? lines.slice(jobAt, jobEnd > 0 ? jobEnd : undefined).join('\n') : '';
  t('the openpr job is not the Claude job (Claude runs on another runner)', claudeAt > 0 && claudeAt < jobAt && !/anthropics\/claude-code-action/.test(job));
  t('the openpr job waits for the Claude job and runs even when Claude fails', /\n    needs: claude\n/.test(job) && /\n    if: always\(\) && github\.ref == 'refs\/heads\/main'\n/.test(job));
  t('the openpr job checks out main (the default ref), never Claude\'s branch', /actions\/checkout@[0-9a-f]{40}/.test(job) && !/\bref:\s*\S/.test(job) && /persist-credentials: false/.test(job));
  t('the open step uses the push token, with the job token as fallback, so the pull request gets checks', /GH_TOKEN:\s*\$\{\{\s*secrets\.CLAUDE_PUSH_TOKEN \|\| github\.token\s*\}\}/.test(job));
  /* Two lines only: the openpr step, and the "Arm the push credential" step of the Claude job (the Claude job's own push
   * credential, armed before Claude starts and never named after it: scripts/harness-tests/claudePushAuth.test.js). */
  t('the push token is on no other line of claude-run.yml than the openpr step and the push-arming step', YML.split('\n').filter((l) => /CLAUDE_PUSH_TOKEN/.test(l) && !/^\s*#/.test(l)).length === 2);
  t('the open step is told how the Claude job ended, so only a finished run skips the draft', /\n\s+JOB_RESULT:\s*\$\{\{\s*needs\.claude\.result\s*\}\}\s*\n/.test(job));
  t('the open step reads the final message only through an env: line', /FINAL_MESSAGE:\s*\$\{\{\s*needs\.claude\.outputs\.final_message\s*\}\}/.test(job));
  t('there is no ping job: claude-notify.yml starts only after every job here ends, so the pull request exists before the wake', !/^  ping:/m.test(YML));

  /* The step's own command, run for real with a fake gh: it runs main's checkout of the script, finds its sibling
   * (claudeRunFinalMessage.js) and opens the pull request. A failure warns and never fails the job. */
  if (stepAt > 0) {
    const { spawnSync } = require('child_process');
    const os = require('os');
    const runLine = lines.slice(stepAt).find((l) => /^\s+run:\s*\S/.test(l)) || '';
    const cmd = runLine.replace(/^\s+run:\s*/, '');
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpr-'));
    const work = path.join(root, 'work');
    const bin = path.join(root, 'bin');
    fs.mkdirSync(path.join(work, 'scripts'), { recursive: true });
    fs.mkdirSync(bin);
    ['claudeRunOpenPr.js', 'claudeRunFinalMessage.js'].forEach((f) => fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(work, 'scripts', f)));
    const log = path.join(root, 'gh.log');
    // A sign-in named expired-app-sign-in gets the 401 GitHub gives after 60 minutes; the push sign-in works.
    fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/bash\nif [ "$GH_TOKEN" = expired-app-sign-in ]; then echo "HTTP 401: Bad credentials" >&2; exit 1; fi\necho "$*" >> "$GHLOG"\ncase "$1 $2" in "pr list") echo "[]";; "pr create") cat > /dev/null; echo https://github.com/o/r/pull/9;; *) echo "{}";; esac\n', { mode: 0o755 });
    const env = { PATH: bin + path.delimiter + process.env.PATH, HOME: root, GHLOG: log, GH_TOKEN: 'x', REPO: 'o/r', BRANCH, JOB_RESULT: 'success', FINAL_MESSAGE: JSON.stringify('done'), RUN_URL: 'https://github.com/o/r/actions/runs/1', CHECK_WAIT_TRIES: '1' };
    const own = spawnSync('gh', ['pr', 'create', '--base', 'main', '--head', BRANCH, '--label', 'hold'], { encoding: 'utf8', env: Object.assign({}, env, { GH_TOKEN: 'expired-app-sign-in' }) });
    t('the step, run for real: Claude\'s own create with the expired sign-in gets a 401 first', own.status !== 0 && /401/.test(own.stderr));
    const r = spawnSync('bash', ['-c', cmd], { cwd: work, encoding: 'utf8', env });
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    t('the step, run for real, then opens a non-draft pull request labeled hold', r.status === 0 && /pr create --repo o\/r --base main --head claude\/morning-2\S* --label hold /.test(calls), calls);
    t('the step, run for real, closes and reopens it when no checks started', /pr close 9 --repo o\/r\npr reopen 9 --repo o\/r/.test(calls) || /pr close 9 --repo o\/r[\s\S]*pr reopen 9 --repo o\/r/.test(calls), calls);
    fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/bash\nexit 1\n', { mode: 0o755 });
    fs.writeFileSync(path.join(work, 'scripts', 'claudeRunOpenPr.js'), 'process.exit(3);\n');
    const broken = spawnSync('bash', ['-c', cmd], { cwd: work, encoding: 'utf8', env });
    t('the step never fails the job, even when the script does', broken.status === 0 && /::warning::/.test(broken.stdout));
    fs.rmSync(root, { recursive: true, force: true });
  }

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})();
