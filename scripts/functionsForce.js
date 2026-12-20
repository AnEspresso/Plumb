#!/usr/bin/env node
/* Decides whether the Deploy Cloud Functions workflow may pass --force, so a newly retried trigger deploys
 * without a manual tick while a deleted function still needs inputs.force.
 *
 * Why: the Firebase CLI asks before it (a) deletes a function that is live but gone from the code and (b) adds a
 * retry policy to a trigger. Non-interactive, both stop the deploy unless --force is passed, and --force answers
 * both questions yes. So --force is safe exactly when nothing would be deleted. This script computes that:
 *   deletions = functions live in the project (firebase functions:list --json) that are not in the code
 *               (the manifest the Firebase SDK writes, the same discovery the CLI runs).
 *   - Force ticked by Peter: pass --force (he chose it).
 *   - No deletions: pass --force (only retry policies and the like are left to answer yes to).
 *   - Any deletion, force not ticked: stop with the names. Nothing is deleted.
 *   - Either list missing or unreadable: no --force (the old safe behaviour). A retry change then stops the
 *     deploy with the CLI message, which is a loud stop, never a silent delete.
 *
 * Run: node scripts/functionsForce.js --deployed live.json --manifest manifest.json [--ticked true|false]
 * Prints the plan, writes force=--force or force= to $GITHUB_OUTPUT when set. Exit 1 only for the deletion stop.
 */
'use strict';
const fs = require('fs');

const DEFAULT_REGION = 'us-central1'; // the CLI default when a function names no region

const key = (id, region) => String(id || '').toLowerCase() + '@' + String(region || DEFAULT_REGION).toLowerCase();

/* The code's functions from the SDK manifest: { endpoints: { name: { region: [..] } } }. Null when it has none. */
function localKeys(manifest) {
  const eps = manifest && typeof manifest === 'object' && manifest.endpoints;
  if (!eps || typeof eps !== 'object') return null;
  const out = new Set();
  Object.keys(eps).forEach((id) => {
    const r = eps[id] && eps[id].region;
    (Array.isArray(r) && r.length ? r : [r]).forEach((region) => out.add(key(id, region)));
  });
  return out.size ? out : null;
}

/* The live functions from `firebase functions:list --json`: { result: [{ id, region }] } or a bare array. Null when unreadable. */
function deployedKeys(listed) {
  const rows = Array.isArray(listed) ? listed : listed && Array.isArray(listed.result) ? listed.result : null;
  if (!rows) return null;
  const out = new Map();
  for (const r of rows) {
    if (!r || typeof r.id !== 'string' || !r.id) return null; // a row we cannot name is a list we cannot trust
    out.set(key(r.id, r.region), r.id + (r.region ? ' (' + r.region + ')' : ''));
  }
  return out;
}

/* -> { force: bool, stop: bool, deletions: [label], why: string } */
function decide({ deployed, manifest, ticked }) {
  const live = deployedKeys(deployed);
  const local = localKeys(manifest);
  if (ticked) return { force: true, stop: false, deletions: [], why: 'force was ticked, so --force is passed' };
  if (!live) return { force: false, stop: false, deletions: [], why: 'the list of live functions could not be read, so no --force (a retry change will stop the deploy with a message)' };
  if (!local) return { force: false, stop: false, deletions: [], why: 'the code lists no functions, so no --force' };
  const deletions = [...live.entries()].filter(([k]) => !local.has(k)).map(([, label]) => label).sort();
  if (deletions.length) return { force: false, stop: true, deletions, why: 'these live functions are not in the code and would be deleted: ' + deletions.join(', ') + '. Re-run the workflow with force ticked only if that is intended' };
  return { force: true, stop: false, deletions: [], why: 'no live function is missing from the code, so --force only answers yes to a new retry policy' };
}

function readJson(p) {
  try { return JSON.parse(fs.readFileSync(p, 'utf8')); } catch (_) { return null; }
}

function main(argv, env) {
  const arg = (n) => { const i = argv.indexOf('--' + n); return i >= 0 ? argv[i + 1] : undefined; };
  const d = decide({
    deployed: arg('deployed') ? readJson(arg('deployed')) : null,
    manifest: arg('manifest') ? readJson(arg('manifest')) : null,
    ticked: arg('ticked') === 'true',
  });
  console.log((d.stop ? 'STOP: ' : 'functions force: ') + d.why);
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, 'force=' + (d.force ? '--force' : '') + '\n');
  return d.stop ? 1 : 0;
}

if (require.main === module) process.exit(main(process.argv.slice(2), process.env));
module.exports = { decide, localKeys, deployedKeys, key };
