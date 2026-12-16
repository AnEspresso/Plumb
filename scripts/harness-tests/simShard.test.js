#!/usr/bin/env node
/* Tests for the sharded sim (scripts/simShard.js and scripts/simShardGate.js), issue 250.
 * Pure Node. Run: node scripts/harness-tests/simShard.test.js
 *
 * What it proves: the shards together run every check and every seed of app/sim.js exactly once, and a shard
 * file that is missing, doubled, failing or short of blocks stops the gate.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const shard = require('../simShard.js');
const gate = require('../simShardGate.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

/* A small sim with the same shape: a prelude, a shared-page part, a number of blocks, and the report. */
function fakeSim(n) {
  const L = ['const x=1;', '(async()=>{', 'const promptOK=()=>1;', "S('main-a');", "t('main check 1',true);"];
  for (let k = 0; k < n; k++) {
    L.push("S('before block " + k + "');", 'await (async function(){', "  t('block " + k + " check',true);", '  var seed=' + (1000 + k) + ';', '})();', "t('main check after block " + k + "',true);");
  }
  L.push('/* ════ REPORT ════ */', "console.log('report');", "})().catch(e=>{console.log('FAIL: harness error '+e.message);process.exit(1);});");
  return L.join('\n');
}

/* ---- the cutter ---- */
const s17 = fakeSim(17);
const sp = shard.split(s17);
t('split finds every block and the markers', sp.blocks.length === 17 && sp.pre === 2 && s17.split('\n')[sp.rep].includes('REPORT'));
let threw = '';
try { shard.split('const x=1;\nconst promptOK=1;\nno report here'); } catch (e) { threw = e.message; }
t('a sim with no REPORT marker is refused', /REPORT marker/.test(threw), threw);
threw = '';
try { shard.split(['const promptOK=1;', 'await (async function(){', '/* ════ REPORT ════ */'].join('\n')); } catch (e) { threw = e.message; }
t('a block with no closing line is refused', /no closing line/.test(threw), threw);

/* ---- the plan: each block goes to exactly one shard, for any count, and for blocks added later ---- */
for (const n of [3, 17, 20, 40]) {
  for (const total of [1, 4]) {
    const who = shard.assign(n, total);
    t(n + ' blocks over ' + total + ' shard(s): each block has one shard in range', who.length === n && who.every((w) => w >= 1 && w <= total));
  }
}
t('a block added after the table is tuned stays in shard 1 (it sees what it saw before the split)', shard.assign(20, 4).slice(17).every((w) => w === 1));
t('blocks 5 and 6 (they read the page the shared sections built) are in shard 1', shard.assign(17, 4)[5] === 1 && shard.assign(17, 4)[6] === 1);
let threwPlan = ''; try { shard.assign(17, 3); } catch (e) { threwPlan = e.message; }
t('a shard count with no plan is refused, not guessed', /no plan for 3 shards/.test(threwPlan), threwPlan);

/* ---- coverage: every line of the body (every check, every seed) is in the shard texts exactly once ---- */
const fake = shard.verify(s17);
t('the verify proof passes on a sim of the same shape', fake.problems.length === 0, fake.problems.join(' | '));
for (const total of [4]) {
  const texts = []; for (let i = 1; i <= total; i++) texts.push(shard.build(s17, i, total).text);
  const all = texts.join('\n');
  let once = true;
  for (let k = 0; k < 17; k++) {
    if (all.split("t('block " + k + " check',true);").length !== 2) once = false;
    if (all.split('var seed=' + (1000 + k) + ';').length !== 2) once = false;
  }
  t(total + ' shards: every block check and every seed appears exactly once', once);
  t(total + ' shards: the shared-page checks are in shard 1 only', texts[0].includes("t('main check 1',true);") && texts.slice(1).every((x) => !x.includes("t('main check 1',true);")));
  t(total + ' shards: every shard still has the prelude and the report', texts.every((x) => x.includes('const promptOK=') && x.includes('REPORT') && x.includes('SIM_LABELS')));
}
t('one shard is the whole sim (every line, in order)', shard.build(s17, 1, 1).text.replace(/^if\(process\.env\.SIM_LABELS\).*\n/m, '') === s17);

/* the proof catches a plan that loses or doubles a block */
const keep = shard.TABLE[4].slice();
shard.TABLE[4][3] = 9;
t('a block sent to a shard that does not exist is caught', shard.verify(s17).problems.some((p) => /goes to shard 9|has no block|is in 0 shards/.test(p)));
shard.TABLE[4] = keep.map((w) => (w === 4 ? 3 : w));
t('a plan that leaves a shard empty is caught', shard.verify(s17).problems.some((p) => /shard 4 has no block/.test(p)));
shard.TABLE[4] = keep;
t('the table is back to normal after those cases', shard.verify(s17).problems.length === 0);

