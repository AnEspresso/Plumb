#!/usr/bin/env node
/* Every kind of record the app syncs says what happens when two phones change the same one.
 *
 * Each list in SYNC_COLLS (app/plumb.js) has a rule, `two`, and the sync code reads it:
 *   'notes'   the saved copy stays, and this phone's version is kept in Field Notes (or in the day's log)
 *   'money'   the saved copy stays, and this phone's version is kept in Money (Kept versions), seen only with Money
 *   'server'  the saved copy stays and nothing is kept, with the reason in `why`
 * Before, a list got a rule only when somebody remembered to add its name to the code that keeps versions. This check reads
 * app/plumb.js and fails when
 *   - a list has no rule, or one the sync code does not know, or 'server' with no reason,
 *   - a list a builder without Money cannot read is kept in Field Notes, or the rule and KEEP_NOTES disagree,
 *   - a 'money' list has no words for its kept version (KEEP_CAP; a selection's two amount lists share _keepSel),
 *   - the sync code stops reading the rule.
 * The planted cases at the end prove it can fail. Pure Node, no network. Run: node scripts/harness-tests/twoDeviceRule.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const SRC = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'plumb.js'), 'utf8');
const RULES = ['notes', 'money', 'server'];
/* code without comments, so a comment that names a rule is not a rule. Strings stay. */
const bare = (src) => src.replace(/\/\*[\s\S]*?\*\//g, '').replace(/(^|\s)\/\/[^\n]*/g, '$1');

function problems(source) {
  const src = bare(source), bad = [];
  const body = (/\nconst SYNC_COLLS=\[([\s\S]*?)\n\];/.exec(src) || [])[1];
  if (!body) return ['no SYNC_COLLS list: this check no longer reads it'];
  let lists;
  try { lists = new Function('return [' + body + ']')(); } catch (e) { return ['SYNC_COLLS does not read as a list: ' + e.message]; }
  if (lists.length < 14) bad.push('SYNC_COLLS has only ' + lists.length + ' lists: this check no longer reads it right');
  const notes = ((/const KEEP_NOTES=\[([^\]]*)\]/.exec(src) || [])[1] || '').split(',').map((x) => x.trim().replace(/^'|'$/g, ''));
  const words = (/\nconst KEEP_CAP=\{([^\n]*)\};/.exec(src) || [])[1] || '';
  const fn = (/function syncCollsFor\(role\)\{[\s\S]*?\n\}/.exec(src) || [''])[0];
  const hidden = [...fn.slice(fn.indexOf('const job=')).matchAll(/c\.sub!=='(\w+)'/g)].map((m) => m[1]);
  if (new Set(hidden).size < 7) bad.push('syncCollsFor names only ' + new Set(hidden).size + ' lists hidden from a builder without Money: this check no longer reads it right');
  for (const c of lists) {
    if (!RULES.includes(c.two)) { bad.push(c.sub + (c.two === undefined ? ' does not say what happens when two phones change the same record: add two: ' + RULES.map((r) => "'" + r + "'").join(', ') : ' has a rule the sync code does not know: ' + c.two)); continue; }
    if (c.two === 'server' && !(typeof c.why === 'string' && c.why.trim().length >= 20)) bad.push(c.sub + " keeps nothing (two:'server') and does not say why");
    if (c.two === 'notes' && hidden.includes(c.sub)) bad.push(c.sub + ' would be kept in Field Notes, which a builder without Money reads');
    if (c.two === 'notes' && c.sub !== 'logs' && !notes.includes(c.sub)) bad.push(c.sub + ' says Field Notes, and KEEP_NOTES does not have it');
    if (c.two === 'money' && notes.includes(c.sub)) bad.push(c.sub + ' says Money, and KEEP_NOTES would put it in Field Notes');
    if (c.two === 'money' && !c.joined && !new RegExp('(?:^|,)\\s*' + c.sub + ':').test(words)) bad.push(c.sub + ' is kept in Money and has no words for it in KEEP_CAP');
  }
  const uses = [['the listener keeps money versions by the rule', /const cap=c\.two==='money'\?KEEP_CAP\[c\.sub\]:null/], ['the listener keeps notes versions by the rule', /if\(idx>=0&&c\.two==='notes'\)/],
    ['a booking is merged by parts, and days two people both changed are kept in Field Notes', /if\(c\.sub==='bk'&&idx>=0\)\{nr=this\._bkMerge\(/],
    ['the lost answer of a save is read for every list that keeps a version', /if\(rec==null\|\|c\.two==='server'\|\|c\.joined\)return false/], ['a selection\u2019s amounts are kept', /this\._keepSel\(p,sid,p\.selections\[i\]/]];
  for (const [what, re] of uses) if (!re.test(src)) bad.push('no longer true in the sync code: ' + what);
  return bad;
}

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || !extra ? '' : '\n       ' + extra)); if (!ok) fails++; };
const now = problems(SRC);
t('app/plumb.js: every kind of synced record says what happens when two phones change it, and the sync code follows it', !now.length, now.join('\n       '));

/* planted: each of these is the mistake this check is for */
if (!now.length) {
  const plant = (label, from, to, says) => { const src = SRC.replace(from, to), bad = problems(src); t('planted, ' + label + ': the check fails', src !== SRC && bad.some((b) => says.test(b)), src === SRC ? 'the text it changes is gone from app/plumb.js: update this case' : 'it said: ' + (bad.join(' | ') || 'nothing')); };
  plant('a new list with no rule', '\nconst SYNC_COLLS=[', "\nconst SYNC_COLLS=[\n  {f:'permits2',sub:'permits2',key:r=>String(r.id)},", /^permits2 does not say/);
  plant('costs without its rule', /(sub:'costs',key:r=>String\(r\.id\)),two:'money'/, '$1', /^costs does not say/);
  plant('costs kept in Field Notes', /(sub:'costs',key:r=>String\(r\.id\)),two:'money'/, "$1,two:'notes'", /^costs would be kept in Field Notes/);
  plant('a rule nobody knows', /(sub:'draws',key:r=>String\(r\.id\)),two:'money'/, "$1,two:'maybe'", /^draws has a rule the sync code does not know/);
  plant('nothing kept, and no reason', /(sub:'costs',key:r=>String\(r\.id\)),two:'money'/, "$1,two:'server'", /^costs keeps nothing/);
  plant('no words for a kept cost', /(\nconst KEEP_CAP=\{[^\n]*?),\s*costs:\w+/, '$1', /^costs is kept in Money and has no words/);
  plant('a list named by hand again', "const cap=c.two==='money'?KEEP_CAP[c.sub]:null", "const cap=c.sub==='inv'?KEEP_CAP.inv:null", /money versions by the rule/);
}
console.log(fails ? 'twoDeviceRule: FAIL (' + fails + ')' : 'twoDeviceRule: PASS');
process.exit(fails ? 1 : 0);
