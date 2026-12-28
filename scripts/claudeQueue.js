#!/usr/bin/env node
/* The long-run engine: works through a list of issues one after another, inside a window, with no one watching, and
 * ends with ONE digest. Plan: docs/plans/long-runs.md (sections 2 to 8). Run by .github/workflows/claude-queue.yml,
 * a workflow GitHub starts from the form (workflow_dispatch), when a Claude run ends (workflow_run) and twice an hour.
 * Plain Node, no packages, no LLM: its only power is the job token (write the
 * ledger issue, close a replaced pull request) plus the narrow dispatch token (start claude-run.yml only). It never merges, approves, pushes, deploys or cancels.
 *
 * Two layers:
 *   step(state, facts, now)   a pure decision. Order, the window and the 60 minute rule, the budget, the one retry on
 *                             Opus, the stop on a Claude limit, stacking, the overlap check. Tested without GitHub.
 *   run(env, deps)            reads GitHub, calls step, does what it says (start a run, close a pull request, build
 *                             and save the digest). Tested against a fake gh.
 *
 * The ledger (scripts/lib/longRunLedger.js) is one issue with the label long-run. This script is its only writer.
 * Items start with retry=true, which keeps claude-run.yml's own retry out of the way: the engine owns the ONE retry
 * (on Opus, high effort, from the saved work). A usage limit still becomes a "blocked until" request that
 * claude-resume.yml starts after the reset, outside the ledger.
 *
 * Reads from the environment (never the command line): REPO, GH_TOKEN, DISPATCH_TOKEN (optional: the narrow token used
 * ONLY to start claude-run.yml, so its end wakes this workflow; GH_TOKEN is used when it is unset), EVENT_NAME, OWNER, and for the form ITEMS,
 * WINDOW, ENDS_AT, DAY_OFF, MODE, plus the repo variables WEEKLY_MINUTES and PING_URL (an address, not a secret).
 * Exit 0 when decided, 1 when the input was refused or GitHub refused a call (a red job, so GitHub emails Peter).
 */
'use strict';
const { execFileSync } = require('child_process');
const L = require('./lib/longRunLedger.js');
const digest = require('./longRunDigest.js');
const gate = require('./claudeIssueGate.js');
const planner = require('./claudeIssuePlan.js');
const notify = require('./claudeNotify.js');
const reportOnly = require('./lib/reportOnly.js');
const { inputsBody, refusalWhy } = require('./lib/dispatchInputs.js');
const { standaloneWhy } = require('./lib/stackRule.js');

const R = L.RULES;
const MIN = 60000;
const HOUR = 3600000;
const REPO_OK = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const RUN_WORKFLOW = 'claude-run.yml';
/* Labels that mean money, sync, security rules, auth or offline: CLAUDE.md says these need a brief from Peter. */
const RISKY_LABELS = ['money', 'billing', 'payments', 'payment', 'sync', 'security', 'rules', 'auth', 'offline'];
const APPROVED = /brief approved by peter/i;
const FAIL_CONCLUSIONS = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'stale']);

/* ---------------- time (Detroit, daylight saving safe) ---------------- */
const { zoned, detroitInstant, nextAt } = require('./lib/detroitTime.js');

