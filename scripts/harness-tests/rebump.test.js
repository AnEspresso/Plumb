#!/usr/bin/env node
/* Tests for scripts/rebump.js (npm run rebump) and the SIM_VERSION pin in scripts/bump.js.
 *
 * Why: on 12/19 to 12/20/2026 eight app pull requests started from the same main, each ran npm run bump, and every merge
 * left the rest conflicting with main on the same release lines. Six full rebuild runs went to that bookkeeping, and one
 * more fix run (#337 to #338) went to a sim pin that was moved by hand. These tests build throwaway git repos with the
 * same release lines as the real app and prove:
 *   1. a plain git merge of two bumped branches conflicts (the problem), and npm run rebump clears it in one step, keeps
 *      both sides' real work and both changelog notes, and leaves a version that passes the release check;
 *   2. a stacked pull request conflicts once the one under it is squashed into main, and rebump clears that too;
 *   3. a real conflict (not only release lines) is never resolved by the script: it stops, bumps nothing and lists it,
 *      and a second rebump after the hand fix finishes;
 *   4. a conflict in another file stops it the same way, and it refuses to run on a branch that has not merged main;
 *   5. npm run bump moves the sim pin with the version, so no run moves it by hand again.
 * Run: node scripts/harness-tests/rebump.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { cleanGitEnv } = require('../lib/cleanGitEnv.js');
const R = require('../rebump.js');
/* rebump stamps the changelog with the day it runs (like bump), so the expected stamp is today, not a fixed 12/20. */
const today = `${new Date().getMonth() + 1}\\/${new Date().getDate()}`;
const { bump } = require('../bump.js');
const { check } = require('../releaseCheck.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + String(extra).slice(0, 600)); } };

const REBUMP = path.join(__dirname, '..', 'rebump.js');
const ENV = cleanGitEnv({ GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@example.invalid', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@example.invalid' });
const tmps = [];

/* ---- a tiny app with the real release-line shapes, release lines far apart as in app/plumb.js, and the page that asks for it ---- */
const filler = (tag) => Array.from({ length: 6 }, (_, k) => `// ${tag} filler ${k}`).join('\n');
const pageSrc = (v) => [`<!doctype html><link rel="stylesheet" href="plumb.css?v=${v}">`, filler('head'), `<script src="plumb.js?v=${v}"></script>`, ''].join('\n');
const plumbSrc = (v, sub, notes, appv, workA, workB) => [
  '/* the app */',
  `const PLUMB_VERSION='${v} - ${sub}';   /* ${notes} */`,
  filler('a'), workA, filler('b'), workB, filler('c'),
  `const APP_VERSION=${appv};          /* build number (epoch ms), AnEspresso-style */`,
  `const SW_CACHE_EXPECTED='plumb-v${v}';     /* keep in sync with sw.js CACHE on each deploy */`,
  ''].join('\n');
const swSrc = (v) => `/* Plumb service worker */\nconst CACHE = 'plumb-v${v}';\nconst SHELL = ['./'];\n`;
const simSrc = (v, sub) => `/* sim */\nconst SIM_VERSION='${v} - ${sub}';\nconst SIM_CACHE='plumb-v'+SIM_VERSION.split(' ')[0];\n`;

function repo() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'rebump-'));
  tmps.push(dir);
  const g = (args, ok) => { const r = cp.spawnSync('git', args, { cwd: dir, env: ENV, encoding: 'utf8' }); if (r.status !== 0 && !ok) throw new Error(`git ${args.join(' ')}: ${r.stderr}`); return r; };
  g(['init', '-q', '-b', 'main']);
  g(['config', 'commit.gpgsign', 'false']);
  fs.mkdirSync(path.join(dir, 'app'));
  fs.writeFileSync(path.join(dir, 'app', 'plumb.html'), pageSrc('2.621.0'));
  fs.writeFileSync(path.join(dir, 'app', 'plumb.js'), plumbSrc('2.621.0', 'Base release', '12/19: 2.621.0: Base release. 12/18: 2.620.0: Older', 1800000000000, 'work A = 1', 'work B = 1'));
  fs.writeFileSync(path.join(dir, 'app', 'sw.js'), swSrc('2.621.0'));
  fs.writeFileSync(path.join(dir, 'app', 'sim.js'), simSrc('2.621.0', 'Base release'));
  fs.writeFileSync(path.join(dir, 'notes.md'), 'one\n');
  g(['add', '-A']); g(['commit', '-q', '-m', 'base']);
  const read = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  const write = (f, s) => fs.writeFileSync(path.join(dir, f), s);
  const edit = (f, from, to) => write(f, read(f).replace(from, to));
  const commit = (m) => { g(['add', '-A']); g(['commit', '-q', '-m', m]); };
  const doBump = (v, sub) => { const r = bump({ root: dir, version: v, subtitle: sub, note: sub, now: new Date(Date.UTC(2026, 11, 20, 12)) }); if (!r.ok) throw new Error(r.error); };
  const rebump = (args, env) => cp.spawnSync(process.execPath, [REBUMP].concat(args || []), { cwd: dir, env: Object.assign({}, ENV, env || {}), encoding: 'utf8' });
  const at = (ref, f) => g(['show', `${ref}:${f}`]).stdout;
  return { dir, g, read, write, edit, commit, doBump, rebump, at };
}
const verOf = (src) => (/const PLUMB_VERSION='([^']*)';/.exec(src) || [])[1];
const relCheck = (r) => check({ changed: ['app/plumb.html', 'app/plumb.js', 'app/sw.js'], base: { 'app/plumb.js': r.at('main', 'app/plumb.js') }, head: { 'app/plumb.html': r.read('app/plumb.html'), 'app/plumb.js': r.read('app/plumb.js'), 'app/sw.js': r.read('app/sw.js') } });
const markers = (s) => /^(<<<<<<<|=======|>>>>>>>)/m.test(s);

