/* dupdefs.js (2.580.0): one name, one top-level definition.
 *
 * The app's scripts (the blocks of app/plumb.js, put back into the page) share one global scope. In a classic script a second top-level `function x(){}` silently
 * replaces the first (the LAST one wins), so the earlier copy is dead code that still reads as if it ran. 2.579.0 had
 * updateHeader, refreshWx and wxPaint twice each; the earlier updateHeader lacked the house-switcher repaint.
 * This check FAILS when, across all inline scripts of the page:
 *   - a top-level name is declared twice by function / async function / class / const / let / var, in any mix
 *     (function + var included: the var's value replaces the function);
 * and WARNS on a top-level function that no code, string or markup in the page names anywhere else (dead code). The 27
 * there on 2.579.0 are listed for Peter (KNOWN_UNREFERENCED, RESULTS-2.580.0-DEDUPE-AND-CLEAR.md; 17 were deleted since, 10 are left)
 * and only warn; a NEW one FAILS (a ratchet: delete it, call it, or add it here with a reason). --warn-unused never fails on them.
 * The same ratchet runs on the styles: a class or id in plumb.css that the page markup, a string or a template of its code never
 * names FAILS, unless it is on ALLOWED_STYLES (read by a check, built in code from a prefix, or a step of the spacing scale). An
 * allowed name that plumb.css no longer has FAILS too, so the list can only get shorter.
 * Two independent readers must agree, so a gap in one cannot hide a duplicate:
 *   1. a small tokenizer (strings, templates, regex, comments) that lists every top-level declaration;
 *   2. V8 itself: the scripts compiled as ONE strict block ("use strict"; { ... }), where a repeated function, class,
 *      const or let, or a var sharing a lexical name, is a SyntaxError ("already been declared"). V8 does not flag
 *      var + var; the tokenizer does.
 * No dependencies (runs in CI's ritual job through sim.js, and on its own):
 *   node dupdefs.js [file ...]          default: plumb.html next to this file, with its code (plumb.js) back inside it
 * Exit 1 on a duplicate (or when the two readers disagree). */
'use strict';
const path = require('path');
const vm = require('vm');
const { pageSource } = require('./appfile.js');

