#!/usr/bin/env node
/* Every workflow job that installs packages from a lock file (npm ci) sets up a Node version that every one of those
 * packages supports (the engines.node range each package declares in the lock file).
 *
 * Why (PR #286, issue 283): the Rules suite ran on Node 20. rulescheck.js began to boot the real app in jsdom
 * (scripts/lib/appHouseWrite.cjs), and jsdom 31 needs Node ^22.22.2. On Node 20 jsdom's own undici crashed as it loaded
 * (createZstdDecompress is undefined), so the whole suite died before a single rules line ran, while every check passed
 * on a laptop with a newer Node. npm ci only warns about a package's engines, so nothing said why.
 *
 * The check: for each job, the Node major in actions/setup-node (setup-node takes the newest release of that major)
 * against each package in the lock file the job installs (package-lock.json at the repo root, or functions/ for
 * `cd functions && npm ci`). The lock's own root entry counts too: functions/package.json names the Node the server
 * runs on, so its tests run on that Node. A range this file cannot read fails the check instead of passing it.
 *
 * Pure Node, no packages. Run: node scripts/harness-tests/workflowNodeEngines.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

let fails = 0;
const t = (label, ok) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) fails++; };

/* ---- Node version ranges (the npm semver shapes the lock files use), read as intervals [lo, hi) ---- */
const INF = Number.MAX_SAFE_INTEGER;
const num = (a, b, c) => a * 1e6 + b * 1e3 + c;

