#!/usr/bin/env node
/* Tests for scripts/prTitleCheck.js: no version number in a pull request title, and the pre-push check runs it.
 * Run: node scripts/harness-tests/prTitleCheck.test.js */
'use strict';
const { titleVersion } = require('../prTitleCheck.js');
const P = require('../prePush.js');
let fails = 0;
const t = (label, ok) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) fails++; };
t('a title with 2.614.0 is caught', titleVersion('Fix notes (2.614.0)') === '2.614.0');
t('a title with a version in the middle is caught', titleVersion('Bump to 2.620.1 for crew links') === '2.620.1');
t('a plain title passes', titleVersion('Drop stale versions from PR titles') === null);
t('an empty title passes', titleVersion('') === null && titleVersion(undefined) === null);
t('a number like 44 points or 3.5 passes', titleVersion('Tap 44 points, 3.5 inches') === null);
t('the pre-push check runs it when a title is given', P.plan([], { title: 'x' }).some((s) => (s.cmd || []).join(' ').includes('prTitleCheck.js')));
process.exit(fails ? 1 : 0);
