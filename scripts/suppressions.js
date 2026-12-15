#!/usr/bin/env node
/* Ratchet on silent failures and suppressions (audit item 2).
 *
 * The repo has no linter, so "0 suppressions" only means nothing can be suppressed; the same risk lives in
 * the empty catch blocks (try { ... } catch (e) {} swallows an error and nobody ever hears of it) and the
 * empty promise catches (.catch(function(){})). An agent copies whatever it sees, so this check freezes
 * the counts at a baseline (scripts/suppressions.baseline.json). Counts may only go down.
 *
 * What is counted (over every file git tracks):
 *   emptyCatch         catch (e) {}  catch {}  catch (e) { /* comment only *\/ }  (blank lines and comments between
 *                      the braces are fine, so multi-line ones count). Only .js .mjs .cjs .ts .html files; the archived
 *                      old build (app/restore-*) and app/index.html (a byte copy of app/plumb.html) are skipped.
 *   emptyPromiseCatch  .catch(function(){})  .catch(() => {})  .catch(e => {})  (same files)
 *   suppression kinds  eslint-disable, @ts-ignore, @ts-expect-error, @ts-nocheck, istanbul ignore, c8 ignore,
 *                      v8 ignore, prettier-ignore, biome-ignore, tslint:disable, nosemgrep, noqa, NOSONAR,
 *                      stryker disable, gitleaks:allow  (any tracked text file, case-insensitive)
 *   gitleaksIgnoreEntries   entries in .gitleaksignore (comment and blank lines skipped)
 *   gitleaksTomlAllowlist   regexes, paths, commits and stopwords in any allowlist table of .gitleaks.toml
 * Not counted: this file, its baseline and its test (they contain the pattern strings). A catch whose body
 * does anything (even one call) is not empty. Limits: it reads text, not syntax, so a pattern inside a string
 * or a comment counts, and an empty catch written on a computed form (catch (e) { ; }) is not seen.
 *
 *   node scripts/suppressions.js                    check the working tree against the baseline
 *   node scripts/suppressions.js --base <ref>       also: fail if the baseline file went UP compared with that
 *                                                   ref, and name the files that gained one
 *   node scripts/suppressions.js --update           lower the baseline to today's counts (never raises)
 *   --root <folder>                                 scan another repo copy (the tests use this)
 *
 * Exit 0 ok (a count that dropped passes, with a note to run --update and commit the lowered baseline),
 * 1 a count went up or the baseline was raised, 2 cannot run (no baseline, bad ref, git failed).
 * Raising a baseline is not a way round it: with --base (CI always passes it) a baseline that is higher than
 * the base branch's fails, and the baseline file is on safeChange.js's never-auto-merge list.
 * Known gap: a pull request that removes some but forgets --update leaves slack in the baseline, which a later
 * pull request could fill; the note on every run says to lower it, and CI prints it as a warning.
 */
'use strict';
const cp = require('child_process');
const fs = require('fs');
const path = require('path');

const BASELINE = 'scripts/suppressions.baseline.json';
const SELF = ['scripts/suppressions.js', BASELINE, 'scripts/harness-tests/suppressions.test.js'];

/* key -> pattern. Case-insensitive; each match on a line counts once. */
const KINDS = [
  ['eslintDisable', /eslint-disable/gi],
  ['tsIgnore', /@ts-ignore/gi],
  ['tsExpectError', /@ts-expect-error/gi],
  ['tsNocheck', /@ts-nocheck/gi],
  ['istanbulIgnore', /istanbul\s+ignore/gi],
  ['c8Ignore', /c8\s+ignore/gi],
  ['v8Ignore', /v8\s+ignore/gi],
  ['prettierIgnore', /prettier-ignore/gi],
  ['biomeIgnore', /biome-ignore/gi],
  ['tslintDisable', /tslint:disable/gi],
  ['nosemgrep', /nosemgrep/gi],
  ['noqa', /\bnoqa\b/gi],
  ['nosonar', /nosonar/gi],
  ['strykerDisable', /stryker\s+disable/gi],
  ['gitleaksAllow', /gitleaks:allow/gi],
];
const KEYS = ['emptyCatch', 'emptyPromiseCatch'].concat(KINDS.map((k) => k[0]), ['gitleaksIgnoreEntries', 'gitleaksTomlAllowlist']);

/* Between the braces: spaces, newlines and comments only. The // form must end at its line end (the lookahead)
 * so a } inside a comment can never close the block early. */
