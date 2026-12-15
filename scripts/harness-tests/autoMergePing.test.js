#!/usr/bin/env node
/* Runs the real "Tell the bot it merged" step of claude-automerge.yml against a local webhook:
 * the body, the Bearer header on stdin, no secret in the output, and a refused ping is only a warning.
 * Run: node scripts/harness-tests/autoMergePing.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const http = require('http');
const { spawn } = require('child_process');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };
const yml = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'claude-automerge.yml'), 'utf8').split('\n');
const at = yml.findIndex((l) => /name:\s*Tell the bot it merged/.test(l));
const runAt = yml.findIndex((l, i) => i > at && /^\s+run:\s*\|\s*$/.test(l));
const indent = yml[runAt + 1].match(/^ */)[0].length;
const lines = [];
for (let i = runAt + 1; i < yml.length && (yml[i].trim() === '' || yml[i].match(/^ */)[0].length >= indent); i++) lines.push(yml[i].slice(indent));
const SCRIPT = lines.join('\n');
const SECRET = ['fake', 'test', 'value'].join('-');

function runStep(status, env) {
  return new Promise((resolve) => {
    const hits = [];
    const srv = http.createServer((req, res) => {
      let d = ''; req.on('data', (c) => { d += c; });
      req.on('end', () => { hits.push({ auth: req.headers.authorization, body: d }); res.statusCode = status; res.end(); });
    });
    srv.listen(0, '127.0.0.1', () => {
      const url = `http://127.0.0.1:${srv.address().port}/h`;
      const p = spawn('bash', ['-c', SCRIPT], { env: Object.assign({ PATH: process.env.PATH, ITEM: 'claude/fix-thing-5', PR_URL: 'https://github.com/o/r/pull/5', FILES: 'TOOLS.md,scripts/x.js', RUN_URL: 'https://github.com/o/r/actions/runs/9', PING_URL: url, SITEPLUMB_WORK_READY_SECRET: SECRET }, env || {}) });
      let out = '';
      p.stdout.on('data', (c) => { out += c; }); p.stderr.on('data', (c) => { out += c; });
      p.on('close', (code) => { srv.close(); resolve({ code, out, hits }); });
    });
  });
}

(async () => {
  t('found the ping step script', SCRIPT.includes('curl'));
  const ok = await runStep(200);
  const body = ok.hits[0] && JSON.parse(ok.hits[0].body);
  t('a merge sends one auto_merged ping with the PR, files and run', ok.code === 0 && ok.hits.length === 1 && body.status === 'auto_merged' && body.source === 'github' && body.item === 'fix-thing-5' && body.pr_url.endsWith('/pull/5') && body.files.join() === 'TOOLS.md,scripts/x.js' && body.checks === 'pass' && body.run_url.endsWith('/9'), JSON.stringify(ok));
  t('the Bearer secret is sent as a header', ok.hits[0].auth === 'Bearer ' + SECRET);
  t('the secret is never in the step output', !ok.out.includes(SECRET));
  const refused = await runStep(500);
  t('a refused ping is a warning, not a failed job (the pull request is merged either way)', refused.code === 0 && /::warning::/.test(refused.out) && !refused.out.includes(SECRET));
  const noUrl = await runStep(200, { PING_URL: '' });
  t('no address variable: skipped with a warning, nothing sent', noUrl.code === 0 && noUrl.hits.length === 0 && /::warning::/.test(noUrl.out));
  console.log(fails ? `\nautoMergePing: FAIL (${fails})` : '\nautoMergePing: PASS');
  process.exit(fails ? 1 : 0);
})();
