#!/usr/bin/env node
/* Tests for the repo's rules docs (CLAUDE.md, HANDOFF.md): they must stay short, true and in line with the north star.
 * Pure Node. Run: node scripts/harness-tests/docsPaths.test.js   (also runs in workflow-guard.yml's harness loop)
 *
 * Why: claude-run.yml and claudeIssuePlan.js tell every cloud run to read CLAUDE.md and HANDOFF.md. CLAUDE.md did not
 * exist, and HANDOFF.md was frozen at v2.444.0 and listed estimating/takeoff as the next feature, which the north star
 * rules out. A rules file that names a script that is gone, or grows past a page, rots silently, so this fails instead.
 *
 * Fails when:
 *  1. CLAUDE.md is missing, empty, or over 60 lines.
 *  2. CLAUDE.md or HANDOFF.md names (in backticks) a repo file, or an `npm run <script>`, that does not exist.
 *  3. CLAUDE.md leaves out one of the commands every run needs (npm ci, sim, bump, releasecheck, suppressions, harness).
 *  4. CLAUDE.md or HANDOFF.md lists takeoff or estimating as work to do (naming it to say no is fine).
 *  5. HANDOFF.md does not point to CLAUDE.md, or still has one of the stale sections that were cut.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const MAX_LINES = 60;
const REQUIRED_COMMANDS = ['npm ci', 'npm run sim', 'npm run bump', 'npm run releasecheck', 'npm run suppressions', 'npm run harness'];
const NPM_BUILTINS = new Set(['ci', 'install', 'test', 'start']);
const STALE_HEADINGS = [/^#+\s*Current state/im, /^#+\s*Open queue/im, /^#+\s*Deploy ritual/im, /^#+\s*Environment\b/im];
const FILE_LIKE = /(^|\/)[\w.@-]+\.(md|js|mjs|cjs|json|yml|yaml|html|sh|rules|txt|toml)$|\/$/;

const lines = (s) => (s.endsWith('\n') ? s.slice(0, -1) : s).split('\n');

/* The `code spans` in a doc, in order. */
function spans(text) {
  const out = [];
  const re = /`([^`\n]+)`/g;
  let m;
  while ((m = re.exec(text))) out.push(m[1].trim());
  return out;
}

/* Problems for one doc: each backticked npm script and file path must exist. `scripts` is package.json's scripts. */
function pathProblems(name, text, scripts, exists) {
  const problems = [];
  for (const s of spans(text)) {
    const npm = /^npm run ([\w:.-]+)/.exec(s);
    if (npm) {
      if (!Object.prototype.hasOwnProperty.call(scripts, npm[1])) problems.push(`${name}: \`${s}\` is not a script in package.json`);
      continue;
    }
    const builtin = /^npm ([\w-]+)\b/.exec(s);
    if (builtin) {
      if (!NPM_BUILTINS.has(builtin[1])) problems.push(`${name}: \`${s}\` is not an npm command this check knows`);
      continue;
    }
    const node = /^node\s+(\S+)/.exec(s);
    const candidate = node ? node[1] : s;
    if (/[\s*<>{}$|]/.test(candidate) || /^(https?:|\/|~)/.test(candidate)) continue; // a pattern, URL or absolute box path
    if ((node || FILE_LIKE.test(candidate)) && !exists(candidate)) problems.push(`${name}: \`${candidate}\` does not exist in the repo`);
  }
  return problems;
}

/* Lines that name takeoff or estimating without saying no to it (no / not / never / don't / without / unbuilt / waits). */
function takeoffAsWork(text) {
  const NEGATION = /\b(no|not|never|don't|do not|won't|without|unbuilt|waits?|out of scope|not start)\b/i;
  return lines(text).filter((l) => /\b(takeoff|take-off|estimating|estimate tool|estimator)\b/i.test(l) && !NEGATION.test(l));
}

function missingCommands(text) {
  const have = spans(text).map((s) => s.replace(/\s+/g, ' '));
  return REQUIRED_COMMANDS.filter((c) => !have.some((s) => s === c || s.startsWith(c + ' ')));
}

