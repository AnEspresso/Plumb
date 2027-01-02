#!/usr/bin/env node
/* A crew named O'Brien Electric could not be tapped in two lists (full test, Jan 1 2027): the name sat between quotes in an
 * onclick, cleaned for the page with esc() or with its apostrophes swapped by hand, and the browser turned it back into an
 * apostrophe before the tap ran. app/plumb.js has two helpers that hold any words: jsId(x) in an onclick, goStr(x) in a go string.
 * So a value written between quotes in a tap may only be an id, a code, a file address or a fixed key. Anything else fails here.
 *
 * It reads text only: words put in a variable first are not followed, so a variable is allowed only by a name in KEYS.
 * Pure Node, no network. Run: node scripts/harness-tests/namesInTaps.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };

/* what may sit between quotes: something that ends in an id, a code, a key or a file address, or one of these short names,
 * each an id or a word from a fixed list in the app */
const FIELD = /(?:^|[.[\]'"| +({$}])(?:id|pid|bid|sid|tid|code|key|fileId|fileUrl|docUrl|k|h|data-group)['"\])} ]*$/;
const KEYS = ['id', 'uid', 'sid', 'pid', 'st', 't', 'tr', 'm', 'i', 'url', 'inbox', 'iso', 'tok', 'type', 'field', 'trade', 'tradeId', 'editId', '_selFilter', "role==='client'?'client':'sub'", 'invPayKey(inv,pm)', 'o[0]'];
function bare(x) {
  let v = x.trim(), was;
  do {
    was = v;
    const m = v.match(/^(?:esc|String)\((.*)\)$/) || v.match(/^\((.*)\)$/);
    if (m) v = m[1].trim();
    v = v.replace(/\s*\|\|\s*(?:''|"")$/, '');
  } while (v !== was);
  return v;
}
function allowed(x) {
  const v = bare(x);
  return KEYS.includes(v) || (!/replace\(/.test(v) && FIELD.test(v));
}

/* every value written between quotes as an argument: \''+x+'\'  '${x}'  '"+x+"' */
function quoted(src) {
  const out = [];
  src.split('\n').forEach((l, n) => {
    if (/^const PLUMB_VERSION=/.test(l)) return;   /* the changelog */
    for (const re of [/[(,]\s*\\''\s*\+\s*(.+?)\s*\+\s*'\\'(?=\s*[),])/g, /[(,]\s*'\$\{(.+?)\}'(?=\s*[),])/g, /[(,]\s*'"\s*\+\s*(.+?)\s*\+\s*"'(?=\s*[),])/g]) {
      let m;
      while ((m = re.exec(l))) out.push({ line: n + 1, x: m[1] });
    }
  });
  return out;
}
const bad = (src) => quoted(src).filter((q) => !allowed(q.x)).map((q) => 'line ' + q.line + ': ' + q.x);

/* the check itself, on small made-up lines */
t('finds a name cleaned for the page', bad("h+='<i onclick=\"idleBook(\\''+esc(n.name)+'\\')\">';").length === 1);
t('finds one in a template', bad("`<i onclick=\"go('${o.pid}','${esc(o.sub)}')\">`").length === 1);
t('finds apostrophes swapped or dropped by hand', bad("`<i onclick=\"add('${cat.replace(/'/g,\"\\\\'\")}')\">`").length === 1 && bad("`go('${String(o.id).replace(/'/g,'')}')`").length === 1);
t('finds a variable it does not know', bad("go='openCalCrew(\\''+who+'\\','+day+')';").length === 1 && bad("\"openCalCrew('\"+nm+\"',\"+day+\")\"").length === 1);
t('leaves ids, codes and file addresses', bad("`a('${p.id}','${esc(d.fileId||'')}','${esc(String(l.id))}')`;'b(\\''+String(b.id)+'\\',\\''+esc(inv.code)+'\\')'").length === 0);
t('leaves the two helpers', bad("`a(${jsId(n.name)})`;'b('+jsId(x.name)+')';`c('${p.id}',${goStr(o.sub)})`").length === 0);

const src = fs.readFileSync(path.join(ROOT, 'app/plumb.js'), 'utf8');
const found = bad(src);
t('the app still has taps for it to read', quoted(src).length > 150, String(quoted(src).length));
t('app/plumb.js: typed words in a tap go through jsId or goStr', found.length === 0, found.join(' | '));
if (fails) { console.error(fails + ' failed'); process.exit(1); }
