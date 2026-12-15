#!/usr/bin/env node
/* The one "done" ping: tells the coordinator bot a piece of work is ready (or failed) so nobody has to poll.
 *
 * claude-run.yml runs this in its last job (a fresh runner that never held Claude's checkout), and
 * scripts/sweepUnreported.js reuses the pieces for the daily sweep. Plain Node, no packages, no LLM.
 *
 * Reads from the environment, never the command line:
 *   SITEPLUMB_WORK_READY_SECRET  the webhook secret (sent as a Bearer header, never printed)
 *   GH_TOKEN, REPO, BRANCH       which PR to look for (the run branch)
 *   JOB_RESULT, TIMED_OUT, WIP_BRANCH, RUN_URL   how the Claude job ended
 *   PING_URL   the webhook address. Not kept in this public repo: the workflow reads it from the repo
 *              variable SITEPLUMB_WORK_READY_URL (Settings, Secrets and variables, Actions, Variables)
 *   FINAL_MESSAGE   what Claude ended with, as ONE JSON string from the Claude job's output. Read only
 *              through an env: line, never put into a command. Masked and cut again here.
 *   WAIT_SECONDS, POLL_SECONDS, PR_FIND_SECONDS   tests override these
 * Body: {source,item,status,pr_url,checks,files,run_url} (+ note, wip_branch, final_message when there is one).
 *   status: ready | failed | no_pr | timeout (auto_merged is for the later auto-merge PR)
 *   checks: pass | fail | none
 * Exit 0 when the ping was accepted (HTTP 2xx), 1 when it was not, so a lost ping shows red.
 */
'use strict';
const http = require('http');
const https = require('https');
const { execFileSync } = require('child_process');
const finalMessage = require('./claudeRunFinalMessage.js');

const MAX_FILES = 50;
const NO_FINAL_MESSAGE = '(no final message was captured from this run)';
const BRANCH_OK = /^[A-Za-z0-9._/-]{1,200}$/;

/* The rolled-up answer for a PR's checks. `gh pr checks --json name,bucket` gives one bucket each:
 * pass, fail, pending, skipping, cancel. A fail beats pending: no reason to keep waiting. */
function checksVerdict(items) {
  const b = (items || []).map((c) => String(c && (c.bucket || c.state) || '').toLowerCase());
  if (!b.length) return 'none';
  if (b.some((x) => x === 'fail' || x === 'cancel')) return 'fail';
  if (b.some((x) => x === 'pending')) return 'pending';
  return 'pass';
}

function decideStatus({ jobResult, timedOut, pr, checks }) {
  if (timedOut) return 'timeout';
  if (jobResult && jobResult !== 'success') return 'failed';
  if (!pr) return 'no_pr';
  if (checks === 'fail') return 'failed';
  return 'ready';
}

const itemName = (branch) => String(branch || '').replace(/^claude\//, '') || 'unknown';

function buildBody({ source, item, status, prUrl, checks, files, runUrl, note, wipBranch, finalMessage: final }) {
  const body = {
    source,
    item,
    status,
    pr_url: prUrl || null,
    checks,
    files: (files || []).map(String).slice(0, MAX_FILES),
    run_url: runUrl || null,
  };
  if (note) body.note = note;
  if (wipBranch) body.wip_branch = wipBranch;
  if (final) body.final_message = final;
  return body;
}

/* POST the body. The secret goes in a header inside this process, so it is in no argument list, no log
 * and no error text. Never throws. Resolves { ok, code?, why? }. */
function post({ url, secret, body, timeoutMs }) {
  return new Promise((resolve) => {
    if (!secret) return resolve({ ok: false, why: 'no secret was given, so nothing was sent' });
    let u;
    try { u = new URL(url); } catch (e) { return resolve({ ok: false, why: 'the webhook address is missing or is not a URL' }); }
    const data = JSON.stringify(body);
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.request(u, {
      method: 'POST',
      timeout: timeoutMs || 15000,
      headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data), Authorization: 'Bearer ' + secret },
    }, (res) => {
      res.resume();
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, code: res.statusCode }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, why: 'timed out' }); });
    req.on('error', (e) => resolve({ ok: false, why: String(e && e.code || 'could not connect') }));
    req.end(data);
  });
}

/* gh, run without a shell. */
function realGh(args) {
  return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 });
}

/* `gh pr checks` exits non-zero while checks are pending or failing but still prints the JSON, so a
 * failed call that printed JSON is a normal answer. Anything else gives the fallback. */
function json(gh, args, fallback) {
  let out;
  try { out = gh(args); } catch (e) { out = e && typeof e.stdout === 'string' ? e.stdout : ''; }
  try { return JSON.parse(out || 'null') || fallback; } catch (e) { return fallback; }
}

