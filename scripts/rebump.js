#!/usr/bin/env node
/* npm run rebump [-- <new version>]
 *
 * Clears a version clash with main in one deterministic step, so a catch-up after another app pull request merged is a
 * command and not a whole Claude rebuild run.
 *
 * Why (12/20/2026): every app pull request runs npm run bump, which rewrites the same six lines (PLUMB_VERSION and its
 * changelog comment, APP_VERSION, SW_CACHE_EXPECTED in app/plumb.js, the plumb.css and plumb.js addresses in app/plumb.html, CACHE in app/sw.js, SIM_VERSION in app/sim.js).
 * So after any app merge, every other open app pull request conflicts with main on those lines, even when the real work
 * does not overlap, and a stacked pull request conflicts too once the one under it is squashed in (both sides changed the
 * same line to different versions). Overnight on 12/19 to 12/20 that cost six full rebuild runs. The lines are pure
 * bookkeeping, so a script resolves them: take main's lines, then bump again above main with this branch's own subtitle
 * and changelog note.
 *
 * Use it after `git fetch origin main && git merge origin/main` stops on conflicts (or after a clean merge that left the
 * version not above main's). It:
 *   1. resolves, in the four release files only, every conflict block whose two sides differ only on release lines, by
 *      taking main's side. A block with any other difference is left alone, and so is every other file;
 *   2. stops (exit 1, nothing bumped) if any conflict is left anywhere, and lists it: that is real work for a person or
 *      Claude, and running rebump again afterwards finishes the job;
 *   3. otherwise runs the same bump as npm run bump (scripts/bump.js), to <new version>, or by default this branch's own
 *      version when it is still above main's (the pull request title names it), else main's next minor version, with this branch's subtitle and changelog note (and the notes of any of this branch's releases main does
 *      not have yet, so a stack keeps every line), and stages the four files. Then: npm run releasecheck -- --base
 *      origin/main, and git commit to finish the merge.
 * "Nothing to bump" is only true when no file phones download differs from main. A branch that changes the app and never
 * bumped exits 1 with the command to run, because the release check would fail it. (audit E6)
 * It never commits, pushes, aborts a merge or touches any file other than the four release files. Exit 0 done or
 * nothing to do, 1 refused or conflicts left, 2 cannot run (not a git repo, no main to compare with).
 * REBUMP_THEIRS=<ref> compares with another ref when no merge is in progress (default origin/main); the tests use it.
 * Tests: scripts/harness-tests/rebump.test.js.
 */
'use strict';
const cp = require('child_process');
const fs = require('fs');
const path = require('path');
const { bump, validateText } = require('./bump.js');
const { VERSION_RE, PLUMB_VERSION_RE, cmpVersion, plumbVersion, versionSource } = require('./lib/release.js');
const { isShipped } = require('./releaseCheck.js');

const RELEASE_FILES = ['app/plumb.html', 'app/plumb.js', 'app/sw.js', 'app/sim.js'];
/* The lines npm run bump owns. A conflict block that differs only on these is bookkeeping, never real work. */
const RELEASE_LINE = /const (PLUMB_VERSION|APP_VERSION|SW_CACHE_EXPECTED|SIM_VERSION)\s*=|const CACHE = 'plumb-v|<link rel="stylesheet" href="plumb\.css\?v=|<script src="plumb\.js\?v=/;
const isRelease = (l) => RELEASE_LINE.test(l);

/* Splits text with conflict markers into plain text and blocks. Handles the merge and diff3/zdiff3 styles. */
function parseConflicts(text) {
  const lines = String(text).split('\n');
  const parts = []; let plain = []; let i = 0;
  while (i < lines.length) {
    if (!lines[i].startsWith('<<<<<<< ')) { plain.push(lines[i]); i++; continue; }
    const block = { ours: [], base: [], theirs: [], raw: [lines[i]] }; let where = 'ours'; i++;
    let closed = false;
    while (i < lines.length) {
      const l = lines[i]; block.raw.push(l); i++;
      if (l.startsWith('||||||| ') || l === '|||||||') { where = 'base'; continue; }
      if (l === '=======') { where = 'theirs'; continue; }
      if (l.startsWith('>>>>>>> ')) { closed = true; break; }
      block[where].push(l);
    }
    if (!closed) { plain = plain.concat(block.raw); continue; }
    parts.push({ text: plain }); plain = [];
    parts.push({ block });
  }
  parts.push({ text: plain });
  return parts;
}