/* inline classic scripts: no src, no non-JS type */
function inlineScripts(html) {
  const out = [];
  const re = /<script(\s[^>]*)?>([\s\S]*?)<\/script>/gi;
  let m;
  while ((m = re.exec(html))) {
    const attrs = m[1] || '';
    if (/\bsrc\s*=/.test(attrs)) continue;
    const ty = /\btype\s*=\s*["']?([^"'\s>]+)/i.exec(attrs);
    if (ty && !/^(text|application)\/(javascript|ecmascript)$/i.test(ty[1])) continue;
    const start = m.index + m[0].indexOf('>') + 1;
    out.push({ code: m[2], start, line: html.slice(0, start).split('\n').length });
  }
  return out;
}

const KW_BEFORE_REGEX = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const KW = new Set(['break', 'case', 'catch', 'class', 'const', 'continue', 'debugger', 'default', 'delete', 'do', 'else', 'export', 'extends', 'finally', 'for', 'function', 'if', 'import', 'in', 'instanceof', 'new', 'return', 'super', 'switch', 'this', 'throw', 'try', 'typeof', 'var', 'void', 'while', 'with', 'yield', 'let', 'static', 'await', 'async', 'of', 'null', 'true', 'false']);

/* tokens: {t:'id'|'str'|'num'|'p'|'re'|'tpl', v, pos, depth, nl (newline before)} ; depth = nesting of ( [ { outside the token */
function tokenize(src) {
  const toks = [];
  const stack = [];   // '(' '[' '{' or 'T' (a ${ inside a template)
  let i = 0, nl = false;
  const n = src.length;
  const last = () => toks[toks.length - 1];
  const regexOk = () => {
    const t = last();
    if (!t) return true;
    if (t.t === 'num' || t.t === 'str' || t.t === 're' || t.t === 'tpl') return false;
    if (t.t === 'id') return KW_BEFORE_REGEX.has(t.v);
    if (t.t === 'p') return !(t.v === ')' || t.v === ']' || t.v === '}');
    return true;
  };
  const push = (t, v, pos) => { toks.push({ t, v, pos, depth: stack.length, nl }); nl = false; };
  const tplBody = () => {   // i is just after ` or after the } closing a ${; reads to ` or ${
    let s = '';
    while (i < n) {
      const c = src[i];
      if (c === '\\') { s += src.slice(i, i + 2); i += 2; continue; }
      if (c === '`') { i++; return { s, end: true }; }
      if (c === '$' && src[i + 1] === '{') { i += 2; return { s, end: false }; }
      s += c; i++;
    }
    throw new Error('unterminated template');
  };
  while (i < n) {
    const c = src[i];
    if (c === '\n' || c === '\r' || c === '\u2028' || c === '\u2029') { nl = true; i++; continue; }
    if (c === ' ' || c === '\t' || c === '\f' || c === '\v' || c === '\u00a0' || c === '\ufeff') { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { while (i < n && src[i] !== '\n') i++; continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); if (e < 0) throw new Error('unterminated comment'); if (/\n/.test(src.slice(i, e))) nl = true; i = e + 2; continue; }
    if (c === '<' && src.startsWith('<!--', i)) { while (i < n && src[i] !== '\n') i++; continue; }   // HTML-like comment (Annex B)
    if (c === '"' || c === "'") {
      const pos = i; let s = ''; i++;
      while (i < n && src[i] !== c) { if (src[i] === '\\') { s += src.slice(i, i + 2); i += 2; continue; } if (src[i] === '\n') throw new Error('newline in string at ' + pos); s += src[i]; i++; }
      i++; push('str', s, pos); continue;
    }
    if (c === '`') { const pos = i; i++; const r = tplBody(); push('tpl', r.s, pos); if (!r.end) stack.push('T'); continue; }
    if (c === '/' && regexOk()) {
      const pos = i; i++; let inCls = false;
      while (i < n) { const d = src[i]; if (d === '\\') { i += 2; continue; } if (d === '\n') throw new Error('newline in regex at ' + pos); if (inCls) { if (d === ']') inCls = false; } else if (d === '[') inCls = true; else if (d === '/') break; i++; }
      i++; while (i < n && /[a-z]/i.test(src[i])) i++;
      push('re', src.slice(pos, i), pos); continue;
    }
    if (/[A-Za-z_$\u0080-\uffff]/.test(c) && !/[\u2028\u2029\u00a0\ufeff]/.test(c)) {
      const pos = i; while (i < n && /[\w$\u0080-\uffff]/.test(src[i]) && !/[\u2028\u2029\u00a0\ufeff]/.test(src[i])) i++;
      push('id', src.slice(pos, i), pos); continue;
    }
    if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
      const pos = i; i++; while (i < n && /[\w.]/.test(src[i])) { if ((src[i] === 'e' || src[i] === 'E') && (src[i + 1] === '+' || src[i + 1] === '-') && !/^0[xob]/i.test(src.slice(pos, i))) i++; i++; }
      push('num', src.slice(pos, i), pos); continue;
    }
    if (c === '(' || c === '[' || c === '{') { push('p', c, i); stack.push(c); i++; continue; }
    if (c === ')' || c === ']' || c === '}') {
      const top = stack.pop();
      if (top === 'T' && c === '}') { const r = tplBody(); push('tpl', r.s, i); if (!r.end) stack.push('T'); continue; }
      const want = { '(': ')', '[': ']', '{': '}' }[top];
      if (want !== c) throw new Error('unbalanced ' + c + ' at ' + i);
      push('p', c, i); i++; continue;
    }
    const ops = ['>>>=', '...', '===', '!==', '**=', '<<=', '>>=', '>>>', '&&=', '||=', '??=', '=>', '==', '!=', '<=', '>=', '&&', '||', '??', '?.', '++', '--', '+=', '-=', '*=', '/=', '%=', '&=', '|=', '^=', '**', '<<', '>>'];
    const op = ops.find(o => src.startsWith(o, i)) || c;
    push('p', op, i); i += op.length;
  }
  if (stack.length) throw new Error('unclosed ' + stack.join(''));
  return toks;
}

