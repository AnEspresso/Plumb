#!/usr/bin/env node
/* S1 (visual audit 2026-12-20): clay (--alert) is only for a blocked or overdue item. Plain counts, open work, a due date that
 * is not late yet and a crew "Waiting" pill read in ink (--attn). When everything is red, nothing is, and a homeowner looking
 * over the builder's shoulder sees a wall of alarms.
 *
 * This is the clay-usage check. It reads the CSS (app/plumb.css) and the Money row in app/plumb.html and fails when
 *   - a normal-state selector (the list below: the book card count, rail and pill, the house sheet "still need you" strip and
 *     "Still open" head, the next-up aside, the crew Waiting pill, the "N open" count in the house switcher, the homeowner "needs your OK" heads and the
 *     "N new" permit count) takes clay again, or goes missing from the CSS,
 *   - the Money "$ due" aside turns clay without an overdue invoice behind it,
 *   - the real alert selectors (.is-blocked, .is-overdue, and the overdue invoice chip and packet due line) lose their clay.
 * A new normal state that must stay out of clay goes in NORMAL. Pure Node, no network. Run: node scripts/harness-tests/clayUsage.test.js
 */
'use strict';
const { pageSource } = require('../../app/appfile.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };

const CLAYISH = /--clay\b|--alert\b|--clay-ink\b|--clay-\d|--ov-tint|#B0604A|#A0533F|176\s*,\s*96\s*,\s*74|176\s*,\s*80\s*,\s*60|178\s*,\s*104\s*,\s*80/i;

/* Every selector the audit named as a normal state. Each must exist as a rule and must not mention clay. */
const NORMAL = [
  '.ov-card.attn',
  '.ov-open',
  '.ov-hero.attn .hn',
  '#overview .ov-card.attn::before',
  '#overview .ov-card .ov-hero',
  '#overview .ov-card .ov-hero .hn',
  '#overview .ov-card .ov-hero .hl',
  'body.own #houseScrim .pkt-strip.warn::before',
  'body.own #houseScrim .pkt-strip.warn .st',
  'body.own #houseScrim .pkt-open .h',
  'body.shell #clBody .pkt-strip.warn::before',
  'body.shell #clBody .pkt-strip.warn .st',
  'body.shell #svBody .pkt-strip.warn::before',
  'body.shell #svBody .pkt-strip.warn .st',
  'body.shell #clBody .pkt-open .h',
  'body.shell #svBody .pkt-open .h',
  'body.shell #clBody .cl-needs',
  '.sw-open',
  '.cl-needs .cn-h',
  '.jc-new',
];
/* Any rule whose selector holds one of these (and is not the sage "clean" variant) is a normal state wherever it is written. */
const NORMAL_ANYWHERE = [/\.ov-open(?![\w-])(?!\.clean)/, /\.ov-hero(?![\w-])(?!\.clean)/, /\.ov-card\.attn/];
/* The real alerts keep clay. */
const ALERT = ['.is-blocked', '.is-overdue', '.inv-chip.overdue', '.pkt-due.over'];

const html = pageSource();
const css = (html.match(/<style[^>]*>[\s\S]*?<\/style>/g) || []).join('\n').replace(/<\/?style[^>]*>/g, '').replace(/\/\*[\s\S]*?\*\//g, '');

/* Flat rule list: a @media wrapper is skipped, its inner rules are read one by one. */
const rules = [];
const re = /([^{}]+)\{([^{}]*)\}/g;
let m;
while ((m = re.exec(css))) {
  const body = m[2];
  m[1].split(',').forEach((sel) => {
    const s = sel.replace(/\s+/g, ' ').trim().replace(/^@media[^{]*$/, '');
    if (s) rules.push({ sel: s, body });
  });
}
const withSel = (sel) => rules.filter((r) => r.sel === sel);

/* #709: the Next crew link row left the book, so no rule of its may come back (clay or otherwise). */
t('the removed Next crew link row has no rule left', rules.every((r) => !/\.ny-next-row/.test(r.sel)));

NORMAL.forEach((sel) => {
  const hits = withSel(sel);
  t('normal state exists: ' + sel, hits.length > 0);
  const bad = hits.filter((r) => CLAYISH.test(r.body));
  t('normal state is not clay: ' + sel, bad.length === 0, bad.map((r) => r.body).join(' | '));
});
NORMAL_ANYWHERE.forEach((rx) => {
  const bad = rules.filter((r) => rx.test(r.sel) && CLAYISH.test(r.body));
  t('no clay anywhere on ' + rx, bad.length === 0, bad.map((r) => r.sel + '{' + r.body + '}').join(' | '));
});
ALERT.forEach((sel) => {
  const hits = withSel(sel);
  t('alert keeps clay: ' + sel, hits.length > 0 && hits.some((r) => CLAYISH.test(r.body)));
});

/* The two roles are named in the tokens. */
t('--attn is ink in :root', /--attn:\s*var\(--ink\)/.test(css));
t('--alert is clay in :root', /--alert:\s*var\(--clay-ink\)/.test(css));
t('.is-overdue and .is-blocked read --alert', withSel('.is-overdue').concat(withSel('.is-blocked')).every((r) => /var\(--alert\)/.test(r.body)) && withSel('.is-overdue').length > 0);

/* Money: "$ due" is clay only when an invoice is overdue; due on Dec 27 and not late yet stays ink. */
const dueLine = html.split('\n').find((l) => /' due':'Paid up'/.test(l)) || '';
t('Money due row found', dueLine !== '');
t('Money due is not tied to the plain warn class', !/' warn'/.test(dueLine), dueLine.trim().slice(0, 200));
t('Money due turns alert only for an overdue invoice', /invOverdue/.test(dueLine) && /is-overdue/.test(dueLine));

/* Crew house list: the Waiting pill is the ink pill, never a clay class. */
const waitLine = html.split('\n').find((l) => /'Cleared':'Waiting'/.test(l)) || '';
t('Crew Waiting pill found', waitLine !== '');
t('Crew Waiting pill carries no clay or alert class', !/c-clay|bg-clay|is-overdue|is-blocked|\bwarn\b/.test(waitLine), waitLine.trim());

if (fails) { console.log('\n' + fails + ' clay-usage check(s) failed'); process.exit(1); }
console.log('\nclay usage ok');
