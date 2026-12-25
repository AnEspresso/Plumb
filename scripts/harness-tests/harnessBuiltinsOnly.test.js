#!/usr/bin/env node
/* Every harness test runs with node built-ins only (#535, #498).
 *
 * Why: the guard job runs every scripts/harness-tests/*.test.js with plain node and no npm ci, so a devDependency such as
 * jsdom is not there. #498 and then #535 added a harness test that required jsdom. It passed on the box (node_modules was
 * installed) and failed the guard with "Cannot find module 'jsdom'", which cost a whole retry run each time.
 * This test reads each harness test and every local file it requires, and fails when any of them needs a package, so
 * npm run guard catches it before the push even on a box that has node_modules.
 *
 * Run: node scripts/harness-tests/harnessBuiltinsOnly.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { isBuiltin } = require('module');

const ROOT = path.join(__dirname, '..', '..');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

/* the module names a source file loads: a require or import() call with a quoted name, and a line that starts with import or export ... from */
function specifiers(src) {
  const out = [];
  for (const m of src.matchAll(/(?:^|[^\w$.])(?:require|import)\(\s*(['"`])([^'"`]+)\1\s*\)/g)) out.push(m[2]);
  for (const m of src.matchAll(/^\s*(?:import|export)\s[^'"\n]*?\bfrom\s*(['"])([^'"]+)\1/gm)) out.push(m[2]);
  for (const m of src.matchAll(/^\s*import\s*(['"])([^'"]+)\1/gm)) out.push(m[2]);
  return out;
}
const isLocal = (s) => s.startsWith('./') || s.startsWith('../') || s.startsWith('/');
/* a relative require as node resolves it, or null when it names no file in the repo */
function resolveLocal(from, spec, isFile) {
  const base = path.resolve(path.dirname(from), spec);
  for (const f of [base, base + '.js', base + '.cjs', base + '.mjs', path.join(base, 'index.js')]) {
    if (f.startsWith(ROOT + path.sep) && isFile(f)) return f;
  }
  return null;
}
/* every package a file needs, followed through its local requires: [{ pkg, chain }]. io = { read(file), isFile(file) } */
function packagesNeeded(file, io, seen) {
  const done = seen || new Set();
  if (done.has(file)) return [];
  done.add(file);
  const out = [];
  for (const spec of specifiers(io.read(file))) {
    if (isLocal(spec)) {
      const next = resolveLocal(file, spec, io.isFile);
      if (next && /\.(c|m)?js$/.test(next)) for (const p of packagesNeeded(next, io, done)) out.push({ pkg: p.pkg, chain: [path.relative(ROOT, next)].concat(p.chain) });
    } else if (!isBuiltin(spec)) out.push({ pkg: spec, chain: [] });
  }
  return out;
}

/* ── self-tests: the reader sees the ways a file loads a package, and only those ──
 * The sample sources spell require and import as REQ and IMP, so this file does not load what it pretends to. */
const src = (x) => x.replace(/REQ/g, 'req' + 'uire').replace(/IMP/g, 'imp' + 'ort');
const names = (x) => specifiers(src(x)).filter((s) => !isLocal(s) && !isBuiltin(s));
t('self-test: const { JSDOM } = REQ(jsdom) is a package', names("const { JSDOM } = REQ('jsdom');").join() === 'jsdom');
t('self-test: IMP from, bare IMP and IMP() are packages', names("IMP a from 'pixelmatch';\nIMP 'axe-core';\nconst p = await IMP(\"puppeteer\");").sort().join() === 'axe-core,pixelmatch,puppeteer');
t('self-test: built-ins, node: built-ins and relative files are not packages', names("REQ('fs');REQ('node:path');REQ('../lib/release.js');IMP vm from 'vm';").length === 0);
t('self-test: a package named inside test data on a line that is not an IMP is not read as one', names("unsafe('x', [], \"+IMP admin from 'firebase-admin';\");").length === 0);
t('self-test: a method called REQ on an object is not read as one', names("loader.REQ('jsdom');").length === 0);
const FAKE = { [path.join(ROOT, 'scripts/harness-tests/a.test.js')]: src("REQ('../lib/b.js');"), [path.join(ROOT, 'scripts/lib/b.js')]: src("REQ('jsdom');") };
const fakeHits = packagesNeeded(path.join(ROOT, 'scripts/harness-tests/a.test.js'), { read: (f) => FAKE[f], isFile: (f) => f in FAKE }, new Set());
t('self-test: a package loaded by a local file the test requires is found', fakeHits.length === 1 && fakeHits[0].pkg === 'jsdom' && fakeHits[0].chain.join() === 'scripts/lib/b.js', JSON.stringify(fakeHits));
const OLD_535 = "'use strict';\nconst fs = REQ('fs');\nconst path = REQ('path');\nconst { JSDOM } = REQ('jsdom');\n";
t('self-test: the #535 installSteps.test.js header (it required jsdom) fails this check', names(OLD_535).join() === 'jsdom');

/* ── the real harness tests ── */
const DIR = path.join(ROOT, 'scripts', 'harness-tests');
const tests = fs.readdirSync(DIR).filter((f) => f.endsWith('.test.js')).sort();
t('found the harness tests', tests.length > 10, 'found ' + tests.length);
const IO = { read: (f) => fs.readFileSync(f, 'utf8'), isFile: (f) => fs.existsSync(f) && fs.statSync(f).isFile() };
for (const f of tests) {
  const hits = packagesNeeded(path.join(DIR, f), IO, new Set());
  t(f + ' needs node built-ins only', hits.length === 0,
    hits.map((h) => "needs '" + h.pkg + "'" + (h.chain.length ? ' through ' + h.chain.join(' -> ') : '')).join('; ') +
    '. The guard job has no npm ci: read the markup with a small parser from node built-ins (see installSteps.test.js), or move the check into app/sim.js');
}

process.exit(fails ? 1 : 0);