/* ---- 1. two app branches off the same main ---- */
{
  const r = repo();
  r.g(['switch', '-q', '-c', 'feature']);
  r.edit('app/plumb.js', 'work B = 1', 'work B = 2'); r.doBump('2.622.0', 'Branch thing'); r.commit('feature');
  r.g(['switch', '-q', 'main']);
  r.edit('app/plumb.js', 'work A = 1', 'work A = 2'); r.doBump('2.622.0', 'Main thing'); r.commit('main work');
  r.g(['switch', '-q', 'feature']);
  const m = r.g(['merge', '--no-edit', 'main'], true);
  t('the problem: a plain merge of two bumped app branches conflicts', m.status !== 0 && markers(r.read('app/plumb.js')) && markers(r.read('app/sim.js')), m.stdout);
  const out = r.rebump();
  const p = r.read('app/plumb.js');
  t('rebump clears it in one step (exit 0)', out.status === 0, out.stdout + out.stderr);
  t('no conflict markers are left in any release file', !markers(p) && !markers(r.read('app/sw.js')) && !markers(r.read('app/sim.js')));
  t('the version is main\'s next minor with this branch\'s subtitle', verOf(p) === '2.623.0 - Branch thing', verOf(p));
  t('the changelog keeps main\'s note and puts this branch\'s note first', new RegExp('\\/\\* ' + today + ': 2\\.623\\.0: Branch thing\\. 12\\/20: 2\\.622\\.0: Main thing\\. 12\\/19: 2\\.621\\.0: Base release').test(p), p.split('\n')[1]);
  t('both sides\' real work is kept', p.includes('work A = 2') && p.includes('work B = 2'));
  t('sw.js CACHE, SW_CACHE_EXPECTED and the sim pin all say 2.623.0', /const CACHE = 'plumb-v2\.623\.0';/.test(r.read('app/sw.js')) && /SW_CACHE_EXPECTED='plumb-v2\.623\.0'/.test(p) && /const SIM_VERSION='2\.623\.0 - Branch thing';/.test(r.read('app/sim.js')));
  t('the page asks for the styles and code of 2.623.0', !markers(r.read('app/plumb.html')) && /plumb\.css\?v=2\.623\.0"/.test(r.read('app/plumb.html')) && /plumb\.js\?v=2\.623\.0"/.test(r.read('app/plumb.html')), r.read('app/plumb.html'));
  const app = Number((/APP_VERSION=(\d+)/.exec(p) || [])[1]); const mainApp = Number((/APP_VERSION=(\d+)/.exec(r.at('main', 'app/plumb.js')) || [])[1]);
  t('APP_VERSION goes above main\'s', app > mainApp, `${app} vs ${mainApp}`);
  t('the result passes the release check against main', relCheck(r).ok, JSON.stringify(relCheck(r).reasons));
  t('the release files are staged, so git commit finishes the merge', r.g(['diff', '--name-only', '--diff-filter=U']).stdout.trim() === '' && r.g(['commit', '-q', '--no-edit'], true).status === 0);
  const again = r.rebump([], { REBUMP_THEIRS: 'main' });
  t('running it again after the commit changes nothing (already above main)', again.status === 0 && /nothing to bump/.test(again.stdout) && verOf(r.read('app/plumb.js')) === '2.623.0 - Branch thing', again.stdout);
}

