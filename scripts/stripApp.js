#!/usr/bin/env node
/* Strip comments and spacing from the app code and styles in the built copy (audit F10, #565).
 *
 * Why: about a quarter of the compressed download of app/plumb.js and app/plumb.css is comments and spacing. A phone pays for
 * that on a first open and again on every release. scripts/build-site.sh runs this on the BUILT copy only. The source files, the
 * sim and every test keep reading the commented source. Names are never changed, so an error still names the same function.
 *
 * What it does (and so what it can not break):
 *   - drops every comment and the blank space around code, and every line is trimmed on the left;
 *   - keeps one line break wherever the source had any, so a statement that ends at a line break (no semicolon) still ends there;
 *   - keeps a space between two words or signs that would join into something else (a + +b, return x, a - -b);
 *   - copies strings, template text, regular expressions and unquoted url(...) exactly as written.
 * It writes a line map (source map version 3) for each file, to a folder that is NOT part of the site, so a line number in an
 * error report can be turned back into a line of the source. The built file carries no sourceMappingURL comment.
 * It checks its own work before it writes anything: the output must parse, and read back it must hold the same words, signs,
 * strings and numbers in the same order as the source.
 *
 * Plain Node, no packages (the site build has no npm install).
 *   node scripts/stripApp.js <js|css> <source file> <built file> <map file>
 */
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

/* ---------- the writer: keeps the output, one source position per output line ---------- */
function writer(src, kind) {
  const starts = [0];
  for (let k = 0; k < src.length; k++) if (src[k] === '\n') starts.push(k + 1);
  const lineOf = (pos) => {
    let lo = 0, hi = starts.length - 1;
    while (lo < hi) { const mid = (lo + hi + 1) >> 1; if (starts[mid] <= pos) lo = mid; else hi = mid - 1; }
    return lo;
  };
  const w = { parts: [], lines: [], line: -1, col: 0, last: '', has: false, nl: false, sp: false, kind };
  /* open a new output line whose first character came from source line `line`, column `col` */
  w.open = (line, col) => { w.lines.push([line, col]); w.has = false; };
  w.open(0, 0);
  /* a space is needed between two characters only when dropping it could change what the code means */
  w.keepSpace = (a, b) => {
    if (kind === 'css') return !(',;{}'.includes(a) || ',;{}'.includes(b));
    return !('{}()[];,'.includes(a) || '{}()[];,'.includes(b));
  };
  /* text as written, from source position pos. Pending space or line break is settled first. */
  w.emit = (text, pos, raw) => {
    if (!raw) {
      if (w.nl && w.has) { w.parts.push('\n'); w.last = '\n'; w.open(lineOf(pos), pos - starts[lineOf(pos)]); }
      else if (w.sp && w.has && w.keepSpace(w.last, text[0])) { w.parts.push(' '); w.last = ' '; }
    }
    w.nl = false; w.sp = false;
    if (!w.has) { const l = lineOf(pos); w.lines[w.lines.length - 1] = [l, pos - starts[l]]; w.has = true; }
    /* a piece with line breaks inside (a template, a string continued with a backslash) is written whole: its later lines map one to one */
    let at = 0, ln = lineOf(pos);
    for (let k = text.indexOf('\n'); k !== -1; k = text.indexOf('\n', at)) {
      w.parts.push(text.slice(at, k + 1));
      at = k + 1; ln++;
      w.lines.push([ln, 0]);
    }
    w.parts.push(text.slice(at));
    if (at < text.length) w.has = true;
    w.last = text[text.length - 1];
  };
  w.finish = () => {
    const out = w.parts.join('') + '\n';
    if (w.lines.length !== out.split('\n').length - 1) throw new Error('strip ' + kind + ': the line map lost count (' + w.lines.length + ' entries for ' + (out.split('\n').length - 1) + ' lines)');
    return { code: out, lines: w.lines };
  };
  return w;
}

