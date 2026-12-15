#!/usr/bin/env node
/* Tests for scripts/sweepUnreported.js: the no-LLM daily sweep for PRs nobody was pinged about.
 * Local webhook, fake gh, a temp ledger. Run: node scripts/harness-tests/sweepUnreported.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const sweepMod = require('../sweepUnreported.js');

let fails = 0;
const t = (label, ok) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) fails++; };
const SECRET = 'sweep-secret-do-not-print-456';
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sweep-'));

function server(status) {
  const hits = [];
  const srv = http.createServer((req, res) => {
    let data = '';
    req.on('data', (c) => { data += c; });
    req.on('end', () => { hits.push({ auth: req.headers.authorization, body: JSON.parse(data || '{}') }); res.statusCode = status; res.end('{}'); });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, hits, url: `http://127.0.0.1:${srv.address().port}/hook` })));
}

/* prs: [{number, branch, sha, checks:[bucket...], comments:[body...], files:[...]}] */
function fakeGh(prs) {
  const calls = [];
  const fn = (args) => {
    calls.push(args.join(' '));
    if (args[0] === 'pr' && args[1] === 'list') {
      return JSON.stringify(prs.map((p) => ({ number: p.number, url: `https://github.com/o/r/pull/${p.number}`, headRefName: p.branch, headRefOid: p.sha })));
    }
    const pr = prs.find((p) => String(p.number) === args[2]);
    if (args[0] === 'pr' && args[1] === 'checks') {
      const items = pr.checks.map((b, i) => ({ name: 'c' + i, bucket: b }));
      if (items.some((c) => c.bucket !== 'pass' && c.bucket !== 'skipping')) { const e = new Error('exit 8'); e.stdout = JSON.stringify(items); throw e; }
      return JSON.stringify(items);
    }
    if (args[0] === 'pr' && args[1] === 'view') {
      if (args.includes('comments')) return JSON.stringify({ comments: (pr.comments || []).map((b) => ({ body: b })) });
      return JSON.stringify({ files: (pr.files || []).map((p2) => ({ path: p2 })) });
    }
    throw new Error('unexpected gh call: ' + args.join(' '));
  };
  fn.calls = calls;
  return fn;
}

const PRS = () => [
  { number: 1, branch: 'claude/a', sha: 'aaaaaaa1', checks: ['pass', 'pass'], files: ['a.md'] },
  { number: 2, branch: 'claude/b', sha: 'bbbbbbb2', checks: ['pass', 'pending'] },
  { number: 3, branch: 'claude/c', sha: 'ccccccc3', checks: ['pass'] },
  { number: 4, branch: 'claude/d', sha: 'ddddddd4', checks: ['pass'], comments: ['hi', 'x <!-- siteplumb-ping sha=ddddddd4 --> y'] },
  { number: 5, branch: 'fix/e', sha: 'eeeeeee5', checks: ['fail', 'pass'], files: ['b.js'] },
  { number: 6, branch: 'claude/f', sha: 'fffffff6', checks: [] },
];
const env = (url, ledger, extra) => Object.assign({ ROUTINE_WEBHOOK_SECRET_C8A6F3B36ADE: SECRET, PING_URL: url, SWEEP_LEDGER: ledger }, extra || {});

