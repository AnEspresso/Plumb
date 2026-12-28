#!/usr/bin/env node
/* #678 (ease-of-use audit 2026-12-26, section 5 check 6): the app never says "sent" by itself. With no signal a Field Note said
 * "Note sent" when it was only on the phone. One helper, toastSent in app/plumb.js, picks the words from the connection, so any
 * other toast( that can end in "sent" fails here.
 *
 * It reads text only, comments included: words kept in a variable first and shown later are not followed.
 * Pure Node, no network. Run: node scripts/harness-tests/sentWord.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.join(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };

/* Every toast( or toastAction( call with a piece of text that closes the message with the word sent: 'Note sent',
 * kind.n+' sent', ok?'Sent':'No'. Text with more after it (no+' sent to '+who) and a comparison (r==='sent') are fine. */
function sentToasts(src) {
  const out = [];
  const re = /\btoast(?:Action)?\(/g;
  let m;
  while ((m = re.exec(src))) {
    let depth = 1, i = re.lastIndex;
    while (i < src.length && depth > 0) {
      const c = src[i];
      if (c === '(') depth++;
      else if (c === ')') depth--;
      else if (c === "'" || c === '"' || c === '`') {
        const from = i++;
        while (i < src.length && src[i] !== c) i += src[i] === '\\' ? 2 : 1;
        const text = src.slice(from + 1, i);
        const compared = /[=!]==?\s*$/.test(src.slice(Math.max(0, from - 6), from));
        if (/\bsent[.!]?\s*$/i.test(text) && !compared && /^\s*[):,;]/.test(src.slice(i + 1, i + 20))) {
          out.push('line ' + src.slice(0, m.index).split('\n').length + ': ' + src.slice(m.index, i + 2).replace(/\s+/g, ' '));
        }
      }
      i++;
    }
  }
  return out;
}

/* the check itself, on small made-up lines */
const found = (s) => sentToasts(s).length;
t('finds a plain "Note sent"', found("toast('Note sent');") === 1);
t('finds the line this check is for', found("closeSheet();toast(kind.issue?(kind.n+' logged'):(kind.n+' sent'));") === 1);
t('finds it with a full stop, in a template, and in either half of a choice', found("toast('Sent.');toast(`${n} sent`);toast(ok?'Sent':'Not yet');") === 3);
t('finds it in a toast with a button', found("toastAction('Note sent','Undo',f);") === 1);
t('leaves words that go on after sent', found("toast('New link sent, check your email');toast(no+' sent to '+who);") === 0);
t('leaves a comparison with a status', found("toast(r==='sent'?'Thanks':'Saved');toast((r!=='sent')?'a':'b');") === 0);
t('leaves the helper', found("toastSent(kind.n+' sent');") === 0);

for (const f of ['app/plumb.js', 'app/plumb.html', 'app/p.html']) {
  const bad = sentToasts(read(f));
  t(f + ': only toastSent says "sent"', bad.length === 0, bad.join(' | '));
}

/* the helper, run with and without signal */
const code = read('app/plumb.js');
const helper = (code.match(/^function toastSent\([^\n]*$/gm) || []);
const words = (code.match(/^const SAVED_HERE='([^'\n]*)';/m) || [])[1];
t('one helper picks the words', helper.length === 1, helper.length + ' found');
t('the no-signal words are the ones in docs/voice.md, written once', !!words && read('docs/voice.md').includes('`' + words + '`') && code.split(words).length === 2, words);
const say = (navigator) => {
  if (!helper.length) return 'no helper';
  let said = '';
  new Function('toast', 'navigator', 'SAVED_HERE', helper[0] + '\ntoastSent("Note sent");')((x) => { said = x; }, navigator, words);
  return said;
};
t('with signal it says what was sent', say({ onLine: true }) === 'Note sent', say({ onLine: true }));
t('with no signal it says the note is saved here', !!words && say({ onLine: false }) === words, say({ onLine: false }));

process.exit(fails ? 1 : 0);
