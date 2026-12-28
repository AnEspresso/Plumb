#!/usr/bin/env node
/* Where is it? A map of the app's two big files, worked out from the files as they are now.
 *
 * Why (harness list item 5): app/plumb.js is about 22,900 lines and app/sim.js about 15,800, with no index. A Claude run that
 * searches them for a word gets every line that holds it, thousands of characters each time, before it has read any code.
 *
 *   npm run map -- <feature word or function name>     e.g. npm run map -- selections, npm run map -- "sign off", npm run map -- clientSignoff
 *   npm run map -- <word> --all                        no limit on the number of lines
 *
 * For each file it prints the line ranges to open: what is named after the word, then what mentions it most (with the first
 * lines that do). In app/sim.js the ranges are the S('...') sections, which is where a check for that feature goes.
 *
 * Nothing is saved, so there is nothing to refresh, to conflict on in a merge or to go stale: every call reads the files again
 * (well under a second). It must never print a wrong range quietly, so when it cannot follow a file (a bracket or a string that
 * never closes, or a function at the start of a line that it missed) it prints no ranges, says why, and exits 1.
 *
 * Plain Node, no packages. Exit 0 with an answer or "nothing found", 1 when a file could not be read, 2 on bad usage.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..');
const FILES = ['app/plumb.js', 'app/sim.js'];
/* How much each part of an answer may print. Whatever is printed is paid for by the run that asked. */
const LIMIT = { named: 12, mentions: 6, sections: 8, notes: 2, more: 24, moreWidth: 500, width: 110 };

/* ---------- reading the code: words, signs, strings, with comments and the insides of strings kept apart ---------- */
const WORD_START = /[A-Za-z_$#\u0080-\uffff]/;
const WORD = /[A-Za-z0-9_$\u0080-\uffff]/;
const REGEX_AFTER_WORD = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);
const PAREN_WORDS = new Set(['if', 'for', 'while', 'switch', 'catch', 'with', 'function', 'return', 'typeof', 'await', 'super']);
const OPEN = { '(': ')', '[': ']', '{': '}' };

/* tokens(src) -> { toks: [{ t, v, s, e, pair }], comments: [{ s, e }] }. t is word, num, str, re or punc; s and e are positions;
 * pair is the index of the matching bracket. A template is one str token for each piece of its text, with the code inside ${ } between. */
