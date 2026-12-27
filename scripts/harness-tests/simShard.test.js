#!/usr/bin/env node
/* Tests for the sharded sim (scripts/simShard.js and scripts/simShardGate.js), issue 250.
 * Pure Node. Run: node scripts/harness-tests/simShard.test.js
 *
 * What it proves: the shards together run every check and every seed of app/sim.js exactly once, and a shard
 * file that is missing, doubled, failing or short of blocks stops the gate.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const parallel = require('../simParallel.js');
const shard = require('../simShard.js');
const gate = require('../simShardGate.js');

let fails = 0;
const count = (arr) => { const m = {}; for (const l of arr) m[l] = (m[l] || 0) + 1; return m; };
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

/* ---- the plan: blocks are named by their section, never by position ---- */
const real = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'sim.js'), 'utf8');
const realPlan = shard.PLAN[4], realPlan7 = shard.PLAN[7], realPart1 = shard.PART1.slice();
delete shard.PLAN[7];   // the seven-part plan names real sections; the small sim below has its own plan for 4
/* a plan for the small sim: block k sits under S('before block k'); block 2 must stay in shard 1 */
const fakePlan = {};
[3, 9, 12].forEach((k, i) => { fakePlan['before block ' + k] = i + 2; });
shard.PLAN[4] = fakePlan;
shard.PART1.splice(0, shard.PART1.length, 'before block 2');
const namesOf = (src) => { const x = shard.split(src); return shard.names(x.lines, x.blocks); };
const shardOf = (src, name) => { const n = namesOf(src); return shard.assign(n, 4)[n.indexOf(name)]; };
const thrown = (fn) => { try { fn(); } catch (e) { return e.message; } return ''; };
t('each block is named by the section it sits under', namesOf(s17).join('|') === Array.from({ length: 17 }, (_, k) => 'before block ' + k).join('|'));
for (const total of [1, 4]) {
  const who = shard.assign(namesOf(s17), total);
  t('17 blocks over ' + total + ' shard(s): each block has one shard in range', who.length === 17 && who.every((w) => w >= 1 && w <= total));
}
t('a block the plan does not name goes to shard 1', shardOf(s17, 'before block 5') === 1 && shardOf(s17, 'before block 9') === 3);
const added = (at, lines) => { const L = s17.split('\n'); L.splice(L.indexOf(at), 0, ...lines); return L.join('\n'); };
const newBlock = ['await (async function(){', "  t('new check',true);", '})();'];
const early = added("S('before block 0');", ["S('new near the top');", ...newBlock]);
t('a block added near the top (the #313 shape) moves no other block: it goes to shard 1 and the rest stay put',
  shardOf(early, 'new near the top') === 1 && [2, 3, 9, 12].every((k) => shardOf(early, 'before block ' + k) === shardOf(s17, 'before block ' + k)));
const twice = added("S('before block 4');", newBlock);
t('a second block under a planned section is refused, not moved with it or in its place', /'before block 3', which 2 blocks sit under/.test(thrown(() => shard.build(twice, 1, 4))), thrown(() => shard.build(twice, 1, 4)));
const renamed = s17.replace("S('before block 9');", "S('renamed');");
t('a renamed section that the plan names is refused', /'before block 9', which no block sits under/.test(thrown(() => shard.build(renamed, 1, 4))), thrown(() => shard.build(renamed, 1, 4)));
t('the verify proof reports it too, so the guard job fails', shard.verify(renamed).problems.some((p) => /before block 9/.test(p)));
const lost = s17.replace("S('before block 2');", "S('renamed');");
t('a section that must be in shard 1 and is gone is refused', /'before block 2', which no block sits under/.test(thrown(() => shard.build(lost, 1, 4))));
fakePlan['before block 2'] = 2;
t('a plan that moves a shard 1 block out of shard 1 is refused', /must run in shard 1/.test(thrown(() => shard.build(s17, 1, 4))));
delete fakePlan['before block 2'];
let threwPlan = thrown(() => shard.assign(namesOf(s17), 3));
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