/* a version or partial version: 22.22.2, v12.22.7, 20, 10.x, 12.*, x, * -> { p: [numbers given], n: count given } */
function ver(s) {
  const m = s.replace(/^v/, '').match(/^(\d+|[xX*])(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?$/);
  if (!m) throw new Error(`cannot read version "${s}"`);
  const p = [];
  for (const g of [m[1], m[2], m[3]]) { if (g === undefined || /^[xX*]$/.test(g)) break; p.push(Number(g)); }
  return p;
}
const lowOf = (p) => num(p[0] || 0, p[1] || 0, p[2] || 0);
/* the first version past every version a partial names: 20 -> 21.0.0, 22.12 -> 22.13.0, 22.12.1 -> 22.12.2 */
function pastOf(p) {
  if (p.length === 0) return INF;
  if (p.length === 1) return num(p[0] + 1, 0, 0);
  if (p.length === 2) return num(p[0], p[1] + 1, 0);
  return num(p[0], p[1], p[2] + 1);
}

/* one comparator -> [lo, hi) */
function comparator(c) {
  const m = c.match(/^(>=|<=|>|<|=|\^|~)?(.*)$/);
  const op = m[1] || '';
  const p = ver(m[2]);
  switch (op) {
    case '>=': return [lowOf(p), INF];
    case '>': return [pastOf(p), INF];
    case '<': return [0, lowOf(p)];
    case '<=': return [0, pastOf(p)];
    case '^': {
      if (!p.length) return [0, INF];
      const lead = p[0] > 0 || p.length === 1 ? 0 : (p[1] > 0 || p.length === 2 ? 1 : 2);
      const up = p.slice(0, lead + 1);
      return [lowOf(p), pastOf(up)];
    }
    case '~': return [lowOf(p), pastOf(p.length > 1 ? p.slice(0, 2) : p)];
    default: return [lowOf(p), pastOf(p)];
  }
}

/* range -> list of intervals (one per || alternative); each alternative is the meet of its comparators */
function intervals(range) {
  const out = [];
  for (const alt of String(range).split('||')) {
    const toks = alt.trim().replace(/(>=|<=|>|<|=|\^|~)\s+/g, '$1').split(/\s+/).filter(Boolean);
    if (toks.includes('-')) throw new Error(`cannot read hyphen range "${range}"`);
    let lo = 0, hi = INF;
    for (const tok of toks) { const [a, b] = comparator(tok); lo = Math.max(lo, a); hi = Math.min(hi, b); }
    out.push([lo, hi]);
  }
  return out;
}

/* does some release of Node major N (N.x.y) fall in the range? setup-node with `node-version: N` takes the newest N.x */
const majorFits = (range, n) => intervals(range).some(([lo, hi]) => Math.max(lo, num(n, 0, 0)) < Math.min(hi, num(n + 1, 0, 0)));

/* ---- workflow jobs: the Node majors each job sets up and the folders it runs npm ci in ---- */
function jobsOf(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const at = lines.findIndex((l) => /^jobs:\s*(#.*)?$/.test(l));
  if (at < 0) return [];
  const jobs = [];
  let cur = null, stepDir = '';
  for (let i = at + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^\S/.test(l) && !l.startsWith('#')) break;
    if (/^\s*#/.test(l)) continue;
    const k = l.match(/^  ([A-Za-z0-9_-]+):\s*(#.*)?$/);
    if (k) { cur = { key: k[1], nodes: [], installs: [] }; jobs.push(cur); stepDir = ''; continue; }
    if (!cur) continue;
    if (/^\s*- /.test(l) && /^ {4,6}- /.test(l)) stepDir = '';
    const wd = l.match(/^\s*working-directory:\s*['"]?([^'"\s#]+)/);
    if (wd) stepDir = wd[1];
    const nv = l.match(/node-version:\s*['"]?([^'",}\s]+)/);
    if (nv) cur.nodes.push(nv[1]);
    if (/\bnpm ci\b/.test(l)) {
      const cd = l.match(/\bcd\s+([^\s&;)]+)\s*&&\s*npm ci\b/);
      cur.installs.push({ dir: cd ? cd[1] : stepDir || '.', line: i + 1 });
    }
  }
  return jobs;
}

/* every problem in one workflow: [message] */
function problems(src, lockOf) {
  const out = [];
  for (const j of jobsOf(src)) {
    if (!j.installs.length) continue;
    if (!j.nodes.length) { out.push(`${j.key}: runs npm ci but sets up no Node version (actions/setup-node node-version)`); continue; }
    for (const nv of j.nodes) {
      if (!/^\d+$/.test(nv)) { out.push(`${j.key}: node-version "${nv}" is not a plain major (write 22, not ${nv})`); continue; }
      const n = Number(nv);
      for (const ins of j.installs) {
        const lock = lockOf(ins.dir);
        if (!lock) { out.push(`${j.key}: npm ci in ${ins.dir} (line ${ins.line}) but no ${ins.dir}/package-lock.json`); continue; }
        for (const [pkg, meta] of Object.entries(lock.packages || {})) {
          const e = meta && meta.engines;
          const range = e && !Array.isArray(e) && typeof e === 'object' ? e.node : undefined;
          if (range === undefined) continue;
          let ok;
          try { ok = majorFits(range, n); } catch (err) { out.push(`${j.key}: ${pkg || '(root)'} engines.node: ${err.message}`); continue; }
          if (!ok) out.push(`${j.key}: Node ${n} but ${pkg || `${ins.dir}/package.json`} needs Node ${range} (npm ci in ${ins.dir}, line ${ins.line})`);
        }
      }
    }
  }
  return out;
}

/* ---- self-test: the reader and the check catch the shape that broke the Rules suite ---- */
t('range: Node 20 does not fit jsdom 31 (^22.22.2 || ^24.15.0 || >=26.0.0)', !majorFits('^22.22.2 || ^24.15.0 || >=26.0.0', 20));
t('range: Node 22 and 24 fit it, 23 and 25 do not', majorFits('^22.22.2 || ^24.15.0 || >=26.0.0', 22) && majorFits('^22.22.2 || ^24.15.0 || >=26.0.0', 24)
  && !majorFits('^22.22.2 || ^24.15.0 || >=26.0.0', 23) && !majorFits('^22.22.2 || ^24.15.0 || >=26.0.0', 25));
t('range: undici >=22.19.0 refuses 20, takes 22', !majorFits('>=22.19.0', 20) && majorFits('>=22.19.0', 22));
t('range: an exact major (functions engines "24") takes only 24', majorFits('24', 24) && !majorFits('24', 22) && !majorFits('24', 26));
t('range: spaces, partials and stars (>= 12, 10.* || >= 12.*, >=0.8.x, *)', majorFits('>= 12', 20) && !majorFits('10.* || >= 12.*', 11)
  && majorFits('10.* || >= 12.*', 10) && majorFits('>=0.8.x', 20) && majorFits('*', 20));
t('range: a gap inside one alternative (>=20.19.0 <22.0.0 || >=22.12.0) takes 20 and 22, refuses 19',
  majorFits('>=20.19.0 <22.0.0 || >=22.12.0', 20) && majorFits('>=20.19.0 <22.0.0 || >=22.12.0', 22) && !majorFits('>=20.19.0 <22.0.0 || >=22.12.0', 19));
t('range: "16 || 14 >=14.17" takes 14 and 16, refuses 15', majorFits('16 || 14 >=14.17', 14) && majorFits('16 || 14 >=14.17', 16) && !majorFits('16 || 14 >=14.17', 15));
t('range: a caret on 0.x stays inside its minor (^0.8.1 refuses 1)', !majorFits('^0.8.1', 1));
let threw = false; try { majorFits('1.2.3 - 2.0.0', 1); } catch (e) { threw = true; }
t('range: a shape it cannot read throws (so the check fails, never passes by mistake)', threw);

const FAKE_LOCK = { '.': { packages: { '': {}, 'node_modules/jsdom': { engines: { node: '^22.22.2 || ^24.15.0 || >=26.0.0' } } } },
  functions: { packages: { '': { engines: { node: '24' } } } } };
const fakeLockOf = (d) => FAKE_LOCK[d === './' ? '.' : d] || null;
const OLD_RULES = [
  'on: { pull_request: {} }', 'jobs:', '  rules:', '    runs-on: ubuntu-latest', '    steps:',
  '      - uses: actions/setup-node@v4', '        with:', '          node-version: 20',
  '      - name: Install', '        run: |', '          npm ci --no-audit --no-fund', '          (cd functions && npm ci --no-audit --no-fund)', ''].join('\n');
const oldP = problems(OLD_RULES, fakeLockOf);
t('self-test: the old Rules job (Node 20, npm ci with jsdom 31) is refused', oldP.some((p) => /Node 20 but node_modules\/jsdom/.test(p)));
t('self-test: ... and so is running the functions tests off the Node the server runs on', oldP.some((p) => /functions\/package\.json needs Node 24/.test(p)));
t('self-test: Node 24 for both installs passes', problems(OLD_RULES.replace('node-version: 20', 'node-version: 24'), fakeLockOf).length === 0);
t('self-test: the inline form (with: { node-version: \'22\' }) is read', problems(['jobs:', '  a:', '    steps:',
  "      - uses: actions/setup-node@v5", "        with: { node-version: '20', cache: 'npm' }", '      - run: npm ci', ''].join('\n'), fakeLockOf).length === 1);
t('self-test: npm ci with no setup-node is refused', problems(['jobs:', '  a:', '    steps:', '      - run: npm ci', ''].join('\n'), fakeLockOf).length === 1);
t('self-test: a job with no npm ci is not checked', problems(['jobs:', '  a:', '    steps:', "      - uses: actions/setup-node@v4", '        with: { node-version: 20 }',
  '      - run: npx --yes firebase-tools@15.31.0 --version', ''].join('\n'), fakeLockOf).length === 0);

/* ---- the real workflows against the real lock files ---- */
const root = path.join(__dirname, '..', '..');
const lockCache = {};
function lockOf(dir) {
  const p = path.join(root, dir, 'package-lock.json');
  if (!(p in lockCache)) lockCache[p] = fs.existsSync(p) ? JSON.parse(fs.readFileSync(p, 'utf8')) : null;
  return lockCache[p];
}
const dir = path.join(root, '.github', 'workflows');
const files = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
t('workflows found', files.length > 20);
let checked = 0;
for (const f of files) {
  const src = fs.readFileSync(path.join(dir, f), 'utf8');
  if (jobsOf(src).some((j) => j.installs.length)) checked++;
  const p = problems(src, lockOf);
  t(`${f}: every npm ci runs on a Node its packages support`, p.length === 0);
  for (const m of p.slice(0, 10)) console.log('       ' + m);
  if (p.length > 10) console.log(`       ... and ${p.length - 10} more`);
}
t('the workflows that run npm ci were found (qa, rules, money)', checked >= 3);

if (fails) { console.error(`\n${fails} check(s) failed`); process.exit(1); }
console.log('\nworkflowNodeEngines: every npm ci runs on a Node its packages support');