(async () => {
  t('the default ledger is outside the repo', !path.resolve(sweepMod.DEFAULT_LEDGER).startsWith(path.resolve(__dirname, '..', '..') + path.sep));

  /* ---- a normal sweep ---- */
  {
    const s = await server(200); const ledger = path.join(tmp, 'a.txt'); const logs = [];
    fs.writeFileSync(ledger, '3 ccccccc3 2026-12-14T00:00:00Z box\n');
    const code = await sweepMod.sweep(env(s.url, ledger), [], { gh: fakeGh(PRS()), log: (m) => logs.push(m) });
    const items = s.hits.map((h) => h.body.item).sort();
    t('sweep: pings only finished, not-yet-pinged PRs (1 and 5)', code === 0 && items.join(',') === 'sweep:claude/a,sweep:fix/e');
    const h1 = s.hits.find((h) => h.body.item === 'sweep:claude/a').body;
    const h5 = s.hits.find((h) => h.body.item === 'sweep:fix/e').body;
    t('sweep: green PR is ready/pass, red PR is failed/fail, both source box with url and files', h1.status === 'ready' && h1.checks === 'pass' && h5.status === 'failed' && h5.checks === 'fail' && h1.source === 'box' && h1.pr_url.endsWith('/pull/1') && h1.files[0] === 'a.md');
    t('sweep: auth header is the Bearer secret', s.hits.every((h) => h.auth === 'Bearer ' + SECRET));
    const led = fs.readFileSync(ledger, 'utf8');
    t('sweep: records PR + head SHA in the ledger', /^1 aaaaaaa1 /m.test(led) && /^5 eeeeeee5 /m.test(led) && /^3 ccccccc3 /m.test(led));
    t('sweep: a PR with checks still running is waited on, a PR with no checks is skipped, a marker comment counts as pinged',
      !led.includes('bbbbbbb2') && !led.includes('ffffff') && logs.join('\n').includes('#2') && /running/.test(logs.join('\n')));
    t('sweep: never prints the secret', !logs.join('\n').includes(SECRET));

    s.hits.length = 0; logs.length = 0;
    const again = await sweepMod.sweep(env(s.url, ledger), [], { gh: fakeGh(PRS()), log: (m) => logs.push(m) });
    t('sweep: a second sweep pings nothing (dedupe by PR + head SHA)', again === 0 && s.hits.length === 0);

    const moved = PRS(); moved[2].sha = 'ccccccc9';
    await sweepMod.sweep(env(s.url, ledger), [], { gh: fakeGh(moved), log: () => {} });
    t('sweep: a new head SHA on an already-pinged PR pings again', s.hits.length === 1 && s.hits[0].body.item === 'sweep:claude/c');
    s.srv.close();
  }

  /* ---- dry run ---- */
  {
    const s = await server(200); const ledger = path.join(tmp, 'b.txt'); const logs = [];
    const code = await sweepMod.sweep(env(s.url, ledger, { ROUTINE_WEBHOOK_SECRET_C8A6F3B36ADE: '' }), ['--dry-run'], { gh: fakeGh(PRS()), log: (m) => logs.push(m) });
    t('dry run: lists what it would ping, sends nothing, writes nothing, needs no secret', code === 0 && s.hits.length === 0 && !fs.existsSync(ledger) && /would ping/.test(logs.join('\n')) && /#1/.test(logs.join('\n')));
    s.srv.close();
  }

  /* ---- a refused ping is retried by the next sweep ---- */
  {
    const s = await server(500); const ledger = path.join(tmp, 'c.txt'); const logs = [];
    const code = await sweepMod.sweep(env(s.url, ledger), [], { gh: fakeGh(PRS()), log: (m) => logs.push(m) });
    t('a refused ping exits 1, is not recorded, and never shows the secret', code === 1 && !fs.existsSync(ledger) && !logs.join('\n').includes(SECRET) && /500/.test(logs.join('\n')));
    s.srv.close();
  }

  /* ---- no address ---- */
  {
    const ledger = path.join(tmp, 'e.txt'); const logs = [];
    const e = { ROUTINE_WEBHOOK_SECRET_C8A6F3B36ADE: SECRET, SWEEP_LEDGER: ledger, WORK_READY_URL_FILE: path.join(tmp, 'nope') };
    const code = await sweepMod.sweep(e, [], { gh: fakeGh(PRS()), log: (m) => logs.push(m) });
    t('no webhook address: exits 1 and sends nothing', code === 1 && /webhook address/.test(logs.join('\n')) && !fs.existsSync(ledger));
    const s = await server(200); const f = path.join(tmp, 'url.txt'); fs.writeFileSync(f, s.url + '\n');
    const code2 = await sweepMod.sweep({ ROUTINE_WEBHOOK_SECRET_C8A6F3B36ADE: SECRET, SWEEP_LEDGER: path.join(tmp, 'f.txt'), WORK_READY_URL_FILE: f }, [], { gh: fakeGh(PRS()), log: () => {} });
    t('the address can come from the url file (~/.config/siteplumb/work-ready-url)', code2 === 0 && s.hits.length === 3);
    s.srv.close();
  }

  /* ---- no secret ---- */
  {
    const s = await server(200); const ledger = path.join(tmp, 'd.txt'); const logs = [];
    const code = await sweepMod.sweep(env(s.url, ledger, { ROUTINE_WEBHOOK_SECRET_C8A6F3B36ADE: '' }), [], { gh: fakeGh(PRS()), log: (m) => logs.push(m) });
    t('no secret: exits 1 and sends nothing', code === 1 && s.hits.length === 0 && /secret/i.test(logs.join('\n')));
    s.srv.close();
  }

  console.log(fails ? `\nsweepUnreported: FAIL (${fails})` : '\nsweepUnreported: PASS');
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(fails ? 1 : 0);
})();