/* A sim check that pins one release: in app/sim.js only, a line that names SIM_VERSION or SIM_CACHE, or that names one of
 * the releases this merge brings in (the branch's own or main's, never an older one), plain or written as a pattern
 * (2\.627\.0). Branches cut before the one-pin sim (2.622.0) carry such lines, and main's side replaces them. */
function simPin(l, versions) {
  if (/\bSIM_(VERSION|CACHE)\b/.test(l)) return true;
  return (versions || []).some((v) => l.includes(v) || l.includes(v.replace(/\./g, '\\.')));
}

/* A block is release-only when, with the release lines (and, in app/sim.js, the pin lines) taken out, both sides are the
 * same. opts: {sim: true for app/sim.js, versions: the new releases on each side}. */
function releaseOnly(b, opts) {
  const o0 = opts || {};
  const owned = (l) => isRelease(l) || (o0.sim === true && simPin(l, o0.versions));
  const strip = (a) => a.filter((l) => !owned(l));
  const o = strip(b.ours), t = strip(b.theirs);
  return b.ours.concat(b.theirs).some(owned) && o.length === t.length && o.every((l, k) => l === t[k]);
}

/* Resolves the release-only blocks by taking main's side. -> {text, resolved, left} */
function resolveText(text, opts) {
  const parts = parseConflicts(text);
  const out = []; let resolved = 0; let left = 0;
  parts.forEach((p) => {
    if (p.text) { out.push(...p.text); return; }
    if (releaseOnly(p.block, opts)) { out.push(...p.block.theirs); resolved++; }
    else { out.push(...p.block.raw); left++; }
  });
  return { text: out.join('\n'), resolved, left };
}

/* The dated changelog entries after PLUMB_VERSION, newest first: [{stamp, version, note}]. */
function changelog(src) {
  const m = PLUMB_VERSION_RE.exec(String(src || ''));
  if (!m) return [];
  const rest = String(src).slice(m.index + m[0].length);
  const line = rest.split('\n')[0];
  const open = line.indexOf('/* '); const close = line.lastIndexOf('*/');
  if (open < 0) return [];
  const body = line.slice(open + 3, close > open ? close : line.length);
  const re = /(\d{1,2}\/\d{1,2}): (\d+\.\d+\.\d+): /g;
  const starts = []; let x;
  while ((x = re.exec(body))) starts.push({ at: x.index, end: re.lastIndex, stamp: x[1], version: x[2] });
  return starts.map((s, k) => {
    const raw = body.slice(s.end, k + 1 < starts.length ? starts[k + 1].at : body.length).trim();
    return { stamp: s.stamp, version: s.version, note: raw.replace(/\.$/, '').trim() };
  });
}

const subtitleOf = (src) => { const m = PLUMB_VERSION_RE.exec(String(src || '')); return m && m[2] ? m[2].replace(/^ - /, '') : ''; };
const nextMinor = (v) => { const m = VERSION_RE.exec(v); return m ? `${m[1]}.${Number(m[2]) + 1}.0` : null; };

