#!/usr/bin/env node
/* Claude Code Stop hook for this repo (registered in .claude/settings.json): before a Claude run may finish, run the fast guard
 * (npm run guard, which is node scripts/prePush.js) and, when it fails, send the failure back to Claude so it fixes it inside the
 * same run. Never the 9 minute sim: that runs in the QA workflow.
 *
 * Why (Peter, 12/21/2026): a run ended with a skipped guard check (a missing version bump, a failing harness test), the pull
 * request guard check failed, and a whole retry run was spent on what a minute of fixing would have cleared.
 *
 * How Claude Code calls it: JSON on stdin ({ session_id, cwd, stop_hook_active, ... }). Exit 0 lets Claude stop. Exit 2 blocks the
 * stop and feeds stderr back to Claude as its next instruction.
 *
 * The guardrails, each proved in scripts/harness-tests/claudeStopHook.test.js:
 *   1. No work to check: nothing uncommitted and no commit that origin/main lacks -> exit 0 at once. An ESCALATE, a Blocked:
 *      stop and a comment-only run (pm-plan-review) change nothing, so they can never be trapped in a loop.
 *   2. At most 3 blocked stops per session (a counter file in the temp folder). The 4th stop is let through with a note, so a
 *      guard step Claude cannot fix never loops a run forever.
 *   3. Anything that stops the hook itself from judging (no origin/main to compare with, bad input, the guard cannot start)
 *      exits 0 with a note: the pull request guard check is still the backstop.
 *   4. A guard that passes clears the counter and exits 0.
 *   5. A long guard output never loses the failure (issue 639: "the last 80 lines" cut warnings in half and dropped early
 *      failures). The message leads with the guard summary, then each failing line with everything under it, then the end of the
 *      failed step, and says what was left out. All of it is saved to a file the message names. The guard writes its normal and
 *      error output straight to one file, so they stay in the order they were printed.
 * The pull request title is not known here, so the title steps of the guard are skipped (prePush.js skips them without --title).
 * Plain Node, no packages.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');
const { spawnSync } = require('child_process');

const ROOT = path.join(__dirname, '..');
const MAX_BLOCKS = 3;
const MAX_CHARS = 9000;    // the guard output sent back stays about this long; the whole of it is in the log file
const TAIL_LINES = 30;     // the end of a failed step, after its failing lines
const BLOCK_LINES = 40;    // one failing line and what is printed under it
const LINE_CHARS = 500;
/* A line that starts a new result. Any other line belongs to the one above it (a stack, the rest of a warning). */
const NEW_RESULT = /^(ok\b|pass\b|FAIL\b|skip\b|not ok\b|x |== |-- |prepush\b|$)/;
const PASSED = /^\s*(ok|pass|skip)\b/;
const TROUBLE = /^\s*(FAIL\b|not ok\b|x |✗|✘)|\b\w*(Error|Warning)\b|\bWARNING\b|^(fatal|error):|^npm (ERR!|error)|gitleaks found/;

function git(args, cwd) {
  const r = spawnSync('git', args, { cwd, encoding: 'utf8', maxBuffer: 1 << 28 });
  return { ok: r.status === 0, out: r.stdout || '' };
}

/* true (there is work), false (there is none) or null (cannot tell). */
function hasWork(cwd, base) {
  if (!git(['rev-parse', '--verify', '--quiet', base], cwd).ok) git(['fetch', '--no-tags', 'origin', 'main'], cwd);
  if (!git(['rev-parse', '--verify', '--quiet', base], cwd).ok) return null;
  const dirty = git(['status', '--porcelain'], cwd);
  if (!dirty.ok) return null;
  if (dirty.out.trim()) return true;
  const diff = git(['diff', '--name-only', '--no-renames', base, 'HEAD'], cwd);
  if (!diff.ok) return null;
  return diff.out.trim() !== '';
}

function counterFile(input, cwd) {
  const key = String((input && input.session_id) || cwd).replace(/[^A-Za-z0-9_-]/g, '_');
  const hash = crypto.createHash('sha1').update(key + '|' + cwd).digest('hex').slice(0, 16);
  return path.join(os.tmpdir(), `claude-stop-hook-${hash}.count`);
}
function readCount(file) {
  try { const n = parseInt(fs.readFileSync(file, 'utf8'), 10); return n > 0 ? n : 0; } catch (e) { return 0; }
}

function logFile(input, cwd) { return counterFile(input, cwd).replace(/\.count$/, '.log'); }

/* What goes back to Claude: the whole output when it is short. Otherwise the summary, the failing lines of each failed step with
 * what is under them, and the end of that step. Pure. */
