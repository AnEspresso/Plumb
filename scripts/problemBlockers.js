#!/usr/bin/env node
/* Which lines of the problem log (claude-problems.md) are real blockers.
 *
 * Why: on 12/15 Peter's phone buzzed "SitePlumb: new blocker" for every new line in claude-problems.md, follow-up notes
 * included. A follow-up is not Peter's to act on. Only a line that starts with the marker BLOCKER: buzzes him.
 *
 * The marker (one dated line, written by Claude when it cannot continue and Peter has to act):
 *     2026-12-16 BLOCKER: the Stripe test key is missing, so the billing check cannot run. Peter: add the secret, then restart.
 * Any other line (a note, a follow-up, a known issue, something Claude fixed) has no BLOCKER: and never buzzes. The date is
 * optional and may be in [brackets] or have a leading "- ". The marker is upper case and must be followed by words.
 *
 * Whatever watches the problem log (the coordinator's routine on the Grok Bot computer) asks this script instead of buzzing
 * for every new line:
 *     node scripts/problemBlockers.js /workspace/claude-problems.md --after 41
 * prints one "<line number>: <text>" per blocker line after line 41, and nothing when there is none. Exit 0 always for a file
 * it could read, 2 for a file it could not (so a broken watcher is not a silent "no blockers"). --count prints only the number.
 * Plain Node, no packages. A link is never followed.
 */
'use strict';
const fs = require('fs');

const BLOCKER = /^\s*(?:[-*]\s+)?(?:\[?\d{4}-\d{2}-\d{2}(?:[ T]\d{2}:\d{2}(?::\d{2})?Z?)?\]?\s*[-:–—]?\s*)?BLOCKER:\s*\S/;

const isBlocker = (line) => BLOCKER.test(String(line == null ? '' : line));

/* The blocker lines of a text after line number `after` (default 0, meaning all), as [{ line, text }]. */
function blockers(text, after) {
  const from = Number.isInteger(after) && after > 0 ? after : 0;
  const out = [];
  String(text == null ? '' : text).split('\n').forEach((l, i) => {
    if (i + 1 > from && isBlocker(l)) out.push({ line: i + 1, text: l.replace(/\s+$/, '') });
  });
  return out;
}

function main(argv, log) {
  const say = log || ((m) => console.log(m));
  const file = argv.find((a) => !a.startsWith('--') && !/^\d+$/.test(a));
  const ai = argv.indexOf('--after');
  const after = ai >= 0 ? Number(argv[ai + 1]) : 0;
  if (!file || (ai >= 0 && !/^\d+$/.test(String(argv[ai + 1])))) { say('usage: node scripts/problemBlockers.js <claude-problems.md> [--after <line>] [--count]'); return 2; }
  let text;
  try {
    if (!fs.lstatSync(file).isFile()) throw new Error('not a regular file');
    text = fs.readFileSync(file, 'utf8');
  } catch (e) { say(`problemBlockers: cannot read ${file}`); return 2; }
  const found = blockers(text, after);
  if (argv.includes('--count')) say(String(found.length));
  else found.forEach((b) => say(`${b.line}: ${b.text}`));
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { isBlocker, blockers, main, BLOCKER_MARKER: 'BLOCKER:' };
