#!/usr/bin/env node
/* A kept version of an amount ("Your version: ...") lives in Money, never in Field Notes.
 *
 * When two phones change one record, the server's copy stays and the other is kept. Every builder on the house reads the house's
 * notes, and not every builder has Money, so a kept amount goes to a list only builders with Money read. This check reads
 * app/plumb.js and fails when
 *   - a list the app hides from a builder without Money (syncCollsFor), or the house contract total, is in KEEP_NOTES (the
 *     records whose kept version is a Field Note), or KEPT_SUB names a list such a builder reads,
 *   - a kept version is put on the house other than by keepPut, which picks the list from what kind of record it is,
 *   - keepNote is called without naming the record it came from, or an amount's words (invKeepCap, drawKeepCap, selMoneyCap, costKeepCap)
 *     are used for a record that is kept as a Field Note.
 * The planted cases at the end prove it can fail. Pure Node, no network. Run: node scripts/harness-tests/keptAmounts.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'plumb.js'), 'utf8');
const AMOUNT_WORDS = /\b(?:invKeepCap|drawKeepCap|selMoneyCap|costKeepCap|fmtMoney)\(/;

/* code without comments, so a comment that names a function is not a call. Strings stay. */
const bare = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');
const listOf = (src, name) => { const m = new RegExp('const ' + name + '=\\[([^\\]]*)\\]').exec(src); return m ? m[1].split(',').map((x) => x.trim().replace(/^'|'$/g, '')).filter(Boolean) : null; };

/* the arguments of each call of fn in src, split at the top level */
function calls(src, fn) {
  const out = [], re = new RegExp('(?<!function )\\b' + fn + '\\(', 'g');
  for (let m; (m = re.exec(src));) {
    const args = []; let depth = 0, q = '', from = re.lastIndex, i = from;
    for (; i < src.length; i++) {
      const c = src[i];
      if (q) { if (c === '\\') i++; else if (c === q) q = ''; continue; }
      if (c === "'" || c === '"' || c === '`') q = c;
      else if ('([{'.includes(c)) depth++;
      else if (')]}'.includes(c)) { if (!depth) break; depth--; }
      else if (c === ',' && !depth) { args.push(src.slice(from, i).trim()); from = i + 1; }
    }
    args.push(src.slice(from, i).trim());
    out.push({ args, before: src.slice(Math.max(0, m.index - 60), m.index), text: src.slice(m.index, i + 1) });
  }
  return out;
}