/* a `function` / `class` token at depth 0 starts a declaration (not an expression) when what came before ends a statement */
function stmtStart(toks, k) {
  let j = k - 1;
  if (j >= 0 && toks[j].t === 'id' && toks[j].v === 'async' && !toks[k].nl) { if (toks[k].v !== 'function') return false; j--; k--; }
  if (j < 0) return true;
  const prev = toks[j];
  if (prev.depth !== 0) return true;   // first token after a closing bracket at depth 0: prev is that bracket (depth 0)
  if (prev.t === 'p' && (prev.v === ';' || prev.v === '}')) return true;
  if (!toks[k].nl) return false;
  /* a newline: ASI ends the previous statement unless the previous token expects more */
  if (prev.t === 'p') return prev.v === ')' || prev.v === ']' || prev.v === '++' || prev.v === '--';
  if (prev.t === 'id') return !KW.has(prev.v) || ['this', 'null', 'true', 'false', 'super'].includes(prev.v);
  return true;   // a literal
}

/* every top-level declaration of one script: [{name, kind, pos}] */
function topDecls(code) {
  const toks = tokenize(code);
  const out = [];
  for (let k = 0; k < toks.length; k++) {
    const tk = toks[k];
    if (tk.depth !== 0 || tk.t !== 'id') continue;
    if ((tk.v === 'function' || tk.v === 'class') && stmtStart(toks, k)) {
      let j = k + 1; if (toks[j] && toks[j].v === '*') j++;
      if (toks[j] && toks[j].t === 'id') out.push({ name: toks[j].v, kind: (toks[k - 1] && toks[k - 1].v === 'async' && tk.v === 'function') ? 'async function' : tk.v, pos: toks[j].pos, tok: j });
      continue;
    }
    if ((tk.v === 'const' || tk.v === 'let' || tk.v === 'var') && stmtStart(toks, k)) {
      /* declarators: NAME [= init] , NAME [= init] ... ; patterns { a, b: c, ...d } and [ a, , b ] */
      let j = k + 1;
      const bindPattern = (start) => {   // returns index after the pattern; records bound names
        const open = toks[start].v; const close = open === '{' ? '}' : ']'; const base = toks[start].depth;
        let q = start + 1;
        while (q < toks.length && !(toks[q].t === 'p' && toks[q].v === close && toks[q].depth === base)) {
          const x = toks[q];
          if (x.depth === base + 1 && x.t === 'id') {
            const nx = toks[q + 1];
            if (open === '{' && nx && nx.t === 'p' && nx.v === ':') { q += 2; continue; }   // key: value -> the value binds
            out.push({ name: x.v, kind: tk.v, pos: x.pos, tok: q });
            /* skip a default value */
            if (nx && nx.t === 'p' && nx.v === '=') { q += 2; while (q < toks.length && !(toks[q].depth === base + 1 && toks[q].t === 'p' && toks[q].v === ',') && !(toks[q].depth === base && toks[q].v === close)) q++; continue; }
          }
          q++;
        }
        return q + 1;
      };
      for (;;) {
        const b = toks[j];
        if (!b) break;
        if (b.t === 'id') { out.push({ name: b.v, kind: tk.v, pos: b.pos, tok: j }); j++; }
        else if (b.t === 'p' && (b.v === '{' || b.v === '[')) j = bindPattern(j);
        else break;
        /* initializer: up to a depth-0 , or ; or a new statement after a newline */
        if (toks[j] && toks[j].t === 'p' && toks[j].v === '=') {
          j++;
          while (j < toks.length) {
            const x = toks[j];
            if (x.depth === 0 && x.t === 'p' && (x.v === ',' || x.v === ';')) break;
            if (x.depth === 0 && x.nl && x.t === 'id' && ['const', 'let', 'var', 'function', 'class', 'if', 'for', 'while', 'do', 'try', 'switch', 'return', 'throw'].includes(x.v)) break;
            j++;
          }
        }
        if (toks[j] && toks[j].t === 'p' && toks[j].v === ',' && toks[j].depth === 0) { j++; continue; }
        break;
      }
      k = j - 1;
    }
  }
  return { toks, decls: out };
}

