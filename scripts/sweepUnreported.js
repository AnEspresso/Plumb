#!/usr/bin/env node
/* Daily sweep: ping for any open PR whose checks have finished and that nobody was pinged about.
 * A plain script (no LLM, no usage cost). The bot runs it on a schedule; it is also safe to run by hand.
 *
 *   node scripts/sweepUnreported.js [--dry-run]
 *
 * Since rollout step 5 (12/16) the notifier (scripts/claudeNotify.js) sends the coordinator wake, and this sweep is
 * only a backstop for one week, then it is retired on the box. It still reads the same marker: the notifier's marker
 * comment carries the siteplumb-ping marker after a wake for a ready or failed pull request, and leaves it out when the
 * wake was refused, so this sweep reports exactly the pull requests the notifier could not.
 * "Not yet pinged" = this PR number + head SHA is not in the ledger and the PR has no marker comment
 * for that SHA (the notifier leaves one after it wakes the coordinator). A new head commit is a new thing to report.
 * The ledger is a small text file outside the repo (default /workspace/siteplumb-pinged.txt, one line
 * per ping: number sha time source); the box launcher writes to it too. Needs the webhook secret in
 * ROUTINE_WEBHOOK_SECRET_C8A6F3B36ADE (never printed) and the webhook address in SITEPLUMB_WORK_READY_URL
 * or the file ~/.config/siteplumb/work-ready-url (the address is not kept in this public repo).
 * --dry-run lists what it would do and needs neither.
 * Exit 0 when nothing failed, 1 when a ping was refused (the next sweep tries it again).
 */
'use strict';
const fs = require('fs');
const path = require('path');
const ping = require('./workReadyPing.js');

const DEFAULT_LEDGER = '/workspace/siteplumb-pinged.txt';
const URL_FILE = path.join(process.env.HOME || '/home/box', '.config', 'siteplumb', 'work-ready-url');
const SECRET_VAR = 'ROUTINE_WEBHOOK_SECRET_C8A6F3B36ADE';

function readLedger(file) {
  try {
    return new Set(fs.readFileSync(file, 'utf8').split('\n').map((l) => l.trim().split(/\s+/).slice(0, 2).join(' ')).filter((k) => k.includes(' ')));
  } catch (e) { return new Set(); }
}

async function sweep(env, argv, deps) {
  const d = Object.assign({ gh: ping.realGh, log: (m) => console.log(m) }, deps || {});
  const dry = (argv || []).includes('--dry-run');
  const secret = env[SECRET_VAR] || '';
  const ledgerFile = env.SWEEP_LEDGER || DEFAULT_LEDGER;
  const repoArgs = env.REPO ? ['--repo', env.REPO] : [];
  if (!dry && !secret) { d.log(`sweep: ${SECRET_VAR} is not set, so nothing was sent`); return 1; }
  let url = env.PING_URL || env.SITEPLUMB_WORK_READY_URL || '';
  if (!url) { try { url = fs.readFileSync(env.WORK_READY_URL_FILE || URL_FILE, 'utf8').trim(); } catch (e) { url = ''; } }
  if (!dry && !/^https?:\/\//.test(url)) { d.log('sweep: no webhook address (set SITEPLUMB_WORK_READY_URL or write ~/.config/siteplumb/work-ready-url), so nothing was sent'); return 1; }

  const prs = ping.json(d.gh, ['pr', 'list', ...repoArgs, '--state', 'open', '--json', 'number,url,headRefName,headRefOid', '--limit', '100'], null);
  if (!Array.isArray(prs)) { d.log('sweep: could not list the open pull requests (is gh signed in?)'); return 1; }
  const seen = readLedger(ledgerFile);
  let failed = 0;
  let sent = 0;
  for (const pr of prs) {
    const tag = `#${pr.number} ${String(pr.headRefOid).slice(0, 7)} ${pr.headRefName}`;
    if (seen.has(`${pr.number} ${pr.headRefOid}`)) { d.log(`${tag}: already pinged`); continue; }
    const checks = ping.checksVerdict(ping.json(d.gh, ['pr', 'checks', String(pr.number), ...repoArgs, '--json', 'name,bucket'], []));
    if (checks === 'pending') { d.log(`${tag}: checks still running, left for a later sweep`); continue; }
    if (checks === 'none') { d.log(`${tag}: no checks yet, left for a later sweep`); continue; }
    const comments = (ping.json(d.gh, ['pr', 'view', String(pr.number), ...repoArgs, '--json', 'comments'], { comments: [] }) || {}).comments || [];
    if (comments.some((c) => String(c.body || '').includes(ping.MARKER(pr.headRefOid)))) { d.log(`${tag}: already pinged by its run`); continue; }
    const status = checks === 'fail' ? 'failed' : 'ready';
    if (dry) { d.log(`${tag}: would ping (${status}, checks ${checks})`); continue; }
    const files = (((ping.json(d.gh, ['pr', 'view', String(pr.number), ...repoArgs, '--json', 'files'], { files: [] }) || {}).files) || []).map((f) => f.path);
    const body = ping.buildBody({ source: 'box', item: `sweep:${pr.headRefName}`, status, prUrl: pr.url, checks, files, runUrl: null });
    const r = await ping.post({ url, secret, body });
    if (!r.ok) { failed++; d.log(`${tag}: ping NOT delivered (${r.code ? 'HTTP ' + r.code : r.why}); the next sweep tries again`); continue; }
    try {
      fs.mkdirSync(path.dirname(ledgerFile), { recursive: true });
      fs.appendFileSync(ledgerFile, `${pr.number} ${pr.headRefOid} ${new Date().toISOString()} sweep\n`);
    } catch (e) { d.log(`${tag}: pinged, but the ledger could not be written (${e.code || e.message}), so the next sweep may ping it again`); }
    seen.add(`${pr.number} ${pr.headRefOid}`);
    sent++;
    d.log(`${tag}: pinged (${status}, checks ${checks})`);
  }
  d.log(`sweep: ${dry ? 'dry run, nothing sent' : `${sent} ping${sent === 1 ? '' : 's'} sent`}${failed ? `, ${failed} refused` : ''}`);
  return failed ? 1 : 0;
}

if (require.main === module) {
  sweep(process.env, process.argv.slice(2)).then((c) => process.exit(c), (e) => { console.log('sweep: failed unexpectedly: ' + String(e && e.message || e)); process.exit(1); });
}
module.exports = { sweep, DEFAULT_LEDGER, readLedger };