/* The pure decision: what to bump to and with which words. -> {ok, nothing?, version, subtitle, note, carried, error?} */
function plan({ ours, theirs, base, version }) {
  const ov = plumbVersion(ours), tv = plumbVersion(theirs), bv = plumbVersion(base);
  if (!ov || !tv) return { ok: false, error: 'the app has no readable PLUMB_VERSION on this branch or on main' };
  if (bv && cmpVersion(ov, bv) <= 0) return { ok: true, nothing: true, keep: 'theirs', why: `this branch never bumped (it is at ${ov}, where it started), so main's release lines stand` };
  if (bv && cmpVersion(bv, tv) === 0 && cmpVersion(ov, tv) > 0) return { ok: true, nothing: true, keep: 'ours', why: `this branch is already above main (${ov} over ${tv}) and main has not released since, so its own release lines stand` };
  const theirNotes = new Set(changelog(theirs).map((e) => e.note));
  // This branch's own releases that main does not have, once each (a rebuilt branch can carry the same note twice).
  const mine = changelog(ours).filter((e, k, all) => (!bv || cmpVersion(e.version, bv) > 0) && !theirNotes.has(e.note) && all.findIndex((x) => x.note === e.note) === k);
  if (!mine.length) return { ok: true, nothing: true, keep: 'theirs', why: `main already has this branch's release notes, so main's release lines stand` };
  const subtitle = subtitleOf(ours) || mine[0].note;
  const note = mine.map((e) => e.note).join('. ');
  // Keep this branch's own number when it is still above main's (its pull request title names it), else main's next minor.
  const to = version || (cmpVersion(ov, tv) > 0 ? ov : nextMinor(tv));
  if (!VERSION_RE.test(String(to || ''))) return { ok: false, error: `the version "${to}" must look like 2.591.0` };
  if (!(cmpVersion(to, tv) > 0)) return { ok: false, error: `the new version ${to} must be greater than main's ${tv}` };
  const bad = validateText(subtitle) || validateText(note);
  if (bad) return { ok: false, error: 'the carried text: ' + bad };
  return { ok: true, version: to, subtitle, note, carried: mine.map((e) => e.version) };
}

/* ---------------- git ---------------- */
function git(root, args, ok) {
  const r = cp.spawnSync('git', args, { cwd: root, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });
  if (r.status !== 0 && !ok) throw new Error(`git ${args.join(' ')} failed: ${(r.stderr || '').trim().split('\n')[0]}`);
  return r.status === 0 ? r.stdout : null;
}
const show = (root, ref, p) => git(root, ['show', `${ref}:${p}`], true);
/* The file with the version lines at a commit: app/plumb.js, or the page for a commit from before the code moved out of it. */
const release = (root, ref) => versionSource((p) => show(root, ref, p));

