#!/usr/bin/env node
/* Tests for scripts/suppressions.js (the ratchet on new empty catch blocks and new suppressions).
 * Pure Node. The end-to-end cases use a throwaway git repo under the OS temp folder.
 * Run: node scripts/harness-tests/suppressions.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { scan, check, countTomlAllowlist, SELF } = require('../suppressions.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

/* Pattern strings are built from pieces so this test never contains one whole (it is excluded from the scan anyway). */
const TSI = '// @ts-' + 'ignore';
const ESL = '/* eslint-' + 'disable no-empty */';

/* ---- scan: what counts ---- */
const count = (files) => scan(files).counts;
const zero = count({ 'a.js': 'function f(){ try { x(); } catch (e) { log(e); } }' });
t('a catch that does something is not counted', zero.emptyCatch === 0 && zero.emptyPromiseCatch === 0, JSON.stringify(zero));

t('catch(e){} counts one', count({ 'a.js': 'try{x()}catch(e){}' }).emptyCatch === 1);
t('catch (e) { } with spaces counts one', count({ 'a.js': 'try{x()}catch (e) { }' }).emptyCatch === 1);
t('catch with no binding counts one', count({ 'a.js': 'try{x()}catch{}' }).emptyCatch === 1);
t('a multi-line empty catch counts one', count({ 'a.js': 'try{x()}catch(e){\n\n   \n}' }).emptyCatch === 1);
t('a catch holding only a comment counts as empty', count({ 'a.js': 'try{x()}catch(e){ /* ignore */ }' }).emptyCatch === 1 && count({ 'a.js': 'try{x()}catch(e){ // ignore\n}' }).emptyCatch === 1);
t('two empty catches count two', count({ 'a.js': 'try{a()}catch(e){}try{b()}catch(_){}' }).emptyCatch === 2);
t('a catch with a body on one line is not empty', count({ 'a.js': 'try{a()}catch(e){ return 1 }' }).emptyCatch === 0);
t('a promise .catch(function(){}) counts as an empty promise catch, not a catch block', (() => { const c = count({ 'a.js': 'p.catch(function(){})' }); return c.emptyPromiseCatch === 1 && c.emptyCatch === 0; })());
t('arrow forms of the empty promise catch count', count({ 'a.js': 'p.catch(()=>{}); q.catch(e => { }); r.catch((e)=>{\n})' }).emptyPromiseCatch === 3);
t('a promise .catch that logs is not counted', count({ 'a.js': 'p.catch(function(e){ console.log(e) })' }).emptyPromiseCatch === 0);
t('empty catches are counted in .html and .mjs too', count({ 'a.html': '<script>try{x()}catch(e){}</script>', 'b.mjs': 'try{x()}catch(e){}' }).emptyCatch === 2);
t('empty catches in .md and .json are ignored', count({ 'a.md': 'try{x()}catch(e){}', 'b.json': '{"a":"catch(e){}"}' }).emptyCatch === 0);
t('the archived old site is not counted as empty catches', count({ 'app/restore-2.319.0-full-site/index.html': 'try{x()}catch(e){}' }).emptyCatch === 0);
t('app/index.html (a byte copy of plumb.html) is not counted twice', count({ 'app/plumb.html': 'try{x()}catch(e){}', 'app/index.html': 'try{x()}catch(e){}' }).emptyCatch === 1);