/* ---- 2. a stack: item 2 on item 1, item 1 squashed into main ---- */
{
  const r = repo();
  r.g(['switch', '-q', '-c', 'item1']);
  r.edit('app/plumb.js', 'work A = 1', 'work A = item1'); r.doBump('2.622.0', 'Item one'); r.commit('item1');
  r.g(['switch', '-q', '-c', 'item2']);
  r.edit('app/plumb.js', 'work B = 1', 'work B = item2'); r.doBump('2.623.0', 'Item two'); r.commit('item2');
  r.g(['switch', '-q', 'main']); r.g(['merge', '--squash', 'item1']); r.commit('Item one (#1)');
  r.g(['switch', '-q', 'item2']);
  const m = r.g(['merge', '--no-edit', 'main'], true);
  t('the problem: a stacked pull request conflicts once the one under it is squashed in', m.status !== 0 && markers(r.read('app/plumb.js')));
  const out = r.rebump();
  const p = r.read('app/plumb.js');
  t('rebump clears the stack conflict', out.status === 0 && !markers(p), out.stdout + out.stderr);
  t('item two keeps its place above item one, whose note is not repeated', verOf(p) === '2.623.0 - Item two' && (p.match(/Item one\./g) || []).length === 1 && /2\.623\.0: Item two\. 12\/20: 2\.622\.0: Item one\./.test(p), p.split('\n')[1]);
  t('the stacked result passes the release check', relCheck(r).ok, JSON.stringify(relCheck(r).reasons));
}

/* ---- 3. a real conflict is left for a person, and a second rebump finishes ---- */
{
  const r = repo();
  r.g(['switch', '-q', '-c', 'feature']);
  r.edit('app/plumb.js', 'work A = 1', 'work A = branch'); r.doBump('2.622.0', 'Branch thing'); r.commit('feature');
  r.g(['switch', '-q', 'main']);
  r.edit('app/plumb.js', 'work A = 1', 'work A = main'); r.doBump('2.622.0', 'Main thing'); r.commit('main');
  r.g(['switch', '-q', 'feature']); r.g(['merge', '--no-edit', 'main'], true);
  const out = r.rebump();
  const p = r.read('app/plumb.js');
  t('a real conflict stops it (exit 1) and names the file', out.status === 1 && /app\/plumb\.js \(1 conflict that are not only version lines\)/.test(out.stdout), out.stdout);
  t('the real conflict is left exactly as git wrote it', p.includes('work A = branch') && p.includes('work A = main') && markers(p));
  t('nothing was bumped while a real conflict is open', !/2\.623\.0/.test(p) && !/2\.623\.0/.test(r.read('app/sw.js')));
  r.write('app/plumb.js', p.replace(/<<<<<<< [^\n]*\nwork A = branch\n=======\nwork A = main\n>>>>>>> [^\n]*\n/, 'work A = both\n'));
  r.g(['add', 'app/plumb.js']);
  const out2 = r.rebump();
  t('after the hand fix a second rebump finishes', out2.status === 0 && verOf(r.read('app/plumb.js')) === '2.623.0 - Branch thing' && relCheck(r).ok, out2.stdout + out2.stderr);
}

/* ---- 4. another file conflicts; a branch that has not merged main ---- */
{
  const r = repo();
  r.g(['switch', '-q', '-c', 'feature']);
  r.write('notes.md', 'branch\n'); r.doBump('2.622.0', 'Branch thing'); r.commit('feature');
  const early = r.rebump([], { REBUMP_THEIRS: 'main' });
  const earlyVer = verOf(r.read('app/plumb.js'));
  r.g(['switch', '-q', 'main']);
  r.write('notes.md', 'main\n'); r.doBump('2.622.0', 'Main thing'); r.commit('main');
  r.g(['switch', '-q', 'feature']);
  const before = r.rebump([], { REBUMP_THEIRS: 'main' });
  t('it refuses on a branch that has not merged main yet, and says to merge first', before.status === 1 && /git merge origin\/main first/.test(before.stdout), before.stdout);
  t('a branch already on top of main is nothing to do, and keeps its own release lines', early.status === 0 && /already above main/.test(early.stdout) && earlyVer === '2.622.0 - Branch thing', early.stdout + early.stderr);
  r.g(['merge', '--no-edit', 'main'], true);
  const out = r.rebump();
  t('a conflict in another file stops it and names that file', out.status === 1 && /^\s+notes\.md$/m.test(out.stdout), out.stdout);
}

