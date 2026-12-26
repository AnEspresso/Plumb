#!/usr/bin/env node
/* #565 (audit F10): the built app code and styles ship without comments and spacing.
 * Pure Node plus bash, no packages. Run: node scripts/harness-tests/stripApp.test.js
 *
 * Why: about a quarter of the compressed app download (plumb.js 521 KB, plumb.css 66 KB) was comments and spacing, paid on a first
 * open and on every release. scripts/build-site.sh now strips them from the BUILT copy only, with scripts/stripApp.js. This fails when
 *  1. the built app/plumb.js or app/plumb.css is not smaller than the source, or still holds a comment, or the built code does not parse;
 *  2. the built code lost a name (every function, class and variable name in the source is still in the build) or its version line;
 *  3. the source files changed, or a source map (or a sourceMappingURL pointer) ended up in the site;
 *  4. the line map does not lead each built line back to the source text it came from;
 *  5. the stripper breaks code on a hard case: a line break that ends a statement, a regular expression, a division, a template,
 *     a string that looks like a comment, a space that keeps two signs apart. Each snippet must give the same answer stripped.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const vm = require('vm');
const cp = require('child_process');
const { cleanGitEnv } = require('../lib/cleanGitEnv.js');
const { strip, stripJs, readMap } = require('../stripApp.js');

const ROOT = path.resolve(__dirname, '..', '..');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };
const read = (...p) => fs.readFileSync(path.join(ROOT, ...p));

/* ---- 1 to 4: the real build ---- */
const before = { js: read('app', 'plumb.js'), css: read('app', 'plumb.css') };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'strip-app-'));
const out = path.join(tmp, '_site');
const b = cp.spawnSync('bash', [path.join(ROOT, 'scripts', 'build-site.sh'), out], { cwd: ROOT, encoding: 'utf8', env: cleanGitEnv() });
t('bash scripts/build-site.sh builds the site (its private-file guard passes)', b.status === 0, (b.stdout + b.stderr).slice(-400));