/* suppression kinds, each one separately */
const KINDS = {
  eslintDisable: '/* eslint-' + 'disable */', tsIgnore: '// @ts-' + 'ignore', tsExpectError: '// @ts-' + 'expect-error', tsNocheck: '// @ts-' + 'nocheck',
  istanbulIgnore: '/* istanbul ' + 'ignore next */', c8Ignore: '/* c8 ' + 'ignore next */', prettierIgnore: '// prettier-' + 'ignore', nosemgrep: '// no' + 'semgrep: rule',
  noqa: 'x = 1  # no' + 'qa', nosonar: '// NO' + 'SONAR', strykerDisable: '// stryker ' + 'disable next-line', gitleaksAllow: '// gitleaks:' + 'allow',
};
for (const k of Object.keys(KINDS)) {
  const c = count({ 'a.js': 'foo();\n' + KINDS[k] + '\nbar();' });
  t('a ' + k + ' comment is counted once under ' + k, c[k] === 1 && Object.keys(c).filter((x) => /^(eslint|ts|istanbul|c8|prettier|nosemgrep|noqa|nosonar|stryker|gitleaksAllow)/.test(x) && x !== k).every((x) => c[x] === 0), JSON.stringify(c));
}
t('the word noqa inside a longer word is not a suppression', count({ 'a.md': 'the enoqual thing' }).noqa === 0);
t('suppressions are counted in any tracked text file, even a .md or .yml', count({ 'a.md': KINDS.tsIgnore, 'b.yml': '# ' + KINDS.eslintDisable }).tsIgnore === 1);
t('a binary file is skipped, never crashes', count({ 'a.png': '\u0000\u0001' + KINDS.tsIgnore }).tsIgnore === 0);
t('the ratchet itself, its baseline and its test are excluded from the scan', (() => { const f = {}; for (const s of SELF) f[s] = KINDS.tsIgnore + '\ntry{x()}catch(e){}'; const c = count(f); return SELF.length === 3 && c.tsIgnore === 0 && c.emptyCatch === 0; })());

/* gitleaks entries */
t('.gitleaksignore: one count per entry, comments and blank lines skipped', count({ '.gitleaksignore': '# why\nabc:file.js:rule:1\n\n   \n# more\ndef:file2.js:rule:2\n' }).gitleaksIgnoreEntries === 2);
const TOML = `title = "x"\n[[rules]]\nid = "r"\nregex = '''a'''\n[rules.allowlist]\nregexes = ['''^x$|y''']  # a comment 'with' quotes\n\n[allowlist]\nregexes = [\n  '''AIza[0-9]{3}''',   # one\n  "plain",\n]\npaths = ['''^app/restore-''']\n`;
t('.gitleaks.toml: counts every regex and path in any allowlist table', countTomlAllowlist(TOML) === 4, String(countTomlAllowlist(TOML)));
t('.gitleaks.toml: a rule regex outside an allowlist is not an allowlist entry', countTomlAllowlist('[[rules]]\nregex = \'\'\'a|b\'\'\'\npaths = [\'\'\'x\'\'\']\n') === 0);
t('.gitleaks.toml count flows into scan', count({ '.gitleaks.toml': TOML }).gitleaksTomlAllowlist === 4);

/* ---- check: the ratchet ---- */
const BASE = { emptyCatch: 10, emptyPromiseCatch: 2, tsIgnore: 0, eslintDisable: 0 };
let r = check({ counts: { emptyCatch: 10, emptyPromiseCatch: 2, tsIgnore: 0, eslintDisable: 0 }, baseline: BASE });
t('unchanged tree passes with nothing to say', r.ok && r.lowered.length === 0 && r.reasons.length === 0, JSON.stringify(r));

r = check({ counts: Object.assign({}, BASE, { tsIgnore: 1 }), baseline: BASE });
t('a new ts-ignore fails and names the kind', !r.ok && r.reasons.some((x) => /tsIgnore/.test(x)), JSON.stringify(r));

r = check({ counts: Object.assign({}, BASE, { eslintDisable: 1 }), baseline: BASE });
t('a new eslint-disable fails', !r.ok && r.reasons.some((x) => /eslintDisable/.test(x)), JSON.stringify(r));

r = check({ counts: Object.assign({}, BASE, { emptyCatch: 11 }), baseline: BASE });
t('a new empty catch fails and says 11 against a baseline of 10', !r.ok && r.reasons.some((x) => /emptyCatch/.test(x) && /11/.test(x) && /10/.test(x)), JSON.stringify(r));

r = check({ counts: Object.assign({}, BASE, { emptyPromiseCatch: 3 }), baseline: BASE });
t('a new empty promise catch fails', !r.ok && r.reasons.some((x) => /emptyPromiseCatch/.test(x)), JSON.stringify(r));