function tokens(src) {
  const toks = [], comments = [], open = [];
  const n = src.length;
  let i = 0;
  const lineAt = (p) => src.slice(0, p).split('\n').length;
  const fail = (what, p) => { throw new Error(what + ' at line ' + lineAt(p)); };
  const add = (t, v, s, e) => { toks.push({ t, v, s, e, pair: -1 }); };
  const regexAllowed = () => {
    const p = toks[toks.length - 1];
    if (!p) return true;
    if (p.t === 'word') { const b = toks[toks.length - 2]; return REGEX_AFTER_WORD.has(p.v) && !(b && b.v === '.'); }
    if (p.t !== 'punc') return false;
    if (p.v === ')') { const b = toks[p.pair - 1]; return !!b && b.t === 'word' && (b.v === 'if' || b.v === 'while' || b.v === 'for'); }
    return p.v !== ']' && p.v !== '}' && p.v !== '++' && p.v !== '--';
  };
  /* template text from i (just after ` or the } that ends a ${ }) up to the closing ` or the next ${ */
  const template = (from) => {
    while (i < n) {
      if (src[i] === '\\') i += 2;
      else if (src[i] === '`') { i++; add('str', src.slice(from, i), from, i); return; }
      else if (src[i] === '$' && src[i + 1] === '{') {
        add('str', src.slice(from, i), from, i);
        open.push({ close: '}', at: toks.length, tpl: true });
        add('punc', '{', i, i + 2); i += 2;
        return;
      } else i++;
    }
    fail('a template string is never closed', from);
  };
  while (i < n) {
    const c = src[i], s = i;
    if (/\s/.test(c)) { i++; continue; }
    if (c === '/' && src[i + 1] === '/') { const e = src.indexOf('\n', i); i = e === -1 ? n : e; comments.push({ s, e: i }); continue; }
    if (c === '/' && src[i + 1] === '*') { const e = src.indexOf('*/', i + 2); if (e === -1) fail('a comment is never closed', s); i = e + 2; comments.push({ s, e: i }); continue; }
    if (c === '#' && i === 0 && src[1] === '!') { const e = src.indexOf('\n'); i = e === -1 ? n : e; continue; }
    if (c === '"' || c === "'") {
      i++;
      while (i < n && src[i] !== c) { if (src[i] === '\\') i++; else if (src[i] === '\n') fail('a string runs past the end of its line', s); i++; }
      if (i >= n) fail('a string is never closed', s);
      i++; add('str', src.slice(s, i), s, i); continue;
    }
    if (c === '`') { i++; template(s); continue; }
    if (c === '/' && regexAllowed()) {
      let set = false; i++;
      while (i < n && (set || src[i] !== '/')) {
        if (src[i] === '\n') fail('a regular expression runs past the end of its line', s);
        if (src[i] === '\\') i++; else if (src[i] === '[') set = true; else if (src[i] === ']') set = false;
        i++;
      }
      i++; while (i < n && WORD.test(src[i])) i++;
      add('re', src.slice(s, i), s, i); continue;
    }
    if (/[0-9]/.test(c)) { while (i < n && (WORD.test(src[i]) || src[i] === '.')) i++; add('num', src.slice(s, i), s, i); continue; }
    if (WORD_START.test(c)) { while (i < n && WORD.test(src[i]) || i === s) i++; add('word', src.slice(s, i), s, i); continue; }
    if (OPEN[c]) { open.push({ close: OPEN[c], at: toks.length }); add('punc', c, i, ++i); continue; }
    if (c === ')' || c === ']' || c === '}') {
      const o = open.pop();
      if (!o || o.close !== c) fail('a ' + c + ' closes nothing', s);
      toks[o.at].pair = toks.length;
      add('punc', c, i, ++i); toks[toks.length - 1].pair = o.at;
      if (o.tpl) template(i);
      continue;
    }
    const two = src.slice(i, i + 2);
    if (two === '=>' || two === '++' || two === '--' || two === '==' || two === '!=' || two === '<=' || two === '>=') { i += 2; while (src[i] === '=' && two !== '=>' && two !== '++' && two !== '--') i++; add('punc', src.slice(s, i), s, i); continue; }
    i++; add('punc', c, s, i);
  }
  if (open.length) fail('a ' + toks[open[open.length - 1].at].v + ' is never closed', toks[open[open.length - 1].at].s);
  return { toks, comments };
}

