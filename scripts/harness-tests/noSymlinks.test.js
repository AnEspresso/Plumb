#!/usr/bin/env node
/* Tests for scripts/noSymlinks.js (no tracked symlinks) and the guards that keep node_modules out of git.
 * Pure Node. The end-to-end cases use a throwaway git repo under the OS temp folder.
 * Run: node scripts/harness-tests/noSymlinks.test.js
 *
 * Why: app/node_modules used to be a committed symlink (git mode 120000) to a path that only exists on one
 * box, so `node sim.js` died at once in every fresh worktree. A symlink in git points at the committer's disk,
 * never at something a clone has, so no tracked symlink is allowed.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { cleanGitEnv } = require('../lib/cleanGitEnv.js');
const { findSymlinks } = require('../noSymlinks.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

/* ---- the parser, on `git ls-files -s` lines ---- */
const LINK = '120000 5e6952f9befe1ead4abb97215788b6469f0411bf 0\tapp/node_modules';
const FILE = '100644 e69de29bb2d1d6434b8b29ae775ad8c2e48c5391 0\tapp/sim.js';
const EXE = '100755 e69de29bb2d1d6434b8b29ae775ad8c2e48c5391 0\tscripts/x.sh';
const SUB = '160000 e69de29bb2d1d6434b8b29ae775ad8c2e48c5391 0\tvendor/mod';
t('no symlink in a normal listing', findSymlinks([FILE, EXE, SUB].join('\n')).length === 0);
t('a 120000 line is found, with its path', JSON.stringify(findSymlinks([FILE, LINK, EXE].join('\n'))) === JSON.stringify(['app/node_modules']));
t('a path with spaces is kept whole', findSymlinks('120000 abc 0\ta dir/my link')[0] === 'a dir/my link');
t('an empty listing is clean', findSymlinks('').length === 0);
t('a file whose name merely contains 120000 is not a symlink', findSymlinks('100644 abc 0\t120000.txt').length === 0);

/* ---- end to end: a real git repo ---- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'nosym-'));
const sh = (args, cwd) => cp.spawnSync(args[0], args.slice(1), { cwd, encoding: 'utf8', env: cleanGitEnv() });
const script = path.join(__dirname, '..', 'noSymlinks.js');
try {
  sh(['git', 'init', '-q'], tmp);
  fs.writeFileSync(path.join(tmp, 'a.txt'), 'x');
  sh(['git', 'add', 'a.txt'], tmp);
  let r = sh(['node', script], tmp);
  t('a repo with only regular files passes', r.status === 0, r.stdout + r.stderr);

  fs.mkdirSync(path.join(tmp, 'app'));
  fs.symlinkSync('/nonexistent/box-only/node_modules', path.join(tmp, 'app', 'node_modules'));
  sh(['git', 'add', '-f', 'app/node_modules'], tmp);
  r = sh(['node', script], tmp);
  t('a staged symlink fails the check', r.status === 1, r.stdout + r.stderr);
  t('the failure names the symlink', /app\/node_modules/.test(r.stdout), r.stdout);

  sh(['git', 'rm', '-q', '--cached', 'app/node_modules'], tmp);
  r = sh(['node', script], tmp);
  t('the same repo passes once the symlink is removed from git', r.status === 0, r.stdout + r.stderr);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

/* ---- this repo, right now ---- */
const here = sh(['node', script], path.join(__dirname, '..', '..'));
t('this repository tracks no symlink', here.status === 0, here.stdout + here.stderr);

/* ---- .gitignore must match a symlink named node_modules (a trailing slash matches directories only) ---- */
const root = path.join(__dirname, '..', '..');
const ignoreLines = fs.readFileSync(path.join(root, '.gitignore'), 'utf8').split('\n').map((l) => l.trim());
t('.gitignore has node_modules with no trailing slash, so a symlink is ignored too', ignoreLines.includes('node_modules'));

/* ---- root package.json: one command runs the sim, and CI's test deps are pinned ---- */
const pkg = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8'));
t('npm run sim runs every part of app/sim.js', pkg.scripts && pkg.scripts.sim === 'node scripts/simParallel.js'
  && /path\.join\(__dirname, 'simShard\.js'\)/.test(fs.readFileSync(path.join(root, 'scripts', 'simParallel.js'), 'utf8')));
const need = ['jsdom', 'puppeteer', 'pixelmatch', 'pngjs', 'axe-core', '@fontsource/fraunces', '@fontsource/source-serif-4', '@fontsource/hanken-grotesk'];
for (const d of need) t('devDependency ' + d + ' is pinned to an exact version', /^\d+\.\d+\.\d+$/.test(((pkg.devDependencies || {})[d]) || ''), String((pkg.devDependencies || {})[d]));

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