function problems(source) {
  const src = bare(source), bad = [];
  const notes = listOf(src, 'KEEP_NOTES'), sub = (/const KEPT_SUB='(\w+)'/.exec(src) || [])[1];
  if (!notes) return ['no KEEP_NOTES list: nothing says which kept versions are Field Notes'];
  if (!sub) return ['no KEPT_SUB: nothing says where a kept amount goes'];
  const fn = (/function syncCollsFor\(role\)\{[\s\S]*?\n\}/.exec(src) || [''])[0];
  const builder = fn.slice(fn.indexOf('const job=')), hidden = [...new Set([...builder.matchAll(/c\.sub!=='(\w+)'/g)].map((m) => m[1]))];
  if (hidden.length < 7) bad.push('syncCollsFor names only ' + hidden.length + ' lists hidden from a builder without Money: this check no longer reads it right');
  for (const k of hidden.concat('contractC')) if (notes.includes(k)) bad.push(k + ' is in KEEP_NOTES: its kept version would be a Field Note every builder reads');
  if (!hidden.includes(sub)) bad.push('KEPT_SUB is ' + sub + ', a list a builder without Money reads');
  if (!/function keepNote\(p,of,cap,more\)\{[^\n]*\n\s*if\(KEEP_NOTES\.indexOf\(of\)<0\)return keptRec\(of,/.test(src)) bad.push('keepNote no longer sends every record outside KEEP_NOTES to Money');
  if (!/function keepPut\(p,n\)\{const f=n\.kind==='kept'\?'mailReview':'items';/.test(src) || !new RegExp("\\{f:'mailReview',sub:'" + sub + "'").test(src)) bad.push('keepPut no longer puts a kept amount in the list KEPT_SUB names');
  for (const c of calls(src, 'keepNote')) {
    if (c.args.length < 3) { bad.push('keepNote without the record it came from: ' + c.text.slice(0, 90)); continue; }
    if (/unshift\($|push\($/.test(c.before) && !/\b(?:out|conf\.add)\.push\($/.test(c.before)) bad.push('a kept version is put on a list by hand, not by keepPut: ' + (c.before.slice(-30) + c.text).slice(0, 110));
    const of = /^'(\w+)'$/.exec(c.args[1]);
    if (of && notes.includes(of[1]) && AMOUNT_WORDS.test(c.args[2])) bad.push('an amount in a kept Field Note: ' + c.text.slice(0, 110));
  }
  if (!/\nfunction costKeepCap\(p,r,o\)\{/.test(src)) bad.push('costKeepCap is gone: nothing says what a kept budget line, logged cost or contract reads as');
  for (const c of calls(src, 'this\\._keepSay')) if (c.args.length < 7) bad.push('_keepSay without the record it came from: ' + c.text.slice(0, 90));
  for (const c of calls(src, 'this\\._keepSay')) { const of = /^'(\w+)'$/.exec(c.args[2]); if (of && notes.includes(of[1]) && AMOUNT_WORDS.test(c.args[3])) bad.push('an amount in a kept Field Note: ' + c.text.slice(0, 110)); }
  for (const v of ['conf\\.add', 'stageKept', 'notes']) if (new RegExp('\\b' + v + '\\.forEach\\(n=>\\{p\\.items\\.unshift\\(n\\)').test(src)) bad.push(v.replace('\\', '') + ' goes straight into the notes, not through keepPut');
  return bad;
}

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || !extra ? '' : '\n       ' + extra)); if (!ok) fails++; };
const now = problems(SRC);
t('app/plumb.js: every kept amount goes to Money, and every kept version goes through keepPut', !now.length, now.join('\n       '));

/* planted: each of these is the mistake this check is for */
if (!now.length) {
  const plant = (label, from, to) => { const has = typeof from === 'string' ? SRC.includes(from) : from.test(SRC); const src = SRC.replace(from, to); t('planted, ' + label + ': the check fails', has && src !== SRC && problems(src).length > 0, has ? 'it passed' : 'the text it changes is gone from app/plumb.js: update this case'); };
  plant('payment stages kept as a Field Note', "const KEEP_NOTES=[", "const KEEP_NOTES=['draws',");
  plant('budget lines, logged costs and contracts kept as Field Notes', "const KEEP_NOTES=[", "const KEEP_NOTES=['costs',");
  plant('a budget line’s words in a note about a document', 'function keepPut(p,n){', "function oops(p,v){keepPut(p,keepNote(p,'docs',costKeepCap(p,v)));}\nfunction keepPut(p,n){");
  plant('the contract total kept as a Field Note', "const KEEP_NOTES=[", "const KEEP_NOTES=['contractC',");
  plant('kept amounts moved to the notes list', /const KEPT_SUB='\w+'/, "const KEPT_SUB='items'");
  plant('a kept version put straight into the notes', 'function keepPut(p,n){', "function oops(p,v){p.items.unshift(keepNote(p,'inv',invKeepCap(v)));}\nfunction keepPut(p,n){");
  plant('an invoice’s words in a note about a document', 'function keepPut(p,n){', "function oops(p,v){keepPut(p,keepNote(p,'docs',invKeepCap(v)));}\nfunction keepPut(p,n){");
  plant('a kept version that does not say what it came from', 'function keepPut(p,n){', "function oops(p,v){keepPut(p,keepNote(p,invKeepCap(v)));}\nfunction keepPut(p,n){");
  plant('keepPut putting everything in the notes', "n.kind==='kept'?'mailReview':'items'", "'items'");
  plant('keepNote defaulting to a Field Note', 'if(KEEP_NOTES.indexOf(of)<0)return keptRec(', 'if(of===\'inv\')return keptRec(');
}
console.log(fails ? 'keptAmounts: FAIL (' + fails + ')' : 'keptAmounts: PASS');
process.exit(fails ? 1 : 0);