const builtJs = path.join(out, 'app', 'plumb.js');
const builtCss = path.join(out, 'app', 'plumb.css');
const ok = fs.existsSync(builtJs) && fs.existsSync(builtCss);
t('the built site has app/plumb.js and app/plumb.css', ok);
if (ok) {
  const js = fs.readFileSync(builtJs, 'utf8');
  const css = fs.readFileSync(builtCss, 'utf8');
  const srcJs = before.js.toString('utf8');
  const srcCss = before.css.toString('utf8');
  const zlib = require('zlib');
  const gz = (s) => zlib.gzipSync(s, { level: 9 }).length;
  t('built plumb.js is smaller than the source, by at least 15 percent', js.length < srcJs.length * 0.85, js.length + ' vs ' + srcJs.length);
  t('built plumb.js is smaller compressed, by at least 20 KB', gz(js) < gz(srcJs) - 20000, gz(js) + ' vs ' + gz(srcJs));
  t('built plumb.css is smaller than the source, by at least 5 percent', css.length < srcCss.length * 0.95, css.length + ' vs ' + srcCss.length);
  t('built plumb.css is smaller compressed, by at least 8 KB', gz(css) < gz(srcCss) - 8000, gz(css) + ' vs ' + gz(srcCss));
  t('built plumb.css holds no comment', !/\/\*/.test(css.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'/g, '')));
  /* the lines that stay indented are the text of multi-line templates (page markup), which is copied exactly as written */
  const jsLines = js.split('\n');
  t('built plumb.js has no blank line and under 2 percent of its lines are indented (template text only)', !/\n\n/.test(js) && jsLines.filter((l) => /^[ \t]/.test(l)).length < jsLines.length * 0.02, jsLines.filter((l) => /^[ \t]/.test(l)).length + ' of ' + jsLines.length);
  t('built plumb.js carries no sourceMappingURL pointer', !/sourceMappingURL/.test(js));

  let parses = true, why = '';
  try { new vm.Script(js, { filename: 'built-plumb.js' }); } catch (e) { parses = false; why = e.message; }
  t('built plumb.js parses (it is still one valid script)', parses, why);

  /* names: every declared name in the source is still in the build */
  const names = new Set();
  /* read the declarations from the source with its comments taken out, so a word in a comment is not counted */
  const noComments = stripJs(srcJs).code;
  for (const m of noComments.matchAll(/\b(?:function\*?|class|const|let|var)\s+([A-Za-z_$][\w$]*)/g)) names.add(m[1]);
  const missing = [...names].filter((nm) => !new RegExp('(?:^|[^\\w$])' + nm.replace(/\$/g, '\\$') + '(?![\\w$])').test(js));
  t('every function, class and variable name in the source is still in the build (' + names.size + ' names)', names.size > 500 && missing.length === 0, missing.slice(0, 8).join(' '));
  const ver = (s) => (/PLUMB_VERSION\s*=\s*(['"])([^'"]+)\1/.exec(s) || [])[2];
  t('built plumb.js keeps the same version as the source', !!ver(srcJs) && ver(js) === ver(srcJs), ver(js) + ' vs ' + ver(srcJs));
  /* the page and the worker still ask for the files by the same address */
  t('the built page and worker are untouched copies', Buffer.compare(fs.readFileSync(path.join(out, 'app', 'plumb.html')), read('app', 'plumb.html')) === 0 && Buffer.compare(fs.readFileSync(path.join(out, 'app', 'sw.js')), read('app', 'sw.js')) === 0);

  /* the line map: each built line leads back to the source text it started with */
  const mapFile = path.join(tmp, '_site.maps', 'app', 'plumb.js.map');
  t('the build keeps a source map for plumb.js beside the site, not in it', fs.existsSync(mapFile) && !fs.existsSync(path.join(out, 'app', 'plumb.js.map')), mapFile);
  const mapCssFile = path.join(tmp, '_site.maps', 'app', 'plumb.css.map');
  t('the build keeps a source map for plumb.css beside the site, not in it', fs.existsSync(mapCssFile) && !fs.existsSync(path.join(out, 'app', 'plumb.css.map')), mapCssFile);
  for (const [name, mf, built, src] of [['plumb.js', mapFile, js, srcJs], ['plumb.css', mapCssFile, css, srcCss]]) {
    if (!fs.existsSync(mf)) continue;
    const map = readMap(fs.readFileSync(mf, 'utf8'));
    const bl = built.split('\n'); bl.pop();
    const sl = src.split('\n');
    let bad = '';
    if (map.length !== bl.length) bad = 'map has ' + map.length + ' lines, build has ' + bl.length;
    for (let k = 0; !bad && k < bl.length; k++) {
      const [l, c] = map[k];
      const sq = (sl[l] || '').slice(c).replace(/\s+/g, '');
      if (!sq.startsWith(bl[k].slice(0, 6).replace(/\s+/g, ''))) bad = 'built line ' + (k + 1) + ' (' + bl[k].slice(0, 30) + ') is not at source line ' + (l + 1) + ' column ' + c;
    }
    t('the ' + name + ' map leads every built line back to its source line', !bad, bad);
    const j = JSON.parse(fs.readFileSync(mf, 'utf8'));
    t('the ' + name + ' map is a version 3 source map', j.version === 3 && Array.isArray(j.sources) && j.sources.length === 1 && typeof j.mappings === 'string');
  }

  /* nothing in the site is a map */
  const maps = cp.spawnSync('find', [out, '-name', '*.map'], { encoding: 'utf8' }).stdout.trim();
  t('no source map is anywhere in the site', maps === '', maps);
}
t('the source app/plumb.js is unchanged by the build', Buffer.compare(before.js, read('app', 'plumb.js')) === 0);
t('the source app/plumb.css is unchanged by the build', Buffer.compare(before.css, read('app', 'plumb.css')) === 0);
const dirty = cp.spawnSync('git', ['status', '--porcelain', '--', 'app/plumb.js', 'app/plumb.css'], { cwd: ROOT, encoding: 'utf8', env: cleanGitEnv() });
t('git shows no change to app/plumb.js or app/plumb.css from building', dirty.status === 0 && dirty.stdout.trim() === '', dirty.stdout);
fs.rmSync(tmp, { recursive: true, force: true });

/* ---- 5: hard cases, each must give the same answer stripped as written ---- */
const run = (code) => { const ctx = {}; vm.createContext(ctx); try { return JSON.stringify(vm.runInContext(code, ctx)); } catch (e) { return 'ERR ' + e.message; } };
const same = (label, code) => {
  let s = '';
  try { s = strip('js', code).code; } catch (e) { return t(label, false, e.message); }
  t(label, run(s) === run(code) && !String(run(code)).startsWith('ERR') && run(code) !== undefined, JSON.stringify(s) + ' => ' + run(s) + ' but the source gives ' + run(code));
};
same('a line break still ends a statement (no semicolon)', 'var a = 1\nvar b = 2\n;[a, b]');
same('a line break after return still returns nothing', '[(function () {\n  return\n  5\n})(), 1]');
same('a line break before ++ keeps it on the next statement', 'var a = 1, b = 1\na\n++b\n;[a, b]');
same('a comment between two signs keeps them apart (a + +b, a - -b)', 'var a = 1, b = 2; [a + /* c */ +b, a - // c\n -b]');
same('a block comment with a line break counts as a line break', 'var a = 1 /* x\n y */ var b = 2; [a, b]');
same('a regular expression after return, = and ( is a regular expression', 'function f(s) { return /a\\/\\/b[/]c/.test(s) }\nvar r = /\\d+/g; [f("a//b/c"), "x12y3".match(r), (/ab/).source]');
same('a division is a division after a name, a number, ) and ]', 'var a = 8, b = [4], c = 2; [a / c / 2, b[0] / c, (a) / c, 3 / c, a++ / 2]');
same('a regular expression with a comment look inside', 'var r = /\\/\\*|\\/\\//; [r.test("/*"), r.test("//"), r.test("x")]');
same('a string that looks like a comment stays', 'var s = "a // b /* c */ d", t = \'http://x/*y*/\'; [s, t]');
same('a string continued with a backslash keeps its spaces', 'var s = "ab\\\n    cd"; s');
same('a template keeps its text, its spaces and its line breaks', 'var n = 3; `a  ${n}\n   b // not a comment ${ n + 1 } /* nor this */`');
same('a template inside a template expression', 'var o = { k: "v" }; `x ${ `y ${ o.k } // z` } w`');
same('a template expression holding braces, strings and a comment', 'var f = (x) => ({ a: x }); `${ f(1).a /* c */ + "}" }${ [1,2].map(function (x) { return `<${x}>`; }).join("") }`');
same('a keyword used as a property name is not a regex starter', 'var o = { return: 6, typeof: 2 }; [o.return / 2, o.typeof / 2]');
same('return and typeof then a regular expression', 'function g(x) { return typeof /x/ + (x ? /y/.source : "") }; g(1)');
same('a space after a word stays (return x, typeof x, a in b, new X)', 'function h(x) { return x }\nvar o = { a: 1 }; [h(1), typeof o, "a" in o, new Date(0) instanceof Date]');
same('an arrow function and the spread keep working', 'var f = (...a) => a.length, g = x => x * 2; [f(1, 2, 3), g(4), [...[1, 2], 3]]');
same('a number then a dot then a method', 'var a = 1.5, b = .5, c = 1e+3, d = 0x1F; [a.toFixed(1), b, c, d, 1..toString(), 2 .toString()]');
same('a label, a ternary and an object literal', 'var x = 1; var r = x ? { a: 1 } : { b: 2 }; lbl: for (var i = 0; i < 3; i++) { if (i == 1) break lbl } [r.a, i]');
same('a leading plus and a leading minus on the next line stay separate statements joined as before', 'var a = 1\nvar b = a\n+ 2\n;b');
same('a regular expression flag letter then a division later', 'var s = "abc"; var n = s.replace(/b/g, "x").length / 3; n');
same('a class with a getter, a static and a private name', 'class A { #p = 4; static s = 2; get v() { return this.#p } } [new A().v, A.s]');
{
  const r = strip('css', '/* a */\n.a {  color : red ; /* b */\n\n  background: url( data:image/png;base64,AA/BB== ) ;\n  content: "/* keep */ x"  }\n.a  .b ,\n.c > .d { margin : 0 auto }\n@media (min-width: 10px) and (max-width: 20px) { .e { width: calc(1px + 2px) } }\n');
  t('css: comments and spacing go, a descendant space and a calc sign stay', r.code === '.a{color : red;\nbackground: url( data:image/png;base64,AA/BB== );\ncontent: "/* keep */ x"}\n.a .b,\n.c > .d{margin : 0 auto}\n@media (min-width: 10px) and (max-width: 20px){.e{width: calc(1px + 2px)}}\n', JSON.stringify(r.code));
}
{
  let threw = false;
  try { strip('js', 'var a = "never closed'); } catch (e) { threw = true; }
  t('a script the stripper can not read stops the build instead of shipping a guess', threw);
}

if (fails) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }
console.log('\nall strip-app checks passed');