/* the proof catches a plan that loses a block */
fakePlan['before block 3'] = 9;
t('a block sent to a shard that does not exist is caught', shard.verify(s17).problems.some((p) => /goes to shard 9/.test(p)));
fakePlan['before block 3'] = 2;
Object.keys(fakePlan).forEach((k) => { if (fakePlan[k] === 4) fakePlan[k] = 3; });
t('a plan that leaves a shard empty is caught', shard.verify(s17).problems.some((p) => /shard 4 has no block/.test(p)));
fakePlan['before block 12'] = 4;
t('the plan is back to normal after those cases', shard.verify(s17).problems.length === 0);
shard.PLAN[4] = realPlan;
shard.PLAN[7] = realPlan7;
shard.PART1.splice(0, shard.PART1.length, ...realPart1);

/* ---- the real sim ---- */
const rv = shard.verify(real);
t('app/sim.js: ' + rv.blocks + ' blocks, each in exactly one shard, every line of it run once, for 1, 4 and 7 shards', rv.problems.length === 0 && rv.blocks >= 10, rv.problems.slice(0, 3).join(' | '));
t('the sim runs as ' + shard.DEFAULT_PARTS + ' parts (npm run sim and CI), and the plan for that count exists', shard.DEFAULT_PARTS === 7 && !!shard.PLAN[shard.DEFAULT_PARTS]);
for (const total of [4, 7]) {
  const sp2 = shard.split(real);
  const texts = []; for (let i = 1; i <= total; i++) texts.push(shard.build(real, i, total).text);
  const all = texts.join('\n');
  const seeds = real.split('\n').slice(sp2.pre + 1, sp2.rep).join('\n').match(/\bseed\s*=\s*\d+|mulberry32\([^)]*\)|\bfor\(let seed=[^;]*/g) || [];
  const seedOnce = seeds.length >= 3 && seeds.every((s) => all.split(s).length - 1 === real.split(s).length - 1);
  t('app/sim.js: every seed (' + seeds.length + ' found) appears in the ' + total + ' shards as often as in the sim, none reseeded or dropped', seedOnce);
  const tCalls = (x) => (x.match(/\bt\(/g) || []).length;
  const prelude = tCalls(real.split('\n').slice(0, sp2.pre + 1).join('\n')) + tCalls(real.split('\n').slice(sp2.rep).join('\n'));
  t('app/sim.js: the t( calls in the ' + total + ' shards add up to the sim\'s (the prelude and report are in each shard)', tCalls(all) - prelude * (total - 1) === tCalls(real), tCalls(all) + ' / ' + tCalls(real));
  const labels = (x) => (x.match(/\bt\('[^\n]*/g) || []);
  const wantLabels = count(labels(real.split('\n').slice(sp2.pre + 1, sp2.rep).join('\n')));
  const gotLabels = count(labels(texts.map((x) => x.split('\n').slice(sp2.pre + 1, x.split('\n').length - (real.split('\n').length - sp2.rep) - 1).join('\n')).join('\n')));
  t('app/sim.js: every check line of the sim is in the ' + total + ' shards exactly as often as in the sim', Object.keys(wantLabels).every((l) => gotLabels[l] === wantLabels[l]) && Object.keys(gotLabels).every((l) => wantLabels[l] === gotLabels[l]));
}

/* ---- the privacy check of the house record stays in part 1 (#313 pushed it into part 3, 10 houses instead of 16, all green) ---- */
{
  const mark = "t('house doc: every example house checked with every money and private field set";
  for (const total of [4, 7]) {
    const inPart = Array.from({ length: total }, (_, k) => k + 1).filter((i) => shard.build(real, i, total).text.includes(mark));
    t('app/sim.js: in ' + total + ' parts the privacy check of the house record runs in part 1, after the sections that add the example houses', inPart.join() === '1', 'it runs in part ' + inPart.join());
  }
  t('app/sim.js: the privacy check asks for all 16 houses, so a part with fewer houses fails instead of passing quietly', /money and private field set[^\n]*H\.houses>=16\)/.test(real));
}

/* ---- the gate ---- */
const f = (shardNo, total, blocks, of, extra) => Object.assign({ shard: shardNo, total, main: shardNo === 1, blocks, of, passes: ['a', 'b'], failures: [] }, extra || {});
const good = [f(1, 4, 5, 17), f(2, 4, 4, 17), f(3, 4, 4, 17), f(4, 4, 4, 17)];
const good7 = [f(1, 7, 6, 41), f(2, 7, 5, 41), f(3, 7, 5, 41), f(4, 7, 5, 41), f(5, 7, 6, 41), f(6, 7, 7, 41), f(7, 7, 7, 41)];
t('gate: seven good shard files pass', gate.check(good7, 7).length === 0, gate.check(good7, 7).join(' | '));
t('gate: seven parts that were asked for and only six ran are caught', gate.check(good7.slice(0, 6), 7).some((p) => /expected 7 shard files|shard 7 is missing/.test(p)));
t('gate: four parts checked as if there were seven are caught', gate.check(good, 7).some((p) => /expected 7 shard files/.test(p)));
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

/* ---- a re-run: if an earlier attempt's files sit beside the new ones, the newest attempt of each part counts ---- */
{
  const a = (n, file) => Object.assign({}, file, { attempt: n });
  const failed = f(1, 4, 5, 17, { failures: ['x · broke'] });
  const rerun = [a(1, failed), a(2, good[0]), a(1, good[1]), a(1, good[2]), a(1, good[3])];
  t('gate: a re-run of one part passes on its newest attempt, whatever order the files are read in', gate.check(rerun, 4).length === 0 && gate.check(rerun.slice().reverse(), 4).length === 0, gate.check(rerun, 4).join(' | '));
  const worse = [a(1, good[0]), a(2, failed), a(1, good[1]), a(1, good[2]), a(1, good[3])];
  t('gate: a newest attempt that failed is caught, an older pass does not hide it', gate.check(worse, 4).some((p) => /failed check/.test(p)), gate.check(worse, 4).join(' | '));
  const doubled = [a(1, good[0]), a(1, good[1]), a(1, good[2]), a(1, good[2]), a(1, good[3])];
  t('gate: one attempt that reports a part twice is caught', gate.check(doubled, 4).some((p) => /shard 3 reported twice in attempt 1/.test(p)), gate.check(doubled, 4).join(' | '));
  const oldDoubled = doubled.concat(a(2, good[2]));
  t('gate: a part reported twice by one attempt is still caught when a later attempt exists', gate.check(oldDoubled, 4).some((p) => /shard 3 reported twice in attempt 1/.test(p)), gate.check(oldDoubled, 4).join(' | '));

  /* the command the ritual job runs, over files in a folder: it counts only the newest attempt's checks */
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-attempts-'));
  rerun.forEach((x) => fs.writeFileSync(path.join(dir, 'sim-shard-' + x.shard + '-' + x.attempt + '.json'), JSON.stringify(x)));
  const r = require('child_process').spawnSync(process.execPath, [path.join(__dirname, '..', 'simShardGate.js'), dir, '4'], { encoding: 'utf8' });
  t('gate: the command passes a re-run and counts 8 checks, not the 10 in the folder', r.status === 0 && /, 8 checks passed/.test(r.stdout), r.stdout + r.stderr);
  fs.rmSync(dir, { recursive: true, force: true });

  /* each part writes its attempt number into its own file (GitHub sets GITHUB_RUN_ATTEMPT on every step) */
  const line = shard.build(s17, 1, 1).text.split('\n').find((l) => l.startsWith('if(process.env.SIM_LABELS)'));
  const wrote = (env) => { let out; new Function('process', 'fs', 'passes', 'failures', line)({ env }, { writeFileSync: (_, x) => { out = JSON.parse(x); } }, ['a'], []); return out; };
  t('a part writes the attempt number of the run into its file', wrote({ SIM_LABELS: 'x', GITHUB_RUN_ATTEMPT: '3' }).attempt === 3);
  t('a part run on a computer, with no attempt number, writes attempt 1', wrote({ SIM_LABELS: 'x' }).attempt === 1);
}

/* ---- npm run sim: the parts side by side, then the same gate (scripts/simParallel.js) ---- */
/* A stand-in part. It leaves a mark and waits for every other part's mark, so it can only finish when all of them run at
   the same time, then writes its check list the way a real part does. */
const FAKE_PART = `
const fs = require('fs'), path = require('path');
const [, marks, i, total, fault] = process.argv.map((x, k) => (k === 2 || k === 3 ? Number(x) : x));
fs.writeFileSync(path.join(marks, String(i)), '');
const until = Date.now() + 20000;
(function wait() {
  if (fs.readdirSync(marks).length < total) { if (Date.now() > until) { console.log('the other parts never started'); process.exit(3); } return setTimeout(wait, 20); }
  console.log('part ' + i + ' says hello');
  if (!(fault === 'nolist' && i === 2)) fs.writeFileSync(process.env.SIM_LABELS, JSON.stringify({ shard: i, total, main: i === 1, blocks: 1, of: total, passes: ['a'], failures: fault === 'fails' && i === 3 ? ['x broke'] : [] }));
  process.exit(fault === 'exit' && i === 4 ? 1 : 0);
})();`;
async function sideBySide(fault, total, keep) {
  const marks = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-marks-'));
  const lines = [];
  const code = await parallel.run({ total: total || 4, keep, command: (i, n) => ['-e', FAKE_PART, marks, String(i), String(n), fault || ''], log: (x) => lines.push(x) });
  fs.rmSync(marks, { recursive: true, force: true });
  return { code, out: lines.join('\n') };
}

(async () => {
  const good = await sideBySide();
  t('npm run sim: the 4 parts run at the same time, the gate passes and every part\'s output is printed', good.code === 0 && [1, 2, 3, 4].every((i) => good.out.includes('part ' + i + ' says hello')), good.out);
  const bad = await sideBySide('fails');
  t('npm run sim: a failed check in one part fails the run', bad.code === 1 && /1 failed check/.test(bad.out), bad.out);
  const died = await sideBySide('exit');
  t('npm run sim: a part that ends with an error fails the run, even with a clean check list', died.code === 1 && /part 4 ended with exit code 1/.test(died.out), died.out);
  const silent = await sideBySide('nolist');
  t('npm run sim: a part that leaves no check list fails the run', silent.code === 1 && /shard 2 is missing/.test(silent.out), silent.out);

  /* seven at once, and the check lists kept for the ritual job (CI uploads them): all seven, and no list from an older run */
  const keep = fs.mkdtempSync(path.join(os.tmpdir(), 'sim-keep-'));
  fs.writeFileSync(path.join(keep, 'sim-shard-9.json'), '{}');
  const seven = await sideBySide('', 7, keep);
  const kept = fs.readdirSync(keep).sort();
  t('npm run sim: all 7 parts run at the same time and the gate passes', seven.code === 0 && /ok: 7 parts/.test(seven.out) && [1, 2, 3, 4, 5, 6, 7].every((i) => seven.out.includes('part ' + i + ' says hello')), seven.out);
  t('npm run sim: with SIM_KEEP the 7 check lists stay in the folder, and an old list is cleared', kept.join() === [1, 2, 3, 4, 5, 6, 7].map((i) => 'sim-shard-' + i + '.json').join() && gate.check(gate.readDir(keep), 7).length === 0, kept.join());
  fs.rmSync(keep, { recursive: true, force: true });
  const before = fs.readdirSync(os.tmpdir()).filter((x) => x.startsWith('sim-parts-')).length;
  await sideBySide('', 4);
  t('npm run sim: without SIM_KEEP no check list is left behind', fs.readdirSync(os.tmpdir()).filter((x) => x.startsWith('sim-parts-')).length === before);

  console.log(fails ? '\nsimShard tests: FAIL (' + fails + ')' : '\nsimShard tests: PASS');
  process.exit(fails ? 1 : 0);
})();
