#!/usr/bin/env node
/* Fails if git tracks any symlink (mode 120000).
 *
 * A symlink in git stores a path on the committer's disk. app/node_modules was one, pointing at a folder that
 * existed on one box only, so `node sim.js` died with "Cannot find module" in every fresh worktree or clone.
 * `.gitignore` could not stop it either (node_modules/ with a slash matches folders, not links).
 *
 *   node scripts/noSymlinks.js      exit 0 clean, 1 if any tracked symlink, 2 if git could not be read
 */
'use strict';
const cp = require('child_process');

/* findSymlinks(text of `git ls-files -s`) -> paths whose mode is 120000 */
function findSymlinks(listing) {
  const out = [];
  for (const line of String(listing || '').split('\n')) {
    const m = /^120000 [0-9a-f]+ \d\t(.+)$/.exec(line);
    if (m) out.push(m[1]);
  }
  return out;
}

function main() {
  const r = cp.spawnSync('git', ['ls-files', '-s'], { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (r.status !== 0) { console.error('no-symlinks check could not run: ' + (r.stderr || '').trim()); return 2; }
  const bad = findSymlinks(r.stdout);
  if (!bad.length) { console.log('no tracked symlinks'); return 0; }
  console.log('tracked symlink(s) found; a link points at one machine\'s disk and breaks every fresh clone:');
  for (const p of bad) console.log(' - ' + p);
  console.log('Remove with: git rm --cached <path>   (and install packages with npm ci at the repo root instead)');
  return 1;
}

if (require.main === module) process.exit(main());
module.exports = { findSymlinks };
