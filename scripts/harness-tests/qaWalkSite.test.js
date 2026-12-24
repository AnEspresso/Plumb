#!/usr/bin/env node
/* The engines walk (app/qa-walk.js) still finds the website parts it measures (#496).
 *
 * Why: #491 replaced the home page and changed no file under app/, so QA (the only place the walk runs) never ran on it. The walk
 * still looked for the old header (header.nav .nav-cta, #nav) and hero (.b-hero), got null and crashed, and the next app PR (#496)
 * went red for a change it did not make. This test runs in the guard on every pull request, website-only ones included, and reads
 * the selectors from qa-walk.js itself, so a home page change that drops one fails here first.
 *
 * Run: node scripts/harness-tests/qaWalkSite.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');

const ROOT = path.join(__dirname, '..', '..');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const { SITE } = require(path.join(ROOT, 'app', 'qa-walk.js'));
t('qa-walk.js names the website parts it measures (SITE)', !!SITE && typeof SITE === 'object');
if (!SITE) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }

const doc = new JSDOM(fs.readFileSync(path.join(ROOT, 'index.html'), 'utf8')).window.document;
const one = (sel) => doc.querySelectorAll(sel).length === 1;
['header', 'cta', 'heroBtn'].forEach((k) => t('index.html has exactly one ' + k + ' (' + SITE[k] + ')', typeof SITE[k] === 'string' && one(SITE[k]),
  typeof SITE[k] === 'string' ? doc.querySelectorAll(SITE[k]).length + ' found' : 'not a selector'));

const cta = typeof SITE.cta === 'string' && doc.querySelector(SITE.cta);
const words = cta ? [...cta.querySelectorAll('span')].map((s) => s.textContent.trim()) : [];
t('the header button carries the phone words "' + SITE.ctaPhone + '"', words.includes(SITE.ctaPhone), JSON.stringify(words));
t('the header button carries the desktop words "' + SITE.ctaDesk + '"', words.includes(SITE.ctaDesk), JSON.stringify(words));
t('the header button sits inside the header', !!cta && typeof SITE.header === 'string' && !!cta.closest(SITE.header));
const hero = typeof SITE.heroBtn === 'string' && doc.querySelector(SITE.heroBtn);
t('the hero main button reads "' + SITE.heroLabel + '"', !!hero && hero.textContent.trim() === SITE.heroLabel, hero ? hero.textContent.trim() : 'missing');
t('the hero main button opens the example build', !!hero && hero.getAttribute('href') === '/app/?demo=1', hero ? hero.getAttribute('href') : 'missing');

/* the walk must read the page only through SITE, or this test would not see what it measures */
const WALK = fs.readFileSync(path.join(ROOT, 'app', 'qa-walk.js'), 'utf8');
const s12 = WALK.slice(WALK.indexOf('/* ── S12: the website ── */'), WALK.indexOf('/* ── S17: sign-in on a desktop ── */'));
t('the S12 website block is where this test looks for it', s12.length > 0);
const literal = [...s12.matchAll(/document\.(?:querySelector(?:All)?|getElementById)\(\s*(['"`])/g)].length;
t('the S12 website block finds the page parts only through SITE, never a literal selector', s12.length > 0 && literal === 0, literal + ' literal selector(s)');

if (fails) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }
console.log('\nall qa-walk website checks passed');