r = check({ counts: Object.assign({}, BASE, { emptyCatch: 9 }), baseline: BASE });
t('removing one passes and says to lower the baseline', r.ok && r.lowered.length === 1 && r.lowered[0].key === 'emptyCatch' && r.lowered[0].to === 9, JSON.stringify(r));

r = check({ counts: Object.assign({}, BASE, { emptyCatch: 9, tsIgnore: 1 }), baseline: BASE });
t('removing one empty catch does not pay for adding a suppression', !r.ok, JSON.stringify(r));

r = check({ counts: Object.assign({}, BASE, { newKind: 1 }), baseline: BASE });
t('a kind missing from the baseline counts as zero, so it fails', !r.ok && r.reasons.some((x) => /newKind/.test(x)), JSON.stringify(r));

/* the baseline itself may not go up (compared with the base branch's copy) */
r = check({ counts: Object.assign({}, BASE, { emptyCatch: 12 }), baseline: Object.assign({}, BASE, { emptyCatch: 12 }), baseBaseline: BASE });
t('raising the baseline file above the base branch fails even though the counts match it', !r.ok && r.reasons.some((x) => /baseline/i.test(x) && /emptyCatch/.test(x)), JSON.stringify(r));

r = check({ counts: Object.assign({}, BASE, { emptyCatch: 8 }), baseline: Object.assign({}, BASE, { emptyCatch: 8 }), baseBaseline: BASE });
t('lowering the baseline file together with the count passes with nothing left to do', r.ok && r.lowered.length === 0, JSON.stringify(r));

r = check({ counts: BASE, baseline: BASE, baseBaseline: null });
t('no baseline on the base branch (first PR) skips the raise check', r.ok, JSON.stringify(r));