function main(argv, env, log) {
  log = log || console.log;
  const version = argv[0];
  let root;
  try { root = git(process.cwd(), ['rev-parse', '--show-toplevel']).trim(); } catch (e) { log('rebump cannot run: not inside a git repository.'); return 2; }
  const merging = git(root, ['rev-parse', '-q', '--verify', 'MERGE_HEAD'], true);
  const theirsRef = merging ? 'MERGE_HEAD' : (env.REBUMP_THEIRS || 'origin/main');
  if (!git(root, ['rev-parse', '-q', '--verify', theirsRef + '^{commit}'], true)) { log(`rebump cannot run: ${theirsRef} is not there. Run git fetch origin main first.`); return 2; }
  // It is for merging main into your own branch. Merging anything else (another pull request's branch, or your branch
  // into main) would make it judge versions against the wrong side, so it refuses.
  const mainRef = env.REBUMP_THEIRS || 'origin/main';
  const mainSha = (git(root, ['rev-parse', '-q', '--verify', mainRef + '^{commit}'], true) || '').trim();
  if (merging && mainSha && merging.trim() !== mainSha) { log(`rebump refused: the merge in progress is not of ${mainRef}. It only clears a merge of ${mainRef} into your own branch.`); return 1; }
  if (!merging && git(root, ['merge-base', '--is-ancestor', theirsRef, 'HEAD'], true) === null) { log(`rebump refused: this branch does not have ${theirsRef} in it yet. Run git merge origin/main first, then npm run rebump.`); return 1; }

  // 1. Resolve the release-only conflict blocks in the four release files.
  const unmerged = (git(root, ['diff', '--name-only', '--diff-filter=U']) || '').split('\n').filter(Boolean);
  let resolved = 0; const left = [];
  const mb0 = (git(root, ['merge-base', 'HEAD', theirsRef], true) || '').trim();
  const baseV = mb0 ? plumbVersion(release(root, mb0)) : null;
  const versions = [plumbVersion(release(root, 'HEAD')), plumbVersion(release(root, theirsRef))]
    .filter((v) => v && (!baseV || cmpVersion(v, baseV) > 0));
  RELEASE_FILES.forEach((f) => {
    const full = path.join(root, f);
    if (!fs.existsSync(full)) return;
    const text = fs.readFileSync(full, 'utf8');
    if (text.indexOf('<<<<<<< ') < 0) return;
    const r = resolveText(text, { sim: f === 'app/sim.js', versions });
    if (r.resolved) { fs.writeFileSync(full, r.text); resolved += r.resolved; }
    if (r.left) left.push(`${f} (${r.left} conflict${r.left === 1 ? '' : 's'} that are not only version lines)`);
  });
  unmerged.filter((f) => !RELEASE_FILES.includes(f)).forEach((f) => left.push(f));
  if (resolved) log(`rebump: took main's side of ${resolved} version-line conflict${resolved === 1 ? '' : 's'}.`);
  if (left.length) {
    log('rebump: real conflicts are left, so nothing was bumped. Fix these by hand, then run npm run rebump again:');
    left.forEach((l) => log('  ' + l));
    return 1;
  }

  // 2. Bump again above main, carrying this branch's words.
  const mb = mb0;
  const p = plan({ ours: release(root, 'HEAD'), theirs: release(root, theirsRef), base: mb ? release(root, mb) : null, version });
  if (!p.ok) { log('rebump refused: ' + p.error + '. Nothing else was changed.'); return 1; }
  if (p.nothing) {
    // Whichever side stands, it stands in full, including when a merge was clean and nothing conflicted.
    takeReleaseLines(root, p.keep === 'ours' ? 'HEAD' : theirsRef);
    // Main's release lines standing means the version equals main's. If a file phones download still differs from main, the
    // branch changes the app and never bumped, and the release check would fail it: say so, never "nothing to bump".
    if (p.keep === 'theirs') {
      const changed = (git(root, ['diff', '--name-only', '--no-renames', theirsRef], true) || '').split('\n').map((x) => x.trim()).filter(isShipped);
      if (changed.length) {
        log(`This branch changes ${changed.join(', ')} but never bumped. Run: npm run bump -- <new version> "<short subtitle>"`);
        return 1;
      }
    }
    log(`rebump: nothing to bump: ${p.why}.`);
    return 0;
  }
  // Start from main's release lines (a clean merge can leave a mix), then bump.
  takeReleaseLines(root, theirsRef);
  const r = bump({ root, version: p.version, subtitle: p.subtitle, note: p.note, now: new Date() });
  if (!r.ok) { log('rebump refused: ' + r.error + '.'); return 1; }
  stage(root);
  log(`rebump: bumped to ${r.version} above main, carrying ${p.carried.join(', ')} ("${p.subtitle}"). Staged: ${r.files.join(', ')}.`);
  log('Next: npm run releasecheck -- --base origin/main, then git commit to finish the merge.');
  return 0;
}

/* Puts main's copy of every release line into this file, leaving every other line as it is. */
function keepReleaseLines(mine, theirs) {
  const pick = (src) => { const m = {}; String(src).split('\n').forEach((l) => { const k = (RELEASE_LINE.exec(l) || [])[0]; if (k && !(k in m)) m[k] = l; }); return m; };
  const t = pick(theirs); const seen = {};
  return String(mine).split('\n').map((l) => { const k = (RELEASE_LINE.exec(l) || [])[0]; if (!k || !(k in t) || seen[k]) return l; seen[k] = true; return t[k]; }).join('\n');
}

/* Writes ref's copy of every release line into the four release files (only where the file differs), then stages them.
 * A ref from before the code moved out of the page has those lines in app/plumb.html. */
function takeReleaseLines(root, ref) {
  RELEASE_FILES.forEach((f) => {
    const full = path.join(root, f); const t = f === 'app/plumb.js' ? release(root, ref) : show(root, ref, f);
    if (t == null || !fs.existsSync(full)) return;
    const now = fs.readFileSync(full, 'utf8'); const next = keepReleaseLines(now, t);
    if (next !== now) fs.writeFileSync(full, next);
  });
  stage(root);
}

function stage(root) { RELEASE_FILES.forEach((f) => { if (fs.existsSync(path.join(root, f))) git(root, ['add', '--', f], true); }); }

if (require.main === module) process.exit(main(process.argv.slice(2), process.env));
module.exports = { parseConflicts, simPin, releaseOnly, resolveText, changelog, plan, keepReleaseLines, nextMinor, main, RELEASE_FILES };