/* ---------- what is declared, and where it starts and ends ---------- */
const CONTINUES = /^(?:[.,?:=+\-*/%&|^<>([]|=>|[=!<>]=+)$/;

/* The last token of the expression that starts at token k: up to a , ; or closing bracket, or a line end that ends the statement. */
function expressionEnd(toks, k, src) {
  let last = k;
  for (let j = k; j < toks.length; j++) {
    const x = toks[j];
    if (x.t === 'punc' && (x.v === ',' || x.v === ';' || ((x.v === ')' || x.v === ']' || x.v === '}') && x.pair < k))) break;
    if (j > k) {
      const p = toks[j - 1];
      const ends = p.t !== 'punc' || p.v === ')' || p.v === ']' || p.v === '}';
      if (ends && src.slice(p.e, x.s).includes('\n') && !(x.t === 'punc' && CONTINUES.test(x.v)) && !(x.t === 'word' && (x.v === 'in' || x.v === 'instanceof')) && !(p.t === 'word' && REGEX_AFTER_WORD.has(p.v)) && !(x.t === 'str' && p.v === '}' && p.pair >= 0 && src[toks[p.pair].s] === '$')) break;
    }
    if (x.pair > j) { j = x.pair; }
    last = j;
  }
  return last;
}

/* When token k starts a function (function, async function, an arrow), { end, args }: its last token and the ( ) around its arguments. */
function functionAt(toks, k, src) {
  let j = k;
  if (toks[j] && toks[j].v === 'async' && toks[j + 1] && src.slice(toks[j].e, toks[j + 1].s).indexOf('\n') === -1 && toks[j + 1].v !== '=>') j++;
  const x = toks[j];
  if (!x) return null;
  if (x.t === 'word' && x.v === 'function') {
    j++; if (toks[j].v === '*') j++;
    if (toks[j].t === 'word') j++;
    if (!toks[j] || toks[j].v !== '(') return null;
    const body = toks[j].pair + 1;
    return toks[body] && toks[body].v === '{' ? { end: toks[body].pair, args: j } : null;
  }
  let arrow = -1, args = -1;
  if (x.t === 'punc' && x.v === '(') { arrow = x.pair + 1; args = j; } else if (x.t === 'word') arrow = j + 1;
  if (arrow < 1 || !toks[arrow] || toks[arrow].v !== '=>') return null;
  const body = arrow + 1;
  return { end: toks[body].v === '{' ? toks[body].pair : expressionEnd(toks, body, src), args, one: args === -1 ? x.v : null };
}

/* entries(src) -> { src, list, comments, lineOf }. list is every named piece in file order: { name, full, kind, args, line, end, s, e }.
 * kind is function, method, value, class or section; full carries the object's name (Sync.push); line and end are the range to open. */
function entries(src) {
  const { toks, comments } = tokens(src);
  const starts = [0];
  for (let k = src.indexOf('\n'); k !== -1; k = src.indexOf('\n', k + 1)) starts.push(k + 1);
  const lineOf = (p) => { let lo = 0, hi = starts.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (starts[m] <= p) lo = m; else hi = m - 1; } return lo + 1; };
  const out = [];
  const depthAt = new Int32Array(toks.length);
  for (let k = 0, d = 0; k < toks.length; k++) {
    const x = toks[k];
    if (x.t === 'punc' && x.pair >= 0 && x.pair < k) d--;
    depthAt[k] = d;
    if (x.t === 'punc' && x.pair > k) d++;
  }
  const add = (name, kind, from, to, f) => {
    let args = '';
    if (f) args = f.args >= 0 ? src.slice(toks[f.args].s, toks[toks[f.args].pair].e).replace(/\s+/g, ' ') : '(' + (f.one || '') + ')';
    out.push({ name, full: name, kind, args, line: lineOf(toks[from].s), end: lineOf(toks[to].e - 1), s: toks[from].s, e: toks[to].e });
  };
  const v = (k) => (toks[k] ? toks[k].v : '');
  const isP = (k, x) => !!toks[k] && toks[k].t === 'punc' && toks[k].v === x;
  const declared = new Set(); /* tokens already named by a const, so the = rule below does not name them again */
  for (let k = 0; k < toks.length; k++) {
    const x = toks[k];
    if (x.t !== 'word' || isP(k - 1, '.')) continue;
    if (x.v === 'function') {
      const at = v(k + 1) === '*' ? k + 2 : k + 1;
      if (toks[at] && toks[at].t === 'word') { const from = v(k - 1) === 'async' ? k - 1 : k; const f = functionAt(toks, from, src); if (f) add(toks[at].v, 'function', from, f.end, f); }
    } else if (x.v === 'class' && toks[k + 1] && toks[k + 1].t === 'word') {
      let b = k + 2; while (b < toks.length && !isP(b, '{')) b++;
      if (b < toks.length) add(v(k + 1), 'class', k, toks[b].pair);
    } else if (x.v === 'const' || x.v === 'let' || x.v === 'var') {
      let a = k + 1;
      while (toks[a] && toks[a].t === 'word') {
        if (isP(a + 1, ',')) { a += 2; continue; } /* let a, b = 1 */
        if (!isP(a + 1, '=')) break;
        const f = functionAt(toks, a + 2, src), end = f ? f.end : expressionEnd(toks, a + 2, src);
        declared.add(a);
        if (f || depthAt[k] === 0) add(toks[a].v, f ? 'function' : 'value', a === k + 1 ? k : a, end, f);
        if (!isP(end + 1, ',')) break;
        a = end + 2;
      }
    } else if (isP(k + 1, '(') && isP(toks[k + 1].pair + 1, '{') && !PAREN_WORDS.has(x.v)) {
      const before = v(k - 1), start = before === 'async' || before === 'get' || before === 'set' || before === 'static' || before === '*' ? k - 1 : k;
      if (['{', ',', '}', ';'].includes(v(start - 1))) add(x.v, 'method', start, toks[toks[k + 1].pair + 1].pair, { args: k + 1 });
    } else if (isP(k + 1, ':') && (isP(k - 1, '{') || isP(k - 1, ','))) {
      const f = functionAt(toks, k + 2, src);
      if (f) add(x.v, 'method', k, f.end, f);
    } else if (x.v === 'S' && isP(k + 1, '(') && toks[k + 2] && toks[k + 2].t === 'str' && isP(k + 3, ')')) {
      add(toks[k + 2].v.slice(1, -1).replace(/\\(.)/g, '$1'), 'section', k, k + 3);
    }
    /* name = function, a.b = arrow: named by the last word before the = */
    if (isP(k + 1, '=') && !declared.has(k)) { const f = functionAt(toks, k + 2, src); if (f) add(x.v, 'function', k, f.end, f); }
  }
  for (let k = 2; k < toks.length; k++) {
    if (toks[k].t === 'word' && isP(k - 1, '.') && isP(k + 1, '=')) {
      const f = functionAt(toks, k + 2, src);
      if (!f) continue;
      let from = k; while (isP(from - 1, '.') && toks[from - 2] && toks[from - 2].t === 'word') from -= 2;
      add(src.slice(toks[from].s, toks[k].e).replace(/\s+/g, '').split('.').pop(), 'function', from, f.end, f);
      out[out.length - 1].full = src.slice(toks[from].s, toks[k].e).replace(/\s+/g, '');
    }
  }
  out.sort((a, b) => a.s - b.s || b.e - a.e);
  /* a section runs until the next one starts */
  const secs = out.filter((x) => x.kind === 'section');
  secs.forEach((x, k) => { const next = secs[k + 1]; x.e = next ? next.s : src.length; x.end = next ? Math.max(x.line, next.line - 1) : lineOf(Math.max(0, src.trimEnd().length - 1)); });
  /* who holds whom: a method carries its object's name (Sync.push) */
  const stack = [];
  for (const x of out) {
    if (x.kind === 'section') continue;
    while (stack.length && stack[stack.length - 1].e <= x.s) stack.pop();
    const up = stack[stack.length - 1];
    x.up = up || null;
    if (up && x.kind === 'method') x.full = up.full + '.' + x.name;
    stack.push(x);
  }
  /* the same guard a person would use: every function that starts a line must be here */
  const have = new Set(out.map((x) => x.name + ':' + x.line));
  const inText = (p) => { let lo = 0, hi = hidden.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (hidden[m].e <= p) lo = m + 1; else if (hidden[m].s > p) hi = m - 1; else return true; } return false; };
  const hidden = comments.concat(toks.filter((x) => x.t === 'str')).sort((a, b) => a.s - b.s);
  for (const m of src.matchAll(/^(?:async )?function\s*\*?\s*([\w$]+)/gm)) if (!have.has(m[1] + ':' + lineOf(m.index)) && !inText(m.index)) throw new Error('missed the function ' + m[1] + ' at line ' + lineOf(m.index));
  return { src, list: out, comments, lineOf };
}