/* ---- the real sim ---- */
const real = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'sim.js'), 'utf8');
const rv = shard.verify(real);
t('app/sim.js: ' + rv.blocks + ' blocks, each in exactly one shard, every line of it run once, for 1 and 4 shards', rv.problems.length === 0 && rv.blocks >= 10, rv.problems.slice(0, 3).join(' | '));
{
  const sp2 = shard.split(real);
  const texts = []; for (let i = 1; i <= 4; i++) texts.push(shard.build(real, i, 4).text);
  const all = texts.join('\n');
  const seeds = real.split('\n').slice(sp2.pre + 1, sp2.rep).join('\n').match(/\bseed\s*=\s*\d+|mulberry32\([^)]*\)|\bfor\(let seed=[^;]*/g) || [];
  const seedOnce = seeds.length >= 3 && seeds.every((s) => all.split(s).length - 1 === real.split(s).length - 1);
  t('app/sim.js: every seed (' + seeds.length + ' found) appears in the 4 shards as often as in the sim, none reseeded or dropped', seedOnce);
  const tCalls = (x) => (x.match(/\bt\(/g) || []).length;
  const prelude = tCalls(real.split('\n').slice(0, sp2.pre + 1).join('\n')) + tCalls(real.split('\n').slice(sp2.rep).join('\n'));
  t('app/sim.js: the t( calls in the 4 shards add up to the sim\'s (the prelude and report are in each shard)', tCalls(all) - prelude * 3 === tCalls(real), tCalls(all) + ' / ' + tCalls(real));
}

/* ---- the gate ---- */
const f = (shardNo, total, blocks, of, extra) => Object.assign({ shard: shardNo, total, main: shardNo === 1, blocks, of, passes: ['a', 'b'], failures: [] }, extra || {});
const good = [f(1, 4, 5, 17), f(2, 4, 4, 17), f(3, 4, 4, 17), f(4, 4, 4, 17)];
t('gate: four good shard files pass', gate.check(good, 4).length === 0, gate.check(good, 4).join(' | '));
t('gate: a missing shard is caught', gate.check(good.slice(0, 3), 4).some((p) => /expected 4|shard 4 is missing/.test(p)));
t('gate: a shard reported twice is caught', gate.check([good[0], good[1], good[2], good[2]], 4).some((p) => /reported twice/.test(p)));
t('gate: blocks that were not run are caught', gate.check([f(1, 4, 5, 17), f(2, 4, 4, 17), f(3, 4, 3, 17), f(4, 4, 4, 17)], 4).some((p) => /16 blocks between them, the sim has 17/.test(p)));
t('gate: a block run twice is caught', gate.check([f(1, 4, 5, 17), f(2, 4, 4, 17), f(3, 4, 4, 17), f(4, 4, 5, 17)], 4).some((p) => /18 blocks between them/.test(p)));
t('gate: the shared-page sections run twice is caught', gate.check([f(1, 4, 5, 17), f(2, 4, 4, 17, { main: true }), f(3, 4, 4, 17), f(4, 4, 4, 17)], 4).some((p) => /only shard 1 may|ran 2 times/.test(p)));
t('gate: the shared-page sections not run is caught', gate.check([f(1, 4, 5, 17, { main: false }), f(2, 4, 4, 17), f(3, 4, 4, 17), f(4, 4, 4, 17)], 4).some((p) => /ran 0 times/.test(p)));
t('gate: a failed check is caught', gate.check([f(1, 4, 5, 17, { failures: ['x · broke'] }), f(2, 4, 4, 17), f(3, 4, 4, 17), f(4, 4, 4, 17)], 4).some((p) => /failed check/.test(p)));
t('gate: a shard that ran no checks is caught', gate.check([f(1, 4, 5, 17), f(2, 4, 4, 17, { passes: [] }), f(3, 4, 4, 17), f(4, 4, 4, 17)], 4).some((p) => /ran no checks/.test(p)));
t('gate: files from a different shard count are caught', gate.check([f(1, 3, 5, 17), f(2, 3, 4, 17), f(3, 3, 4, 17), f(4, 3, 4, 17)], 4).some((p) => /there were 3 shards/.test(p)));
t('gate: shards that disagree about the sim size are caught', gate.check([f(1, 4, 5, 17), f(2, 4, 4, 16), f(3, 4, 4, 17), f(4, 4, 4, 17)], 4).some((p) => /disagree/.test(p)));

console.log(fails ? '\nsimShard tests: FAIL (' + fails + ')' : '\nsimShard tests: PASS');
process.exit(fails ? 1 : 0);