function excerpt(text) {
  const all = String(text || '').replace(/\s+$/, '');
  if (all.length <= MAX_CHARS) return all;
  const lines = all.split('\n').map((l) => (l.length > LINE_CHARS ? l.slice(0, LINE_CHARS) + ' [line cut]' : l));
  let end = lines.lastIndexOf('prepush summary');
  const summary = end < 0 ? [] : lines.slice(end);
  if (end < 0) end = lines.length;   // the guard broke before its summary: the whole output is one part

  // The part of the output each failed step printed: from its "== name" line to the next step.
  const steps = summary.map((l) => (/^(?:pass|FAIL|skip) {2}(.*)$/.exec(l) || [])[1]).filter(Boolean);
  const failed = summary.filter((l) => l.startsWith('FAIL  ')).map((l) => '== ' + l.slice(6));
  const nextStep = (l) => steps.some((n) => l === '== ' + n || l.startsWith('-- skipped: ' + n));
  const parts = [];
  for (let i = 0; i < end; i++) {
    if (!failed.includes(lines[i])) continue;
    let j = i + 1;
    while (j < end && !nextStep(lines[j])) j++;
    parts.push([i, j]);
  }
  if (!parts.length) parts.push([0, end]);

  const shown = new Set();
  let used = summary.join('\n').length;
  /* Take a range whole, so a warning is not cut in the middle. must: the first failure, taken as far as it fits. */
  const take = (from, to, must) => {
    const add = [];
    for (let i = from; i < to; i++) if (!shown.has(i)) add.push(i);
    const size = add.reduce((n, i) => n + lines[i].length + 1, 0);
    if (!must && used + size > MAX_CHARS) return;
    for (const i of add) {
      if (used + lines[i].length + 1 > MAX_CHARS) return;
      shown.add(i);
      used += lines[i].length + 1;
    }
  };
  let first = true;
  for (const [a, b] of parts) {
    take(a, a + 1);
    for (let i = a; i < b; i++) {
      if (shown.has(i) || !TROUBLE.test(lines[i]) || PASSED.test(lines[i])) continue;
      let j = i + 1;
      while (j < b && j - i < BLOCK_LINES && !NEW_RESULT.test(lines[j])) j++;
      take(i, j, first);
      first = false;
    }
  }
  for (const [a, b] of parts) {
    let from = Math.max(a, b - TAIL_LINES);
    while (from > a && b - from < TAIL_LINES + BLOCK_LINES && !NEW_RESULT.test(lines[from])) from--;   // never start mid warning
    take(from, b);
  }

  const out = summary.length ? summary.concat('', 'From the failed step:') : [];
  let next = 0;
  const gap = (to) => { if (to > next) out.push(`[... ${to - next} lines left out ...]`); };
  for (const i of [...shown].sort((x, y) => x - y)) { gap(i); out.push(lines[i]); next = i + 1; }
  gap(end);
  return out.join('\n');
}

function tail(text, n) {
  const lines = String(text || '').split('\n');
  return lines.slice(Math.max(0, lines.length - n)).join('\n').trim();
}

function defaultGuard(cwd) {
  // Both streams go to one file, so the output reads in the order it was printed.
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-guard-'));
  const file = path.join(dir, 'out.log');
  const fd = fs.openSync(file, 'a');
  try {
    const r = spawnSync('node', [path.join(ROOT, 'scripts', 'prePush.js')], { cwd, stdio: ['ignore', fd, fd] });
    if (r.error) return { code: null, output: r.error.message };
    return { code: r.status, output: fs.readFileSync(file, 'utf8') };
  } finally {
    fs.closeSync(fd);
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/* deps is for the test: { guard(cwd) -> { code, output }, hasWork(cwd, base), cwd, base }. Returns { code, stderr, stdout }. */
function decide(input, deps) {
  const d = deps || {};
  const cwd = d.cwd || (input && input.cwd) || process.cwd();
  const base = d.base || 'origin/main';
  const note = (m) => ({ code: 0, stdout: '', stderr: 'claudeStopHook: ' + m + '\n' });
  const work = (d.hasWork || hasWork)(cwd, base);
  if (work === null) return note(`cannot compare with ${base}, so the guard is not run. The pull request guard check is still the backstop.`);
  if (!work) return note(`no uncommitted change and no commit beyond ${base}, so there is nothing to check. Stopping is fine.`);
  const file = counterFile(input, cwd);
  const blocked = readCount(file);
  if (blocked >= MAX_BLOCKS) {
    fs.rmSync(file, { force: true });
    return note(`the guard has blocked this stop ${blocked} times (the cap). Letting the run stop. Say in the pull request body which guard step still fails and why.`);
  }
  const g = (d.guard || defaultGuard)(cwd);
  if (g.code === null || g.code === undefined) return note('the guard could not start (' + tail(g.output, 3) + '), so it is not enforced. The pull request guard check is still the backstop.');
  const log = logFile(input, cwd);
  if (g.code === 0) {
    fs.rmSync(file, { force: true });
    fs.rmSync(log, { force: true });
    return note('npm run guard passed. Stopping is fine.');
  }
  try { fs.writeFileSync(file, String(blocked + 1)); } catch (e) { process.stderr.write('claudeStopHook: could not write the retry counter (' + e.message + ')\n'); }
  const left = MAX_BLOCKS - (blocked + 1);
  let saved = `All of the output is in ${log}.`;
  try { fs.writeFileSync(log, String(g.output || '')); } catch (e) { saved = `The whole output could not be saved (${e.message}). Run npm run guard to see it.`; }
  return {
    code: 2,
    stdout: '',
    stderr: [
      `claudeStopHook: npm run guard FAILED (exit ${g.code}). Do not stop yet. Fix every step marked FAIL below, commit the fix, run npm run guard -- --title "<your pull request title>" yourself, and only then finish (push and open the pull request if you have not).`,
      `This is block ${blocked + 1} of ${MAX_BLOCKS}; ${left} more block${left === 1 ? '' : 's'} before the run is let go. ${saved} The guard output:`,
      '',
      excerpt(g.output),
      '',
    ].join('\n'),
  };
}

function main() {
  let input = {};
  try { const raw = fs.readFileSync(0, 'utf8'); if (raw.trim()) input = JSON.parse(raw); } catch (e) { input = {}; }
  const r = decide(input);
  if (r.stderr) process.stderr.write(r.stderr);
  return r.code;
}

if (require.main === module) process.exit(main());
module.exports = { decide, hasWork, counterFile, logFile, excerpt, MAX_BLOCKS };
