#!/usr/bin/env node
/* Tests for scripts/lib/dispatchInputs.js: what the two run starters send to GitHub and what they log when it refuses.
 * Run: node scripts/harness-tests/dispatchInputs.test.js
 */
'use strict';
const { inputsBody, refusalWhy } = require('../lib/dispatchInputs.js');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };

const b = JSON.parse(inputsBody({ prompt: 'p', model: 'sonnet', retry: true, label: 'x' }));
t('a boolean input is sent as the text true', b.retry === 'true' && b.prompt === 'p' && b.label === 'x');
t('every value in the body is a string', Object.values(JSON.parse(inputsBody({ a: 1, b: false, c: 'x', d: true }))).every((v) => typeof v === 'string'));
t('an input that is not set is left out', !('x' in JSON.parse(inputsBody({ x: undefined, y: null, z: 'a' }))) && !('y' in JSON.parse(inputsBody({ y: null }))));
t('refusalWhy: the first line of the gh error', refusalWhy({ stderr: '\nHTTP 422: Workflow does not have workflow_dispatch trigger\nmore' }) === 'HTTP 422: Workflow does not have workflow_dispatch trigger');
t('refusalWhy: no stderr falls back to the message, and nothing at all to a plain line', refusalWhy(new Error('boom')) === 'boom' && refusalWhy(null) === 'no reason given');
t('refusalWhy: a token is hidden and the line is cut short', !/ghp_abc123/.test(refusalWhy({ stderr: 'bad ghp_abc123 here' })) && refusalWhy({ stderr: 'x'.repeat(500) }).length === 200);

console.log(fails ? `\ndispatchInputs: FAIL (${fails})` : '\ndispatchInputs: PASS');
process.exit(fails ? 1 : 0);
