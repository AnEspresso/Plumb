#!/usr/bin/env node
/* Run app/sim.js in parallel shards, with the same checks and the same seeds as the whole sim (issue 250).
 *
 * The sim is one long file. Most of its time is spent waiting on real timers, not computing, so the way to
 * finish sooner is to run its independent parts side by side. Nothing in app/ is changed: this script reads
 * app/sim.js as text, cuts it into pieces and runs the pieces it was asked for.
 *
 * The pieces:
 *   - PRELUDE  the first lines: requires, the check recorder t(), the app page boot and the helpers.
 *   - BLOCKS   each top-level `await (async function(){ ... })();` at column 0. Each one boots its own page
 *              and carries its own seeds (mulberry32, the 4632 and 12345 generators and the fuzz runs sit in
 *              the file as written, so a seed is never reseeded or moved).
 *   - MAIN     everything else, in order: the sections that share one page and one state.
 *   - REPORT   the closing lines that print the totals and set the exit code.
 *
 * Shard 1 runs MAIN plus the BLOCKS assigned to it. Every other shard runs PRELUDE, its BLOCKS and REPORT.
 * Every block is assigned to exactly one shard by the NAME of the section it sits under (the plan below; a block the
 * plan does not name, such as one added later, stays in shard 1 until it is moved on purpose), so the shards together
 * run each check once. `node scripts/simShard.js --verify` proves it without
 * running the sim; on every run scripts/simShardGate.js reads each shard's own file and fails unless all shards ran, no check failed and the blocks add up to the sim's.
 *
 * Use:
 *   node scripts/simShard.js 2/7        run shard 2 of 7 (exit 0 only when every check in it passes; 4 works too)
 *   node scripts/simShard.js --plan 7   show which block lands in which shard
 *   node scripts/simShard.js --verify   static proof that the shards cover every block exactly once
 *   SIM_LABELS=file.json                also write the passing and failing check labels to that file
 * `npm run sim` runs the 7 shards side by side on one machine and then the gate (scripts/simParallel.js), here and in CI;
 * `node app/sim.js` runs the whole sim in one process.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const Module = require('module');

const SIM = path.join(__dirname, '..', 'app', 'sim.js');
const BLOCK_START = /^await \(async function\(\)\{/;
const BLOCK_END = /^\}\)\(\);/;
const PRELUDE_END = /^const promptOK=/;
const REPORT_START = /^\/\* ═+ REPORT ═+ \*\//m;

/* Which shard each block goes to, for 4 shards and for 7. A block is named by the section in force where it starts: the text of
   the last column-0 S('...') line above it. A block the plan does not name goes to shard 1, the shard that also runs
   MAIN, which is always safe: it sees what it saw before the sim was split. Move a block out only after comparing the
   checks, as in the PR for issue 250.

   Never by position. The plan once was a list by position, and a block added near the top of the sim (#313) moved every
   later block onto its neighbor's shard: the privacy check of the house record ran on a fresh page with 10 example
   houses instead of 16, and every check stayed green. So a name here, or in PART1, must belong to exactly one block:
   renaming a section, or adding a second block under it, fails the plan instead of moving a block quietly.

   Timed one block at a time on 4 cores (12/25/2026). The whole sim is about 630 s, of which about 110 s is MAIN. The big
   waits are the money flows on the server copy loop, the offline break-it run and the keep-both checks (about 100 s
   each), then dedupe (50 s), so each of shards 2 to 4 leads with one. Every shard is about 140 to 170 s.

   The plan for 7 is the one CI and `npm run sim` run (DEFAULT_PARTS), all on one machine: a part is mostly waiting on
   timers, so seven side by side finish sooner than four on four machines (docs/audits/2026-12-25-compute-and-wait-wins.md,
   win 1: 4,662 checks in 2m43s to 2m46s on 4 cores). Shard 1 is the longest part: the shared page (about 110 s), the
   privacy check, blocks 0 to 2 and the few blocks that cannot be named (three share one section name, two another).
   Every named block was timed alone on 4 cores (12/26/2026) and shards 2 to 7 hold about 105 s each: the offline
   break-it run (107 s) first, keep-both (96 s), the money server loop (81 s), then the mid-size blocks. The one-bar saves (S2) grew to
   about 200 s, so on 12/27/2026 they got shard 5 alone and the five small blocks beside them (67 s) moved to shard 2. Two checks
   read the clock (the push-token block, under 300 ms and under 2.5 s): if one flakes on a busy machine, move its block
   to the emptiest part. Never loosen the number. */
