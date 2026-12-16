#!/usr/bin/env node
/* Starts the one automatic retry of a Claude run, and starts a run that a usage limit blocked once the reset time
 * has passed. Run by claude-resume.yml, a workflow GitHub starts when a Claude run ends and once an hour. Plain Node,
 * no packages, no LLM, no secrets: its only power is the job token (actions write) used to start claude-run.yml.
 *
 * The request is the artifact `claude-request` that claude-run.yml's retry job left (scripts/claudeRetry.js,
 * scripts/lib/claudeRequest.js). Rules:
 *   - a retry request is started once, with the same inputs and retry=true; the request is deleted after;
 *   - a blocked request waits for its `until` time ("blocked until T"); the hourly run starts it when T has passed;
 *   - nothing starts while another Claude run is waiting in the queue (a new one would replace it, a GitHub rule);
 *   - only ONE request starts per pass, the oldest, for the same reason;
 *   - a request that is not valid is deleted and never started; nothing here ever sets retry=false on a retry.
 *
 * Reads from the environment: REPO, GH_TOKEN, EVENT_NAME, WF_ID (the run that ended), MODE (dry), REFUSALS_DIR (where
 * the count of refusals is written for the workflow to upload), and nothing else.
 * Exit 0 when nothing was wrong, and also when GitHub refused a dispatch the first or second time in a row: the request
 * is only deleted after a good dispatch, so the next pass tries again, and that is a warning in the log with the reason
 * GitHub gave. The third refusal in a row for the same request exits 1 (a red job and an alert that says the resume could
 * not start a Claude run), the same three strikes as the queue (RULES.maxStartRefusals in scripts/lib/longRunLedger.js);
 * the request is kept, and every later refusal is red too. The count lives in the artifact claude-resume-refusals, which
 * the workflow uploads after each pass. If the count cannot be read or saved the job goes red, never a silent green.
 * Exit 1 also when GitHub refused a list or a delete (a red job, so GitHub emails Peter).
 * Every input is sent as a string (scripts/lib/dispatchInputs.js): a JSON boolean is not a type the dispatch API takes.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFileSync } = require('child_process');
const request = require('./lib/claudeRequest.js');
const { inputsBody, refusalWhy } = require('./lib/dispatchInputs.js');
const { RULES } = require('./lib/longRunLedger.js');

// The count of refused starts, kept between passes as a small artifact the workflow uploads (a pass is a fresh process).
const COUNT_ARTIFACT = 'claude-resume-refusals';
const COUNT_FILE = 'refusals.json';

const REPO_OK = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const ID_OK = /^[0-9]{1,20}$/;

/* gh, run without a shell. `input` goes to stdin (the brief never goes in an argument list). */
function realGh(args, input) {
  return execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'], timeout: 120000, maxBuffer: 16 * 1024 * 1024 });
}
/* The counts left by the last pass, as { "<request artifact id>": refusals in a row }. A missing or damaged file is no
 * counts. Throws when GitHub cannot be asked, so the caller can go red and never fall back to a silent green. */
