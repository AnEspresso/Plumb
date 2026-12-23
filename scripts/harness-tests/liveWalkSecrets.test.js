#!/usr/bin/env node
/* live-walk.yml's sign-in check asks for exactly the secrets the chosen walk's scripts read: no more (a walk is
 * not blocked by a sign-in it never uses) and no fewer (it does not fail minutes later, after the browser install).
 * Runs the real step in bash. Run: node scripts/harness-tests/liveWalkSecrets.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const cp = require('child_process');

const root = path.join(__dirname, '..', '..');
const yml = fs.readFileSync(path.join(root, '.github', 'workflows', 'live-walk.yml'), 'utf8').replace(/\r\n/g, '\n');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + String(extra).slice(0, 600)); } };

const step = /- name: Check the sign-ins this walk needs\n[\s\S]*?\n {8}run: \|\n((?: {10}.*\n)+)/.exec(yml);
t('live-walk.yml has the sign-in check step', !!step);
const script = step ? step[1].replace(/^ {10}/gm, '') : 'exit 99';
const run = (walk, set) => cp.spawnSync('bash', ['-eo', 'pipefail', '-c', script], { env: Object.assign({ PATH: process.env.PATH, WALK: walk }, set), encoding: 'utf8' });
const asked = (out) => (out.stdout.match(/^ {2}- QA_\w+$/gm) || []).map((l) => l.slice(4)).sort();

const reads = (walk) => {
  const src = fs.readFileSync(path.join(root, 'scripts', walk + '.mjs'), 'utf8');
  return [...src.matchAll(/\bsecret\("(\w+)"\)/g)].map((m) => { const up = m[1].toUpperCase(); return up.startsWith('QA_') ? up : 'QA_' + up; });
};

const options = /options: \[([^\]]*)\]/.exec(yml)[1].split(',').map((x) => x.trim());
const allWalks = /then walks="([^"]+)"/.exec(yml)[1].split(' ');
options.forEach((walk) => {
  const want = [...new Set((walk === 'all' ? allWalks : [walk]).flatMap(reads))].sort();
  const none = run(walk, {});
  t(`${walk}: with no secrets, lists exactly the ${want.length} it reads`, none.status === 1 && asked(none).join() === want.join(), none.stdout + none.stderr);
  const set = Object.fromEntries(want.map((k) => [k, 'x']));
  const ok = run(walk, set);
  t(`${walk}: passes with only those set`, ok.status === 0, ok.stdout + ok.stderr);
  const one = run(walk, Object.assign({}, set, { [want[0]]: '' }));
  t(`${walk}: one missing secret is the only one listed`, one.status === 1 && asked(one).join() === want[0], one.stdout);
});
t('an unknown walk is refused', run('nope', {}).status === 1);

console.log(fails ? `${fails} FAILED` : 'all live walk secret tests passed');
process.exit(fails ? 1 : 0);