const PLAN = {
  4: {
    'f2-money-off-crew': 2,
    'break-it fixes A (2.578.0)': 2,
    'dedupe and clear (2.580.0)': 2,
    'crew time off (2.582.0)': 2,
    'break-it run 2: money (2.574.0)': 3,
    'house keep-both and re-sign (2.580.0 pass 2)': 3,
    'site-private (2.581.0)': 3,
    'An update keeps your place and your picks (#698)': 3,
    'Punch list 3 (#461)': 3,
    'false not saved, offline answer': 3,
    'break-it run 3: who is on a house, and notes signed by account (2.575.0)': 4,
    'break-it run 4: offline and a bad signal (2.576.0)': 4,
    'copy and polish (2.579.0)': 4,
    'money flows (behavior)': 4,
    'company owner': 4,
    'first sign-in screens wait for an open form': 4,
  },
  7: {
    'break-it run 4: offline and a bad signal (2.576.0)': 2,
    'F3 a crew with only a link opens it with no signal': 2,
    'crew time off (2.582.0)': 2,
    'v2 audit: closed links and crew dollars': 2,
    'company owner': 2,
    'a homeowner invite link opens a join page': 2,
    'full phone, one save per open': 2,
    'house keep-both and re-sign (2.580.0 pass 2)': 3,
    'Punch list 1 (#456)': 3,
    'S8 crew Field Notes and the one shared chip (#436)': 3,
    'An update keeps your place and your picks (#698)': 3,
    'break-it fixes A (2.578.0)': 3,
    'f2-money-off-crew': 4,
    'false not saved, offline answer': 4,
    'C5 first open with no signal': 4,
    'the first open of a new account': 4,
    'each browser tab keeps its own book (#706)': 4,
    'break-it run 3: who is on a house, and notes signed by account (2.575.0)': 4,
    'S2: a save on one bar never replaces a newer edit': 5,
    'S2 budget lines, logged costs and contracts on two phones': 4,
    'dedupe and clear (2.580.0)': 6,
    'Punch list 3 (#461)': 6,
    'S8: losing the sign-in during a save keeps the unsent edits': 6,
    'C8 Back closes the top sheet': 6,
    'copy and polish (2.579.0)': 6,
    'first sign-in screens wait for an open form': 6,
    'the photo of a note is never replaced by mistake': 6,
    'money flows (behavior)': 7,
    'people on a house after later saves': 7,
    'site-private (2.581.0)': 7,
    'S6 a half-written Field Note and its photo survive the app closing and an update': 7,
    'A8 a half-typed Field Note survives Back and a tap outside': 7,
    'C9 a notification tap opens what it is about': 7,
    'break-it run 2: money (2.574.0)': 7,
  },
};
/* How many parts `npm run sim` and CI run. The ritual gate in .github/workflows/qa.yml counts the same number
   (scripts/workflowGuard.test.js fails when the two differ). */
const DEFAULT_PARTS = 7;
/* Blocks that read the page the shared sections built, so they MUST run in shard 1. The privacy check of the house record
   looks at every example house: 16 there, 10 on a fresh page (app/sim.js asks for all 16). */
const PART1 = ['break-it run 1: privacy by role (2.573.0)'];