const GAP = '(?:\\s|\\/\\*[\\s\\S]*?\\*\\/|\\/\\/[^\\n]*(?=\\n))*';
const EMPTY_CATCH = new RegExp('\\bcatch\\s*(?:\\(\\s*[\\w$]*\\s*\\))?\\s*\\{' + GAP + '\\}', 'g');
const EMPTY_PROMISE_CATCH = new RegExp('\\.catch\\(\\s*(?:function\\s*[\\w$]*\\s*\\(\\s*[\\w$]*\\s*\\)|\\(\\s*[\\w$]*\\s*\\)\\s*=>|[\\w$]+\\s*=>)\\s*\\{' + GAP + '\\}\\s*\\)', 'g');

const CODE_FILE = /\.(js|mjs|cjs|ts|html)$/i;
const CATCH_SKIP = [/^app\/restore-/, /^app\/index\.html$/];

const n = (re, s) => { re.lastIndex = 0; const m = s.match(re); return m ? m.length : 0; };

/* Entries in the allowlist tables of a .gitleaks.toml: every string in a regexes / paths / commits / stopwords
 * value whose table name has "allowlist" in it. A small reader for the shapes TOML allows here, not all of TOML. */
function countTomlAllowlist(text) {
  const s = String(text || '');
  const len = s.length;
  let i = 0, section = '', count = 0;
  const skipString = () => {
    const q = s[i];
    if (s.startsWith(q + q + q, i)) { const e = s.indexOf(q + q + q, i + 3); i = e < 0 ? len : e + 3; return; }
    i++;
    while (i < len && s[i] !== q && s[i] !== '\n') { if (q === '"' && s[i] === '\\') i++; i++; }
    i++;
  };
  const skipLine = () => { while (i < len && s[i] !== '\n') i++; };
  const header = /\[\[?\s*([^\]\n]*?)\s*\]\]?/y;
  const key = /([\w."'-]+)\s*=\s*/y;
  while (i < len) {
    const c = s[i];
    if (c === ' ' || c === '\t' || c === '\r' || c === '\n') { i++; continue; }
    if (c === '#') { skipLine(); continue; }
    if (c === '[') { header.lastIndex = i; const m = header.exec(s); if (m) { section = m[1]; i = header.lastIndex; } else i++; continue; }
    key.lastIndex = i;
    const k = key.exec(s);
    if (!k) { skipLine(); continue; }
    i = key.lastIndex;
    const counted = /allowlist/i.test(section) && /^(regexes|paths|commits|stopwords)$/.test(k[1]);
    if (s[i] === '[') {
      i++;
      while (i < len && s[i] !== ']') {
        const d = s[i];
        if (d === '#') skipLine();
        else if (d === '"' || d === "'") { if (counted) count++; skipString(); }
        else i++;
      }
      i++;
    } else if (s[i] === '"' || s[i] === "'") { if (counted) count++; skipString(); }
    else skipLine();
  }
  return count;
}

const emptyCounts = () => { const o = {}; for (const k of KEYS) o[k] = 0; return o; };

/* files: { path: text }. Returns { counts }. */
function scan(files) {
  const counts = emptyCounts();
  for (const [p, text] of Object.entries(files || {})) {
    if (SELF.includes(p)) continue;
    const s = String(text == null ? '' : text);
    if (s.includes('\u0000')) continue; // binary
    if (CODE_FILE.test(p) && !CATCH_SKIP.some((re) => re.test(p))) {
      counts.emptyCatch += n(EMPTY_CATCH, s);
      counts.emptyPromiseCatch += n(EMPTY_PROMISE_CATCH, s);
    }
    for (const [key, re] of KINDS) counts[key] += n(re, s);
    if (p === '.gitleaksignore') counts.gitleaksIgnoreEntries += s.split('\n').filter((l) => l.trim() && !/^\s*#/.test(l)).length;
    if (p === '.gitleaks.toml') counts.gitleaksTomlAllowlist += countTomlAllowlist(s);
  }
  return { counts };
}

/* The ratchet. counts and baseline are flat { key: number }. baseBaseline (the base branch's baseline, or null)
 * switches on the "baseline may not go up" check. */
function check({ counts, baseline, baseBaseline }) {
  const reasons = [], lowered = [];
  const keys = Array.from(new Set(Object.keys(counts || {}).concat(Object.keys(baseline || {}))));
  for (const k of keys) {
    const now = (counts || {})[k] || 0, was = (baseline || {})[k] || 0;
    if (now > was) reasons.push(`${k} went up: ${now} now, baseline ${was}. Do not add new ones: handle the error, or log it (see the note in scripts/suppressions.js).`);
    else if (now < was) lowered.push({ key: k, from: was, to: now });
  }
  if (baseBaseline) {
    for (const k of Object.keys(baseBaseline)) {
      const up = ((baseline || {})[k] || 0), was = baseBaseline[k] || 0;
      if (up > was) reasons.push(`the baseline for ${k} was raised from ${was} to ${up} in this change. A baseline may only go down.`);
    }
  }
  return { ok: reasons.length === 0, reasons, lowered };
}

/* ---- command line ---- */
const git = (root, args) => {
  const r = cp.spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0) throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || '').trim()}`);
  return r.stdout;
};
const gitShow = (root, ref, p) => {
  const r = cp.spawnSync('git', ['show', `${ref}:${p}`], { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  return r.status === 0 ? r.stdout : null;
};

function readTree(root) {
  const list = git(root, ['ls-files', '-z']).split('\0').filter(Boolean);
  const files = {};
  for (const p of list) {
    try { files[p] = fs.readFileSync(path.join(root, p), 'utf8'); } catch (e) { /* tracked but deleted or unreadable */ }
  }
  return files;
}

function loadBaseline(root) {
  const f = path.join(root, BASELINE);
  if (!fs.existsSync(f)) return null;
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  if (!j || typeof j.counts !== 'object') throw new Error(BASELINE + ' has no "counts" object');
  return j.counts;
}

const ABOUT = 'Frozen counts for scripts/suppressions.js. Counts may only go down: run npm run suppressions -- --update after removing one and commit the lowered file. Never raise a number; CI fails a pull request that does.';
function writeBaseline(root, counts) {
  const f = path.join(root, BASELINE);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, JSON.stringify({ _about: ABOUT, counts }, null, 2) + '\n');
}

/* For a failure message: the files whose count of `key` is higher than at the base ref. */
function gainedFiles(root, base, files, keys) {
  const out = [];
  for (const p of Object.keys(files)) {
    const now = scan({ [p]: files[p] }).counts;
    if (!keys.some((k) => now[k] > 0)) continue;
    const then = scan({ [p]: gitShow(root, base, p) || '' }).counts;
    for (const k of keys) if (now[k] > then[k]) out.push(`  ${p}: ${k} +${now[k] - then[k]}`);
  }
  return out;
}

function main(argv) {
  const opt = (name) => { const i = argv.indexOf(name); return i < 0 ? null : (argv[i + 1] == null ? '' : argv[i + 1]); };
  const root = path.resolve(opt('--root') || path.join(__dirname, '..'));
  const base = opt('--base');
  if (argv.includes('--base') && !base) { console.error('usage: node scripts/suppressions.js [--base <ref>] [--update] [--root <folder>]'); return 2; }
  let files, baseline, baseBaseline = null;
  try {
    files = readTree(root);
    baseline = loadBaseline(root);
    if (base) {
      git(root, ['rev-parse', '--verify', '--quiet', base + '^{commit}']);
      const text = gitShow(root, base, BASELINE);
      if (text != null) baseBaseline = JSON.parse(text).counts || null;
    }
  } catch (e) { console.error('suppressions: cannot run: ' + e.message); return 2; }
  const { counts } = scan(files);

  if (argv.includes('--update')) {
    if (!baseline) { writeBaseline(root, counts); console.log('wrote ' + BASELINE + ' (first baseline)'); return 0; }
    const r = check({ counts, baseline });
    if (!r.ok) { console.error('suppressions: refusing to raise the baseline.\n  ' + r.reasons.join('\n  ')); return 1; }
    const next = Object.assign({}, counts);
    writeBaseline(root, next);
    console.log(r.lowered.length ? 'lowered: ' + r.lowered.map((l) => `${l.key} ${l.from} -> ${l.to}`).join(', ') + '. Commit ' + BASELINE + '.' : 'baseline already matches; nothing to lower.');
    return 0;
  }

  if (!baseline) { console.error('suppressions: ' + BASELINE + ' is missing. Run: node scripts/suppressions.js --update'); return 2; }
  const r = check({ counts, baseline, baseBaseline });
  if (!r.ok) {
    console.error('suppressions: FAILED. Counts may only go down.\n  ' + r.reasons.join('\n  '));
    if (base) {
      const bad = Object.keys(counts).filter((k) => counts[k] > (baseline[k] || 0));
      const gained = bad.length ? gainedFiles(root, base, files, bad) : [];
      if (gained.length) console.error('Files that gained one since ' + base + ':\n' + gained.join('\n'));
    } else console.error('Run with --base <ref> to list the files that gained one.');
    return 1;
  }
  const total = KEYS.map((k) => `${k} ${counts[k]}`).join(', ');
  console.log('suppressions: ok. ' + total);
  if (r.lowered.length) {
    const msg = 'a count went down (' + r.lowered.map((l) => `${l.key} ${l.from} -> ${l.to}`).join(', ') + '). Lower the baseline so nothing can grow back into the gap: run node scripts/suppressions.js --update and commit ' + BASELINE + '.';
    console.log((process.env.GITHUB_ACTIONS ? '::warning::' : 'NOTE: ') + msg);
  }
  return 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2)));
module.exports = { scan, check, countTomlAllowlist, main, KEYS, SELF, BASELINE };