function readCounts(d, repo) {
  const list = parse(d.gh(['api', `repos/${repo}/actions/artifacts?name=${COUNT_ARTIFACT}&per_page=100`]), {}).artifacts;
  const newest = (Array.isArray(list) ? list : []).filter((x) => x && x.name === COUNT_ARTIFACT && !x.expired && x.workflow_run && ID_OK.test(String(x.workflow_run.id)))
    .sort((x, y) => (Date.parse(y.created_at) || 0) - (Date.parse(x.created_at) || 0) || Number(y.id) - Number(x.id))[0];
  if (!newest) return {};
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-refusals-'));
  try {
    d.gh(['run', 'download', String(newest.workflow_run.id), '--repo', repo, '--name', COUNT_ARTIFACT, '-D', dir]);
    const raw = parse(fs.readFileSync(path.join(dir, COUNT_FILE), 'utf8'), {});
    const out = {};
    Object.keys(raw).forEach((k) => { if (ID_OK.test(k) && Number.isInteger(raw[k]) && raw[k] > 0) out[k] = Math.min(raw[k], RULES.maxStartRefusals); });
    return out;
  } catch (e) {
    if (e && e.code === 'ENOENT') return {};
    throw e;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}
const parse = (s, fallback) => { try { return JSON.parse(s || 'null') || fallback; } catch (e) { return fallback; } };

async function run(env, deps) {
  const d = Object.assign({ gh: realGh, now: Date.now, log: (m) => console.log(m) }, deps || {});
  const repo = env.REPO || '';
  if (!REPO_OK.test(repo)) { d.log('resume: REPO is not owner/name; nothing was started'); return 1; }
  const event = env.EVENT_NAME || '';
  const dry = env.MODE === 'dry';
  const now = d.now();
  let code = 0;

  let list;
  try {
    if (event === 'workflow_run') {
      if (!ID_OK.test(env.WF_ID || '')) { d.log('resume: WF_ID is not a run id; nothing was started'); return 1; }
      list = parse(d.gh(['api', `repos/${repo}/actions/runs/${env.WF_ID}/artifacts?per_page=100`]), {}).artifacts;
    } else if (event === 'schedule' || event === 'workflow_dispatch') {
      list = parse(d.gh(['api', `repos/${repo}/actions/artifacts?name=${request.ARTIFACT}&per_page=100`]), {}).artifacts;
    } else { d.log('resume: nothing to do for this event'); return 0; }
  } catch (e) { d.log('resume: could not list the requests (GitHub refused)'); return 1; }
  if (!Array.isArray(list)) { d.log('resume: could not read the list of requests'); return 1; }
  const mine = list.filter((a) => a && a.name === request.ARTIFACT && !a.expired && a.workflow_run && ID_OK.test(String(a.workflow_run.id)) && ID_OK.test(String(a.id)));
  if (!mine.length) { d.log('resume: no request is waiting'); return 0; }

  const del = (a) => {
    try { d.gh(['api', '-X', 'DELETE', `repos/${repo}/actions/artifacts/${a.id}`]); return true; } catch (e) { d.log(`resume: could not delete request ${a.id}, so it may start again at the next pass`); code = 1; return false; }
  };

  // Read every request, drop the ones that can never run, and keep the rest in the order they became due.
  const ready = [];
  for (const a of mine) {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-request-'));
    let req = null; let why = '';
    try {
      d.gh(['run', 'download', String(a.workflow_run.id), '--repo', repo, '--name', request.ARTIFACT, '-D', dir]);
      const v = request.validate(JSON.parse(fs.readFileSync(path.join(dir, request.FILE), 'utf8')));
      if (v.ok) req = v.req; else why = v.why;
    } catch (e) { why = 'the request file could not be read'; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    if (!req) { d.log(`resume: request ${a.id} is not valid (${why}); it is dropped and nothing starts from it`); if (!dry) del(a); continue; }
    const due = req.kind === 'blocked' ? Date.parse(req.until) : Date.parse(a.created_at) || now;
    if (due > now) { d.log(`resume: request ${a.id} is blocked until ${req.until}; waiting`); continue; }
    ready.push({ a, req, due });
  }
  if (!ready.length) return code;
  ready.sort((x, y) => x.due - y.due);
  const { a, req } = ready[0];
  if (ready.length > 1) d.log(`resume: ${ready.length} requests are due; starting the oldest now and the rest at the next pass`);

  if (dry) { d.log(`resume: would start claude-run.yml for request ${a.id} (${req.kind}, retry=${req.retry}); dry run, nothing started`); return code; }
  // A new run would replace one that is already waiting for its turn (GitHub keeps only one pending run per group).
  try {
    for (const file of ['claude-run.yml', 'claude-issue.yml']) {
      for (const status of ['queued', 'pending']) {
        const runs = parse(d.gh(['api', `repos/${repo}/actions/workflows/${file}/runs?status=${status}&per_page=5`]), {}).workflow_runs;
        if (Array.isArray(runs) && runs.length) { d.log('resume: another Claude run is waiting in the queue, so nothing was started (a new one would replace it); the request stays for the next pass'); return code; }
      }
    }
  } catch (e) { d.log('resume: could not read the queue, so nothing was started; the request stays for the next pass'); return 1; }
  try {
    d.gh(['workflow', 'run', 'claude-run.yml', '--repo', repo, '--ref', 'main', '--json'], inputsBody({ prompt: req.prompt, model: req.model, effort: req.effort, branch: req.branch, retry: req.retry }));
  } catch (e) {
    const why = refusalWhy(e);
    // Count the refusals of this same request in a row. Before the third the request is kept and the hourly pass tries
    // again, so it is a warning and not a failed job (a red job for one stray refusal fired a false alarm). On the third
    // the job goes red, so Peter is told right away that work stopped (the same three strikes as the queue).
    let counts;
    try {
      if (!env.REFUSALS_DIR) throw new Error('REFUSALS_DIR is not set');
      counts = readCounts(d, repo);
    } catch (e2) {
      d.log(`::error::resume: GitHub refused to start claude-run.yml (${why}), and the resume could not read the refusal count (${refusalWhy(e2)}), so it cannot tell how many times in a row; the request stays`);
      return 1;
    }
    const n = Math.min((counts[a.id] || 0) + 1, RULES.maxStartRefusals);
    const next = { [a.id]: n };
    mine.forEach((x) => { if (x.id !== a.id && counts[x.id]) next[x.id] = counts[x.id]; });
    try {
      fs.mkdirSync(env.REFUSALS_DIR, { recursive: true });
      fs.writeFileSync(path.join(env.REFUSALS_DIR, COUNT_FILE), JSON.stringify(next));
    } catch (e3) {
      d.log(`::error::resume: GitHub refused to start claude-run.yml (${why}), and the resume could not save the refusal count, so it would start again from one; the request stays`);
      return 1;
    }
    if (n < RULES.maxStartRefusals) {
      d.log(`::warning::resume: GitHub refused to start claude-run.yml (${why}); the request stays and is tried again at the next pass (refusal ${n} of ${RULES.maxStartRefusals})`);
      return code;
    }
    d.log(`::error::resume: could not start a Claude run. GitHub refused ${RULES.maxStartRefusals} passes in a row (${why}). Request ${a.id} is kept with its brief and no work will start until it is fixed or deleted.`);
    return 1;
  }
  d.log(`resume: started claude-run.yml (${req.kind}, retry=${req.retry}) from request ${a.id}`);
  del(a);
  return code;
}

if (require.main === module) {
  run(process.env).then((c) => process.exit(c), (e) => { console.log('resume: failed unexpectedly: ' + String(e && e.message || e)); process.exit(1); });
}
module.exports = { run };
