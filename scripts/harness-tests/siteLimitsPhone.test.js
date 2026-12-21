#!/usr/bin/env node
/* Offline guard for the pitch-a.html phone scroll (M6). The real measure is scripts/siteScroll.js (needs Chrome, runs
 * in the QA browser job). This one needs no browser, so it also runs in the guard and in workflow-guard.yml.
 *
 * The bug: .limits was set to 3 columns by a plain rule that came AFTER the 1-column rule inside
 * @media(max-width:820px), so on a 390px phone the 3 columns won and the page scrolled 111px sideways.
 * The rule: a 3-column .limits may only exist inside @media(min-width:821px).
 */
'use strict';
const fs = require('fs');
const path = require('path');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const css = fs.readFileSync(path.join(__dirname, '..', '..', 'site.css'), 'utf8').replace(/\/\*[\s\S]*?\*\//g, '');

/* walk the file; for each rule that sets .limits columns, note the @media it sits in (null at top level) */
const found = [];
let i = 0;
while (i < css.length) {
  const open = css.indexOf('{', i);
  if (open < 0) break;
  const head = css.slice(i, open).trim();
  if (head.startsWith('@media')) {
    let depth = 1; let j = open + 1;
    while (j < css.length && depth) { if (css[j] === '{') depth++; else if (css[j] === '}') depth--; j++; }
    const inner = css.slice(open + 1, j - 1);
    for (const m of inner.matchAll(/(^|\})\s*([^{}]*\.limits\s*)\{([^}]*)\}/g)) found.push({ media: head.replace(/\s+/g, ''), body: m[3] });
    i = j;
  } else {
    const close = css.indexOf('}', open);
    if (/(^|,)\s*\.limits\s*$/.test(head)) found.push({ media: null, body: css.slice(open + 1, close) });
    i = close + 1;
  }
}

const three = found.filter((r) => /grid-template-columns:\s*repeat\(\s*3\b/.test(r.body));
t('site.css sets a 3-column .limits somewhere', three.length > 0);
for (const r of three) t('a 3-column .limits sits inside @media(min-width:821px), not at the top level', r.media === '@media(min-width:821px)', 'found in ' + (r.media || 'no media query'));
t('the phone rule still sets .limits to 1 column under 821px', found.some((r) => r.media === '@media(max-width:820px)' && /grid-template-columns:\s*1fr/.test(r.body)));

if (fails) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }
console.log('\nall .limits phone checks passed');