const MARKER = (sha) => `<!-- siteplumb-ping sha=${sha} -->`;

/* Poll until the PR's checks are finished or the deadline passes. Returns { checks, note }. */
async function waitForChecks({ gh, sleep, now, repo, number, waitMs, pollMs }) {
  const start = now();
  let verdict = 'none';
  for (;;) {
    const items = json(gh, ['pr', 'checks', String(number), '--repo', repo, '--json', 'name,bucket'], []);
    verdict = checksVerdict(items);
    if (verdict === 'pass' || verdict === 'fail') return { checks: verdict };
    // 'none' just after the PR opens usually means the checks have not been queued yet: wait as for pending.
    if (now() - start >= waitMs) {
      return verdict === 'pending' ? { checks: 'none', note: 'checks were still running when the wait ended' } : { checks: 'none' };
    }
    await sleep(pollMs);
  }
}

async function run(env, deps) {
  const d = Object.assign({ gh: realGh, sleep: (ms) => new Promise((r) => setTimeout(r, ms)), now: Date.now, log: (m) => console.log(m) }, deps || {});
  const num = (v, def) => (/^[0-9]+$/.test(String(v || '')) ? Number(v) : def);
  const secret = env.SITEPLUMB_WORK_READY_SECRET || '';
  const repo = env.REPO || '';
  const branch = env.BRANCH || '';
  if (!secret) { d.log('ping: no SITEPLUMB_WORK_READY_SECRET is set, so nothing was sent'); return 1; }
  if (!/^https?:\/\//.test(env.PING_URL || '')) { d.log('ping: no webhook address. Add the repo variable SITEPLUMB_WORK_READY_URL (Settings, Secrets and variables, Actions, Variables); nothing was sent'); return 1; }
  if (branch && !BRANCH_OK.test(branch)) { d.log('ping: the branch name has characters a branch name should not have; nothing was sent'); return 1; }
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) { d.log('ping: REPO is not owner/name; nothing was sent'); return 1; }
  const timedOut = env.TIMED_OUT === 'true';
  const jobResult = env.JOB_RESULT || '';

  // Find the PR the run opened. Give the push a moment to show up when the run says it worked.
  let pr = null;
  if (branch) {
    const findMs = num(env.PR_FIND_SECONDS, 60) * 1000;
    const t0 = d.now();
    for (;;) {
      const list = json(d.gh, ['pr', 'list', '--repo', repo, '--head', branch, '--state', 'open', '--json', 'number,url,headRefOid', '--limit', '1'], []);
      if (list && list[0]) { pr = list[0]; break; }
      if (timedOut || jobResult !== 'success' || d.now() - t0 >= findMs) break;
      await d.sleep(5000);
    }
  }

  let checks = 'none';
  let note = '';
  let files = [];
  if (pr) {
    const w = await waitForChecks({ gh: d.gh, sleep: d.sleep, now: d.now, repo, number: pr.number, waitMs: num(env.WAIT_SECONDS, 1500) * 1000, pollMs: num(env.POLL_SECONDS, 30) * 1000 });
    checks = w.checks;
    note = w.note || '';
    const view = json(d.gh, ['pr', 'view', String(pr.number), '--repo', repo, '--json', 'files'], { files: [] });
    files = ((view && view.files) || []).map((f) => f.path);
  }

  const status = decideStatus({ jobResult, timedOut, pr, checks });
  const body = buildBody({ source: 'github', item: itemName(branch), status, prUrl: pr && pr.url, checks, files, runUrl: env.RUN_URL, note, wipBranch: env.WIP_BRANCH, finalMessage: finalMessage.fromOutput(env.FINAL_MESSAGE, env) || NO_FINAL_MESSAGE });
  const r = await post({ url: env.PING_URL, secret, body });
  if (!r.ok) { d.log(`ping: NOT delivered (${r.code ? 'HTTP ' + r.code : r.why}); the daily sweep will report this PR`); return 1; }
  d.log(`ping: sent once (status ${status}, checks ${checks}, HTTP ${r.code})`);
  // A marker on the PR tells the daily sweep this head commit was already reported.
  if (pr) {
    try { d.gh(['pr', 'comment', String(pr.number), '--repo', repo, '--body', `${MARKER(pr.headRefOid)}\nDone ping sent (${status}, checks ${checks}).`]); } catch (e) { d.log('ping: sent, but could not leave the marker comment'); }
  }
  return 0;
}

if (require.main === module) {
  run(process.env).then((c) => process.exit(c), (e) => { console.log('ping: failed unexpectedly: ' + String(e && e.message || e).replace(/Bearer\s+\S+/g, 'Bearer ***')); process.exit(1); });
}
module.exports = { checksVerdict, decideStatus, buildBody, itemName, post, run, realGh, json, MARKER, waitForChecks };
