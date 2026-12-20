#!/usr/bin/env node
/* Tests for scripts/functionsForce.js and how the Deploy Cloud Functions workflow uses it.
 * Run: node scripts/harness-tests/functionsForce.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const { decide, localKeys, deployedKeys } = require('../functionsForce.js');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };

const mf = (...ids) => ({ endpoints: Object.fromEntries(ids.map((i) => [i, { region: ['us-central1'] }])) });
const live = (...ids) => ({ result: ids.map((id) => ({ id, region: 'us-central1' })) });

/* the case this change is for: same functions, one gained a retry policy */
let d = decide({ deployed: live('a', 'b'), manifest: mf('a', 'b'), ticked: false });
t('a retry-only change (same functions) passes --force', d.force && !d.stop && d.deletions.length === 0);
d = decide({ deployed: live('a'), manifest: mf('a', 'newOne'), ticked: false });
t('a brand new function passes --force (nothing deleted)', d.force && !d.stop);
d = decide({ deployed: [], manifest: mf('a'), ticked: false });
t('a first deploy (nothing live) passes --force', d.force && !d.stop);

/* the guard that must stay */
d = decide({ deployed: live('a', 'gone'), manifest: mf('a'), ticked: false });
t('a removed function stops the deploy and names it', d.stop && !d.force && d.deletions.join() === 'gone (us-central1)' && /gone/.test(d.why), JSON.stringify(d));
d = decide({ deployed: live('a', 'gone'), manifest: mf('a', 'retried'), ticked: false });
t('a deletion next to a retry change still stops', d.stop && !d.force);
d = decide({ deployed: live('a', 'gone'), manifest: mf('a'), ticked: true });
t('force ticked lets the deletion through', d.force && !d.stop);
d = decide({ deployed: live('a'), manifest: { endpoints: { a: { region: ['europe-west1'] } } }, ticked: false });
t('the same name moved to another region counts as a deletion', d.stop && d.deletions.length === 1, JSON.stringify(d));
d = decide({ deployed: live('QbConnect'), manifest: mf('qbconnect'), ticked: false });
t('names compare without case (the live list may lower-case them)', d.force && !d.stop);

/* fail closed: a list we cannot read never adds --force */
d = decide({ deployed: null, manifest: mf('a'), ticked: false });
t('an unreadable live list passes no --force', !d.force && !d.stop);
d = decide({ deployed: { result: [{ region: 'us-central1' }] }, manifest: mf('a'), ticked: false });
t('a live row with no id passes no --force', !d.force && !d.stop);
d = decide({ deployed: live('a'), manifest: null, ticked: false });
t('a missing manifest passes no --force', !d.force && !d.stop);
d = decide({ deployed: live('a'), manifest: { endpoints: {} }, ticked: false });
t('an empty manifest passes no --force and is not read as "delete everything then force"', !d.force);
t('localKeys and deployedKeys reject junk', localKeys(null) === null && localKeys('x') === null && deployedKeys({}) === null && deployedKeys('x') === null);
t('a bare array of live rows is read too', deployedKeys([{ id: 'a', region: 'us-central1' }]).size === 1);

/* the command line: exit code and the GITHUB_OUTPUT line */
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ff-'));
const w = (n, o) => { const p = path.join(dir, n); fs.writeFileSync(p, JSON.stringify(o)); return p; };
const run = (deployed, manifest, ticked) => {
  const out = path.join(dir, 'out-' + Math.random());
  const r = spawnSync(process.execPath, [path.join(__dirname, '..', 'functionsForce.js'), '--deployed', w('d.json', deployed), '--manifest', w('m.json', manifest), '--ticked', ticked], { env: Object.assign({}, process.env, { GITHUB_OUTPUT: out }), encoding: 'utf8' });
  return { code: r.status, out: fs.existsSync(out) ? fs.readFileSync(out, 'utf8') : '', log: r.stdout };
};
let r = run(live('a'), mf('a'), 'false');
t('cli: retry-only exits 0 and writes force=--force', r.code === 0 && r.out === 'force=--force\n', JSON.stringify(r));
r = run(live('a', 'gone'), mf('a'), 'false');
t('cli: a deletion exits 1 and writes no --force', r.code === 1 && r.out === 'force=\n' && /STOP/.test(r.log), JSON.stringify(r));
r = run(live('a', 'gone'), mf('a'), 'true');
t('cli: a deletion with force ticked exits 0 and writes force=--force', r.code === 0 && r.out === 'force=--force\n', JSON.stringify(r));

/* the workflow must use it, and must never hard-code --force */
const wf = fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'workflows', 'deploy-functions.yml'), 'utf8');
const lines = wf.split('\n').filter((l) => !/^\s*#/.test(l));
t('workflow runs the helper before the deploy', /scripts\/functionsForce\.js/.test(wf) && wf.indexOf('functionsForce.js') < wf.indexOf('deploy --only functions'));
t('workflow passes the ticked input to the helper', /--ticked "\$FORCE_TICKED"/.test(wf) && /FORCE_TICKED:\s*\$\{\{\s*inputs\.force\s*\}\}/.test(wf));
t('workflow deploy takes --force only from the helper output', /FORCE:\s*\$\{\{\s*steps\.plan\.outputs\.force\s*\}\}/.test(wf) && !lines.some((l) => /--force/.test(l) && !/steps\.plan\.outputs|description:|- name: Plan --force/.test(l)));
t('workflow still has no hard-coded force on the deploy line', !/deploy --only functions[^\n]*--force/.test(wf));

console.log(fails ? `\nfunctionsForce: FAIL (${fails})` : '\nfunctionsForce: PASS');
process.exit(fails ? 1 : 0);
