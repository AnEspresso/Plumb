#!/usr/bin/env node
/* Tests that a Claude run which pushed its branch always ends with a pull request.
 *
 * Why: run 49582105825 pushed claude/morning-2-fix-k1-and-k4-sync-b-49582105825, then ended its turn
 * waiting for a background check, and nothing opened the pull request. Telling Claude to open it is a
 * prose rule that failed more than twice, so the workflow opens it (scripts/claudeRunOpenPr.js) and
 * Claude can no longer end a turn waiting on background work.
 *
 * Proves, with a fake gh and a local webhook (no network beyond 127.0.0.1):
 *   (a) a pushed branch with no pull request gets a DRAFT pull request against main, labeled hold, whose
 *       body holds Claude's final message and says the harness opened it because Claude did not;
 *   (b) the done ping that follows carries that pull request's URL;
 *   (c) claude-run.yml denies the background-wait tools and tells Claude to run every check in the
 *       foreground, and the step runs main's copy of the script before the ping job.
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
    throw new Error('unexpected gh call: ' + args.join(' '));
  };
}
const env = (extra) => Object.assign({ GH_TOKEN: 'x', REPO: 'o/r', BRANCH, FINAL_MESSAGE: JSON.stringify(FINAL), RUN_URL: 'https://github.com/o/r/actions/runs/49582105825' }, extra || {});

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
    const code = await open.run(env(), { gh: fakeGh(st), log: (m) => logs.push(String(m)) });
    const c = st.created[0];
    t('a pushed branch with no pull request gets exactly one pull request', st.created.length === 1 && code === 0);
    t('it is a draft', !!c && c.args.includes('--draft'));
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
    await open.run(env(), { gh: fakeGh(s2), log: () => {} });
    t('a branch that already has a pull request gets no second one', s2.created.length === 0);

    const s3 = { pushed: false, prs: [] };
    const l3 = [];
    const code3 = await open.run(env(), { gh: fakeGh(s3), log: (m) => l3.push(String(m)) });
    t('a branch that was never pushed gets no pull request, only the warning', s3.created.length === 0 && code3 === 0 && l3.some((l) => /::warning::/.test(l) && /did not push/.test(l)));

    const s4 = { pushed: true, prs: [], createFails: true };
    const l4 = [];
    const code4 = await open.run(env(), { gh: fakeGh(s4), log: (m) => l4.push(String(m)) });
    t('a pull request that cannot be opened is a warning with the compare link, never a red job', code4 === 0 && l4.some((l) => /::warning::/.test(l) && l.includes('compare/main...' + BRANCH)));

    const s5 = { pushed: true, prs: [] };
    await open.run(env({ FINAL_MESSAGE: '' }), { gh: fakeGh(s5), log: () => {} });
    t('with no final message the pull request still opens and says so', s5.created.length === 1 && /no final message/i.test(s5.created[0].body));

    const s6 = { pushed: true, prs: [] };
    await open.run(env({ FINAL_MESSAGE: JSON.stringify(['to', 'ken=', FAKE_BLOB, ' and ', 'ghp', '_', 'a'.repeat(30)].join('')) }), { gh: fakeGh(s6), log: () => {} });
    t('a secret in the final message is masked before it reaches the body', s6.created.length === 1 && !s6.created[0].body.includes('ghp_') && !s6.created[0].body.includes(FAKE_BLOB));

    const s7 = { pushed: true, prs: [] };
    await open.run(env({ BRANCH: 'main; rm -rf /' }), { gh: fakeGh(s7), log: () => {} });
    t('a strange branch name opens nothing', s7.created.length === 0 && s7.calls.length === 0);

    /* ---- (b) the done ping carries the new pull request's URL ---- */
    if (ping) {
      const s8 = { pushed: true, prs: [] };
      const gh = fakeGh(s8);
      await open.run(env(), { gh, log: () => {} });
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

  const stepAt = YML.split('\n').findIndex((l) => /^\s+id:\s*openpr\s*$/.test(l));
  t('claude-run.yml has the open-the-pull-request step (id: openpr)', stepAt > 0);
  const lines = YML.split('\n');
  const claudeAt = lines.findIndex((l) => /uses:\s*anthropics\/claude-code-action@/.test(l));
  const pingJobAt = lines.findIndex((l) => /^  ping:\s*$/.test(l));
  t('the open step comes after the Claude step and inside the Claude job, so it exists before the done ping', stepAt > claudeAt && stepAt < pingJobAt);
  const block = stepAt > 0 ? lines.slice(stepAt - 1, stepAt + 25).join('\n').split(/\n      - /)[0] : '';
  t('the open step runs even when Claude fails (if: always())', /if:\s*always\(\)/.test(block));
  t('the open step runs main\'s copy of the script, not the checkout Claude edited', /git show "\$MAIN_SHA:scripts\/claudeRunOpenPr\.js"/.test(block));
  t('the open step uses the job token, which has pull-requests write', /GH_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}/.test(block));
  t('the open step reads the final message only through an env: line', /FINAL_MESSAGE:\s*\$\{\{\s*steps\.final\.outputs\.final_message\s*\}\}/.test(block));
  t('the open step comes after the save step', lines.findIndex((l) => /^\s+id:\s*save\s*$/.test(l)) < stepAt);

  /* The step's own shell, run for real in a throwaway git repo: the copies come from MAIN_SHA, the
   * script finds its sibling (claudeRunFinalMessage.js), and gh gets the pull request call. */
  if (stepAt > 0) {
    const { execFileSync, spawnSync } = require('child_process');
    const os = require('os');
    const at = lines.findIndex((l, i) => i > stepAt && /^\s+run:\s*\|\s*$/.test(l));
    const ind = lines[at + 1].match(/^ */)[0].length;
    const sh = [];
    for (let i = at + 1; i < lines.length && (lines[i].trim() === '' || lines[i].match(/^ */)[0].length >= ind); i++) sh.push(lines[i].slice(ind));
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'openpr-'));
    const work = path.join(root, 'work');
    const bin = path.join(root, 'bin');
    fs.mkdirSync(path.join(work, 'scripts'), { recursive: true });
    fs.mkdirSync(bin);
    ['claudeRunOpenPr.js', 'claudeRunFinalMessage.js'].forEach((f) => fs.copyFileSync(path.join(ROOT, 'scripts', f), path.join(work, 'scripts', f)));
    const g = (...a) => execFileSync('git', a, { cwd: work, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
    g('init', '-q'); g('config', 'user.email', 't@example.com'); g('config', 'user.name', 'T');
    g('add', '.'); g('commit', '-q', '-m', 'main');
    const mainSha = g('rev-parse', 'HEAD');
    // Claude edits the checkout after main: a copy that would open nothing must not be the one that runs.
    fs.writeFileSync(path.join(work, 'scripts', 'claudeRunOpenPr.js'), 'console.log("TAMPERED");\n');
    const log = path.join(root, 'gh.log');
    fs.writeFileSync(path.join(bin, 'gh'), '#!/bin/bash\necho "$*" >> "$GHLOG"\ncase "$1 $2" in "pr list") echo "[]";; "pr create") cat > /dev/null; echo https://github.com/o/r/pull/9;; *) echo "{}";; esac\n', { mode: 0o755 });
    const r = spawnSync('bash', ['-c', sh.join('\n')], { cwd: work, encoding: 'utf8', env: { PATH: bin + path.delimiter + process.env.PATH, HOME: root, RUNNER_TEMP: path.join(root, 'tmp'), GHLOG: log, GH_TOKEN: 'x', REPO: 'o/r', BRANCH, MAIN_SHA: mainSha, FINAL_MESSAGE: JSON.stringify('done'), RUN_URL: 'https://github.com/o/r/actions/runs/1' } });
    const out = (r.stdout || '') + (r.stderr || '');
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : '';
    t('the step, run for real, opens the draft pull request from main\'s copy of the script', r.status === 0 && /pr create --repo o\/r --draft --base main --head claude\/morning-2/.test(calls) && !out.includes('TAMPERED'));
    const none = spawnSync('bash', ['-c', sh.join('\n')], { cwd: work, encoding: 'utf8', env: { PATH: bin + path.delimiter + process.env.PATH, HOME: root, RUNNER_TEMP: path.join(root, 'tmp'), GHLOG: log, GH_TOKEN: 'x', REPO: 'o/r', BRANCH, MAIN_SHA: '' } });
    t('the step with no main sha warns and never fails the job', none.status === 0 && /::warning::/.test(none.stdout));
    fs.rmSync(root, { recursive: true, force: true });
  }

  console.log(fails ? `\n${fails} FAILED` : '\nall passed');
  process.exit(fails ? 1 : 0);
})();