function staleHeadings(text) { return STALE_HEADINGS.filter((re) => re.test(text)).map((re) => re.source); }

/* ---- the detectors, on small made-up docs ---- */
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const fakeScripts = { sim: 'x', bump: 'y' };
const fakeExists = (p) => ['TOOLS.md', 'scripts/bump.js'].includes(p);
t('a real script and real files pass', pathProblems('d', 'Run `npm run sim`, see `TOOLS.md` and `scripts/bump.js`, `node scripts/bump.js`.', fakeScripts, fakeExists).length === 0);
t('a missing npm script is caught', pathProblems('d', 'Run `npm run nope`.', fakeScripts, fakeExists).length === 1);
t('a missing file is caught', pathProblems('d', 'See `scripts/gone.js`.', fakeScripts, fakeExists).length === 1);
t('a missing file after node is caught', pathProblems('d', '`node scripts/gone.js --flag`', fakeScripts, fakeExists).length === 1);
t('npm ci is allowed, an odd npm command is not', pathProblems('d', '`npm ci`', fakeScripts, fakeExists).length === 0 && pathProblems('d', '`npm frobnicate`', fakeScripts, fakeExists).length === 1);
t('a glob, a URL and a word that is not a path are ignored', pathProblems('d', '`scripts/harness-tests/*.test.js` `https://x.y/z.md` `cents` `PLUMB_VERSION`', fakeScripts, fakeExists).length === 0);
t('takeoff as next work is caught', takeoffAsWork('5. **Estimating / takeoff** biggest remaining feature').length === 1);
t('estimating named only to say no is fine', takeoffAsWork('No estimating or takeoff.').length === 0);
t('a doc with no mention is clean', takeoffAsWork('Money is integer cents.').length === 0);
t('a missing required command is caught', missingCommands('`npm ci` `npm run sim`').length === REQUIRED_COMMANDS.length - 2);
t('stale headings are caught', staleHeadings('## Open queue\n').length === 1 && staleHeadings('## Hard-won lessons\n').length === 0);

/* ---- the real repo ---- */
const read = (f) => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (e) { return null; } };
const exists = (p) => fs.existsSync(path.join(ROOT, p));
const pkg = JSON.parse(read('package.json'));
const claude = read('CLAUDE.md');
const handoff = read('HANDOFF.md');

t('CLAUDE.md exists and is not empty', !!claude && claude.trim().length > 0, 'cloud runs are told to read it');
if (claude) {
  const n = lines(claude).length;
  t(`CLAUDE.md is at most ${MAX_LINES} lines (is ${n})`, n <= MAX_LINES);
  const miss = missingCommands(claude);
  t('CLAUDE.md names every command a run needs', miss.length === 0, 'missing: ' + miss.join(', '));
  const bad = pathProblems('CLAUDE.md', claude, pkg.scripts, exists);
  t('every npm script and file CLAUDE.md names exists', bad.length === 0, bad.join('\n       '));
  const tk = takeoffAsWork(claude);
  t('CLAUDE.md does not list takeoff or estimating as work', tk.length === 0, tk.join(' | '));
}
t('HANDOFF.md exists', !!handoff);
if (handoff) {
  t('HANDOFF.md points to CLAUDE.md', /CLAUDE\.md/.test(handoff.split('\n').slice(0, 8).join('\n')), 'put the pointer in the first lines');
  const sh = staleHeadings(handoff);
  t('HANDOFF.md has none of the cut sections', sh.length === 0, sh.join(', '));
  const bad = pathProblems('HANDOFF.md', handoff, pkg.scripts, exists);
  t('every npm script and file HANDOFF.md names exists', bad.length === 0, bad.join('\n       '));
  const tk = takeoffAsWork(handoff);
  t('HANDOFF.md does not list takeoff or estimating as next work', tk.length === 0, tk.slice(0, 3).join(' | '));
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