function split(src) {
  const lines = src.split('\n');
  const pre = lines.findIndex((l) => PRELUDE_END.test(l));
  const rep = lines.findIndex((l) => /^\/\* ═+ REPORT ═+ \*\//.test(l));
  if (pre < 0 || rep < 0) throw new Error('app/sim.js no longer has the prelude marker (const promptOK=) or the REPORT marker');
  const blocks = [];
  let start = -1;
  for (let i = pre + 1; i < rep; i++) {
    if (start < 0 && BLOCK_START.test(lines[i])) start = i;
    else if (start >= 0 && BLOCK_END.test(lines[i])) { blocks.push([start, i]); start = -1; }
  }
  if (start >= 0) throw new Error('a top-level block starting at line ' + (start + 1) + ' of app/sim.js has no closing line');
  return { lines, pre, rep, blocks };
}

/* The check labels are written to the file named by SIM_LABELS, with what this shard was meant to run, so the gate
   (scripts/simShardGate.js) can prove from the shards' own files that every block ran once. The file also says which
   attempt of the run wrote it (GITHUB_RUN_ATTEMPT), so after a re-run the gate reads the newest one. The line goes in
   front of the REPORT line, which prints the totals and exits. */
function withDump(text, meta) {
  return text.replace(REPORT_START, (m) =>
    'if(process.env.SIM_LABELS)fs.writeFileSync(process.env.SIM_LABELS,JSON.stringify(Object.assign(' + JSON.stringify(meta) + ',{attempt:Number(process.env.GITHUB_RUN_ATTEMPT)||1,passes:passes,failures:failures})));\n' + m);
}

/* The section name in force where a block starts: the last S('...') line before it. A block that does not name
   its own section would otherwise label its checks with no section when it runs apart from the sections before it. */
function sectionLine(lines, start) {
  for (let i = start - 1; i >= 0; i--) if (/^S\('/.test(lines[i])) return lines[i];
  return '';
}

/* The name of every block, for the plan: the text inside that S('...') line. */
function names(lines, blocks) {
  return blocks.map(([a]) => { const m = /^S\('((?:[^'\\]|\\.)*)'\)/.exec(sectionLine(lines, a)); return m ? m[1] : ''; });
}

/* shard (1 based) of every block, from the blocks' names */
function assign(blockNames, total) {
  if (total === 1) return blockNames.map(() => 1);
  const plan = PLAN[total];
  if (!plan) throw new Error('no plan for ' + total + ' shards; the plans are for ' + ['1'].concat(Object.keys(PLAN)).join(' and '));
  const bad = [];
  for (const name of new Set(Object.keys(plan).concat(PART1))) {
    const n = blockNames.filter((x) => x === name).length;
    if (n !== 1) bad.push("the plan names '" + name + "', which " + (n ? n + ' blocks sit under (give each its own S line)' : 'no block sits under (renamed or removed?)'));
  }
  for (const name of PART1) if (name in plan && plan[name] !== 1) bad.push("'" + name + "' must run in shard 1, the plan sends it to shard " + plan[name]);
  if (bad.length) throw new Error('sim shard plan: ' + bad.join('; '));
  return blockNames.map((x) => (Object.prototype.hasOwnProperty.call(plan, x) ? plan[x] : 1));
}

function build(src, index, total) {
  const { lines, pre, rep, blocks } = split(src);
  const who = assign(names(lines, blocks), total);
  const mine = blocks.filter((_, k) => who[k] === index);
  const skip = new Set();
  blocks.forEach(([a, b], k) => { if (who[k] !== index) for (let i = a; i <= b; i++) skip.add(i); });
  let out;
  if (index === 1) {
    out = lines.filter((_, i) => !skip.has(i));
  } else {
    out = lines.slice(0, pre + 1);
    mine.forEach(([a, b]) => { out.push(sectionLine(lines, a), ...lines.slice(a, b + 1)); });
    out.push(...lines.slice(rep));
  }
  const text = withDump(out.join('\n'), { shard: index, total, main: index === 1, blocks: mine.length, of: blocks.length });
  return { text, blocks: mine.length, of: blocks.length };
}

/* Only the listed blocks (0 based), for finding out what one block costs or whether it stands alone. */
function buildBlocks(src, ids) {
  const { lines, pre, rep, blocks } = split(src);
  const out = lines.slice(0, pre + 1);
  ids.forEach((k) => { out.push(sectionLine(lines, blocks[k][0]), ...lines.slice(blocks[k][0], blocks[k][1] + 1)); });
  out.push(...lines.slice(rep));
  return withDump(out.join('\n'), { shard: 0, total: 0, main: false, blocks: ids.length, of: blocks.length });
}

function count(arr) { const m = {}; for (const l of arr) m[l] = (m[l] || 0) + 1; return m; }

/* Static proof: for every shard count, each block is in exactly one shard, shard numbers are in range, and
   the pieces cut from the file add back up to the file (no line dropped, none counted twice). */
function verify(src) {
  const { lines, pre, rep, blocks } = split(src);
  const problems = [];
  if (!blocks.length) problems.push('no blocks found in app/sim.js');
  for (const total of [1].concat(Object.keys(PLAN).map(Number))) {
    let who;
    try { who = assign(names(lines, blocks), total); } catch (e) { problems.push(e.message); continue; }
    const seen = new Array(blocks.length).fill(0);
    for (let s = 1; s <= total; s++) who.forEach((w, k) => { if (w === s) seen[k]++; });
    seen.forEach((n, k) => { if (n !== 1) problems.push(total + ' shards: block ' + k + ' is in ' + n + ' shards'); });
    who.forEach((w, k) => { if (!(w >= 1 && w <= total)) problems.push(total + ' shards: block ' + k + ' goes to shard ' + w); });
    if (total > 1) {
      // every shard has something to run
      for (let s = 2; s <= total; s++) if (!who.includes(s)) problems.push(total + ' shards: shard ' + s + ' has no block');
    }
    // lines of the file = prelude + main + blocks + report, each counted once
    const inBlocks = blocks.reduce((n, [a, b]) => n + (b - a + 1), 0);
    const main = lines.length - inBlocks - (pre + 1) - (lines.length - rep);
    const ran = (pre + 1) + main + inBlocks + (lines.length - rep);
    if (ran !== lines.length) problems.push(total + ' shards: pieces add up to ' + ran + ' lines, the file has ' + lines.length);
    if (who.some((w) => !(w >= 1 && w <= total))) continue;   // already reported; such a plan cannot be cut
    // every line of the sim body (every t( check, every seed) is in the shard texts exactly as often as in the file
    {
      const bodyOf = (text, n) => text.split('\n').slice(pre + 1, text.split('\n').length - (n - rep) - 1);
      const want = count(lines.slice(pre + 1, rep));
      const got = {};
      for (let s = 1; s <= total; s++) {
        const tx = build(src, s, total).text;
        for (const l of bodyOf(tx, lines.length)) got[l] = (got[l] || 0) + 1;
      }
      const sections = new Set(blocks.map(([a]) => sectionLine(lines, a)));
      for (const l of new Set([...Object.keys(want), ...Object.keys(got)])) {
        const w = want[l] || 0, g = got[l] || 0;
        if (g < w) problems.push(total + ' shards: a line is missing from every shard (' + l.trim().slice(0, 60) + ')');
        else if (g > w && !sections.has(l)) problems.push(total + ' shards: a line runs ' + g + ' times, not ' + w + ' (' + l.trim().slice(0, 60) + ')');
      }
    }
    // the shard texts really hold every block, once
    if (total > 1) {
      const texts = [];
      for (let s = 1; s <= total; s++) texts.push(build(src, s, total).text);
      blocks.forEach(([a, b], k) => {
        const first = lines[a] + '\n' + lines[a + 1];
        const hits = texts.filter((tx) => tx.includes(lines.slice(a, b + 1).join('\n'))).length;
        if (hits !== 1) problems.push(total + ' shards: block ' + k + ' (line ' + (a + 1) + ', ' + first.slice(0, 40) + ') is in ' + hits + ' shard texts');
      });
    }
  }
  return { problems, blocks: blocks.length };
}

function run(index, total, only) {
  const src = fs.readFileSync(SIM, 'utf8');
  let text, blocks, of;
  if (only) { text = buildBlocks(src, only); blocks = only.length; of = split(src).blocks.length; }
  else ({ text, blocks, of } = build(src, index, total));
  console.log('sim shard ' + index + '/' + total + ': ' + (index === 1 && !only ? 'the shared-page sections plus ' : '') + blocks + ' of ' + of + ' blocks');
  // Compile as app/sim.js itself, so __dirname, require('./moneyflows.js') and the module search path all stay the same.
  const m = new Module(SIM, null);
  m.filename = SIM;
  m.paths = Module._nodeModulePaths(path.dirname(SIM));
  m._compile(text, SIM);
}

if (require.main === module) {
  const a = process.argv.slice(2);
  if (a[0] === '--verify') {
    const r = verify(fs.readFileSync(SIM, 'utf8'));
    if (r.problems.length) { r.problems.forEach((p) => console.log('x ' + p)); process.exit(1); }
    console.log('ok: ' + r.blocks + ' blocks, each in exactly one shard for ' + [1].concat(Object.keys(PLAN)).join(' and ') + ' shards');
  } else if (a[0] === '--plan') {
    const total = Number(a[1] || DEFAULT_PARTS);
    const { blocks, lines } = split(fs.readFileSync(SIM, 'utf8'));
    const named = names(lines, blocks);
    const who = assign(named, total);
    blocks.forEach(([s, e], k) => console.log('block ' + k + ' lines ' + (s + 1) + '-' + (e + 1) + ' -> shard ' + who[k] + '  ' + named[k]));
    console.log('everything else (the shared-page sections) -> shard 1');
  } else if (a[0] === '--blocks') {
    run(0, 0, a[1].split(',').map(Number));
  } else {
    const m = /^(\d+)\/(\d+)$/.exec(a[0] || '');
    if (!m || +m[1] < 1 || +m[1] > +m[2]) { console.error('usage: node scripts/simShard.js <shard>/<total>  |  --plan [total]  |  --verify'); process.exit(2); }
    run(+m[1], +m[2]);
  }
}

module.exports = { split, names, assign, build, buildBlocks, verify, PLAN, PART1, DEFAULT_PARTS };