/* V8's own answer: names it refuses as "already been declared" in one strict block of every script */
function v8Dups(scripts) {
  let src = '"use strict";{\n' + scripts.map(s => s.code).join('\n;\n') + '\n}';
  const found = [];
  for (let guard = 0; guard < 200; guard++) {
    try { new vm.Script(src, { filename: 'dupdefs-probe.js' }); return { found, error: null }; }
    catch (e) {
      const m = /Identifier '([^']+)' has already been declared/.exec(e.message || '');
      const at = /dupdefs-probe\.js:(\d+)/.exec(String(e.stack).split('\n')[0] || '');
      if (!m || !at) return { found, error: String(e.message || e) };
      const caret = String(e.stack).split('\n')[2] || '';
      const L = src.split('\n'); const ln = +at[1] - 1; const col = Math.max(0, caret.indexOf('^'));
      const idx = L[ln].indexOf(m[1], col);
      if (idx < 0) return { found, error: 'could not locate ' + m[1] };
      found.push(m[1]);
      L[ln] = L[ln].slice(0, idx) + m[1] + '__dupdefs' + guard + L[ln].slice(idx + m[1].length);   // rename this copy, look for the next
      src = L.join('\n');
    }
  }
  return { found, error: 'too many duplicates' };
}

/* The names plumb.css lets a rule start from: every .class and #id in a selector, as {name, kind}. Comments, strings, url( ) and the inside of
 * a declaration block are skipped, so 0.5em, a file name or text in content:"" is never read as a class. @media and @supports are read into;
 * @keyframes, @font-face and the like are skipped whole. */