/* ---- 4b. a merge of something other than main ---- */
{
  const r = repo();
  r.g(['switch', '-q', '-c', 'other']); r.doBump('2.622.0', 'Other thing'); r.commit('other');
  r.g(['switch', '-q', 'main']); r.g(['switch', '-q', '-c', 'mine']); r.doBump('2.622.0', 'My thing'); r.commit('mine');
  r.g(['merge', '--no-edit', 'other'], true);
  const out = r.rebump([], { REBUMP_THEIRS: 'main' });
  t('it refuses a merge that is not of main (it would judge versions against the wrong side)', out.status === 1 && /not of main/.test(out.stdout) && markers(r.read('app/plumb.js')), out.stdout);
}

/* ---- 5. a branch that never bumped (docs only) merges with no rebump work ---- */
{
  const r = repo();
  r.g(['switch', '-q', '-c', 'docs']); r.write('notes.md', 'one\ntwo\n'); r.commit('docs');
  r.g(['switch', '-q', 'main']); r.doBump('2.622.0', 'Main thing'); r.commit('main');
  r.g(['switch', '-q', 'docs']); const m = r.g(['merge', '--no-edit', 'main'], true);
  const out = r.rebump([], { REBUMP_THEIRS: 'main' });
  t('a branch that never bumped keeps main\'s release lines and bumps nothing', m.status === 0 && out.status === 0 && /never bumped/.test(out.stdout) && verOf(r.read('app/plumb.js')) === '2.622.0 - Main thing', out.stdout + out.stderr);
}

/* ---- 5b. a branch that changes the app and never bumped must not hear "nothing to bump" (audit E6) ---- */
{
  const setup = () => {
    const r = repo();
    r.g(['switch', '-q', '-c', 'feature']);
    r.edit('app/plumb.js', 'work B = 1', 'work B = 2'); r.commit('app work, no bump');
    r.g(['switch', '-q', 'main']); r.doBump('2.622.0', 'Main thing'); r.commit('main');
    r.g(['switch', '-q', 'feature']);
    return r;
  };
  let r = setup();
  const m = r.g(['merge', '--no-edit', 'main'], true);
  let out = r.rebump([], { REBUMP_THEIRS: 'main' });
  t('E6: an app change that never bumped exits 1, not 0', m.status === 0 && out.status === 1, out.status + ' ' + out.stdout + out.stderr);
  t('E6: it names the file and the command to run, in the audit words', /This branch changes app\/plumb\.js but never bumped\. Run: npm run bump -- <new version> "<short subtitle>"/.test(out.stdout), out.stdout);
  t('E6: it does not also say "nothing to bump"', !/nothing to bump/.test(out.stdout), out.stdout);
  t('E6: the real work is still in the file, and main\'s release lines stand', r.read('app/plumb.js').includes('work B = 2') && verOf(r.read('app/plumb.js')) === '2.622.0 - Main thing');
  r.doBump('2.623.0', 'Feature thing'); r.commit('bump');
  out = r.rebump([], { REBUMP_THEIRS: 'main' });
  t('E6: once the bump was made, the same branch passes', out.status === 0 && !/never bumped/.test(out.stdout) && verOf(r.read('app/plumb.js')) === '2.623.0 - Feature thing', out.stdout + out.stderr);
  r = repo();
  r.g(['switch', '-q', '-c', 'feature']);
  r.write('app/sim.js', r.read('app/sim.js') + '// a sim-only check\n'); r.commit('sim only');
  r.g(['switch', '-q', 'main']); r.doBump('2.622.0', 'Main thing'); r.commit('main');
  r.g(['switch', '-q', 'feature']); r.g(['merge', '--no-edit', 'main'], true);
  out = r.rebump([], { REBUMP_THEIRS: 'main' });
  t('E6: a change only to a file no phone downloads (app/sim.js) is still nothing to bump', out.status === 0 && /nothing to bump/.test(out.stdout), out.stdout + out.stderr);
}