/* ---- end to end: a throwaway git repo, the real script ---- */
const SCRIPT = path.join(__dirname, '..', 'suppressions.js');
const sh = (cwd, args) => { const x = cp.spawnSync('git', args, { cwd, encoding: 'utf8' }); if (x.status !== 0) throw new Error('git ' + args.join(' ') + ': ' + x.stderr); return x.stdout; };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'supp-'));
const write = (p, s) => { fs.mkdirSync(path.dirname(path.join(tmp, p)), { recursive: true }); fs.writeFileSync(path.join(tmp, p), s); };
const run = (...args) => cp.spawnSync('node', [SCRIPT, '--root', tmp, ...args], { encoding: 'utf8' });
try {
  sh(tmp, ['init', '-q', '-b', 'main']); sh(tmp, ['config', 'user.email', 't@example.com']); sh(tmp, ['config', 'user.name', 't']);
  write('app/plumb.html', '<script>\nfunction a(){ try{ x() }catch(e){} }\nfunction b(){ try{ y() }catch(e){ log(e) } }\n</script>\n');
  write('notes.md', 'plain words\n');
  sh(tmp, ['add', '-A']);
  let out = run('--update'); // creates the baseline (it reads tracked files, like CI)
  t('--update writes a baseline on first run', out.status === 0 && fs.existsSync(path.join(tmp, 'scripts/suppressions.baseline.json')), out.stdout + out.stderr);
  const baseline = JSON.parse(fs.readFileSync(path.join(tmp, 'scripts/suppressions.baseline.json'), 'utf8'));
  t('the baseline has the counts of that tree', baseline.counts && baseline.counts.emptyCatch === 1 && baseline.counts.tsIgnore === 0, JSON.stringify(baseline));
  sh(tmp, ['add', '-A']); sh(tmp, ['commit', '-qm', 'base']);
  const baseSha = sh(tmp, ['rev-parse', 'HEAD']).trim();

  out = run();
  t('unchanged tree passes (exit 0)', out.status === 0, out.stdout + out.stderr);

  write('app/plumb.html', fs.readFileSync(path.join(tmp, 'app/plumb.html'), 'utf8').replace('</script>', TSI + '\n</script>'));
  out = run();
  t('a planted ts-ignore fails (exit 1) and names tsIgnore', out.status === 1 && /tsIgnore/.test(out.stdout + out.stderr), out.stdout + out.stderr);
  sh(tmp, ['checkout', '--', 'app/plumb.html']);

  write('app/plumb.html', fs.readFileSync(path.join(tmp, 'app/plumb.html'), 'utf8').replace('</script>', 'function c(){ try{ z() }catch(e){} }\n</script>'));
  out = run();
  t('a planted empty catch fails (exit 1) and names emptyCatch', out.status === 1 && /emptyCatch/.test(out.stdout + out.stderr), out.stdout + out.stderr);
  out = run('--base', baseSha);
  t('with --base, the failure names the file that gained one', out.status === 1 && /app\/plumb\.html/.test(out.stdout + out.stderr), out.stdout + out.stderr);
  // planting a new empty catch in a brand new file is caught too
  sh(tmp, ['checkout', '--', 'app/plumb.html']);
  write('scripts/new.mjs', 'try{ go() }catch{}\n');
  sh(tmp, ['add', '-A']);
  out = run();
  t('an empty catch in a new tracked file fails', out.status === 1 && /emptyCatch/.test(out.stdout + out.stderr), out.stdout + out.stderr);
  sh(tmp, ['rm', '-qf', 'scripts/new.mjs']);

  write('app/plumb.html', fs.readFileSync(path.join(tmp, 'app/plumb.html'), 'utf8').replace('catch(e){} }', 'catch(e){ log(e) } }'));
  out = run();
  t('removing the empty catch passes (exit 0) and says to lower the baseline', out.status === 0 && /lower/i.test(out.stdout + out.stderr) && /--update/.test(out.stdout + out.stderr), out.stdout + out.stderr);
  out = run('--update');
  const lowered = JSON.parse(fs.readFileSync(path.join(tmp, 'scripts/suppressions.baseline.json'), 'utf8'));
  t('--update lowers the baseline to match', out.status === 0 && lowered.counts.emptyCatch === 0, JSON.stringify(lowered));
  sh(tmp, ['add', '-A']); sh(tmp, ['commit', '-qm', 'lowered']);
  out = run('--base', baseSha);
  t('lowered baseline against the base branch passes', out.status === 0, out.stdout + out.stderr);

  // --update must never raise a baseline
  write('app/plumb.html', fs.readFileSync(path.join(tmp, 'app/plumb.html'), 'utf8').replace('</script>', 'function d(){ try{ q() }catch(e){} }\n</script>'));
  out = run('--update');
  const kept = JSON.parse(fs.readFileSync(path.join(tmp, 'scripts/suppressions.baseline.json'), 'utf8'));
  t('--update refuses to raise a count (exit 1, baseline file untouched)', out.status === 1 && kept.counts.emptyCatch === 0, out.stdout + out.stderr);
  // raising the baseline by hand is caught against the base branch
  kept.counts.emptyCatch = 1; write('scripts/suppressions.baseline.json', JSON.stringify(kept, null, 2) + '\n');
  const lowSha = sh(tmp, ['rev-parse', 'HEAD']).trim();
  out = run('--base', lowSha);
  t('hand-raising the baseline file is caught against the base branch (exit 1)', out.status === 1 && /baseline/i.test(out.stdout + out.stderr), out.stdout + out.stderr);

  out = cp.spawnSync('node', [SCRIPT, '--root', tmp, '--base', 'no-such-ref-xyz'], { encoding: 'utf8' });
  t('a base ref that does not exist is exit 2 (cannot run), never a silent pass', out.status === 2, out.stdout + out.stderr);
  fs.unlinkSync(path.join(tmp, 'scripts/suppressions.baseline.json'));
  out = run();
  t('a missing baseline file is exit 2 with the fix, never a silent pass', out.status === 2 && /--update/.test(out.stdout + out.stderr), out.stdout + out.stderr);
} finally { fs.rmSync(tmp, { recursive: true, force: true }); }

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