function styleNames(css) {
  const src = css.replace(/\/\*[\s\S]*?\*\//g, ' ');
  const n = src.length;
  const names = new Map();
  const skipString = (i) => { const q = src[i]; i++; while (i < n && src[i] !== q) { if (src[i] === '\\') i++; i++; } return i + 1; };
  const skipBlock = (i) => {   // i is just after a {; returns the index after its matching }
    let d = 1;
    while (i < n && d) {
      const c = src[i];
      if (c === '"' || c === "'") { i = skipString(i); continue; }
      if (c === '{') d++; else if (c === '}') d--;
      i++;
    }
    return i;
  };
  let i = 0, from = 0;
  while (i < n) {
    const c = src[i];
    if (c === '"' || c === "'") { i = skipString(i); continue; }
    if (c === '{') {
      const prelude = src.slice(from, i).trim();
      if (prelude[0] === '@') {
        if (/^@(media|supports)\b/.test(prelude)) { i++; from = i; continue; }
        i = skipBlock(i + 1); from = i; continue;
      }
      prelude.replace(/"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|\[[^\]]*\]/g, ' ').replace(/([.#])(-?[_a-zA-Z][\w-]*)/g, (m, k, nm) => { if (!names.has(nm)) names.set(nm, k); return m; });
      i = skipBlock(i + 1); from = i; continue;
    }
    if (c === '}' || c === ';') { i++; from = i; continue; }
    i++;
  }
  return names;
}

/* Styles that may stay although nothing in the page or its code names them. Every exact name needs its reason, and goes the day plumb.css drops it. */
const ALLOWED_STYLES = {
  'sel-rm': 'a check reads it (sim.js)', 'sel-money': 'a check reads it (sim.js)', 'td-soontx': 'a check reads it (sim.js)',
  'pkt-ho': 'a check reads it (sim.js)', 'pkt-due': 'a check reads it (sim.js)', 'is-blocked': 'a check reads it, and the clay role comment names it',
  'loginSelect__ss': 'an id the code builds from a prefix (loginSelect + __ss)',
  'st-done': 'built as st-${status}', 'st-prog': 'built as st-${status}', 'st-next': 'built as st-${status}', 'st-idle': 'built as st-${status}',
  'bg-ink': 'a step of the colour scale', 'bg-paper': 'a step of the colour scale', 'c-cream': 'a step of the colour scale', 'c-paper': 'a step of the colour scale',
  'd-grid': 'a step of the display scale', 'd-ib': 'a step of the display scale', 'd-inline': 'a step of the display scale', 'r-lg': 'a step of the corner scale'
};
/* the spacing, gap, opacity and line-height scales (mb-6, px-7, gap-4, op-45, lh-16): a full scale on purpose */
const ALLOWED_STYLE_PATTERN = /^(?:[mp][trblxy]?-n?\d+|gap-\d+|op-\d+|lh-\d+)$/;

/* css: the text of the page's <style> blocks; rest: the page without them. A name is used when the markup (comments left out) or a string
 * or template of the code holds it as a whole word (letters, digits, - and _). */
function styleReport(css, rest, codeTokens) {
  const used = new Set();
  const words = (t) => { (t.match(/[A-Za-z0-9_-]+/g) || []).forEach(w => used.add(w)); };
  words(rest.replace(/<!--[\s\S]*?-->/g, ' '));
  codeTokens.forEach(t => { if (t.t === 'str' || t.t === 'tpl') words(t.v); });
  const names = styleNames(css);
  const dead = [...names].filter(([nm]) => !used.has(nm)).map(([name, kind]) => ({ name, kind }));
  const allowed = (nm) => Object.prototype.hasOwnProperty.call(ALLOWED_STYLES, nm) || ALLOWED_STYLE_PATTERN.test(nm);
  return {
    deadStyles: dead,
    newDeadStyles: dead.filter(d => !allowed(d.name)),
    staleAllowed: Object.keys(ALLOWED_STYLES).filter(nm => !names.has(nm))
  };
}

function scan(html) {
  const scripts = inlineScripts(html);
  const decls = [];
  const refs = new Map();   // identifier -> count (code identifiers, words in strings/templates, markup)
  const bump = (w, by) => refs.set(w, (refs.get(w) || 0) + (by || 1));
  let markup = html;
  scripts.slice().reverse().forEach(s => { markup = markup.slice(0, s.start) + markup.slice(s.start + s.code.length); });
  const codeTokens = [];
  const sheets = [];
  const rest = markup.replace(/<style\b[^>]*>([\s\S]*?)<\/style>/gi, (m, c) => { sheets.push(c); return ' '; });
  (markup.match(/[A-Za-z_$][\w$]*/g) || []).forEach(w => bump(w));
  scripts.forEach((s, si) => {
    const r = topDecls(s.code);
    r.toks.forEach(t => codeTokens.push(t));
    const declTok = new Set(r.decls.map(d => d.tok));
    r.toks.forEach((t, k) => {
      if (t.t === 'id' && !declTok.has(k)) bump(t.v);
      else if (t.t === 'str' || t.t === 'tpl') (t.v.match(/[A-Za-z_$][\w$]*/g) || []).forEach(w => bump(w));
    });
    r.decls.forEach(d => {
      const off = s.start + d.pos;
      decls.push({ name: d.name, kind: d.kind, script: si, line: html.slice(0, off).split('\n').length, text: html.slice(html.lastIndexOf('\n', off) + 1, html.indexOf('\n', off)).trim() });
    });
  });
  const by = new Map();
  decls.forEach(d => { if (!by.has(d.name)) by.set(d.name, []); by.get(d.name).push(d); });
  const dups = [...by.values()].filter(a => a.length > 1);
  const v8 = v8Dups(scripts);
  /* the readers must agree on every lexical/function duplicate (var + var is the tokenizer's alone) */
  const lexDup = new Set(dups.filter(a => a.some(d => d.kind !== 'var')).map(a => a[0].name));
  const v8Set = new Set(v8.found);
  const disagree = [...new Set([...lexDup, ...v8Set])].filter(nm => lexDup.has(nm) !== v8Set.has(nm));
  const unused = decls.filter(d => /function/.test(d.kind) && !refs.get(d.name));
  const newUnused = unused.filter(d => KNOWN_UNREFERENCED.indexOf(d.name) < 0);
  const styles = styleReport(sheets.join('\n'), rest, codeTokens);
  return { scripts: scripts.length, decls, dups, v8, disagree, unused, newUnused, deadStyles: styles.deadStyles, newDeadStyles: styles.newDeadStyles, staleAllowed: styles.staleAllowed };
}

function report(file, r) {
  const lines = [];
  lines.push(file + ' (with plumb.css and plumb.js put back in it, so a line number is a line of that whole page): ' + r.scripts + ' scripts, ' + r.decls.length + ' top-level declarations');
  r.dups.forEach(a => {
    lines.push('DUPLICATE ' + a[0].name + ' (the last one is the live one):');
    a.forEach(d => lines.push('  line ' + d.line + '  ' + d.kind + '  ' + d.text.slice(0, 110)));
  });
  if (r.v8.error) lines.push('V8 PROBE ERROR: ' + r.v8.error);
  if (r.disagree.length) lines.push('READERS DISAGREE on: ' + r.disagree.join(', ') + ' (tokenizer vs V8)');
  r.unused.forEach(d => lines.push((r.newUnused.indexOf(d) >= 0 ? 'NEW UNREFERENCED' : 'warning: unreferenced (known)') + ' top-level function ' + d.name + ' (line ' + d.line + '): nothing in the page calls or names it'));
  r.newDeadStyles.forEach(d => lines.push('NEW UNUSED STYLE ' + (d.kind === '#' ? '#' : '.') + d.name + ' in plumb.css: nothing in the page or its code names it (delete the rule, or add the name to ALLOWED_STYLES with its reason)'));
  r.staleAllowed.forEach(nm => lines.push('STALE ALLOWED STYLE ' + nm + ': plumb.css no longer has it, so take it off ALLOWED_STYLES'));
  return lines.join('\n');
}

/* 2.579.0's unreferenced top-level functions, listed for Peter; 2.580.0 deleted only the three duplicates and the slop cut (F1-F3) deleted 17 of the 27, so 10 are left */
const KNOWN_UNREFERENCED = ['tourWhy', 'openIdleSites', 'houseGoSite', 'todayGoRecord', 'clientRetryHouse', 'openLedgerDetail', 'unbilledSelections', 'cycleInspection', 'openSchedule', 'nyConfirm'];

module.exports = { KNOWN_UNREFERENCED, ALLOWED_STYLES, styleNames, scan, inlineScripts, topDecls, tokenize, v8Dups, report };

if (require.main === module) {
  const args = process.argv.slice(2);
  const warnUnused = args.includes('--warn-unused');
  const files = args.filter(a => !a.startsWith('--'));
  const list = files.length ? files : ['plumb.html'].map(f => path.join(__dirname, f));
  let bad = false;
  list.forEach(f => {
    const r = scan(pageSource(f));
    console.log(report(path.relative(process.cwd(), f) || f, r));
    if (r.dups.length || r.disagree.length || r.v8.error || r.newDeadStyles.length || r.staleAllowed.length || (!warnUnused && r.newUnused.length)) bad = true;
  });
  console.log(bad ? 'dupdefs: FAIL' : 'dupdefs: PASS');
  process.exit(bad ? 1 : 0);
}
