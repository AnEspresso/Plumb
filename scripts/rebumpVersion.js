#!/usr/bin/env node
/* node scripts/rebumpVersion.js
 *
 * npm run rebump, but the new version is always main's next patch (2.600.0 on main gives 2.600.1).
 * All the conflict handling, refusals and exit codes are scripts/rebump.js: version lines only, real
 * conflicts are left for a person, nothing is committed. Use it after git merge origin/main.
 * Tests: scripts/harness-tests/rebumpVersion.test.js.
 */
'use strict';
const cp = require('child_process');
const rebump = require('./rebump.js');
const { VERSION_RE, plumbVersion, versionSource } = require('./lib/release.js');

const nextPatch = (v) => { const m = VERSION_RE.exec(v || ''); return m ? `${m[1]}.${m[2]}.${Number(m[3]) + 1}` : null; };

function main(env, log) {
  const git = (args) => cp.spawnSync('git', args, { encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  const ref = git(['rev-parse', '-q', '--verify', 'MERGE_HEAD']).status === 0 ? 'MERGE_HEAD' : (env.REBUMP_THEIRS || 'origin/main');
  const theirs = versionSource((p) => { const r = git(['show', `${ref}:${p}`]); return r.status === 0 ? r.stdout : null; });
  const to = nextPatch(plumbVersion(theirs));
  // With no readable version on main, rebump itself says what is wrong.
  return rebump.main(to ? [to] : [], env, log);
}

if (require.main === module) process.exit(main(process.env));
module.exports = { nextPatch, main };