/* ---- 6. main still has its code inside the page (the pull request that moved it, or an older main) ---- */
{
  const r = repo();
  const inline = (v, sub, notes) => '<!doctype html><link rel="stylesheet" href="plumb.css?v=' + v + '">\n<script>\n' + plumbSrc(v, sub, notes, 1800000000000, 'work A = 1', 'work B = 1') + '</script>\n';
  fs.unlinkSync(path.join(r.dir, 'app', 'plumb.js')); r.write('app/plumb.html', inline('2.621.0', 'Base release', '12/19: 2.621.0: Base release')); r.commit('old shape');
  r.g(['switch', '-q', '-c', 'move']);
  r.write('app/plumb.html', pageSrc('2.621.0')); r.write('app/plumb.js', plumbSrc('2.621.0', 'Base release', '12/19: 2.621.0: Base release', 1800000000000, 'work A = 1', 'work B = 1'));
  r.doBump('2.621.1', 'Move the code'); r.commit('move');
  const early = r.rebump([], { REBUMP_THEIRS: 'main' });
  t('a branch that moves the code out reads main\'s version from its page', early.status === 0 && /already above main \(2\.621\.1 over 2\.621\.0\)/.test(early.stdout), early.stdout + early.stderr);
  r.g(['switch', '-q', 'main']);
  r.write('app/plumb.html', inline('2.622.0', 'Main thing', '12/20: 2.622.0: Main thing. 12/19: 2.621.0: Base release')); r.write('app/sw.js', swSrc('2.622.0')); r.write('app/sim.js', simSrc('2.622.0', 'Main thing')); r.commit('main');
  r.g(['switch', '-q', 'move']); r.g(['merge', '--no-edit', 'main'], true);
  r.write('app/plumb.html', pageSrc('2.621.1')); r.g(['add', 'app/plumb.html']);
  const out = r.rebump();
  const p = r.read('app/plumb.js');
  t('and bumps above it once main moved on, with both changelog notes', out.status === 0 && verOf(p) === '2.623.0 - Move the code' && /2\.623\.0: Move the code\. 12\/20: 2\.622\.0: Main thing\./.test(p) && /plumb\.js\?v=2\.623\.0/.test(r.read('app/plumb.html')), out.stdout + out.stderr + p.split('\n')[1]);
}

