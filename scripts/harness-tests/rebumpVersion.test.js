#!/usr/bin/env node
/* Tests for scripts/rebumpVersion.js: a version-only clash with main ends at main's next patch, and a real
 * conflict is left alone. Run: node scripts/harness-tests/rebumpVersion.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { cleanGitEnv } = require('../lib/cleanGitEnv.js');
const { nextPatch } = require('../rebumpVersion.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + String(extra).slice(0, 600)); } };

t('next patch of 2.600.0 is 2.600.1', nextPatch('2.600.0') === '2.600.1');
t('next patch of 2.600.9 is 2.600.10', nextPatch('2.600.9') === '2.600.10');
t('an unreadable version gives nothing', nextPatch('two') === null && nextPatch(undefined) === null);

const SCRIPT = path.join(__dirname, '..', 'rebumpVersion.js');
const ENV = cleanGitEnv({ GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid', REBUMP_THEIRS: 'main' });
const tmps = [];
const filler = Array.from({ length: 6 }, (_, k) => `// filler ${k}`).join('\n');
const files = (v, sub, work) => ({
  'app/plumb.html': `<!doctype html><link rel="stylesheet" href="plumb.css?v=${v}">\n${filler}\n<script src="plumb.js?v=${v}"></script>\n`,
  'app/plumb.js': `/* the app */\nconst PLUMB_VERSION='${v} - ${sub}';   /* 12/22: ${v}: ${sub}. */\n${filler}\nconst APP_VERSION=1800000000000;\n${filler}\nconst SW_CACHE_EXPECTED='plumb-v${v}';\n${filler}\nconst work='${work}';\n`,
  'app/sw.js': `const CACHE = 'plumb-v${v}';\n`,
  'app/sim.js': `const SIM_VERSION='${v}';\n`,
});

/* A repo where main released 2.601.0 and the branch bumped to its own 2.602.0 from the same 2.600.0. */
function repo(branchWork, mainWork) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'rebumpv-'));
  tmps.push(root);
  const git = (...a) => cp.spawnSync('git', a, { cwd: root, env: ENV, encoding: 'utf8' });
  const commit = (set, msg) => {
    Object.entries(set).forEach(([f, s]) => { fs.mkdirSync(path.dirname(path.join(root, f)), { recursive: true }); fs.writeFileSync(path.join(root, f), s); });
    git('add', '-A'); git('commit', '-qm', msg);
  };
  git('init', '-q', '-b', 'main');
  commit(files('2.600.0', 'Start', 'old'), 'start');
  git('checkout', '-qb', 'feature');
  commit(files('2.602.0', 'Branch words', branchWork), 'branch');
  git('checkout', '-q', 'main');
  commit(files('2.601.0', 'Main words', mainWork), 'main');
  git('checkout', '-q', 'feature');
  const merge = git('merge', 'main');
  const run = () => cp.spawnSync(process.execPath, [SCRIPT], { cwd: root, env: ENV, encoding: 'utf8' });
  const read = (f) => fs.readFileSync(path.join(root, f), 'utf8');
  return { git, merge, run, read };
}

{
  const r = repo('branch work', 'old');
  t('the plain merge conflicts on the version lines', r.merge.status !== 0);
  const out = r.run();
  t('rebumpVersion finishes', out.status === 0, out.stdout + out.stderr);
  const html = r.read('app/plumb.html');
  const code = r.read('app/plumb.js');
  t('plumb.js is at main\'s next patch', code.includes("PLUMB_VERSION='2.601.1 - Branch words'") && code.includes("'plumb-v2.601.1'"), code);
  t('plumb.html asks for the styles and code of that patch', html.includes('href="plumb.css?v=2.601.1"') && html.includes('src="plumb.js?v=2.601.1"') && !html.includes('<<<<<<<'), html);
  t('sw.js and the sim pin moved with it', r.read('app/sw.js').includes('plumb-v2.601.1') && r.read('app/sim.js').includes("SIM_VERSION='2.601.1 - "));
  t('the branch work and both changelog notes stay', code.includes("work='branch work'") && code.includes('Branch words.') && code.includes('Main words.') && !code.includes('<<<<<<<'), code);
}
{
  const r = repo('branch work', 'main work');
  const out = r.run();
  t('a real conflict stops it', out.status === 1, out.stdout + out.stderr);
  const code = r.read('app/plumb.js');
  t('the real conflict is left for a person and nothing is bumped', code.includes('<<<<<<<') && !code.includes('2.601.1'), code);
}

tmps.forEach((d) => fs.rmSync(d, { recursive: true, force: true }));
console.log(fails ? `${fails} FAILED` : 'all rebumpVersion tests passed');
process.exit(fails ? 1 : 0);