/* ---------------- the form ---------------- */
function parseItems(text) {
  const tokens = String(text == null ? '' : text).split(/[\s,]+/).map((x) => x.replace(/^#/, '')).filter(Boolean);
  if (!tokens.length) return { ok: false, why: 'Type the issue numbers in the order to run, for example 212, 214, 215.' };
  const items = [];
  for (const tok of tokens) {
    if (!/^[0-9]{1,9}$/.test(tok) || Number(tok) < 1) return { ok: false, why: `"${tok.slice(0, 20)}" is not an issue number. Type numbers only, for example 212, 214, 215.` };
    if (!items.includes(Number(tok))) items.push(Number(tok));
  }
  if (items.length > R.maxItems) return { ok: false, why: `At most ${R.maxItems} items in one long run (you gave ${items.length}).` };
  return { ok: true, items };
}

function resolveWindow({ window, endsAt, now }) {
  const w = String(window == null ? '' : window).trim().toLowerCase();
  let kind; let end;
  if (w.startsWith('overnight')) { kind = 'overnight'; end = nextAt(now, 6, 0); }
  else if (/^\d{1,2}\s*hours?$/.test(w)) {
    const n = Number(w.match(/^\d+/)[0]);
    if (n < 2 || n > 24) return { ok: false, why: 'Pick a window of 2 to 24 hours.' };
    kind = `${n} hours`; end = now + n * HOUR;
  } else if (w.startsWith('until')) {
    const m = String(endsAt == null ? '' : endsAt).trim().toLowerCase().match(/^(\d{1,2}):(\d{2})\s*(am|pm)?$/);
    let h = m ? Number(m[1]) : NaN; const mi = m ? Number(m[2]) : NaN;
    if (m && m[3]) { if (h < 1 || h > 12) h = NaN; else h = (h % 12) + (m[3] === 'pm' ? 12 : 0); }
    if (!m || !(h >= 0 && h <= 23) || !(mi >= 0 && mi <= 59)) return { ok: false, why: 'Type the end time like 05:30 (Detroit time), or leave the window on one of the other choices.' };
    kind = 'timed'; end = nextAt(now, h, mi);
  } else return { ok: false, why: 'The window must be overnight, 4 hours, 8 hours, or until a time you type.' };
  if (end - now < R.minLeftMin * MIN) return { ok: false, why: `That window has only ${Math.max(0, Math.floor((end - now) / MIN))} minutes, and an item needs at least ${R.minLeftMin} minutes to start. Pick a longer window.` };
  if (end - now > 24 * HOUR) return { ok: false, why: 'The window is longer than 24 hours.' };
  return { ok: true, kind, windowEnd: end };
}

/* ---------------- minutes and budget ---------------- */
/* runs: workflow runs of claude-run.yml and claude-issue.yml. An item the engine started carries its model in the run
 * title (the label ends in the model: opus, sonnet or an explicit id such as claude-opus-5-6), and an Opus minute counts opusWeight times. Other runs count once: the
 * weight is a stand-in, not a gauge, and Peter's own use is not counted (which is why the reserve is 15 percent). */
/* Any Opus counts: the alias (opus) and the explicit ids (claude-opus-5-6, claude-opus-5-5), and a run title that ends in one. */
const isOpus = (x) => /opus/i.test(String(x == null ? '' : x));
function weightedMinutes(runs, now) {
  const since = now - 7 * 24 * HOUR;
  let used = 0; const mins = [];
  (runs || []).forEach((r) => {
    const a = Date.parse(r && r.run_started_at); const b = Date.parse(r && r.updated_at);
    if (!Number.isFinite(a) || !Number.isFinite(b) || a < since || b < a) return;
    const m = Math.min(120, (b - a) / MIN);
    mins.push({ at: a, m });
    used += m * (isOpus(r.display_title) ? R.opusWeight : 1);
  });
  const recent = mins.sort((x, y) => y.at - x.at).slice(0, 10).map((x) => x.m).filter((m) => m > 0).sort((x, y) => x - y);
  const med = recent.length ? recent[Math.floor(recent.length / 2)] : R.defaultEstimateMin;
  return { used: Math.round(used * 10) / 10, estimate: Math.min(R.maxEstimateMin, Math.max(R.minEstimateMin, Math.round(med))) };
}
const budgetOk = (state, u, model) => !(state.weeklyMinutes > 0) ? false : u.used + u.estimate * (isOpus(model) ? R.opusWeight : 1) <= state.weeklyMinutes * R.budgetPct / 100;

/* ---------------- overlap ---------------- */
function computeOverlaps(items) {
  const withPr = items.filter((i) => i.pr && Array.isArray(i.files));
  const out = [];
  const chain = (b, a) => { let cur = b.stackedOn; let n = 0; while (cur && n++ < 20) { if (cur === a.n) return true; const x = items.find((i) => i.n === cur); cur = x ? x.stackedOn : 0; } return false; };
  for (let x = 0; x < withPr.length; x++) {
    for (let y = x + 1; y < withPr.length; y++) {
      const a = withPr[x]; const b = withPr[y];
      const shared = a.files.filter((f) => b.files.includes(f));
      const real = digest.realShared(shared);
      out.push({ a: a.n, b: b.n, verdict: real.length ? 'shares' : shared.length ? 'version' : 'none', files: real.length ? real : shared, stacked: chain(b, a) });
    }
  }
  return out;
}

/* ---------------- the retry brief ---------------- */
function retryPrompt(brief, failure) {
  return `${brief}\n\n--- the first try did not work ---\n${String(failure || 'It failed.').slice(0, 3000)}\nThis is the second and last try. Start from the saved work on this branch, fix what failed, and do not start over.`;
}

/* The label gate's brief check (a brief that says not to bump but changes a file phones download), with the text of
 * any issue the brief says to implement. '' when it may start. The digest swaps any line that names a command for
 * "open the pull request to read it", and there is none for an item that never started, so the command is put in words. */
const bumpWhy = (d, repo, number, issue) => gate.bumpRefusal(`${issue.title || ''}\n${issue.body || ''}`, gate.issueTexts({ gh: d.gh, repo, brief: issue.body, self: number, log: (m) => d.log(m) })).replace('npm run bump', 'the bump step');

/* ---------------- the pure decision ---------------- */
const clone = (x) => JSON.parse(JSON.stringify(x));
const plainMin = (ms) => Math.max(0, Math.floor(ms / MIN));
const versionOf = (title) => ((String(title || '').match(/\b\d+\.\d{3}\.\d+\b/) || [''])[0]);
const baseReason = (a) => (a.pr && a.pr.checks === 'fail' ? 'A required check failed on the pull request.' : 'The run failed, or it ended without a pull request.');

function failureText(a) {
  const parts = [`The first try ended like this: ${baseReason(a)}`];
  if (a.failedChecks && a.failedChecks.length) parts.push(`Checks that failed: ${a.failedChecks.slice(0, 8).join(', ')}.`);
  if (a.failLines && a.failLines.length) parts.push('First lines of the failure:\n' + a.failLines.slice(0, 5).map((x) => '  ' + String(x).replace(/\s+/g, ' ').slice(0, 240)).join('\n'));
  return parts.join('\n').slice(0, 1500);
}

/* Settles the item that is starting or running. Returns 'wait', 'done' or 'finalize'. Mutates the (cloned) state. */
function settle(state, it, a, now, actions, log) {
  if (!a || !a.found) {
    if (it.state === 'starting' && now - (it.dispatchedAt || 0) > R.startingGraceMin * MIN) { it.state = 'needs_you'; it.reason = 'The run never appeared after it was started. Open Actions to see what happened.'; return 'done'; }
    return 'wait';
  }
  if (a.status !== 'completed') {
    it.state = 'running';
    if (now >= state.windowEnd + R.graceMin * MIN) { it.state = 'still_running'; return 'finalize'; }
    return 'wait';
  }
  const stopped = a.stop || '';
  const why = a.reason || '';
  const limit = stopped === 'usage_limit' || /^usage_limit/.test(why);
  const auth = stopped === 'auth' || why === 'auth';
  const cancelled = a.conclusion === 'cancelled' || why === 'cancelled';
  const timedOut = a.conclusion === 'timed_out' || why === 'timed_out';
  const failing = !limit && !auth && !cancelled && !timedOut && (a.conclusion === 'failure' || why === 'already_a_retry' || (a.pr && a.pr.checks === 'fail'));
  const record = () => {
    it.minutes = Math.round((it.minutes + (a.minutes || 0)) * 10) / 10; it.completedAt = a.completedAt || now;
    if (a.branch) it.branch = a.branch;
    if (a.wip) it.wip = a.wip;
    if (a.pr) {
      it.pr = { number: a.pr.number, url: a.pr.url, title: a.pr.title }; it.files = a.pr.files || []; it.headBranch = a.pr.headRefName; it.version = versionOf(a.pr.title);
      if (it.files.some((f) => f.startsWith('app/'))) it.kind = 'app';
    }
  };
  if (!limit && !auth && !cancelled && !timedOut && !failing && a.pr && !a.pr.draft && a.pr.checks !== 'pass' && a.pr.checks !== 'fail') {
    // Checks are still running (or never started): wait a while, then write it off.
    if (now - (a.completedAt || now) < R.checksWaitMin * MIN) { it.state = 'running'; return 'wait'; }
    record(); it.state = 'needs_you'; it.reason = 'The pull request was opened, but its checks did not finish. Open it to see why.'; return 'done';
  }
  record();
  // The done ping is skipped for a long-run item, so tell the daily sweep this pull request is already reported (it is in the digest).
  if (a.pr && /^[0-9a-f]{40}$/.test(a.pr.headRefOid || '')) actions.push({ type: 'mark_reported', number: a.pr.number, sha: a.pr.headRefOid });
  if (limit) {
    const until = a.until > now ? a.until : now + 5 * HOUR;
    it.state = 'limit'; it.reason = 'Claude hit its usage limit.';
    state.limit = { resumesAt: until }; state.stoppedForLimit = { resumesAt: until };
    return 'finalize';
  }
  if (auth) { it.state = 'needs_you'; it.reason = 'Claude could not sign in, so nothing else was started. The login token needs renewing.'; state.stopAll = 'Claude could not sign in, so nothing was started. The login token needs renewing.'; return 'finalize'; }
  if (cancelled) { it.state = 'needs_you'; it.reason = 'A person cancelled the run.'; return 'done'; }
  if (timedOut) { it.state = 'needs_you'; it.reason = `The run ran out of time.${it.wip ? ` The work is saved on a branch called ${it.wip}.` : ''}`; return 'done'; }
  if (failing) {
    if (it.attempt < R.maxAttempts) {
      it.failure = failureText(a); it.retried = true; it.model = R.retryModel; it.effort = R.retryEffort;
      it.headBranch = (a.pr && a.pr.headRefName) || a.wip || it.headBranch || it.base || 'main';
      if (a.pr && a.pr.state !== 'MERGED') it.prevPr = { number: a.pr.number, url: a.pr.url, title: a.pr.title };
      it.state = 'waiting';
      log.push(`item ${it.n}: failed, one retry on ${R.retryModel}`);
      return 'done';
    }
    it.state = 'needs_you'; it.reason = `Claude tried twice and it still did not work. ${baseReason(a)}`;
    return 'done';
  }
  if (!a.pr) { it.state = 'needs_you'; it.reason = 'Claude stopped and wrote a Blocked line, or ended without a pull request. Open the run to read it.'; return 'done'; }
  if (a.pr.draft) { it.state = 'needs_you'; it.reason = 'Claude pushed its work but did not finish a pull request, so a held draft is open. Open it to look.'; return 'done'; }
  it.state = 'ready'; it.reason = '';
  if (it.prevPr && it.prevPr.number !== a.pr.number) actions.push({ type: 'close_pr', number: it.prevPr.number, comment: `Closed by the long run: the second try (pull request #${a.pr.number}) replaced this one, because this one failed a check. The fix is there. You can reopen this one if you want it back.` });
  return 'done';
}

function step(state0, facts, now) {
  const state = clone(state0);
  const actions = []; const log = [];
  if (state.status !== 'open') return { state, actions, log };
  const before = JSON.stringify(state.items);
  const items = state.items;
  const waiting = () => items.filter((i) => i.state === 'waiting');
  const closeOut = (it, reason, wholeRun) => { it.state = wholeRun || !it.retried ? 'not_started' : 'needs_you'; it.reason = reason; };

  let outcome = 'done';
  const active = items.find((i) => i.state === 'starting' || i.state === 'running');
  if (active) outcome = settle(state, active, facts.active, now, actions, log);
  if (outcome === 'wait') { if (JSON.stringify(items) !== before) state.lastActivityAt = now; return { state, actions, log }; }
  if (outcome === 'finalize') {
    if (state.limit) waiting().forEach((i) => { i.state = 'waiting_limit'; });
    else waiting().forEach((i) => closeOut(i, state.stopAll || `The window ended with ${plainMin(state.windowEnd - now)} minutes left, and an item needs ${R.minLeftMin}.`, true));
    actions.push({ type: 'finalize' });
    state.lastActivityAt = now;
    return { state, actions, log };
  }

  // Nothing is running: start the next item in Peter's order, if every rule allows it.
  let pick = waiting()[0];
  while (pick) {
    const retry = pick.attempt >= 1;
    const left = state.windowEnd - now;
    if (left < R.minLeftMin * MIN) {
      const msg = `The window ended with ${plainMin(left)} minutes left, and an item needs ${R.minLeftMin}.`;
      if (retry) { pick.state = 'needs_you'; pick.reason = `${msg} The second try did not start. ${baseReason({ pr: null })}`; }
      waiting().forEach((i) => { if (i === pick) return; closeOut(i, msg, true); });
      if (!retry) closeOut(pick, msg, true);
      break;
    }
    if (facts.queueBusy()) { log.push('another Claude run is waiting in the queue; nothing started'); pick = null; break; }
    const model = retry ? R.retryModel : pick.model;
    const u = facts.usage();
    if (!budgetOk(state, u, model)) {
      const msg = `Starting it would take the week past ${R.budgetPct} percent of your Claude run minutes, so the ${100 - R.budgetPct} percent reserve stays untouched.`;
      if (retry) { pick.state = 'needs_you'; pick.reason = `${baseReason({ pr: null })} The second try was skipped to protect the reserve (budget).`; pick = waiting()[0]; continue; }
      waiting().forEach((i) => closeOut(i, msg, true));
      break;
    }
    // Where it starts from. An app item stacks on the last app item that finished ready. The stack guardrail (Peter,
    // 12/20/2026, scripts/lib/stackRule.js): a standalone item (payments or billing, auth, rules, unapproved copy) starts
    // from main, and no item is ever stacked on one.
    let base = 'main'; let stackedOn = 0;
    if (retry) { base = pick.headBranch || pick.base || 'main'; stackedOn = pick.stackedOn || 0; }
    else if (pick.kind === 'app' && !pick.standalone) {
      const prev = items.filter((i) => i.n < pick.n && i.kind === 'app' && !i.standalone && i.state === 'ready' && i.headBranch).pop();
      if (prev) { base = prev.headBranch; stackedOn = prev.n; }
    }
    pick.state = 'starting'; pick.attempt = pick.attempt + 1; pick.base = base; pick.stackedOn = stackedOn; pick.dispatchedAt = now; pick.model = model; if (retry) pick.effort = R.retryEffort;
    actions.push({ type: 'start', n: pick.n, attempt: pick.attempt, model, effort: pick.effort, base, stackedOn });
    pick = null;
    break;
  }
  if (!actions.some((a) => a.type === 'start') && !items.some((i) => i.state === 'waiting' || i.state === 'starting' || i.state === 'running')) actions.push({ type: 'finalize' });
  state.overlaps = computeOverlaps(items);
  if (actions.length || JSON.stringify(items) !== before) state.lastActivityAt = now;
  return { state, actions, log };
}

/* ---------------- GitHub (gh without a shell) ---------------- */
function ghEnv(base, token) { return token ? Object.assign({}, base, { GH_TOKEN: token }) : base; }
function realGh(args, input, token) {
  const env = ghEnv(process.env, token);
  return execFileSync('gh', args, { encoding: 'utf8', input, stdio: ['pipe', 'pipe', 'pipe'], timeout: 120000, maxBuffer: 16 * 1024 * 1024, env });
}
/* The one call that uses the dispatch token: starting claude-run.yml. A run started with the job token sends no
 * workflow_run event, so nothing wakes the queue when it ends; one started with this narrow token does. The token is
 * only ever handed to gh through its environment, never logged. Without it the job token is used, as before. */
function dispatchGh(token) {
  return (args, input) => realGh(args, input, token);
}
const parse = (s, fallback) => { try { return JSON.parse(s || 'null') || fallback; } catch (e) { return fallback; } };
const norm = (s) => String(s == null ? '' : s).replace(/[  ]/g, ' ');

function makeApi(gh, repo) {
  const j = (args, fb) => parse(gh(args), fb);
  const jq = (args, fb) => { try { return j(args, fb); } catch (e) { return fb; } };       // a read that may fail: the caller decides what that means
  return {
    openLedgers: () => j(['issue', 'list', '--repo', repo, '--label', L.LABEL, '--state', 'open', '--json', 'number,title,body', '--limit', '5'], []),
    issue: (n) => jq(['issue', 'view', String(n), '--repo', repo, '--json', 'number,title,body,labels,author,state'], null),
    run: (id) => jq(['api', `repos/${repo}/actions/runs/${id}`], null),
    runsByLabel: () => jq(['run', 'list', '--repo', repo, '--workflow', RUN_WORKFLOW, '--json', 'databaseId,displayTitle,status,conclusion,createdAt', '--limit', '30'], null),
    jobs: (id, attempt) => (jq(['api', `repos/${repo}/actions/runs/${id}/attempts/${attempt || 1}/jobs?per_page=100`], {}) || {}).jobs || null,
    annotations: (jobId) => jq(['api', `repos/${repo}/check-runs/${jobId}/annotations?per_page=50`], null),
    refs: () => jq(['api', `repos/${repo}/git/matching-refs/heads/claude/`], null),
    prFor: (b) => (jq(['pr', 'list', '--repo', repo, '--head', b, '--state', 'all', '--json', 'number,url,title,body,isDraft,state,headRefName,headRefOid', '--limit', '1'], []) || [])[0] || null,
    checkRuns: (sha) => { const x = (jq(['api', `repos/${repo}/commits/${sha}/check-runs?per_page=100`], {}) || {}).check_runs; return Array.isArray(x) ? reportOnly.requiredOnly(x) : null; },
    files: (n) => String(gh(['pr', 'diff', String(n), '--repo', repo, '--name-only'])).split('\n').map((x) => x.trim()).filter(Boolean),
    queued: (file) => { const out = []; ['queued', 'pending'].forEach((s) => { const r = (j(['api', `repos/${repo}/actions/workflows/${file}/runs?status=${s}&per_page=5`], {}) || {}).workflow_runs; if (Array.isArray(r)) out.push(...r); }); return out; },
    history: (file, since) => (jq(['api', `repos/${repo}/actions/workflows/${file}/runs?status=completed&per_page=100&created=%3E%3D${since}`], {}) || {}).workflow_runs || [],   // a failed read only makes the estimate coarser
  };
}

/* What happened to the item's run, as plain facts for step(). Returns { found: false } while the run is not there yet. */
function observe(api, repo, it) {
  let run = null;
  if (it.runId) run = api.run(it.runId);
  else if (it.label) {
    const list = api.runsByLabel();
    const hit = (list || []).find((r) => r && String(r.displayTitle || '').includes(it.label));
    if (hit) { it.runId = String(hit.databaseId); run = api.run(it.runId); }
  }
  if (!run || !run.status) return { found: false };
  const a = { found: true, status: run.status, conclusion: run.conclusion || '', reason: '', stop: '', until: 0, wip: '', failedChecks: [], failLines: [], pr: null, minutes: 0, completedAt: Date.parse(run.updated_at) || 0 };
  const started = Date.parse(run.run_started_at);
  if (Number.isFinite(started) && a.completedAt >= started) a.minutes = Math.min(120, (a.completedAt - started) / MIN);
  if (run.status !== 'completed') return a;
  const jobs = api.jobs(it.runId, run.run_attempt) || [];
  const claudeJob = jobs.find((x) => x.name === 'claude' || /\/ claude$/.test(x.name || ''));
  const retryJob = jobs.find((x) => x.name === 'retry' || /\/ retry$/.test(x.name || ''));
  const rn = (claudeJob && claudeJob.id && notify.parseNotice(api.annotations(claudeJob.id), 'siteplumb-run')) || {};
  const rr = (retryJob && retryJob.id && notify.parseNotice(api.annotations(retryJob.id), 'siteplumb-retry')) || {};
  a.reason = rr.reason || ''; a.stop = rn.stop === 'usage_limit' || rn.stop === 'auth' ? rn.stop : '';
  const until = Date.parse(rn.until || ''); a.until = Number.isFinite(until) ? until : 0;
  const refs = (api.refs() || []).map((r) => String(r && r.ref || '').replace(/^refs\/heads\//, ''));
  const branch = refs.find((n) => n.endsWith('-' + it.runId) && !n.startsWith('claude/wip-')) || '';
  a.wip = refs.find((n) => n.startsWith('claude/wip-') && n.endsWith('-' + it.runId)) || '';
  a.branch = branch;
  const pr = branch ? api.prFor(branch) : null;
  if (pr) {
    const runs = api.checkRuns(pr.headRefOid) || [];
    const checks = notify.checksOf(runs);
    a.pr = { number: pr.number, url: pr.url, title: pr.title, body: pr.body || '', headRefName: pr.headRefName, headRefOid: pr.headRefOid || '', state: pr.state, draft: !!pr.isDraft, checks, files: [] };
    try { a.pr.files = api.files(pr.number); } catch (e) { a.pr.files = []; }
    if (checks === 'fail') {
      const bad = runs.filter((c) => c.status === 'completed' && FAIL_CONCLUSIONS.has(c.conclusion));
      a.failedChecks = bad.map((c) => String(c.name || '').slice(0, 80));
      const ann = bad[0] && bad[0].id ? api.annotations(bad[0].id) : null;
      a.failLines = (ann || []).map((x) => x && x.message).filter(Boolean).slice(0, 5);
    }
  }
  return a;
}

/* ---------------- the engine ---------------- */
async function run(env, deps) {
  const d = Object.assign({ gh: realGh, now: Date.now, log: (m) => console.log(m), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) }, deps || {});
  if (!d.dispatch) d.dispatch = (deps && deps.gh) ? d.gh : dispatchGh(String(env.DISPATCH_TOKEN || '').trim());
  const repo = env.REPO || '';
  if (!REPO_OK.test(repo)) { d.log('queue: REPO is not owner/name; nothing was started'); return 1; }
  const api = makeApi(d.gh, repo);
  const event = env.EVENT_NAME || '';
  let open;
  try { open = api.openLedgers(); } catch (e) { d.log('queue: could not read the open long runs (GitHub refused)'); return 1; }
  const ledgers = (Array.isArray(open) ? open : []).map((x) => ({ number: x.number, state: L.decode(x.body) })).filter((x) => x.state && x.state.status === 'open');
  try {
    // mode "tick" (the form) advances the open ledger like a wake does; it never needs items and never opens a ledger.
    const tick = event === 'workflow_dispatch' && String(env.MODE || '').trim().toLowerCase() === 'tick';
    if (event === 'workflow_dispatch' && !tick) return await startForm(env, d, api, repo, ledgers);
    if (!tick && event !== 'workflow_run' && event !== 'schedule') { d.log('queue: nothing to do for this event'); return 0; }
    if (!ledgers.length) { d.log('queue: no long run is open'); return 0; }
    const ctx = { repo, api, d, number: ledgers[0].number, state: ledgers[0].state, env };
    ctx.state.id = ledgers[0].number;
    return await advance(ctx);
  } catch (e) { d.log('queue: failed (' + String(e && e.message || e).slice(0, 200).replace(/\s+/g, ' ') + ')'); return 1; }
}

async function startForm(env, d, api, repo, ledgers) {
  const now = d.now();
  const plan = String(env.MODE || 'start').toLowerCase().startsWith('plan');
  const it = parseItems(env.ITEMS);
  if (!it.ok) { d.log('queue: ' + it.why); return 1; }
  const w = resolveWindow({ window: env.WINDOW, endsAt: env.ENDS_AT, now });
  if (!w.ok) { d.log('queue: ' + w.why); return 1; }
  const weekly = Number(env.WEEKLY_MINUTES);
  if (!(weekly > 0) && !plan) { d.log('queue: the repo variable CLAUDE_WEEKLY_RUN_MINUTES is not set, so the budget cannot be checked and nothing was started. Peter: set it to the Claude run minutes you are happy to spend in a week.'); return 1; }
  if (!plan && !String(env.PING_URL || '').trim()) { d.log('queue: the address for the work-ready routine (the repo variable SITEPLUMB_WORK_READY_URL) is not set, so the digest could not be delivered. Nothing was started.'); return 1; }
  if (!plan && ledgers.length) { d.log(`queue: a long run is already open (issue #${ledgers[0].number}). Only one at a time; nothing was started.`); return 1; }

  // Read every issue and apply the gates. A brief that fails is skipped and written in the ledger, it does not stop the chain.
  const items = []; const prompts = {};
  for (let k = 0; k < it.items.length; k++) {
    const number = it.items[k];
    const base = { n: k + 1, issue: number, title: `Issue ${number}`, state: 'waiting', kind: 'other', model: 'sonnet', effort: 'high', attempt: 0, reason: '', retried: false, files: [], stackedOn: 0, version: '', minutes: 0 };
    const issue = api.issue(number);
    let why = '';
    if (!issue) why = 'GitHub could not read the issue.';
    else if (issue.state && String(issue.state).toUpperCase() !== 'OPEN') why = 'The issue is closed.';
    else if (String(issue.author && issue.author.login || '').toLowerCase() !== String(env.OWNER || '').toLowerCase()) why = 'The issue was not written by the repo owner.';
    else {
      const missing = gate.missingSections(issue.body);
      const names = (issue.labels || []).map((l) => String(l && l.name || l).toLowerCase());
      if (missing.length) why = `The brief is missing: ${missing.join(', ')}.`;
      else if (names.some((x) => RISKY_LABELS.includes(x)) && !APPROVED.test(issue.body || '')) why = 'It touches money, sync, security rules, auth or offline, which need a brief from Peter. Add the line "brief approved by Peter" to the issue.';
      else why = bumpWhy(d, repo, number, issue);
    }
    if (issue) base.title = String(issue.title || base.title).replace(/\s+/g, ' ').slice(0, 200);
    if (!why) {
      const p = planner.plan({ number, title: issue.title, body: issue.body, labels: issue.labels });
      base.model = p.model; base.effort = p.effort;
      const filesPart = gate.sectionText(issue.body, 'Files');
      base.kind = /(^|[\s`'"(,])app\//.test(filesPart) ? 'app' : 'other';
      const solo = standaloneWhy(issue); if (solo) base.standalone = solo;
      prompts[number] = filesPart;
    } else { base.state = 'not_started'; base.reason = why; }
    items.push(base);
  }

  // Said once, at the start, so the log (and the notifier's phone alert, which reads the ledger) names what will be skipped now, not hours later in the digest.
  const skipped = items.filter((i) => i.state === 'not_started');
  if (skipped.length && !plan) d.log(`queue: skipped at the start: ${skipped.map((i) => `#${i.issue} (${i.reason})`).join('; ')}`);

  const usage = weightedMinutes(historyRuns(api, now), now);
  if (plan) { planReport(d, items, w, usage, weekly, prompts); return 0; }

  const dayOff = /^y/i.test(String(env.DAY_OFF || ''));
  const dateText = zoned(now); const title = `Long run ${dateText.m}/${dateText.d} ${w.kind === 'overnight' ? 'overnight' : w.kind === 'timed' ? 'until ' + norm(L.clock(w.windowEnd)) : w.kind}`;
  const state = { v: 1, id: 0, title, kind: w.kind, status: 'open', createdAt: now, windowEnd: w.windowEnd, quietStartHour: dayOff ? 23 : 22, weeklyMinutes: weekly, lastActivityAt: now, limit: null, overlaps: [], items };
  try { d.gh(['label', 'create', L.LABEL, '--repo', repo, '--force', '--color', '0e8a16', '--description', 'A long run: the ledger the engine writes']); } catch (e) { d.log('queue: could not make sure the long-run label exists; trying anyway'); }
  const url = String(d.gh(['issue', 'create', '--repo', repo, '--title', title, '--label', L.LABEL, '--body-file', '-'], L.render(state))).trim();
  const num = Number((url.match(/\/issues\/(\d+)\s*$/) || [])[1]);
  if (!(num > 0)) { d.log('queue: the ledger issue could not be created'); return 1; }
  state.id = num;
  d.log(`queue: long run opened as issue #${num}: ${items.length} items, ends ${norm(L.clock(w.windowEnd))}`);
  return advance({ repo, api, d, number: num, state, env, forceSave: true });
}

function historyRuns(api, now) {
  const since = new Date(now - 7 * 24 * HOUR).toISOString();
  const out = [];
  ['claude-run.yml', 'claude-issue.yml'].forEach((f) => out.push(...api.history(f, since)));
  return out;
}

function planReport(d, items, w, usage, weekly, filesText) {
  d.log(`plan only: nothing was started. Window: ${w.kind}, ends ${norm(L.clock(w.windowEnd))} Detroit time.`);
  let total = 0;
  items.forEach((i) => {
    const cost = i.state === 'not_started' ? 0 : usage.estimate * (isOpus(i.model) ? R.opusWeight : 1);
    total += cost;
    d.log(`  ${i.n}. issue ${i.issue} "${i.title}": ${i.state === 'not_started' ? 'would be skipped: ' + i.reason : `${i.model}, ${i.effort}, ${i.standalone ? `standalone, starts from main: ${i.standalone}` : i.kind === 'app' ? 'app item (stacks on the one before it)' : 'not an app item (starts from main)'}`}`);
  });
  const apps = items.filter((i) => i.state !== 'not_started' && filesText[i.issue] !== undefined);
  const paths = (n) => (String(filesText[n] || '').match(/[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+/g) || []);
  const shared = [];
  for (let x = 0; x < apps.length; x++) for (let y = x + 1; y < apps.length; y++) { const s = paths(apps[x].issue).filter((p) => paths(apps[y].issue).includes(p)); if (s.length) shared.push(`${apps[x].n} and ${apps[y].n} both name ${s.slice(0, 3).join(', ')}`); }
  d.log(shared.length ? `  Items that name the same files: ${shared.join('; ')}.` : '  No two items name the same files.');
  if (weekly > 0) {
    const fits = usage.used + total <= weekly * R.budgetPct / 100;
    d.log(`  Budget: about ${Math.round(usage.used)} of ${weekly} run minutes used this week (Opus counted ${R.opusWeight} times). All of it would need about ${Math.round(total)} more. ${fits ? 'It fits' : 'It does NOT fit'} under ${R.budgetPct} percent.`);
  } else d.log('  Budget: the repo variable CLAUDE_WEEKLY_RUN_MINUTES is not set, so a real start would be refused.');
}

/* Reads the item's run, asks step what to do, does it, and repeats until step has nothing more to do. */
async function advance(ctx) {
  const { api, d, repo } = ctx;
  const original = JSON.stringify(ctx.state);
  let code = 0;
  for (let round = 0; round < 12; round++) {
    const now = d.now();
    const active = ctx.state.items.find((i) => i.state === 'starting' || i.state === 'running');
    const f = { active: undefined, queueBusy: () => false, usage: () => ({ used: 0, estimate: R.defaultEstimateMin }) };
    if (active) f.active = observe(api, repo, active);
    else if (ctx.state.items.some((i) => i.state === 'waiting')) {
      let busy = false;
      try { busy = ['claude-run.yml', 'claude-issue.yml'].some((file) => api.queued(file).length > 0); } catch (e) { d.log('queue: could not read the queue, so nothing was started this pass'); busy = true; }
      const u = weightedMinutes(historyRuns(api, now), now);
      f.queueBusy = () => busy; f.usage = () => u;
    }
    const r = step(ctx.state, f, now);
    r.log.forEach((m) => d.log('queue: ' + m));
    ctx.state = r.state;
    let finalize = false;
    for (const a of r.actions) {
      if (a.type === 'start') { if (!(await startItem(ctx, a))) code = 1; }
      else if (a.type === 'mark_reported') { try { d.gh(['pr', 'comment', String(a.number), '--repo', repo, '--body-file', '-'], `<!-- siteplumb-ping sha=${a.sha} -->\nReported in the long-run digest, so no separate ping was sent.`); } catch (e) { d.log(`queue: could not mark pull request #${a.number} as reported`); } }
      else if (a.type === 'close_pr') { try { d.gh(['pr', 'close', String(a.number), '--repo', repo, '--comment', a.comment]); } catch (e) { d.log(`queue: could not close pull request #${a.number}; the digest still lists the new one`); } }
      else if (a.type === 'finalize') finalize = true;
    }
    if (finalize) { await finalizeRun(ctx, f); break; }
    if (ctx.stopPass) break;
    if (!r.actions.length) break;
  }
  if (ctx.forceSave || JSON.stringify(ctx.state) !== original) save(ctx);
  return code;
}

function save(ctx) {
  const { d, repo, number, state } = ctx;
  try { d.gh(['issue', 'edit', String(number), '--repo', repo, '--body-file', '-'], L.render(state)); } catch (e) { d.log('queue: could not write the ledger page'); }
}

/* Reads the brief again (it is the latest text), adds the digest rule and, for the retry, what failed, then starts the run. */
async function startItem(ctx, a) {
  const { d, repo, api, state } = ctx;
  const it = state.items.find((i) => i.n === a.n);
  const fail = (why) => { it.state = 'needs_you'; it.reason = why; d.log(`queue: item ${it.n}: ${why}`); return false; };
  const issue = api.issue(it.issue);
  if (!issue) return fail('GitHub could not read the issue, so it did not start.');
  const names = (issue.labels || []).map((l) => String(l && l.name || l).toLowerCase());
  const missing = gate.missingSections(issue.body);
  if (missing.length) { it.state = 'not_started'; it.reason = `The brief is missing: ${missing.join(', ')}.`; d.log(`queue: item ${it.n}: ${it.reason}`); return true; }
  if (names.some((x) => RISKY_LABELS.includes(x)) && !APPROVED.test(issue.body || '')) { it.state = 'not_started'; it.reason = 'It touches money, sync, security rules, auth or offline, which need a brief from Peter.'; return true; }
  const bump = bumpWhy(d, repo, it.issue, issue);
  if (bump) { it.state = 'not_started'; it.reason = bump; d.log(`queue: item ${it.n}: ${it.reason}`); return true; }
  // The stack guardrail again, on the brief as it is now (a label may have been added since the form was read): a
  // standalone item never starts on top of another item's branch, and its first try starts from main.
  const solo = standaloneWhy(issue);
  if (solo) { it.standalone = solo; if (a.attempt === 1 && (a.stackedOn || a.base !== 'main')) { d.log(`queue: item ${it.n} stands alone (${solo}), so it starts from main, not from item ${a.stackedOn}`); a.base = 'main'; a.stackedOn = 0; it.base = 'main'; it.stackedOn = 0; } }
  const p = planner.plan({ number: it.issue, title: issue.title, body: issue.body, labels: issue.labels });
  let prompt = p.prompt + '\n\n' + digest.digestRule();
  if (a.attempt > 1) prompt = retryPrompt(prompt, it.failure);
  const label = `lr${state.id}-i${it.issue}-a${a.attempt}-${a.model}`;
  const body = inputsBody({ prompt, model: a.model, effort: a.effort, branch: a.base, retry: true, label });
  try { d.dispatch(['workflow', 'run', RUN_WORKFLOW, '--repo', repo, '--ref', 'main', '--json'], body); }
  catch (e) {
    // A refused start is tried again at the next pass (the hourly one at the latest), so it is a warning, not a red job.
    // Only after maxStartRefusals refusals in a row is the item written off, and then the job reports it.
    it.startRefusals = (it.startRefusals || 0) + 1;
    const why = refusalWhy(e);
    if (it.startRefusals < R.maxStartRefusals) {
      it.state = 'waiting'; it.attempt = a.attempt - 1; ctx.stopPass = true;
      d.log(`::warning::queue: item ${it.n}: GitHub refused to start the run (${why}); it is tried again at the next pass (refusal ${it.startRefusals} of ${R.maxStartRefusals})`);
      return true;
    }
    d.log(`queue: item ${it.n}: GitHub refused to start the run ${it.startRefusals} passes in a row (${why})`);
    return fail('GitHub refused to start the run, three passes in a row. Open Actions to see why.');
  }
  delete it.startRefusals;
  it.label = label; it.dispatchedAt = d.now(); delete it.runId;
  d.log(`queue: started item ${it.n} (issue ${it.issue}, ${a.model}, try ${a.attempt}) from ${a.base}`);
  // The run needs a moment to show up; if it has not, the next pass finds it by its label.
  for (let k = 0; k < 4 && !it.runId; k++) { observe(api, repo, it); if (!it.runId) await d.sleep(10000); }
  return true;
}

/* Builds the digest, saves it as the last comment and in the ledger, and closes the ledger issue. */
async function finalizeRun(ctx, f) {
  const { d, repo, api, state } = ctx;
  const now = d.now();
  const items = state.items.map((it) => {
    const x = { n: it.n, issue: it.issue, title: it.title, state: it.state, kind: it.kind, reason: it.reason, retried: it.retried, stackedOn: it.stackedOn || 0, standalone: it.standalone || '', pr: null };
    if (it.pr) {
      const live = api.prFor(it.headBranch || '') || {};
      x.pr = { number: it.pr.number, url: it.pr.url, title: it.pr.title, body: live.body || '', checks: 'pass', version: it.version, files: it.files };
    }
    return x;
  });
  const wm = weightedMinutes(historyRuns(api, now), now);
  const view = { title: state.title, kind: state.kind, url: `https://github.com/${repo}/issues/${state.id}`, finishedAt: now, items, overlaps: state.overlaps || [], budget: state.weeklyMinutes > 0 ? { usedPct: wm.used / state.weeklyMinutes * 100, reservePct: 100 - R.budgetPct } : null };
  if (state.stoppedForLimit) view.stoppedForLimit = state.stoppedForLimit;
  const g = digest.buildDigest(view);
  state.digest = { builtAt: now, headline: g.headline, click: view.url, text: g.text, title: state.title };
  state.status = 'done';
  try { d.gh(['issue', 'comment', String(ctx.number), '--repo', repo, '--body-file', '-'], g.text); } catch (e) { d.log('queue: could not post the digest comment'); }
  save(ctx); ctx.forceSave = false;
  try { d.gh(['issue', 'close', String(ctx.number), '--repo', repo]); } catch (e) { d.log('queue: could not close the ledger issue'); }
  d.log(`queue: digest built (${g.counts.ready} ready, ${g.counts.needs} need you); the notifier sends it`);
}

if (require.main === module) {
  run({
    REPO: process.env.REPO, DISPATCH_TOKEN: process.env.DISPATCH_TOKEN, EVENT_NAME: process.env.EVENT_NAME, OWNER: process.env.OWNER, ITEMS: process.env.ITEMS, WINDOW: process.env.WINDOW, ENDS_AT: process.env.ENDS_AT,
    DAY_OFF: process.env.DAY_OFF, MODE: process.env.MODE, WEEKLY_MINUTES: process.env.WEEKLY_MINUTES, PING_URL: process.env.PING_URL,
  }).then((c) => process.exit(c), (e) => { console.log('queue: failed unexpectedly: ' + String(e && e.message || e)); process.exit(1); });
}
module.exports = { ghEnv, step, run, standaloneWhy, parseItems, resolveWindow, weightedMinutes, computeOverlaps, retryPrompt, observe, nextAt, detroitInstant, budgetOk };