const WS = /[ \t\r\f\v ﻿]/;
const isNL = (c) => c === '\n' || c === ' ' || c === ' ';
const isWordStart = (c) => /[A-Za-z_$#\\\u0080-￿]/.test(c);
const isWord = (c) => /[A-Za-z0-9_$\\\u0080-￿]/.test(c);
const REGEX_AFTER = new Set(['return', 'typeof', 'instanceof', 'in', 'of', 'new', 'delete', 'void', 'throw', 'case', 'do', 'else', 'yield', 'await']);

/* ---------- JavaScript ---------- */
function stripJs(src) {
  const n = src.length;
  const w = writer(src, 'js');
  const tokens = [];
  let i = 0;
  let prev = null; /* { t: 'word' | 'num' | 'str' | 'tpl' | 're' | 'punc', v } */
  let prevDot = false; /* the token before prev was a dot, so a keyword-looking prev is a property name */
  const tok = (t, v) => { prevDot = !!prev && prev.t === 'punc' && prev.v === '.'; prev = { t, v }; tokens.push(t + ':' + v); };
  const regexAllowed = () => {
    if (!prev) return true;
    if (prev.t === 'word') return REGEX_AFTER.has(prev.v) && !prevDot;
    if (prev.t === 'punc') return !(prev.v === ')' || prev.v === ']' || prev.v === '}' || prev.v === '++' || prev.v === '--');
    return false;
  };
  const fail = (what) => { throw new Error('stripJs: ' + what + ' at line ' + (src.slice(0, i).split('\n').length)); };

  /* `strip` is false inside a template's ${ }: there everything is copied as written */
  function code(strip, untilBrace) {
    let depth = 0;
    while (i < n) {
      const c = src[i];
      if (WS.test(c) || isNL(c)) {
        const s = i;
        while (i < n && (WS.test(src[i]) || isNL(src[i]))) i++;
        if (strip) { if ([...src.slice(s, i)].some(isNL)) w.nl = true; else w.sp = true; } else w.emit(src.slice(s, i), s, true);
      } else if (c === '/' && src[i + 1] === '/') {
        const s = i;
        while (i < n && !isNL(src[i])) i++;
        if (strip) w.sp = true; else w.emit(src.slice(s, i), s, true);
      } else if (c === '/' && src[i + 1] === '*') {
        const s = i;
        const e = src.indexOf('*/', i + 2);
        if (e === -1) fail('a comment is never closed');
        i = e + 2;
        const text = src.slice(s, i);
        if (strip) { if ([...text].some(isNL)) w.nl = true; else w.sp = true; } else w.emit(text, s, true);
      } else if (c === '"' || c === "'") {
        const s = i; i++;
        while (i < n && src[i] !== c) {
          if (src[i] === '\\') i++;
          else if (src[i] === '\n') fail('a string runs past the end of its line');
          i++;
        }
        if (i >= n) fail('a string is never closed');
        i++;
        const text = src.slice(s, i);
        w.emit(text, s, !strip);
        tok('str', text);
      } else if (c === '`') {
        const s = i; i++;
        let chunk = i - 1;
        w.emit('`', s, !strip);
        const flush = (upto) => { if (upto > chunk) w.emit(src.slice(chunk, upto), chunk, true); };
        chunk = i;
        while (i < n && src[i] !== '`') {
          if (src[i] === '\\') { i += 2; continue; }
          if (src[i] === '$' && src[i + 1] === '{') {
            flush(i); i += 2;
            w.emit('${', i - 2, true);
            const savePrev = prev, savePrevDot = prevDot; prev = null;
            code(false, true);
            prev = savePrev; prevDot = savePrevDot;
            if (src[i] !== '}') fail('a template expression is never closed');
            w.emit('}', i, true); i++;
            chunk = i;
            continue;
          }
          i++;
        }
        if (i >= n) fail('a template is never closed');
        flush(i);
        w.emit('`', i, true); i++;
        tok('tpl', src.slice(s, i));
      } else if (c === '/' && regexAllowed()) {
        const s = i; i++;
        let inClass = false;
        while (i < n && (src[i] !== '/' || inClass)) {
          if (isNL(src[i])) fail('a regular expression runs past the end of its line');
          if (src[i] === '\\') i++;
          else if (src[i] === '[') inClass = true;
          else if (src[i] === ']') inClass = false;
          i++;
        }
        if (i >= n) fail('a regular expression is never closed');
        i++;
        while (i < n && isWord(src[i])) i++;
        const text = src.slice(s, i);
        w.emit(text, s, !strip);
        tok('re', text);
      } else if (isWordStart(c)) {
        const s = i; i++;
        while (i < n && isWord(src[i])) i++;
        const text = src.slice(s, i);
        w.emit(text, s, !strip);
        tok('word', text);
      } else if (/[0-9]/.test(c) || (c === '.' && /[0-9]/.test(src[i + 1] || ''))) {
        const s = i; i++;
        while (i < n && (/[0-9A-Za-z_.]/.test(src[i]) || ((src[i] === '+' || src[i] === '-') && /[eE]/.test(src[i - 1]) && !/^0[xX]/.test(src.slice(s, i))))) i++;
        const text = src.slice(s, i);
        w.emit(text, s, !strip);
        tok('num', text);
      } else {
        if (c === '{') depth++;
        else if (c === '}') { if (depth === 0 && untilBrace) return; depth--; }
        const two = src.slice(i, i + 2);
        const text = (two === '++' || two === '--') ? two : c;
        w.emit(text, i, !strip);
        tok('punc', text);
        i += text.length;
      }
    }
    if (untilBrace) fail('a template expression is never closed');
  }
  code(true, false);
  const done = w.finish();
  return { code: done.code, lines: done.lines, tokens };
}

/* ---------- CSS ---------- */
function stripCss(src) {
  const n = src.length;
  const w = writer(src, 'css');
  const tokens = [];
  let i = 0;
  while (i < n) {
    const c = src[i];
    if (/\s/.test(c)) {
      const s = i;
      while (i < n && /\s/.test(src[i])) i++;
      if (src.slice(s, i).includes('\n')) w.nl = true; else w.sp = true;
    } else if (c === '/' && src[i + 1] === '*') {
      const s = i;
      const e = src.indexOf('*/', i + 2);
      if (e === -1) throw new Error('stripCss: a comment is never closed');
      i = e + 2;
      if (src.slice(s, i).includes('\n')) w.nl = true; else w.sp = true;
    } else if (c === '"' || c === "'") {
      const s = i; i++;
      while (i < n && src[i] !== c) { if (src[i] === '\\') i++; i++; }
      i++;
      const text = src.slice(s, i);
      w.emit(text, s);
      tokens.push('str:' + text);
    } else if (/^url\(/i.test(src.slice(i, i + 4)) && !/^url\(\s*["']/i.test(src.slice(i, i + 12))) {
      const s = i;
      i = src.indexOf(')', i) + 1;
      if (i === 0) throw new Error('stripCss: a url( is never closed');
      const text = src.slice(s, i);
      w.emit(text, s);
      tokens.push('url:' + text);
    } else if (/[A-Za-z0-9_\-\\\u0080-￿]/.test(c)) {
      const s = i;
      while (i < n && /[A-Za-z0-9_\-\\\u0080-￿]/.test(src[i])) { if (src[i] === '\\') i++; i++; }
      const text = src.slice(s, i);
      w.emit(text, s);
      tokens.push('word:' + text);
    } else {
      w.emit(c, i);
      tokens.push('punc:' + c);
      i++;
    }
  }
  const done = w.finish();
  return { code: done.code, lines: done.lines, tokens };
}

/* ---------- the line map (source map version 3, one segment per output line) ---------- */
const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
function vlq(num) {
  let v = num < 0 ? ((-num) << 1) | 1 : num << 1;
  let s = '';
  do { let d = v & 31; v >>>= 5; if (v) d |= 32; s += B64[d]; } while (v);
  return s;
}
function sourceMap(lines, file, source) {
  let pl = 0, pc = 0;
  const segs = lines.map(([l, c]) => { const s = '' + vlq(0) + vlq(0) + vlq(l - pl) + vlq(c - pc); pl = l; pc = c; return s; });
  return JSON.stringify({ version: 3, file, sources: [source], names: [], mappings: segs.join(';') });
}
/* the reverse, for the test: [[sourceLine, sourceCol], ...] one per output line */
function readMap(json) {
  const m = JSON.parse(json);
  let pl = 0, pc = 0;
  return m.mappings.split(';').map((seg) => {
    const nums = []; let shift = 0, val = 0;
    for (const ch of seg) {
      const d = B64.indexOf(ch);
      val += (d & 31) << shift;
      if (d & 32) shift += 5; else { nums.push(val & 1 ? -(val >> 1) : val >> 1); val = 0; shift = 0; }
    }
    pl += nums[2]; pc += nums[3];
    return [pl, pc];
  });
}

/* ---------- the whole job ---------- */
function strip(kind, src) {
  const r = kind === 'css' ? stripCss(src) : stripJs(src);
  /* check the work: the output reads back as the same words, signs and strings, and the code still parses */
  const back = kind === 'css' ? stripCss(r.code) : stripJs(r.code);
  if (back.tokens.length !== r.tokens.length || back.tokens.some((t, k) => t !== r.tokens[k])) throw new Error('strip ' + kind + ': the output does not read back as the source');
  if (back.code !== r.code) throw new Error('strip ' + kind + ': stripping the output again changed it');
  if (kind === 'js') new vm.Script(r.code, { filename: 'stripped.js' });
  return r;
}

if (require.main === module) {
  const [kind, from, to, mapFile] = process.argv.slice(2);
  if (!/^(js|css)$/.test(kind || '') || !from || !to || !mapFile) { console.error('usage: node scripts/stripApp.js <js|css> <source file> <built file> <map file>'); process.exit(2); }
  const src = fs.readFileSync(from, 'utf8');
  const r = strip(kind, src);
  fs.mkdirSync(path.dirname(mapFile), { recursive: true });
  fs.writeFileSync(to, r.code);
  fs.writeFileSync(mapFile, sourceMap(r.lines, path.basename(to), from));
  console.log('stripped ' + from + ': ' + Buffer.byteLength(src) + ' -> ' + Buffer.byteLength(r.code) + ' bytes');
}

module.exports = { strip, stripJs, stripCss, sourceMap, readMap };