/* ---- pure parts ---- */
{
  const diff3 = ['<<<<<<< HEAD', "const CACHE = 'plumb-v2.622.0';", '||||||| base', "const CACHE = 'plumb-v2.621.0';", '=======', "const CACHE = 'plumb-v2.623.0';", '>>>>>>> main', 'tail'].join('\n');
  const r = R.resolveText(diff3);
  t('a diff3-style release block resolves to main\'s side', r.resolved === 1 && r.left === 0 && r.text === "const CACHE = 'plumb-v2.623.0';\ntail", r.text);
  const mixed = ['<<<<<<< HEAD', 'const APP_VERSION=1;', 'x = 1', '=======', 'const APP_VERSION=2;', 'x = 2', '>>>>>>> main'].join('\n');
  t('a block that mixes a release line with a real change is never resolved', R.resolveText(mixed).left === 1 && R.resolveText(mixed).text === mixed);
  const plainOnly = ['<<<<<<< HEAD', 'x = 1', '=======', 'x = 2', '>>>>>>> main'].join('\n');
  t('a block with no release line is never resolved', R.resolveText(plainOnly).left === 1);
  const same = ['<<<<<<< HEAD', "const SIM_VERSION='2.622.0 - A';", 'y = 1', '=======', "const SIM_VERSION='2.622.0 - B';", 'y = 1', '>>>>>>> main'].join('\n');
  t('a block whose other lines are the same on both sides counts as release-only', R.resolveText(same).resolved === 1);
  const ours = plumbSrc('2.622.0', 'Mine', '12/20: 2.622.0: Mine. 12/19: 2.621.0: Base', 1, 'a', 'b');
  const theirs = plumbSrc('2.622.0', 'Theirs', '12/20: 2.622.0: Theirs. 12/19: 2.621.0: Base', 1, 'a', 'b');
  const base = plumbSrc('2.621.0', 'Base', '12/19: 2.621.0: Base', 1, 'a', 'b');
  const p = R.plan({ ours, theirs, base });
  t('plan: main\'s next minor, my subtitle and note', p.ok && p.version === '2.623.0' && p.subtitle === 'Mine' && p.note === 'Mine', JSON.stringify(p));
  t('plan: an explicit version must be above main\'s', R.plan({ ours, theirs, base, version: '2.622.0' }).ok === false);
  t('plan: a bad version is refused', R.plan({ ours, theirs, base, version: 'two' }).ok === false);
  const twice = plumbSrc('2.624.0', 'Mine', '12/20: 2.624.0: Mine. 12/20: 2.621.0: Mine. 12/19: 2.620.0: Base', 1, 'a', 'b');
  const p2 = R.plan({ ours: twice, theirs, base: plumbSrc('2.620.0', 'Base', '12/19: 2.620.0: Base', 1, 'a', 'b') });
  t('plan: a note a rebuilt branch carries twice is carried once', p2.ok && p2.note === 'Mine' && JSON.stringify(p2.carried) === '["2.624.0"]', JSON.stringify(p2));
  const ahead = plumbSrc('2.627.0', 'Mine', '12/20: 2.627.0: Mine. 12/19: 2.621.0: Base', 1, 'a', 'b');
  t('plan: a branch still above main keeps its own number (its pull request title names it)', R.plan({ ours: ahead, theirs, base }).version === '2.627.0');
  // A branch cut before the one-pin sim (2.622.0) pins its release in two check lines; main's side has SIM_VERSION there.
  const oldPins = ['<<<<<<< HEAD',
    '  t("the version says 2.627.0 and skipped records",/^2\\.627\\.0 - Skipped records$/.test(ver));',
    "  t('the cache names match',$('SW_CACHE_EXPECTED')==='plumb-v2.627.0');",
    '=======',
    "  t('the version is exactly the release the sim pins ('+SIM_VERSION+')',ver===SIM_VERSION,ver);",
    "  t('the cache names match',$('SW_CACHE_EXPECTED')===SIM_CACHE&&swCacheIs(SIM_CACHE));",
    '>>>>>>> origin/main'].join('\n');
  const vs = ['2.627.0', '2.622.0'];
  t('sim: old one-release pin lines resolve to main\'s SIM_VERSION lines', R.resolveText(oldPins, { sim: true, versions: vs }).resolved === 1);
  t('sim: the pin rule is for app/sim.js only', R.resolveText(oldPins, { sim: false, versions: vs }).left === 1);
  const oldCheck = ['<<<<<<< HEAD', "  t('2.519.0 sw.js: a new CACHE drops the old one',a);", '=======', "  t('2.519.0 sw.js: a new CACHE drops the old one',b);", '>>>>>>> origin/main'].join('\n');
  t('sim: a check that names an older release is real work, never resolved', R.resolveText(oldCheck, { sim: true, versions: vs }).left === 1);
  t('changelog: entries are read newest first with their versions', JSON.stringify(R.changelog(ours).map((e) => e.version)) === '["2.622.0","2.621.0"]');
}

/* ---- 5. npm run bump moves the sim pin ---- */
{
  const r = repo();
  const res = bump({ root: r.dir, version: '2.622.0', subtitle: 'Pinned too', now: new Date() });
  t('bump moves SIM_VERSION with the version and subtitle, and lists app/sim.js', res.ok && res.files.includes('app/sim.js') && /const SIM_VERSION='2\.622\.0 - Pinned too';/.test(r.read('app/sim.js')));
  fs.unlinkSync(path.join(r.dir, 'app', 'sim.js'));
  const res2 = bump({ root: r.dir, version: '2.623.0', subtitle: 'No sim here', now: new Date() });
  t('bump still works on a copy with no app/sim.js', res2.ok && !res2.files.includes('app/sim.js'));
  const real = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'sim.js'), 'utf8');
  t('the real app/sim.js has the one SIM_VERSION line bump moves', (real.match(/const SIM_VERSION='[^']*';/g) || []).length === 1);
}

tmps.forEach((d) => { try { fs.rmSync(d, { recursive: true, force: true }); } catch (e) { console.log('could not remove ' + d + ': ' + e.message); } });
console.log(fails ? `\n${fails} FAILED` : '\nall rebump tests passed');
process.exit(fails ? 1 : 0);
