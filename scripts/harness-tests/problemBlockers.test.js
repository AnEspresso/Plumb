#!/usr/bin/env node
/* Only a real blocker buzzes Peter. A line of the problem log (claude-problems.md) is a blocker only when it starts with the
 * marker BLOCKER: (after an optional date). Follow-up notes never are. The marker is documented in PLATFORM.md and in the rules
 * the harness gives Claude (claude-run.yml), and both are checked here so the three cannot drift apart.
 * Run: node scripts/harness-tests/problemBlockers.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { isBlocker, blockers, main } = require('../problemBlockers.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

t('a dated BLOCKER: line is a blocker', isBlocker('2026-12-16 BLOCKER: the billing test key is missing. Peter: add the secret.'));
t('a bare BLOCKER: line is a blocker', isBlocker('BLOCKER: the spec is unclear'));
t('a bulleted or bracketed date still counts', isBlocker('- 2026-12-16 BLOCKER: x') && isBlocker('[2026-12-16] BLOCKER: x') && isBlocker('2026-12-16 - BLOCKER: x') && isBlocker('2026-12-16T09:30Z BLOCKER: x'));
t('a follow-up note is not a blocker', !isBlocker('2026-12-16 Follow-up: the money tests found two known issues, listed in RESULTS-MONEY-TESTS.md'));
t('a line that only talks about blockers is not one', !isBlocker('2026-12-16 No blocker today') && !isBlocker('2026-12-16 Blocked: waiting on review') && !isBlocker('see BLOCKER: in the docs') && !isBlocker('2026-12-16 blocker: lower case is not the marker'));
t('the marker must be followed by words', !isBlocker('2026-12-16 BLOCKER:') && !isBlocker('2026-12-16 BLOCKER:   '));
t('empty and missing lines are not blockers', !isBlocker('') && !isBlocker(undefined) && !isBlocker(null));

const LOG = ['2026-12-15 Note: the retry job reads the wrong file name, fixed in 2.591.0', '2026-12-15 BLOCKER: no push token, so a workflow edit cannot be pushed. Peter: set CLAUDE_PUSH_TOKEN.', '2026-12-16 Follow-up: add a test for the cut message', '', '2026-12-16 BLOCKER: the brief says stop on sync changes. Peter: write the brief.', '2026-12-16 Follow-up: nothing else'].join('\n');
t('only the BLOCKER: lines of a log are found, with their line numbers', JSON.stringify(blockers(LOG).map((b) => b.line)) === '[2,5]', JSON.stringify(blockers(LOG)));
t('--after skips the lines already seen, so only a NEW blocker is reported', JSON.stringify(blockers(LOG, 2).map((b) => b.line)) === '[5]' && blockers(LOG, 5).length === 0);
t('a log with only follow-ups has no blocker at all (nothing buzzes)', blockers('2026-12-16 Follow-up: a\n2026-12-16 Note: b\n').length === 0);

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'blk-'));
const f = path.join(dir, 'claude-problems.md');
fs.writeFileSync(f, LOG);
const out = [];
t('the command line prints one "<line>: <text>" per blocker', main([f], (x) => out.push(x)) === 0 && out.length === 2 && /^2: 2026-12-15 BLOCKER:/.test(out[0]) && /^5: /.test(out[1]), out.join('|'));
const o2 = []; main([f, '--after', '5'], (x) => o2.push(x));
t('the command line prints nothing when no blocker is new', o2.length === 0);
const o3 = []; main([f, '--count'], (x) => o3.push(x));
t('--count prints the number', o3.join() === '2');
t('an unreadable file is exit 2, never a silent "no blockers"', main([path.join(dir, 'missing.md')], () => {}) === 2 && main([], () => {}) === 2);
fs.symlinkSync(f, path.join(dir, 'link.md'));
t('a link is never followed', main([path.join(dir, 'link.md')], () => {}) === 2);
fs.rmSync(dir, { recursive: true, force: true });

/* The marker is written down where Claude and the coordinator read it. */
const root = path.join(__dirname, '..', '..');
const platform = fs.readFileSync(path.join(root, 'PLATFORM.md'), 'utf8');
const run = fs.readFileSync(path.join(root, '.github', 'workflows', 'claude-run.yml'), 'utf8');
const rules = fs.readFileSync(path.join(root, 'CLAUDE.md'), 'utf8');
t('PLATFORM.md documents the BLOCKER: marker and the script that reads it', /BLOCKER:/.test(platform) && /scripts\/problemBlockers\.js/.test(platform) && /follow-up/i.test(platform));
t('the rules the harness gives Claude (claude-run.yml) say only a real blocker line starts with BLOCKER:', /BLOCKER:/.test(run) && /(follow-up|note)/i.test(run.slice(run.indexOf('BLOCKER:') - 400, run.indexOf('BLOCKER:') + 600)));
t('CLAUDE.md tells Claude to start a blocker line with BLOCKER:', /BLOCKER:/.test(rules));

console.log(fails ? `\nproblemBlockers: FAIL (${fails})` : '\nproblemBlockers: PASS');
process.exit(fails ? 1 : 0);