/* ---------- finding a word ---------- */
const squash = (s) => String(s).toLowerCase().replace(/[^a-z0-9]+/g, '');
/* The part of a word its other forms share: selections and selection, entries and entry, approval and approve. */
const single = (w) => {
  const one = w.length > 4 && /ies$/.test(w) ? w.slice(0, -3) + 'y' : w.length > 3 && /[^su]s$/.test(w) ? w.slice(0, -1) : w;
  const root = one.replace(/(?:ing|al|ed|e)$/, '');
  return one.length >= 7 && root.length >= 5 ? root : one;
};
/* A pattern for the words side by side, however they are joined: sign off, signOff, sign-off, sign_off. */
const joined = (words) => new RegExp(words.map((w) => w.replace(/y$/, '(?:y|ie)')).join('[\\s_-]?'), 'gi');

/* map is what entries(src) gave, so one reading can answer several questions */
function find(map, query) {
  const { src, list, comments, lineOf } = map;
  const words = query.trim().split(/[^A-Za-z0-9_$]+/).filter(Boolean).map((w) => single(w.toLowerCase()));
  if (!words.length) return null;
  const key = squash(words.join(''));
  const asked = query.trim().toLowerCase();
  const isIt = (x) => x.name.toLowerCase() === asked || x.full.toLowerCase() === asked;
  /* a query spelled like code (a capital, a dot, a digit, _ or $) that names something is a name look-up; load or packet stays a word */
  const exact = /[A-Z._$0-9]/.test(query.trim().replace(/^[A-Z][a-z]+$/, '')) ? list.filter((x) => x.kind !== 'section' && isIt(x)) : [];
  const names = (x) => { const n = squash(x.name); return key && (n.includes(key) || (query.includes('.') && squash(x.full).includes(key)) || (words.length > 1 && words.every((w) => n.includes(squash(w))))); };
  /* every place the words stand. Side by side is one set; with two or more words, each word is also a set of its own */
  const spots = (re) => [...src.matchAll(re)].map((m) => m.index);
  const sets = [spots(exact.length ? new RegExp('(?<![\\w$])' + query.trim().split('.').pop().replace(/\$/g, '\\$') + '(?![\\w$])', 'gi') : joined(words))];
  const apart = !exact.length && words.length > 1;
  if (apart) words.forEach((w) => sets.push(spots(joined([w]))));
  const hits = new Map();
  const code = list.filter((x) => x.kind !== 'section'), secs = list.filter((x) => x.kind === 'section');
  /* the smallest named piece that holds a position, or the one right under a comment */
  const holder = (arr, p) => {
    let lo = 0, hi = arr.length - 1, at = -1;
    while (lo <= hi) { const m = (lo + hi) >> 1; if (arr[m].s <= p) { at = m; lo = m + 1; } else hi = m - 1; }
    let x = arr[at];
    while (x && x.e <= p) x = x.up;
    return x || null;
  };
  const noteOf = new Map(); /* a comment that ends on the line above a piece belongs to that piece */
  const byLine = new Map(code.map((x) => [x.line, x]).reverse());
  for (const c of comments) { const x = byLine.get(lineOf(c.e - 1) + 1); if (x && x.s > c.s) noteOf.set(c, x); }
  const commentAt = (p) => { let lo = 0, hi = comments.length - 1; while (lo <= hi) { const m = (lo + hi) >> 1; if (comments[m].e <= p) lo = m + 1; else if (comments[m].s > p) hi = m - 1; else return comments[m]; } return null; };
  sets.forEach((set, n) => set.forEach((p) => {
    const c = commentAt(p);
    for (const x of new Set([(c && noteOf.get(c)) || holder(code, p), holder(secs, p)])) {
      if (!x) continue;
      const h = hits.get(x) || { count: 0, each: sets.map(() => 0), lines: new Set() };
      h.each[n]++;
      if (n === 0 || !h.each[0]) h.lines.add(lineOf(p));
      hits.set(x, h);
    }
  }));
  /* words side by side count in full; words that only share a function count as often as the rarest of them */
  hits.forEach((h, x) => {
    const at = [...h.lines].sort((a, b) => a - b), inside = at.filter((l) => l >= x.line && l <= x.end);
    h.lines = inside.length ? inside : at;
    h.count = h.each[0] * (apart ? 3 : 1) + (apart ? Math.min(...h.each.slice(1)) : 0);
  });
  const count = (x) => (hits.get(x) || { count: 0 }).count;
  /* most mentions for its length first, so a long list of sample data does not outrank the function that does the work */
  const weight = (x) => count(x) / Math.sqrt(x.end - x.line + 20);
  const byHits = (a, b) => weight(b) - weight(a) || a.s - b.s;
  const full = exact.length ? exact : code.filter(names).sort((a, b) => isIt(b) - isIt(a) || (a.up ? 1 : 0) - (b.up ? 1 : 0) || byHits(a, b));
  /* a name with one of the words, in a function that also holds the others: bookingConflicts for "double booking" */
  const near = apart ? code.filter((x) => count(x) && !names(x) && words.some((w) => squash(x.name).includes(w))).sort(byHits) : [];
  const named = full.concat(near);
  const isNamed = new Set(named);
  const mentions = code.filter((x) => !isNamed.has(x) && count(x)).sort(byHits);
  const secNamed = secs.filter((x) => names(x)).sort(byHits);
  const secSet = new Set(secNamed);
  const sections = secNamed.concat(secs.filter((x) => !secSet.has(x) && count(x)).sort(byHits));
  const notes = exact.length ? [] : comments.filter((c) => /^\/\* ?[─=-]{2,}/.test(src.slice(c.s, c.s + 8)) && !holder(code, c.s)).filter((c) => {
    const head = src.slice(c.s, c.e).split(/\n/)[0]; return joined(words).test(head);
  }).map((c) => ({ line: lineOf(c.s), text: src.slice(c.s, c.e).split('\n')[0].replace(/^\/\*\s*|\s*\*\/$/g, '').replace(/[─=-]{2,}/g, '').trim() }));
  return { named, mentions, sections, notes, hits, hasSections: secs.length > 0, exact: exact.length > 0 };
}

