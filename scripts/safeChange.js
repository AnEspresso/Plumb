#!/usr/bin/env node
/* Is this pull request safe to merge by itself?
 *
 * claude-automerge.yml asks this before it turns on squash auto-merge for a claude/ pull request.
 * Default deny: only tests, scripts/ tooling and docs (*.md) can be safe, and even those are unsafe
 * when they touch money, Firebase rules or live data, a version, a threshold, or the guards that
 * keep these rules. Anything this does not recognise is unsafe. It has no packages and no network.
 *
 *   node scripts/safeChange.js --files <list-file|-> [--diff <diff-file>]
 *     the file list is one path per line (the files the pull request changes);
 *     the diff is the pull request's unified diff (for the version and threshold checks).
 *   Prints {"safe":bool,"reasons":[...],"files":[...]}. Exit 0 safe, 1 unsafe, 2 bad usage.
 *
 * The workflow reads this file from main, never from the pull request, so a pull request cannot
 * change the rule that judges it. scripts/safeChange.js is itself on the unsafe list for that reason.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { check: checkTests } = require('./weakenedTests.js');

const MONEY = /(ledger|money|billing|stripe|payment)/;

/* One entry per unsafe category: [test on the normalised lower-case path, reason]. */
const PATH_RULES = [
  [/^app\//, 'is under app/ (the app itself)'],
  [/(^|\/)sw\.js$/, 'is the service worker (sw.js)'],
  [/rules/, 'is a Firebase rules file (or has "rules" in its name)'],
  [/^functions\//, 'is under functions/ (server code that deploys on merge)'],
  [/^\.github\//, 'is under .github/ (workflows and repo settings)'],
  [/(^|\/)(workflowguard|safechange)[^/]*$/, 'is one of the guards that keeps these rules (workflowGuard / safeChange)'],
  [/(^|\/)(claude|agents|handoff)\.md$|^\.claude\//, 'is one of the rules for Claude (CLAUDE.md, HANDOFF.md, .claude/)'],
  [/(^|\/)(weakenedtests|strengtheningrequired|automerge|claudeissue|workreadyping|sweepunreported|releasecheck|bump|suppressions)[^/]*$/, 'is one of the scripts that enforce the harness rules or hold its webhook secret (weakenedTests, strengtheningRequired, autoMerge, claudeIssue*, workReadyPing, sweepUnreported, releaseCheck, bump, suppressions)'],
  [/gitleaks/, 'is gitleaks config'],
  [/stryker|mutation/, 'is mutation test config (stryker)'],
  [/(^|\/)(\.?c8rc|\.nycrc|nyc\.config|\.?coveragerc|codecov|coverage)[^/]*$|^coverage\//, 'is coverage config'],
  [/(jest|vitest|playwright|mocha|karma|cypress|ava)\.config|\.mocharc/, 'is test config'],
  [/^qa\/|(^|\/)\.?qa[^/]*(config|conf)[^/]*$|(^|\/)\.?qa(rc)?\.(json|ya?ml|toml)$/, 'is qa config'],
  [/^engines?\/|(^|\/)engines?\.(json|ya?ml|mjs|cjs|js)$/, 'is engines config'],
  [/(^|\/)package\.json$/, 'is package.json (dependencies and scripts)'],
  [/(^|\/)(package-lock\.json|npm-shrinkwrap\.json|yarn\.lock|pnpm-lock\.yaml|bun\.lockb?)$/, 'is a dependency lock file'],
  [/(firestore|firebase|heal-|restamp|retire-|strip-member|backfill|fix-member)/, 'is tooling that can touch Firebase or live data'],
  [/secret/, 'has "secret" in its path'],
];

/* The paths that can be safe at all. Everything else is denied by default. */
const SAFE_PATH = [/^scripts\//, /\.md$/, /\.test\.(js|mjs|cjs|ts|sh)$/, /^(test|tests|__tests__)\//];

/* Lines of the diff that change something (the + and - lines, not the file headers). */
const changed = (text) => text.split('\n').filter((l) => /^[+-]/.test(l) && !/^(\+\+\+|---)( |$)/.test(l));

const VERSION_LINE = /(version|cache)[^\n]*\b\d+\.\d{2,}\.\d+\b/i;
const THRESHOLD_LINE = /(threshold|min(imum)?[_ -]?(coverage|score)|\bbreak\s*[:=]\s*\d|fail[_-]?under|max-warnings)/i;
const SKIP_LINE = /^\+.*(\b(it|test|describe)\.(skip|todo|only)\b|\bx(it|describe|test)\()/;
const FIREBASE_LINE = /\b(firebase-admin|getFirestore|service[-_ ]?account|GOOGLE_APPLICATION_CREDENTIALS)\b/i;

function normalize(p) {
  const s = String(p == null ? '' : p).trim().replace(/\\/g, '/');
  if (!s) return '';
  return path.posix.normalize(s).replace(/^(\.\/)+/, '');
}

/* Split a unified diff into { file, text } sections. Text before the first header has file = null. */
function sections(diff) {
  const out = [{ file: null, text: '' }];
  for (const line of String(diff || '').split('\n')) {
    const m = line.match(/^diff --git a\/(.+?) b\/(.+)$/);
    if (m) out.push({ file: normalize(m[2]).toLowerCase(), text: line + '\n' });
    else out[out.length - 1].text += line + '\n';
  }
  return out.filter((s) => s.text.trim());
}

function classify(input) {
  const files = (input && input.files) || [];
  const diff = (input && input.diff) || '';
  const reasons = [];
  if (!files.length) return { safe: false, reasons: ['no files in the list, so there is nothing to call safe'], files: [] };

  const norm = files.map(normalize);
  norm.forEach((f, i) => {
    const lc = f.toLowerCase();
    if (!f) { reasons.push('an empty path in the file list'); return; }
    const own = [];
    PATH_RULES.forEach(([re, why]) => { if (re.test(lc)) own.push(why); });
    const money = lc.match(MONEY);
    if (money) own.push(`touches money, billing or payments ("${money[1]}")`);
    own.forEach((why) => reasons.push(`${files[i]}: ${why}`));
    if (!own.length && !SAFE_PATH.some((re) => re.test(lc))) {
      reasons.push(`${files[i]}: not on the safe list (only tests, scripts/ tooling and docs are)`);
    }
  });

  const allDocs = norm.every((f) => /\.md$/i.test(f));
  sections(diff).forEach((s) => {
    const doc = s.file ? /\.md$/.test(s.file) : allDocs;
    const where = s.file ? `${s.file}: ` : '';
    const lines = changed(s.text);
    if (lines.some((l) => VERSION_LINE.test(l))) reasons.push(`${where}the diff changes a version number (a version bump)`);
    if (/^deleted file mode/m.test(s.text) || /^\+\+\+ \/dev\/null/m.test(s.text)) reasons.push(`${where}the diff deletes a file`);
    if (doc) return; // docs cannot change a threshold, switch a test off or talk to Firebase
    if (lines.some((l) => THRESHOLD_LINE.test(l))) reasons.push(`${where}the diff changes a threshold (coverage, mutation score or a limit)`);
    if (lines.some((l) => SKIP_LINE.test(l))) reasons.push(`${where}the diff switches a test off (skip/only)`);
    if (lines.some((l) => FIREBASE_LINE.test(l))) reasons.push(`${where}the diff talks to Firebase or holds a service account (live data)`);
  });

  // A test file whose diff makes the tests weaker is not safe, whatever its path says.
  checkTests(diff).reasons.forEach((r) => reasons.push(`the diff makes the tests weaker: ${r}`));

  const unique = [...new Set(reasons)];
  return { safe: unique.length === 0, reasons: unique, files: files.slice() };
}

function main(argv) {
  const get = (flag) => { const i = argv.indexOf(flag); return i >= 0 ? argv[i + 1] : undefined; };
  const filesArg = get('--files');
  if (!filesArg) {
    process.stderr.write('usage: node scripts/safeChange.js --files <list-file|-> [--diff <diff-file>]\n');
    return 2;
  }
  let files;
  try {
    files = fs.readFileSync(filesArg === '-' ? 0 : filesArg, 'utf8').split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.length > 0);
  } catch (e) {
    process.stdout.write(JSON.stringify({ safe: false, reasons: [`could not read the file list: ${e.code || e.message}`], files: [] }) + '\n');
    return 1;
  }
  let diff = '';
  const diffArg = get('--diff');
  if (diffArg) {
    try { diff = fs.readFileSync(diffArg, 'utf8'); } catch (e) {
      process.stdout.write(JSON.stringify({ safe: false, reasons: [`could not read the diff, so it cannot be checked: ${e.code || e.message}`], files }) + '\n');
      return 1;
    }
  }
  const r = classify({ files, diff });
  process.stdout.write(JSON.stringify(r) + '\n');
  return r.safe ? 0 : 1;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { classify, normalize };
