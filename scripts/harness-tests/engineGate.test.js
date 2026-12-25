#!/usr/bin/env node
/* The gate after the engine lanes (scripts/engineGate.js) passes only when the whole cross-engine smoke ran.
 * Pure Node. Run: node scripts/harness-tests/engineGate.test.js
 */
'use strict';
const gate = require('../engineGate.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const keys = ['webkit', 'firefox', 'iphone', 'offline', 'walk'];
const f = (counts, extra) => Object.assign({ keys, counts, failures: [] }, extra || {});
const good = () => [f({ webkit: 10 }), f({ firefox: 10 }), f({ iphone: 20, offline: 5 }), f({ walk: 5 })];
const says = (files, re, floor = 50) => gate.check(files, floor).some((p) => re.test(p));

t('four good files that reach the floor pass', gate.check(good(), 50).length === 0, gate.check(good(), 50).join(' | '));
t('a lane job that left no file is caught', says(good().slice(0, 3), /lane walk did not run/));
t('no files at all is caught', says([], /no lane wrote/));
t('a lane run in two jobs is caught', says(good().concat(f({ walk: 5 })), /lane walk ran in 2 jobs/));
t('a lane that ran no checks is caught', says([f({ webkit: 30 }), f({ firefox: 0 }), f({ iphone: 20, offline: 5 }), f({ walk: 5 })], /lane firefox ran no checks/));
t('fewer checks than the floor is caught', says(good(), /ran 50 checks between them, fewer than 51/, 51));
t('a failed check is caught', says(good().slice(0, 3).concat(f({ walk: 5 }, { failures: ['x broke'] })), /1 failed check/));
t('jobs that disagree about the lanes are caught', says(good().slice(0, 3).concat(f({ walk: 5 }, { keys: ['walk'] })), /disagree/));
t('a missing floor is refused', gate.check(good(), NaN).length === 1);

console.log(fails ? '\nengineGate tests: FAIL (' + fails + ')' : '\nengineGate tests: PASS');
process.exit(fails ? 1 : 0);