/* ---------- the answer ---------- */
const cut = (s, width) => { const w = width || LIMIT.width; return s.length > w ? s.slice(0, w - 3) + '...' : s; };
const range = (x) => (x.line === x.end ? String(x.line) : x.line + '-' + x.end);

function answer(file, map, query, all) {
  const r = find(map, query);
  if (!r) return null;
  const lines = [];
  const top = (n) => (all ? Infinity : n);
  const at = (x) => { const h = r.hits.get(x); return h && h.count ? 'at ' + h.lines.slice(0, 3).join(', ') + (h.lines.length > 3 ? ' +' + (h.lines.length - 3) : '') : ''; };
  const block = (arr, limit, show, more) => {
    arr.slice(0, limit).forEach((x) => lines.push(cut('  ' + show(x))));
    const rest = arr.slice(limit);
    if (rest.length) lines.push(cut(`  +${rest.length} more: ` + rest.slice(0, LIMIT.more).map(more).join(', '), LIMIT.moreWidth));
  };
  const small = (x) => x.line + ' ' + (x.full.length > 30 ? x.name : x.full);
  if (r.hasSections) {
    /* the checks: sections first, helper functions only when asked for by name */
    if (r.exact) block(r.named.filter((x) => !x.up), top(LIMIT.named), (x) => range(x) + ' ' + x.full + x.args, small);
    if (r.sections.length) { lines.push(' check sections:'); block(r.sections, top(LIMIT.sections), (x) => range(x) + ' ' + x.name + (at(x) ? '  (' + at(x) + ')' : ''), (x) => String(x.line)); }
  } else {
    if (r.notes.length) block(r.notes, top(LIMIT.notes), (x) => x.line + ' part: ' + x.text, (x) => String(x.line));
    block(r.named, top(LIMIT.named), (x) => range(x) + ' ' + x.full + x.args, small);
    if (r.mentions.length) { lines.push(r.exact ? ' used in:' : ' mentions it:'); block(r.mentions, top(LIMIT.mentions), (x) => range(x) + ' ' + x.full + '  (' + at(x) + ')', small); }
  }
  return lines.length ? [file].concat(lines).join('\n') : file + '\n  nothing found';
}

function main(argv, root) {
  const all = argv.includes('--all');
  const query = argv.filter((a) => a !== '--all').join(' ').trim();
  if (query.replace(/[^A-Za-z0-9_$]/g, '').length < 2 || argv.some((a) => /^--/.test(a) && a !== '--all')) {
    return { code: 2, text: 'Usage: npm run map -- <feature word or function name> [--all]\nPrints the line ranges to open in ' + FILES.join(' and ') + '.' };
  }
  const parts = [];
  for (const f of FILES) {
    try { parts.push(answer(f, entries(fs.readFileSync(path.join(root || ROOT, f), 'utf8')), query, all)); }
    catch (e) { return { code: 1, text: 'The code map could not read ' + f + ': ' + e.message + '.\nNo ranges are printed, because they could be wrong. Search the file instead, and say so in the pull request.' }; }
  }
  return { code: 0, text: parts.join('\n') };
}

if (require.main === module) {
  const r = main(process.argv.slice(2));
  console.log(r.text);
  process.exit(r.code);
}
module.exports = { FILES, LIMIT, tokens, entries, find, answer, main };
