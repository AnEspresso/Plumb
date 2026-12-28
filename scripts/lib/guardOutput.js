/* What the pre-push check (scripts/prePush.js) prints, and how a failing line is found in what a check printed.
 *
 * Why (Peter, 12/28/2026): a clean npm run guard printed 3,800 lines and 232,000 characters, nearly all "ok" lines. Claude Code
 * shows a run only the start and the end of a long output, so a failure in the middle was lost and the run spent more turns
 * looking for it. Now everything goes to one file, and the screen gets the result: what ran, what failed and where to read more.
 *
 * Used by scripts/prePush.js and by the Stop hook (scripts/claudeStopHook.js), so the two agree on what a failing line is.
 * Plain Node, no packages.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

/* A line that starts a new result. Any other line belongs to the one above it (a stack, the rest of a warning). */
const NEW_RESULT = /^(ok\b|pass\b|FAIL\b|skip\b|not ok\b|x |== |-- |prepush\b|$)/;
const PASSED = /^\s*(ok|pass|skip)\b/;
const TROUBLE = /^\s*(FAIL\b|not ok\b|x |✗|✘)|\b\w*(Error|Warning)\b|\bWARNING\b|^(fatal|error):|^npm (ERR!|error)|gitleaks found/;

/* How sure a line is to be the failure: a failed check first, then a program that crashed, then anything that reads like trouble. */
const FAILED_CHECK = /^\s*(FAIL\b|not ok\b|x |✗|✘)/;
const CRASH = /^(Uncaught\s+)?[\w$.]*(Error|Exception)\b|^(fatal|error):/;
const HEADING = /^\s*(FAIL|FAILED|not ok|\d+ FAILED)\s*(\(\d+\))?\s*:?\s*$/;   // "FAIL (2):" names nothing, the lines under it do

const BLOCK_LINES = 12;     // one failing line and what is printed under it
const LINE_CHARS = 300;
const NOTE_CHARS = 700;     // what the step itself says to do is a whole sentence or two, so it is not cut short
const DETAIL_CHARS = 4500;  // everything under "What failed", so the whole message stays under what Claude Code shows
const FAILED_LINES = 12;    // the closing list, so the last 20 lines of the output always name what failed
const LIST_CHARS = 180;
const TAIL_LINES = 8;       // for a check that failed without saying why
const KEEP_DAYS = 3;
const LOG_PREFIX = 'prepush-log-';

const cut = (s, n) => (s.length > n ? s.slice(0, n) + ' [line cut]' : s);

/* The failures in what one check printed, the surest first: [{ at: line number from 0, lines: [the line and what is under it] }]. Pure. */
function findFailures(text) {
  const lines = String(text || '').split('\n').map((l) => l.replace(/\s+$/, ''));
  const used = new Set();
  const found = [];
  const pick = (test) => lines.forEach((l, i) => {
    if (used.has(i) || PASSED.test(l) || HEADING.test(l) || !test(l)) return;
    let j = i + 1;
    while (j < lines.length && j - i < BLOCK_LINES && !NEW_RESULT.test(lines[j]) && !FAILED_CHECK.test(lines[j])) j++;
    for (let k = i; k < j; k++) used.add(k);
    found.push({ at: i, lines: lines.slice(i, j) });
  });
  pick((l) => FAILED_CHECK.test(l));
  pick((l) => CRASH.test(l));
  if (!found.length) pick((l) => TROUBLE.test(l) || /\bFAILED\b/.test(l));
  return found;
}

/* The end of an output, for a check that failed and named nothing. Pure. */
function lastLines(text) {
  return String(text || '').split('\n').map((l) => l.replace(/\s+$/, '')).filter(Boolean).slice(-TAIL_LINES);
}

/* What to print for the failed programs. runs: [{ label, how, text, line, notes }]: line is where its output
 * starts in the file (null when it has none), notes is what the step itself said about the failure.
 * Returns { detail: [lines], list: [lines] }: detail has each failure with what is under it, list one line for each. Pure. */
function describe(runs, file) {
  const detail = [];
  let left = DETAIL_CHARS;
  const share = Math.max(500, Math.floor(DETAIL_CHARS / Math.max(1, runs.length)));   // a noisy check cannot crowd out the next one
  const list = [];
  runs.forEach((r) => {
    const found = findFailures(r.text);
    const tail = found.length ? [] : lastLines(r.text);
    const crashed = /^could not start/.test(r.how);
    const why = r.notes[0] || (crashed ? r.how : found[0] ? found[0].lines[0].trim() : tail.length ? `${r.how}, last line: ${tail[tail.length - 1].trim()}` : `${r.how}, and it printed nothing`);
    list.push(`  ${r.label}: ${cut(why, LIST_CHARS)}${found.length > 1 ? ` (and ${found.length - 1} more)` : ''}`);
    let room = Math.min(left, share);
    const put = (l, n) => { const x = cut(l, n || LINE_CHARS); if (x.length + 1 > room) return false; detail.push(x); room -= x.length + 1; left -= x.length + 1; return true; };
    if (!put(`${r.label}: ${r.how}.${r.line ? ` Its output starts at line ${r.line} of the file.` : ''}`)) return;
    r.notes.forEach((l) => put('    ' + l, NOTE_CHARS));
    if (!found.length && tail.length) { put('  It named no failing check. The end of its output:'); tail.every((l) => put('    ' + l)); }
    let shown = 0;
    for (const f of found) { if (!f.lines.every((l) => put('    ' + l))) break; shown++; }
    if (shown < found.length) detail.push(`    ... ${found.length - shown} more, from line ${r.line + found[shown].at} of the file`);
    detail.push('');
  });
  if (list.length > FAILED_LINES) list.splice(FAILED_LINES - 1, list.length, `  ... and ${list.length - FAILED_LINES + 1} more. Each one is in ${file}`);
  return { detail, list };
}

/* Remove the saved outputs of earlier runs after a few days, so they do not pile up on a computer that runs this all day. */
function removeOld(tmp, now) {
  for (const name of fs.readdirSync(tmp).filter((n) => n.startsWith(LOG_PREFIX))) {
    const dir = path.join(tmp, name);
    try { if (now - fs.statSync(dir).mtimeMs > KEEP_DAYS * 86400000) fs.rmSync(dir, { recursive: true, force: true }); } catch (e) { fs.writeSync(2, `prepush: could not remove ${dir} (${e.message})\n`); }
  }
}

/* The file that holds everything a run prints. Programs write to it directly (fd), both streams, in the order they print. */
function openLog(tmp) {
  const at = tmp || os.tmpdir();
  removeOld(at, Date.now());
  const file = path.join(fs.mkdtempSync(path.join(at, LOG_PREFIX)), 'guard.log');
  const fd = fs.openSync(file, 'a+');
  return {
    file,
    fd,
    size: () => fs.fstatSync(fd).size,
    write: (s) => { fs.writeSync(fd, s); },
    read: (from, to) => { const b = Buffer.alloc(Math.max(0, to - from)); let n = 0; while (n < b.length) { const got = fs.readSync(fd, b, n, b.length - n, from + n); if (!got) break; n += got; } return b.subarray(0, n); },
  };
}

module.exports = { NEW_RESULT, PASSED, TROUBLE, findFailures, describe, removeOld, openLog, LOG_PREFIX };
