#!/usr/bin/env node
/* Tests for scripts/codeMap.js, the map a run uses to find its place in app/plumb.js and app/sim.js (npm run map -- <word>).
 * Pure Node, no packages. Run: node scripts/harness-tests/codeMap.test.js
 *
 * A wrong line range is worse than none, because a run would edit from it. So this proves, on made-up code and then on the real
 * files as they are today:
 *  1. odd code is read right: nested functions, arrows, methods, one name used twice, names inside strings, comments and patterns;
 *  2. every range is one whole piece of code: Node itself can compile it, cut out on its own, and it starts with the name it carries;
 *  3. the answer follows the file: lines added at the top move every range, with nothing to refresh, and nothing is written;
 *  4. code it cannot follow gives an error and no ranges, never a guess;
 *  5. an answer stays short, because whatever it prints is paid for by the run that asked.
 * The names used on the real files are taken from the files, so renaming a function never breaks this test.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const { spawnSync } = require('child_process');
const M = require('../codeMap.js');

const ROOT = path.join(__dirname, '..', '..');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

/* ---- 1. odd code ---- */
const ODD = [
  /* 1 */ '/* function inComment(){} */',
  /* 2 */ "const words = 'function inString(){}', more = `function inTemplate(){ ${ [1].map(function deep(n){ return `}${n}`; }) } }`;",
  /* 3 */ 'function outer(a, b){',
  /* 4 */ '  // function inLineComment(){',
  /* 5 */ '  function inner(){ return /[/}{]function inPattern(){/.test(a) ? "}" : \'{\'; }',
  /* 6 */ '  const arrow = (x) => {',
  /* 7 */ '    return x / 2 / b;',
  /* 8 */ '  };',
  /* 9 */ '  return inner() + arrow(1);',
  /* 10 */ '}',
  /* 11 */ 'let bare, short = n => n + 1',
  /* 12 */ 'const Store = {',
  /* 13 */ '  save(rec){ if (rec) { return 1; } },',
  /* 14 */ '  async load(){',
  /* 15 */ '  },',
  /* 16 */ '  drop: function(id){ return id; },',
  /* 17 */ '  each: (f) =>',
  /* 18 */ '    f(1),',
  /* 19 */ '};',
  /* 20 */ 'window.app.start = async () => {',
  /* 21 */ '};',
  /* 22 */ 'function save(){',
  /* 23 */ '}',
  /* 24 */ "if (bare) /}/.test('x');",
  /* 25 */ '/* Homeowner sign-off rules live here. */',
  /* 26 */ 'function okGo(){',
  /* 27 */ '}',
  /* 28 */ 'async function clientSignoff(id){',
  /* 29 */ '}',
  '',
].join('\n');
const odd = M.entries(ODD);
const at = (full) => odd.list.filter((x) => x.full === full).map((x) => x.line + '-' + x.end).join(' ');
t('a function with braces in strings and patterns ends where it ends', at('outer') === '3-10', at('outer'));
t('a nested function and a nested arrow are found inside it', at('inner') === '5-5' && at('arrow') === '6-8', at('inner') + ' | ' + at('arrow'));
t('names in comments, strings, templates and patterns are not functions', !odd.list.some((x) => /^in(Comment|String|Template|LineComment|Pattern)$/.test(x.name)), odd.list.map((x) => x.name).join(' '));
t('real code inside a template is read', at('deep') === '2-2');
t('let a, b = arrow, with no semicolon, ends at its own line', at('short') === '11-11', at('short'));
t('methods carry the name of their object, in every way of writing one', at('Store.save') === '13-13' && at('Store.load') === '14-15' && at('Store.drop') === '16-16' && at('Store.each') === '17-18', odd.list.map((x) => x.full).join(' '));
t('window.a.b = arrow is found', at('window.app.start') === '20-21', at('window.app.start'));
const dup = M.answer('f.js', odd, 'save');
t('a name used twice gives both places', dup.includes('13 Store.save(rec)') && dup.includes('22-23 save()'), dup);
t('sign off finds clientSignoff, and okGo by the comment above it', ['sign off', 'sign-off', 'Sign offs'].every((q) => { const a = M.answer('f.js', odd, q); return a.includes('28-29 clientSignoff(id)') && a.includes('26-27 okGo'); }), M.answer('f.js', odd, 'sign off'));
const APART = M.entries('function bookingClash(){\n  return "double";\n}\nfunction other(){\n  return "double";\n}\n');
const apart = M.answer('f.js', APART, 'double booking');
t('two words that never stand side by side find the function that holds both, not one that holds one', apart.includes('1-3 bookingClash') && !apart.includes('other'), apart);
const SIM = M.entries("(async()=>{\nS('selections');\nt('a',1);\nS('it\\'s money');\nt('selection b',1);\nS('selections');\nt('c',1);\n})();\n");
const secs = SIM.list.filter((x) => x.kind === 'section').map((x) => x.name + ' ' + x.line + '-' + x.end).join(', ');
t('each check section runs to the line before the next, a repeated one is kept', secs === "selections 2-3, it's money 4-5, selections 6-8", secs);
const simA = M.answer('s.js', SIM, 'selection');
t('a feature word lists the sections named after it, then the ones that mention it', /2-3 selections[\s\S]*6-8 selections[\s\S]*4-5 it's money/.test(simA), simA);

/* ---- 4. code it cannot follow ---- */
const threw = (src) => { try { M.entries(src); return ''; } catch (e) { return e.message; } };
t('a bracket that never closes stops it, with the line', /never closed at line 2/.test(threw('var a=1;\nfunction x(){\n')), threw('var a=1;\nfunction x(){\n'));
t('a bracket that closes nothing, an open string and an open comment stop it', [';}', "a='x\n'", '/* x', 'a=`x'].every((s) => threw(s) !== ''));

/* ---- the real files ---- */
const real = {};
for (const f of M.FILES) {
  const src = fs.readFileSync(path.join(ROOT, f), 'utf8');
  try { real[f] = M.entries(src); } catch (e) { t(f + ' can be read', false, e.message + '. If the code is right, scripts/codeMap.js needs to learn it.'); continue; }
  const list = real[f].list.filter((x) => x.kind !== 'section');
  t(f + ' can be read (' + list.length + ' named pieces)', list.length > 100);
  const lines = src.split('\n');
  const wrong = list.filter((x) => !lines.slice(x.line - 1, x.end).join('\n').includes(src.slice(x.s, x.e)) || !new RegExp('(^|[^\\w$])' + x.name.replace(/\$/g, '\\$') + '(?![\\w$])').test(src.slice(x.s, x.e).slice(0, x.full.length + 40)));
  t(f + ': every range holds its piece, and the piece starts with its name', wrong.length === 0, wrong.slice(0, 3).map((x) => x.full + ' ' + x.line).join(', '));
  /* cut out on its own, each piece must be one whole thing and nothing more: Node compiles it (it is never run) where only a
   * single method, a single declaration or a single expression is allowed, so a range that runs on into the next piece fails too */
  const whole = (code) => { try { new vm.Script(code); return true; } catch (e) { return false; } };
  const broken = list.filter((x) => {
    const code = src.slice(x.s, x.e);
    if (x.kind === 'method') return !whole('({' + code + '})');
    return !whole(/^(const|let|var)\s/.test(code) ? 'async()=>{for(' + code + ';;);}' : 'async()=>(' + code + '\n)');
  });
  t(f + ': every piece compiles on its own, so its range starts and ends right', broken.length === 0, broken.slice(0, 3).map((x) => x.full + ' ' + x.line + '-' + x.end).join(', '));
  const every = (arr, n) => arr.filter((x, k) => k % n === 0);
  const top = list.filter((x) => x.kind === 'function' && !x.up && /[A-Z_]/.test(x.name.slice(1)));
  const names = every(top, Math.ceil(top.length / 25));
  const lost = names.filter((x) => !M.answer(f, real[f], x.name).includes(' ' + (x.line === x.end ? x.line : x.line + '-' + x.end) + ' ' + x.full) && list.filter((y) => y.name === x.name).length < 10);
  t(`${f}: a look-up by name gives that function's range (${names.length} tried)`, names.length > 0 && lost.length === 0, lost.map((x) => x.name).join(', '));
}
const sim = real['app/sim.js'], app = real['app/plumb.js'];
if (sim && app) {
  const sections = sim.list.filter((x) => x.kind === 'section');
  const calls = sim.src.split('\n').filter((l) => /^S\((['"`]).*\1\);/.test(l)).length;
  t(`every S('...') line that starts a line in app/sim.js is a section (${calls})`, calls > 0 && sections.length >= calls && sections.every((x) => /S\(/.test(sim.src.split('\n')[x.line - 1])));
  /* 5. short: the words people use most, and the most used name */
  const LONGEST = 3200;
  const sizes = ['invoice', 'selection', 'photo', 'house', 'crew', 'sync', 'sign off', 'save', 'Sync'].map((q) => [q, M.answer(M.FILES[0], app, q).length + M.answer(M.FILES[1], sim, q).length]);
  t(`an answer is never over ${LONGEST} characters (longest ${Math.max(...sizes.map((x) => x[1]))})`, sizes.every((x) => x[1] <= LONGEST), JSON.stringify(sizes));
}

/* ---- 3. it follows the file ---- */
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'codemap-'));
fs.mkdirSync(path.join(tmp, 'app'));
const put = (f, s) => fs.writeFileSync(path.join(tmp, f), s);
put('app/plumb.js', ODD); put('app/sim.js', "S('sign off');\n");
const before = M.main(['sign', 'off'], tmp);
put('app/plumb.js', '\n'.repeat(10) + ODD);
const after = M.main(['sign', 'off'], tmp);
t('ten lines added at the top move the answer by ten, with nothing to refresh', before.text.includes('28-29 clientSignoff') && after.text.includes('38-39 clientSignoff') && !after.text.includes('28-29'), after.text);
put('app/plumb.js', ODD.replace('clientSignoff', 'clientApprove'));
t('a renamed function is gone from the next answer', !M.main(['clientSignoff'], tmp).text.includes('clientSignoff'));
t('it leaves no file behind', fs.readdirSync(tmp).join() === 'app' && fs.readdirSync(path.join(tmp, 'app')).sort().join() === 'plumb.js,sim.js');
put('app/plumb.js', ODD + 'function cut(){');
const bad = M.main(['sign', 'off'], tmp);
t('a file it cannot follow gives an error and no ranges', bad.code === 1 && /could not read app\/plumb\.js/.test(bad.text) && !/\d+-\d+/.test(bad.text), bad.text);
fs.rmSync(tmp, { recursive: true, force: true });
t('no word, one letter and an unknown option print how to use it', [[], ['a'], ['--x', 'word'], ['  ']].every((a) => { const r = M.main(a, tmp); return r.code === 2 && /^Usage/.test(r.text); }));

/* ---- the command a run types ---- */
const cli = spawnSync('node', [path.join(ROOT, 'scripts', 'codeMap.js'), 'zzqqzz'], { encoding: 'utf8' });
t('a word that is nowhere says so and is not an error', cli.status === 0 && (cli.stdout.match(/nothing found/g) || []).length === 2, cli.stdout + cli.stderr);
t('HANDOFF.md, which every run reads, names the command', fs.readFileSync(path.join(ROOT, 'HANDOFF.md'), 'utf8').includes('`npm run map -- '));

console.log(fails ? `\n${fails} FAILED` : '\ncodeMap: PASS');
process.exit(fails ? 1 : 0);
