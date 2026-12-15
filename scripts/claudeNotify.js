#!/usr/bin/env node
/* Claude notify: every way a Claude run or pull request stops buzzes Peter's phone (ntfy), right away.
 *
 * Why: on 12/15 from 1:47 to 2:20 PM ET no Claude run did any work and nothing told Peter. The only alert
 * lived inside the run it reported on (the ping job in claude-run.yml), and only the coordinator bot heard
 * it. This script runs from .github/workflows/claude-notify.yml, a workflow GitHub itself starts when a run
 * or a check ends, so a run that dies still gets its alert. Plan: docs/plans/run-notifications.md.
 *
 * Plain Node, no packages, no LLM. One decision table, tested row by row in
 * scripts/harness-tests/claudeNotify.test.js. It reuses checksVerdict, buildBody, itemName, json and realGh
 * from workReadyPing.js.
 *
 * Paths (picked from the event):
 *   run end   "Claude run" or "Claude issue" completed: run failed, timed out, cancelled, never started,
 *             gate refused, no push, no PR, harness draft. Then the idle check: if no other Claude run is
 *             queued or running, "Claude is idle" with what it waits on.
 *   checks    a check workflow completed on a claude/ branch: once every check on the head commit is done
 *             (or one failed), "Ready to approve" or "Checks failed". A marker comment on the pull request,
 *             written only after the push was accepted, keeps it to one push per commit and verdict.
 *   merged    "Claude auto-merge" completed: "Merged" (low) for a claude/ pull request it merged.
 *   sweep     hourly (schedule): only what the paths above missed. A run end whose notify run did not
 *             succeed (late), checks with no marker (late), a run queued over 15 minutes with nothing
 *             running, a run in progress over 95 minutes, a pull request with no checks after 10 minutes,
 *             checks pending over 45 minutes. Stateless: it alerts only for thresholds crossed since the
 *             previous sweep started, so a late or skipped sweep cannot double-send. One low "all quiet"
 *             line in the 6 AM Detroit hour shows the sweep is alive.
 *   dispatch  MODE table (default, prints every case-table row, sends nothing), test (one real push),
 *             sweep-dry, sweep.
 *
 * Quiet hours: 10 PM to 6 AM America/Detroit every push goes at priority 2 (low: listed, no sound). Nothing
 * is held or dropped. By day: ready and idle 3, failures and stuck 4, cancelled by a person and merged 2.
 *
 * Coordinator wakes: computed for the rows that have one and printed, but NOT sent in this rollout step.
 * The ping job in claude-run.yml still wakes the coordinator; step 5 of the plan moves the wake here.
 *
 * Reads from the environment, never the command line:
 *   NTFY_TOPIC   the ntfy topic. On public ntfy.sh it is the only password: it goes only inside the JSON
 *                body of the POST, never in a URL, a log line, an argument list or error text.
 *   NTFY_URL     the ntfy server (default https://ntfy.sh). Tests point it at 127.0.0.1.
 *   GH_TOKEN, REPO, EVENT_NAME, MODE, NOTIFY_RUN_ID, DRY_RUN=1
 *   WF_NAME, WF_ID, WF_ATTEMPT, WF_CONCLUSION, WF_HEAD_BRANCH, WF_HEAD_SHA   the workflow_run event
 * A push carries only an item name, a pull request title and number, and a GitHub link: never Claude's
 * final message or code, because anyone who learns the topic can read it.
 * Exit 0 when every push was accepted (or nothing needed one), 1 when a push was refused or the topic is
 * missing, so the job turns red and GitHub emails Peter, and the sweep tries again.
 *
 *   node scripts/claudeNotify.js            act on the event in the environment
 *   node scripts/claudeNotify.js --dry-run  same, print instead of sending
 *   node scripts/claudeNotify.js --table    print the push and the wake for every case-table row
 */
'use strict';
const http = require('http');
const https = require('https');
const ping = require('./workReadyPing.js');

const CLAUDE_WORKFLOWS = { 'Claude run': 'claude-run.yml', 'Claude issue': 'claude-issue.yml' };
const AUTOMERGE = 'Claude auto-merge';
const NOTIFY_FILE = 'claude-notify.yml';
const MIN = 60000;
const LIMIT = { stepMin: 75, jobMin: 90, queuedMin: 15, stuckMin: 95, noChecksMin: 10, checksStuckMin: 45, settleMin: 5, mergedLookbackMin: 120, firstWindowMin: 65, maxWindowMin: 24 * 60 };
const LOW = 2;
const NORMAL = 3;
const HIGH = 4;
const TOPIC_OK = /^[A-Za-z0-9_-]{1,64}$/;
const REPO_OK = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const BRANCH_OK = /^[A-Za-z0-9._/-]{1,200}$/;
const SHA_OK = /^[0-9a-f]{40}$/;
const ID_OK = /^[0-9]{1,20}$/;
const QUEUED = new Set(['queued', 'pending', 'waiting', 'requested']);
const FAIL_CONCLUSIONS = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'stale']);
const MARKER = (sha, verdict) => `<!-- siteplumb-notify sha=${sha} checks=${verdict} -->`;
const MERGED_MARKER = '<!-- siteplumb-notify merged -->';
const ROLLOUT_NOTE = 'not sent here: the ping job in claude-run.yml still wakes the coordinator until rollout step 5';

/* ---------------- time ---------------- */
/* The hour in Detroit from Intl, so daylight saving is handled by the time zone data, never a UTC offset. */
function detroitHour(ms) {
  return Number(new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', hour: 'numeric', hourCycle: 'h23' }).format(new Date(ms))) % 24;
}
const isQuiet = (ms) => { const h = detroitHour(ms); return h >= 22 || h < 6; };
const priorityFor = (level, ms) => (isQuiet(ms) ? LOW : level);
const ms = (iso) => { const v = Date.parse(iso || ''); return Number.isFinite(v) ? v : NaN; };
const minutes = (a, b) => (ms(b) - ms(a)) / MIN;
const cut = (s, n) => { const x = String(s || '').replace(/\s+/g, ' ').trim(); return x.length > n ? x.slice(0, n - 1) + '…' : x; };

/* ---------------- checks ---------------- */
/* A check run's bucket in workReadyPing.checksVerdict terms: not completed is pending; a failed, timed-out,
 * cancelled or blocked one is fail; success, neutral and skipped pass. A fail beats pending. */
function checkBucket(c) {
  if (!c || c.status !== 'completed') return 'pending';
  return FAIL_CONCLUSIONS.has(c.conclusion) ? 'fail' : 'pass';
}
const checksOf = (runs) => ping.checksVerdict((runs || []).map((c) => ({ bucket: checkBucket(c) })));

/* ---------------- delivery ---------------- */
/* One JSON POST to the server root. The topic is inside the body only, so it is in no URL, and the reply body
 * (which could echo it) is never read into a message. Never throws. Resolves { ok, code?, why? }. */
function ntfyPost({ base, topic, push, timeoutMs }) {
  return new Promise((resolve) => {
    if (!topic) return resolve({ ok: false, why: 'no topic' });
    let u;
    try { u = new URL('/', base || 'https://ntfy.sh'); } catch (e) { return resolve({ ok: false, why: 'NTFY_URL is not a URL' }); }
    const body = { topic, title: push.title, message: push.message, priority: push.priority };
    if (push.tags && push.tags.length) body.tags = push.tags;
    if (/^https:\/\/\S+$/.test(push.click || '')) body.click = push.click;
    const data = JSON.stringify(body);
    const lib = u.protocol === 'http:' ? http : https;
    const req = lib.request(u, { method: 'POST', timeout: timeoutMs || 15000, headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(data) } }, (res) => {
      res.resume();
      res.on('end', () => resolve({ ok: res.statusCode >= 200 && res.statusCode < 300, code: res.statusCode }));
    });
    req.on('timeout', () => { req.destroy(); resolve({ ok: false, why: 'timed out' }); });
    req.on('error', (e) => resolve({ ok: false, why: String(e && e.code || 'could not connect') }));
    req.end(data);
  });
}

/* ---------------- GitHub reads (gh without a shell) ---------------- */
function api(gh, repo) {
  const j = (args, fallback) => ping.json(gh, args, fallback);
  const arr = (x) => (Array.isArray(x) ? x : null);
  return {
    run: (id) => j(['api', `repos/${repo}/actions/runs/${id}`], null),
    jobs: (id, attempt) => arr((j(['api', `repos/${repo}/actions/runs/${id}/attempts/${attempt || 1}/jobs?per_page=100`], null) || {}).jobs),
    refs: () => arr(j(['api', `repos/${repo}/git/matching-refs/heads/claude/`], null)),
    prForBranch: (b, state) => (arr(j(['pr', 'list', '--repo', repo, '--head', b, '--state', state, '--json', 'number,url,title,isDraft,state,headRefName,headRefOid,createdAt', '--limit', '1'], null)) || [])[0] || null,
    openPrs: () => arr(j(['pr', 'list', '--repo', repo, '--state', 'open', '--json', 'number,url,title,isDraft,state,headRefName,headRefOid,createdAt', '--limit', '100'], null)),
    mergedPrs: () => arr(j(['pr', 'list', '--repo', repo, '--state', 'merged', '--json', 'number,url,title,headRefName,mergedAt,mergedBy', '--limit', '30'], null)) || [],
    checkRuns: (sha) => arr((j(['api', `repos/${repo}/commits/${sha}/check-runs?per_page=100`], null) || {}).check_runs),
    comments: (n) => arr(j(['api', `repos/${repo}/issues/${n}/comments?per_page=100`], null)) || [],
    comment: (n, body) => gh(['pr', 'comment', String(n), '--repo', repo, '--body', body]),
    runsOf: (file, query) => arr((j(['api', `repos/${repo}/actions/workflows/${file}/runs?per_page=${query ? 100 : 50}${query || ''}`], null) || {}).workflow_runs),
  };
}

/* ---------------- the decision table ---------------- */
const wake = (status, f) => ({ status, item: f.item, prUrl: f.prUrl || null, checks: f.checks || 'none', runUrl: f.runUrl || null });
const late = (push, isLate) => (push && isLate ? Object.assign({}, push, { title: 'Late: ' + push.title }) : push);
const isClaudeJob = (j) => j && (j.name === 'claude' || /\/ claude$/.test(j.name || ''));

/* The facts about one ended run, read from GitHub. */
function runEndFacts(a, repo, runId, attempt) {
  const runUrl = `https://github.com/${repo}/actions/runs/${runId}`;
  const run = a.run(runId);
  if (!run || !run.name) return { unreadable: true, runId, runUrl };
  const jobs = a.jobs(runId, attempt || run.run_attempt || 1);
  if (!jobs) return { unreadable: true, runId, runUrl };
  const claudeJob = jobs.find(isClaudeJob) || null;
  const gateJob = jobs.find((j) => j.name === 'gate') || null;
  const started = !!claudeJob && claudeJob.conclusion !== 'skipped' && (claudeJob.steps || []).some((s) => s.conclusion && s.conclusion !== 'skipped');
  const f = { run, runId, runUrl: run.html_url || runUrl, claudeJob, gateJob, started, branch: null, wip: null, pr: null };
  if (started) {
    const refs = a.refs();
    if (!refs) return { unreadable: true, runId, runUrl };
    const names = refs.map((r) => String(r && r.ref || '').replace(/^refs\/heads\//, ''));
    f.branch = names.find((n) => n.endsWith('-' + runId) && !n.startsWith('claude/wip-')) || null;
    f.wip = names.find((n) => n.startsWith('claude/wip-') && n.endsWith('-' + runId)) || null;
    if (f.branch) f.pr = a.prForBranch(f.branch, 'all');
  }
  return f;
}

function decideRunEnd(f) {
  if (f.unreadable) {
    return { row: 'unreadable', push: { title: 'Claude run ended', message: `Run ${f.runId} ended, but the notifier could not read how. Open the run to see.`, level: HIGH, click: f.runUrl, tags: ['warning'] }, wake: null };
  }
  const run = f.run;
  const cj = f.claudeJob;
  const item = f.branch ? ping.itemName(f.branch) : f.wip ? f.wip.replace(/^claude\/wip-/, '') : (run.display_title && run.display_title !== run.name ? cut(run.display_title, 80) : `run ${run.id}`);
  const base = { item, runUrl: f.runUrl, prUrl: f.pr && f.pr.url };
  const saved = f.wip ? `Unfinished work is saved on ${f.wip}.` : 'Nothing unfinished was saved.';
  const out = (row, push, w) => ({ row, push: push ? Object.assign({ click: f.runUrl }, push) : null, wake: w || null });
  if (!f.started) {
    if (run.name === 'Claude issue' && (!f.gateJob || f.gateJob.conclusion === 'skipped')) return out('not_claude', null);
    if (run.conclusion === 'cancelled' || (cj && cj.conclusion === 'cancelled')) {
      return out('never_started', { title: 'Run cancelled before it started', message: `${item}: a person cancelled it, or a newer queued run took its place. Start it again if it is still needed.`, level: HIGH, tags: ['warning'] });
    }
    if (run.name === 'Claude issue') {
      return out('gate_refused', { title: 'Claude run not started', message: `${item}: the gate stopped the label start. The issue has a comment that says why.`, level: HIGH, tags: ['no_entry'] });
    }
    return out('run_failed', { title: `Run failed: ${item}`, message: `GitHub did not start the Claude job (${run.conclusion || 'unknown'}). Start it again from main.`, level: HIGH, tags: ['x'] });
  }
  const jobMin = cj.started_at && cj.completed_at ? minutes(cj.started_at, cj.completed_at) : 0;
  const step = (cj.steps || []).find((s) => /^Claude works/.test(s.name || ''));
  const stepMin = step && step.started_at && step.completed_at ? minutes(step.started_at, step.completed_at) : 0;
  const timedOut = run.conclusion === 'timed_out' || cj.conclusion === 'timed_out'
    || (cj.conclusion !== 'success' && jobMin >= LIMIT.jobMin - 1)
    || (!!step && step.conclusion !== 'success' && stepMin >= LIMIT.stepMin - 1.5);
  if (timedOut) return out('timeout', { title: `Run timed out: ${item}`, message: `The run hit its time limit. ${saved}`, level: HIGH, tags: ['hourglass'] }, wake('timeout', base));
  if (cj.conclusion === 'cancelled') return out('cancelled', { title: `Run cancelled: ${item}`, message: `The run was cancelled after it started. ${saved}`, level: LOW, tags: ['stop_sign'] });
  if (cj.conclusion !== 'success') return out('run_failed', { title: `Run failed: ${item}`, message: `The Claude job ended with ${cj.conclusion || 'an error'}. ${saved}`, level: HIGH, tags: ['x'] }, wake('failed', base));
  if (!f.branch) return out('no_push', { title: `Stopped, no PR: ${item}`, message: 'Claude ended without pushing anything. Open the run to read why.', level: HIGH, tags: ['warning'] }, wake('no_pr', base));
  if (!f.pr) return out('pushed_no_pr', { title: `Stopped, no PR: ${item}`, message: `Claude pushed ${f.branch} but no pull request was opened.`, level: HIGH, tags: ['warning'] }, wake('no_pr', base));
  if (f.pr.isDraft && /\(opened by the harness\)/.test(f.pr.title || '')) {
    return out('draft_pr', { title: `Stopped, draft PR needs a look: ${cut(f.pr.title, 100)}`, message: `Claude did not open a pull request, so the harness opened draft #${f.pr.number}. Look at it before marking it ready.`, level: HIGH, click: f.pr.url, tags: ['warning'] }, wake('no_pr', base));
  }
  return out('pr_open', null); // the checks path sends Ready to approve or Checks failed
}

function decideChecks({ pr, verdict }) {
  const title = cut(pr.title, 120);
  const base = { item: ping.itemName(pr.headRefName), prUrl: pr.url, checks: verdict };
  if (verdict === 'pass') {
    return pr.isDraft
      ? { row: 'ready', push: { title: `Draft checks passed: ${title}`, message: `Every check is green on draft #${pr.number}. It is a draft, so look at it before marking it ready.`, level: NORMAL, click: pr.url, tags: ['white_check_mark'] }, wake: null }
      : { row: 'ready', push: { title: `Ready to approve: ${title}`, message: `Every check is green on #${pr.number}. It waits for your OK.`, level: NORMAL, click: pr.url, tags: ['white_check_mark'] }, wake: wake('ready', base) };
  }
  if (verdict === 'fail') {
    return { row: 'checks_failed', push: { title: `Checks failed: ${title}`, message: `A check failed on #${pr.number}${pr.isDraft ? ' (draft)' : ''}.`, level: HIGH, click: pr.url, tags: ['x'] }, wake: pr.isDraft ? null : wake('failed', base) };
  }
  return { row: 'checks_' + verdict, push: null, wake: null };
}

/* Is any other Claude run queued or running? A "Claude issue" run counts only when its gate or Claude job
 * is not skipped (a label that is not `claude` starts a run that skips every job). */
function queueFacts(a, endedRunId) {
  const busy = [];
  for (const [name, file] of Object.entries(CLAUDE_WORKFLOWS)) {
    const runs = a.runsOf(file);
    if (!runs) return { unknown: true, busy };
    for (const r of runs) {
      if (String(r.id) === String(endedRunId) || r.status === 'completed') continue;
      if (name === 'Claude issue') {
        const jobs = a.jobs(r.id, r.run_attempt);
        if (jobs && jobs.length && jobs.every((j) => j.status === 'completed' && j.conclusion === 'skipped')) continue;
        const gate = jobs && jobs.find((j) => j.name === 'gate');
        if (gate && gate.status === 'completed' && gate.conclusion === 'skipped') continue;
      }
      busy.push(r);
    }
  }
  return { busy };
}

/* What Claude waits on: each open claude/ pull request and its checks. */
function waitingOn(a, repo) {
  const prs = (a.openPrs() || []).filter((p) => /^claude\//.test(p.headRefName || '')).slice(0, 10);
  return prs.map((p) => {
    const v = SHA_OK.test(p.headRefOid || '') ? checksOf(a.checkRuns(p.headRefOid)) : 'none';
    const what = p.isDraft ? 'draft needs a look' : v === 'pass' ? 'waiting for your OK' : v === 'fail' ? 'has failed checks' : v === 'pending' ? 'checks are running' : 'has no checks yet';
    return { number: p.number, url: p.url, line: `#${p.number} ${what}: ${cut(p.title, 70)}` };
  });
}

function decideIdle({ q, waiting, repo }) {
  if (!q.unknown && q.busy.length) return null;
  const lines = q.unknown ? ['Could not read the queue. Open Actions to check.'] : ['No Claude run is running or queued.'];
  if (!q.unknown) {
    if (!waiting.length) lines.push('Nothing is queued and no Claude pull request is open.');
    else lines.push('Waiting on:', ...waiting.slice(0, 5).map((w) => w.line), ...(waiting.length > 5 ? [`and ${waiting.length - 5} more`] : []));
  }
  return { row: 'idle', push: { title: 'Claude is idle', message: lines.join('\n'), level: NORMAL, click: (waiting[0] && waiting[0].url) || `https://github.com/${repo}/actions`, tags: ['zzz'] }, wake: null };
}

/* ---------------- running it ---------------- */
function merge(defaults, deps) {
  const out = Object.assign({}, defaults);
  Object.keys(deps || {}).forEach((k) => { if (deps[k] !== undefined) out[k] = deps[k]; });
  return out;
}

async function notify(env, deps) {
  const argv = (deps && deps.argv) || [];
  const d = merge({ gh: ping.realGh, now: Date.now, log: (m) => console.log(m), post: (push) => ntfyPost({ base: env.NTFY_URL, topic: env.NTFY_TOPIC, push }) }, deps);
  const res = { code: 0, pushes: [], wakes: [] };
  const mode = String(env.MODE || '').trim();
  const dry = env.DRY_RUN === '1' || argv.includes('--dry-run') || mode === 'sweep-dry';
  const repo = env.REPO || '';
  if (!REPO_OK.test(repo)) { d.log('notify: REPO is not owner/name; nothing was sent'); res.code = 1; return res; }
  if (!dry) {
    if (!env.NTFY_TOPIC) { d.log('notify: NTFY_TOPIC is not set, so nothing was sent. Add the repo secret NTFY_TOPIC.'); res.code = 1; return res; }
    if (!TOPIC_OK.test(env.NTFY_TOPIC)) { d.log('notify: NTFY_TOPIC is not a valid ntfy topic name (letters, digits, - and _ only), so nothing was sent. The value is not printed.'); res.code = 1; return res; }
  }
  const now = d.now();
  const a = api(d.gh, repo);

  async function deliver(push, row) {
    const p = { row, title: push.title, message: push.message, priority: push.level === LOW ? LOW : priorityFor(push.level, now), click: push.click || `https://github.com/${repo}/actions`, tags: push.tags || [], sent: false };
    res.pushes.push(p);
    const line = `push: p${p.priority} "${p.title}" ${p.message.replace(/\n/g, ' | ')} -> ${p.click}`;
    if (dry) { d.log('would ' + line); return false; }
    const r = await d.post(p);
    if (r && r.ok) { p.sent = true; d.log(`${line} (sent, HTTP ${r.code})`); return true; }
    res.code = 1;
    d.log(`${line} (NOT delivered: ${r && r.code ? 'HTTP ' + r.code : (r && r.why) || 'unknown'}; the job turns red and the hourly sweep tries again)`);
    return false;
  }
  function noteWake(w) {
    if (!w) return;
    const body = ping.buildBody({ source: 'github', item: w.item, status: w.status, prUrl: w.prUrl, checks: w.checks, files: [], runUrl: w.runUrl });
    res.wakes.push(Object.assign({}, w, { body, sent: false }));
    d.log(`wake: ${w.status} (${ROLLOUT_NOTE})${dry ? ' ' + JSON.stringify(body) : ''}`);
  }
  async function act(decision, isLate) {
    if (decision.push) await deliver(late(decision.push, isLate), decision.row);
    noteWake(decision.wake);
  }
  async function marked(pr, marker, decision, isLate) {
    if (a.comments(pr.number).some((c) => String(c && c.body || '').includes(marker))) { d.log(`#${pr.number}: already sent (${decision.row})`); return; }
    const okSent = decision.push ? await deliver(late(decision.push, isLate), decision.row) : false;
    noteWake(decision.wake);
    if (okSent) {
      try { a.comment(pr.number, `${marker}\nPhone alert sent: ${decision.row}.`); } catch (e) { d.log(`#${pr.number}: sent, but the marker comment could not be written, so the sweep may send it again`); }
    }
  }
  async function idleCheck(endedRunId) {
    const q = queueFacts(a, endedRunId);
    const idle = decideIdle({ q, waiting: q.unknown || q.busy.length ? [] : waitingOn(a, repo), repo });
    if (idle) await act(idle, false);
    else d.log(`queue: ${q.busy.length} other Claude run(s) queued or running, so Claude is not idle`);
  }
  async function runEnd(runId, attempt, isLate) {
    const decision = decideRunEnd(runEndFacts(a, repo, runId, attempt));
    d.log(`run ${runId}: ${decision.row}${isLate ? ' (late)' : ''}`);
    await act(decision, isLate);
    if (decision.row !== 'not_claude') await idleCheck(runId);
  }
  async function checksFor(pr, sha, isLate) {
    const runs = a.checkRuns(sha);
    if (!runs) { d.log(`#${pr.number}: could not read the checks`); res.code = 1; return; }
    const verdict = checksOf(runs);
    const decision = decideChecks({ pr, verdict });
    if (!decision.push) { d.log(`#${pr.number}: checks ${verdict}, nothing to send yet`); return; }
    await marked(pr, MARKER(sha, verdict), decision, isLate);
  }

  const event = env.EVENT_NAME || '';
  if (event === 'workflow_run') {
    const name = env.WF_NAME || '';
    if (CLAUDE_WORKFLOWS[name]) {
      if (!ID_OK.test(env.WF_ID || '')) { d.log('notify: WF_ID is not a run id; nothing was sent'); res.code = 1; return res; }
      await runEnd(env.WF_ID, ID_OK.test(env.WF_ATTEMPT || '') ? env.WF_ATTEMPT : 1, false);
    } else if (name === AUTOMERGE) {
      if (env.WF_CONCLUSION !== 'success') { d.log('auto-merge did not run to the end; nothing to report'); return res; }
      for (const pr of a.mergedPrs()) {
        if (!/^claude\//.test(pr.headRefName || '') || !/github-actions/.test(String(pr.mergedBy && pr.mergedBy.login || ''))) continue;
        if (!(now - ms(pr.mergedAt) <= LIMIT.mergedLookbackMin * MIN)) continue;
        await marked(pr, MERGED_MARKER, { row: 'auto_merged', push: { title: `Merged: ${cut(pr.title, 120)}`, message: `Auto-merge merged #${pr.number} (a safe change, every check green).`, level: LOW, click: pr.url, tags: ['tada'] }, wake: wake('auto_merged', { item: ping.itemName(pr.headRefName), prUrl: pr.url, checks: 'pass' }) }, false);
      }
    } else {
      const branch = env.WF_HEAD_BRANCH || '';
      const sha = env.WF_HEAD_SHA || '';
      if (!/^claude\//.test(branch) || !BRANCH_OK.test(branch) || !SHA_OK.test(sha)) { d.log('not a claude/ branch commit; nothing to report'); return res; }
      const pr = a.prForBranch(branch, 'open');
      if (!pr) { d.log(`${branch}: no open pull request; nothing to report`); return res; }
      if (pr.headRefOid !== sha) { d.log(`#${pr.number}: these checks are for an older commit; nothing to report`); return res; }
      await checksFor(pr, sha, false);
    }
  } else if (event === 'schedule' || mode === 'sweep' || mode === 'sweep-dry') {
    await sweep();
  } else if (mode === 'test') {
    await deliver({ title: 'Claude notify test', message: 'If your phone buzzed, Claude notify can reach you. Nothing else happened.', level: NORMAL, tags: ['bell'] }, 'test');
  } else {
    d.log('notify: nothing to do for this event');
  }
  return res;

  async function sweep() {
    // Two short lists, so a busy hour of skipped notify runs cannot push these off the first page.
    const notifyRuns = (a.runsOf(NOTIFY_FILE, '&event=workflow_run&status=success') || []).concat(a.runsOf(NOTIFY_FILE, '&event=schedule') || []);
    const prev = notifyRuns.filter((r) => r.event === 'schedule' && String(r.id) !== String(env.NOTIFY_RUN_ID || '') && ms(r.created_at) < now).map((r) => ms(r.created_at)).sort((x, y) => y - x)[0];
    const from = Number.isFinite(prev) ? Math.max(prev, now - LIMIT.maxWindowMin * MIN) : now - LIMIT.firstWindowMin * MIN;
    const crossed = (t) => Number.isFinite(t) && t > from && t <= now;
    d.log(`sweep: looking at ${new Date(from).toISOString()} to ${new Date(now).toISOString()}`);
    const before = res.pushes.length;
    const all = [];
    for (const [name, file] of Object.entries(CLAUDE_WORKFLOWS)) {
      const runs = a.runsOf(file);
      if (!runs) { d.log(`sweep: could not list ${file} runs`); res.code = 1; continue; }
      runs.forEach((r) => all.push(Object.assign({ wf: name }, r)));
    }
    // A run end whose notify run did not succeed: send its alert now, labelled late.
    for (const r of all.filter((x) => x.status === 'completed')) {
      if (!crossed(ms(r.updated_at) + LIMIT.settleMin * MIN)) continue;
      const done = notifyRuns.some((n) => n.event === 'workflow_run' && n.conclusion === 'success' && n.display_title === `Claude notify ${r.wf} ${r.id}`);
      if (!done) await runEnd(String(r.id), r.run_attempt || 1, true);
    }
    const running = all.filter((x) => x.status === 'in_progress');
    for (const r of all.filter((x) => QUEUED.has(x.status))) {
      if (running.length || !crossed(ms(r.created_at) + LIMIT.queuedMin * MIN)) continue;
      await act({ row: 'not_started', push: { title: 'Run has not started', message: `${r.wf} ${r.id} has waited over ${LIMIT.queuedMin} minutes with nothing else running. Open it in Actions.`, level: HIGH, click: r.html_url, tags: ['hourglass'] } }, false);
    }
    for (const r of running) {
      if (!crossed(ms(r.run_started_at || r.created_at) + LIMIT.stuckMin * MIN)) continue;
      await act({ row: 'stuck', push: { title: 'Run is stuck', message: `${r.wf} ${r.id} has run over ${LIMIT.stuckMin} minutes, past its ${LIMIT.jobMin} minute limit. Cancel it in Actions. The cancel sends its own alert.`, level: HIGH, click: r.html_url, tags: ['warning'] } }, false);
    }
    const prs = a.openPrs();
    if (!prs) { d.log('sweep: could not list the open pull requests'); res.code = 1; }
    for (const pr of (prs || []).filter((p) => /^claude\//.test(p.headRefName || '') && SHA_OK.test(p.headRefOid || ''))) {
      const runs = a.checkRuns(pr.headRefOid);
      if (!runs) continue;
      const verdict = checksOf(runs);
      if (verdict === 'none') {
        if (crossed(ms(pr.createdAt) + LIMIT.noChecksMin * MIN)) await act({ row: 'no_checks', push: { title: 'Checks never started: close and reopen', message: `#${pr.number} has no checks after ${LIMIT.noChecksMin} minutes: ${cut(pr.title, 80)}. Close the pull request and reopen it to start them.`, level: HIGH, click: pr.url, tags: ['warning'] } }, false);
      } else if (verdict === 'pending') {
        const first = Math.min(...runs.filter((c) => checkBucket(c) === 'pending').map((c) => ms(c.started_at || pr.createdAt)).filter(Number.isFinite));
        if (crossed(first + LIMIT.checksStuckMin * MIN)) await act({ row: 'checks_stuck', push: { title: 'Checks are stuck', message: `#${pr.number} has had a check running over ${LIMIT.checksStuckMin} minutes: ${cut(pr.title, 80)}.`, level: HIGH, click: pr.url, tags: ['hourglass'] } }, false);
      } else {
        const last = Math.max(...runs.map((c) => ms(c.completed_at)).filter(Number.isFinite));
        if (crossed(last + LIMIT.settleMin * MIN)) await marked(pr, MARKER(pr.headRefOid, verdict), decideChecks({ pr, verdict }), true);
      }
    }
    if (detroitHour(now) === 6) {
      const n = res.pushes.length - before;
      await act({ row: 'heartbeat', push: { title: 'Claude notify is on', message: `The hourly check ran. ${n ? `It sent ${n} alert${n === 1 ? '' : 's'} above.` : 'Nothing was missed.'} If this line is missing some morning, the hourly check is down.`, level: LOW, click: `https://github.com/${repo}/actions/workflows/${NOTIFY_FILE}`, tags: ['white_check_mark'] } }, false);
    }
  }
}

/* ---------------- the case table, as fixtures (the dry run prints these; the tests check them) ---------------- */
const FIX_REPO = 'o/r';
const T0 = Date.parse('2026-12-15T17:00:00Z'); // noon in Detroit
const iso = (t) => new Date(t).toISOString();
const ago = (m, from) => iso((from || T0) - m * MIN);
const SHA1 = 'a1'.repeat(20);
const SHA2 = 'b2'.repeat(20);
const SHA3 = 'c3'.repeat(20);
const runUrlOf = (id) => `https://github.com/${FIX_REPO}/actions/runs/${id}`;
const prUrlOf = (n) => `https://github.com/${FIX_REPO}/pull/${n}`;
function wfRun(id, name, o) {
  return Object.assign({ id, name, status: 'completed', conclusion: 'success', run_attempt: 1, html_url: runUrlOf(id), display_title: name, event: name === 'Claude issue' ? 'issues' : 'workflow_dispatch', created_at: ago(60), run_started_at: ago(60), updated_at: ago(1) }, o || {});
}
function claudeJob(conclusion, o) {
  const opt = Object.assign({ jobFrom: 50, jobTo: 2, stepFrom: 48, stepTo: 5, name: 'claude' }, o || {});
  return {
    name: opt.name, status: 'completed', conclusion, started_at: ago(opt.jobFrom), completed_at: ago(opt.jobTo),
    steps: opt.noSteps ? [] : [
      { name: 'Set up job', status: 'completed', conclusion: 'success', started_at: ago(opt.jobFrom), completed_at: ago(opt.jobFrom - 0.5) },
      { name: 'Claude works on the run branch', status: 'completed', conclusion: conclusion === 'success' ? 'success' : (opt.stepConclusion || 'failure'), started_at: ago(opt.stepFrom), completed_at: ago(opt.stepTo) },
    ],
  };
}
const pingJob = { name: 'ping', status: 'completed', conclusion: 'success', started_at: ago(2), completed_at: ago(1), steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }] };
const BUSY = () => wfRun(9001, 'Claude run', { status: 'queued', conclusion: null, created_at: ago(2), run_started_at: null });
const green = (from) => [
  { name: 'guard', status: 'completed', conclusion: 'success', started_at: ago(10, from), completed_at: ago(2, from) },
  { name: 'gitleaks', status: 'completed', conclusion: 'success', started_at: ago(10, from), completed_at: ago(3, from) },
  { name: 'qa', status: 'completed', conclusion: 'skipped', started_at: ago(10, from), completed_at: ago(10, from) },
];
const PR12 = { number: 12, url: prUrlOf(12), title: 'Fix the thing', isDraft: false, state: 'OPEN', headRefName: 'claude/fix-thing-101', headRefOid: SHA1, createdAt: ago(30) };
function world(o) {
  const w = Object.assign({ runs: {}, jobs: {}, refs: [], prs: [], checkRuns: {}, comments: {} }, o || {});
  w.workflowRuns = Object.assign({ 'claude-run.yml': [], 'claude-issue.yml': [], 'claude-notify.yml': [] }, (o && o.workflowRuns) || {});
  Object.keys(w.workflowRuns).forEach((f) => w.workflowRuns[f].forEach((r) => { if (r.name && !w.runs[r.id]) w.runs[r.id] = r; }));
  return w;
}
const runEndEnv = (id, name, conclusion) => ({ EVENT_NAME: 'workflow_run', REPO: FIX_REPO, WF_NAME: name || 'Claude run', WF_ID: String(id), WF_ATTEMPT: '1', WF_CONCLUSION: conclusion || 'success', WF_HEAD_BRANCH: 'main', WF_HEAD_SHA: SHA3, NOTIFY_RUN_ID: '5000' });
const checksEnv = (branch, sha) => ({ EVENT_NAME: 'workflow_run', REPO: FIX_REPO, WF_NAME: 'SitePlumb QA', WF_ID: '7001', WF_ATTEMPT: '1', WF_CONCLUSION: 'success', WF_HEAD_BRANCH: branch, WF_HEAD_SHA: sha, NOTIFY_RUN_ID: '5000' });
const sweepEnv = () => ({ EVENT_NAME: 'schedule', REPO: FIX_REPO, NOTIFY_RUN_ID: '5000' });
const prevSweep = (now) => ({ id: 4999, name: 'Claude notify', event: 'schedule', status: 'completed', conclusion: 'success', display_title: 'Claude notify schedule', created_at: ago(60, now) });
/* A Claude run that ended: claude job `c`, branches pushed, pull requests, and whether another run is queued. */
function ended(id, c, o) {
  const opt = o || {};
  return world({
    workflowRuns: { 'claude-run.yml': [wfRun(id, 'Claude run', Object.assign({ conclusion: opt.runConclusion || (c && c.conclusion === 'success' ? 'success' : (c ? c.conclusion : 'failure')) }, opt.run || {}))].concat(opt.idle ? [] : [BUSY()]) },
    jobs: { [id]: [c, pingJob].filter(Boolean) }, refs: opt.refs || [], prs: opt.prs || [], checkRuns: opt.checkRuns || {},
  });
}
const WIP = (id) => `claude/wip-fix-thing-${id}`;
const HB_NOW = Date.parse('2026-12-15T11:30:00Z'); // 6:30 AM in Detroit
const CASES = [
  { id: 'ready', label: 'PR open, checks green', env: checksEnv('claude/fix-thing-101', SHA1), world: world({ prs: [PR12], checkRuns: { [SHA1]: green() } }) },
  { id: 'checks_failed', label: 'PR open, a check red', env: checksEnv('claude/fix-thing-101', SHA1), world: world({ prs: [PR12], checkRuns: { [SHA1]: green().map((c, i) => (i === 0 ? Object.assign({}, c, { conclusion: 'failure' }) : c)) } }) },
  { id: 'run_failed', label: 'Run failed (an error, or 200 turns)', env: runEndEnv(101, 'Claude run', 'failure'), world: ended(101, claudeJob('failure', { jobFrom: 30, stepFrom: 29, stepTo: 4 }), { refs: [WIP(101)] }) },
  { id: 'timeout', label: 'Run timed out (90 minute job limit)', env: runEndEnv(102, 'Claude run', 'cancelled'), world: ended(102, claudeJob('cancelled', { jobFrom: 95, jobTo: 5, stepFrom: 94, stepTo: 20, stepConclusion: 'cancelled' }), { refs: [WIP(102)] }) },
  { id: 'step_timeout', label: 'Run timed out (75 minute Claude step limit)', env: runEndEnv(103, 'Claude run', 'failure'), world: ended(103, claudeJob('failure', { jobFrom: 82, jobTo: 2, stepFrom: 80, stepTo: 5 }), { refs: [WIP(103)] }) },
  { id: 'no_push', label: 'Run ended, nothing pushed (the blocker is in the run log)', env: runEndEnv(104), world: ended(104, claudeJob('success')) },
  { id: 'pushed_no_pr', label: 'Pushed, no PR, and the harness could not open one', env: runEndEnv(105), world: ended(105, claudeJob('success'), { refs: ['claude/fix-thing-105'] }) },
  { id: 'draft_pr', label: 'Pushed, no PR, the harness opened a held draft', env: runEndEnv(106), world: ended(106, claudeJob('success'), { refs: ['claude/fix-thing-106'], prs: [{ number: 13, url: prUrlOf(13), title: 'Claude run: fix-thing-106 (opened by the harness)', isDraft: true, state: 'OPEN', headRefName: 'claude/fix-thing-106', headRefOid: SHA2, createdAt: ago(3) }] }) },
  { id: 'cancelled', label: 'Cancelled by a person after it started', env: runEndEnv(107, 'Claude run', 'cancelled'), world: ended(107, claudeJob('cancelled', { jobFrom: 20, stepFrom: 19, stepTo: 3, stepConclusion: 'cancelled' })) },
  { id: 'never_started', label: 'Cancelled before it started (a person, or a newer queued run replaced it)', env: runEndEnv(108, 'Claude run', 'cancelled'), world: ended(108, claudeJob('cancelled', { noSteps: true }), { runConclusion: 'cancelled' }) },
  { id: 'gate_refused', label: 'Label start stopped by the gate', env: runEndEnv(109, 'Claude issue'), world: world({ workflowRuns: { 'claude-issue.yml': [wfRun(109, 'Claude issue', { display_title: 'Tidy the crew packet copy' })], 'claude-run.yml': [BUSY()] }, jobs: { 109: [{ name: 'gate', status: 'completed', conclusion: 'success', steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }] }, { name: 'run', status: 'completed', conclusion: 'skipped', steps: [] }] } }) },
  { id: 'unreadable', label: 'Run ended but GitHub would not say how', env: runEndEnv(110), world: world({ workflowRuns: { 'claude-run.yml': [BUSY()] } }) },
  { id: 'pr_open', label: 'Run ended with a PR (the checks path sends ready or failed)', env: runEndEnv(111), world: ended(111, claudeJob('success'), { refs: ['claude/fix-thing-111'], prs: [Object.assign({}, PR12, { headRefName: 'claude/fix-thing-111' })] }) },
  { id: 'not_claude', label: 'Issue labeled something other than claude (every job skipped)', env: runEndEnv(112, 'Claude issue'), world: world({ workflowRuns: { 'claude-issue.yml': [wfRun(112, 'Claude issue', { conclusion: 'skipped' })] }, jobs: { 112: [{ name: 'gate', status: 'completed', conclusion: 'skipped', steps: [] }, { name: 'run', status: 'completed', conclusion: 'skipped', steps: [] }] } }) },
  { id: 'idle_nothing', label: 'Idle queue: run ended, nothing queued, no PR open', env: runEndEnv(113), world: ended(113, claudeJob('success'), { idle: true, refs: ['claude/fix-thing-113'], prs: [{ number: 11, url: prUrlOf(11), title: 'Merged already', isDraft: false, state: 'MERGED', headRefName: 'claude/fix-thing-113', headRefOid: SHA2 }] }) },
  { id: 'idle_waiting', label: 'Idle queue: run ended, a PR waits for your OK', env: runEndEnv(114), world: ended(114, claudeJob('success'), { idle: true, refs: ['claude/fix-thing-114'], prs: [Object.assign({}, PR12, { headRefName: 'claude/fix-thing-114' })], checkRuns: { [SHA1]: green() } }) },
  { id: 'failed_then_idle', label: 'Run failed and nothing else is queued', env: runEndEnv(115, 'Claude run', 'failure'), world: ended(115, claudeJob('failure', { jobFrom: 30, stepFrom: 29, stepTo: 4 }), { idle: true, refs: [WIP(115)] }) },
  { id: 'auto_merged', label: 'Auto-merged (a safe change)', env: Object.assign(runEndEnv(7100, AUTOMERGE), { WF_NAME: AUTOMERGE }), world: world({ prs: [{ number: 14, url: prUrlOf(14), title: 'Tidy the docs', state: 'MERGED', headRefName: 'claude/docs-tidy-77', mergedAt: ago(3), mergedBy: { login: 'app/github-actions' } }] }) },
  { id: 'merged_by_peter', label: 'Merged by Peter (no push, no wake)', env: Object.assign(runEndEnv(7101, AUTOMERGE), { WF_NAME: AUTOMERGE }), world: world({ prs: [{ number: 15, url: prUrlOf(15), title: 'K4 sync fix', state: 'MERGED', headRefName: 'claude/k4-fix-78', mergedAt: ago(3), mergedBy: { login: 'AnEspresso' } }] }) },
  { id: 'not_started', label: 'Sweep: queued over 15 minutes, nothing running', env: sweepEnv(), world: world({ workflowRuns: { 'claude-run.yml': [wfRun(201, 'Claude run', { status: 'queued', conclusion: null, created_at: ago(30), run_started_at: null })], 'claude-notify.yml': [prevSweep()] } }) },
  { id: 'stuck', label: 'Sweep: in progress over 95 minutes', env: sweepEnv(), world: world({ workflowRuns: { 'claude-run.yml': [wfRun(202, 'Claude run', { status: 'in_progress', conclusion: null, created_at: ago(110), run_started_at: ago(100) })], 'claude-notify.yml': [prevSweep()] } }) },
  { id: 'no_checks', label: 'Sweep: PR has no checks after 10 minutes', env: sweepEnv(), world: world({ workflowRuns: { 'claude-notify.yml': [prevSweep()] }, prs: [{ number: 16, url: prUrlOf(16), title: 'Harness draft', isDraft: true, state: 'OPEN', headRefName: 'claude/x-203', headRefOid: SHA2, createdAt: ago(20) }] }) },
  { id: 'checks_stuck', label: 'Sweep: checks pending over 45 minutes', env: sweepEnv(), world: world({ workflowRuns: { 'claude-notify.yml': [prevSweep()] }, prs: [{ number: 17, url: prUrlOf(17), title: 'Slow QA', isDraft: false, state: 'OPEN', headRefName: 'claude/y-204', headRefOid: SHA2, createdAt: ago(70) }], checkRuns: { [SHA2]: [{ name: 'qa', status: 'in_progress', conclusion: null, started_at: ago(50) }] } }) },
  { id: 'late_run_end', label: 'Sweep: a run end the notifier missed (sent late)', env: Object.assign(sweepEnv(), { LATE_RUN_ID: '301' }), world: world({ workflowRuns: { 'claude-run.yml': [wfRun(301, 'Claude run', { conclusion: 'failure', updated_at: ago(20) }), wfRun(302, 'Claude run', { status: 'in_progress', conclusion: null, created_at: ago(10), run_started_at: ago(10) })], 'claude-notify.yml': [prevSweep(), { id: 4998, name: 'Claude notify', event: 'workflow_run', status: 'completed', conclusion: 'failure', display_title: 'Claude notify Claude run 301', created_at: ago(19) }] }, jobs: { 301: [claudeJob('failure', { jobFrom: 50, jobTo: 21, stepFrom: 49, stepTo: 22 })] }, refs: [WIP(301)] }) },
  { id: 'late_checks', label: 'Sweep: checks finished and the notifier missed it (sent late)', env: sweepEnv(), world: world({ workflowRuns: { 'claude-notify.yml': [prevSweep()] }, prs: [{ number: 18, url: prUrlOf(18), title: 'Plain words in the office', isDraft: false, state: 'OPEN', headRefName: 'claude/z-205', headRefOid: SHA2, createdAt: ago(40) }], checkRuns: { [SHA2]: green(T0 - 18 * MIN) } }) },
  { id: 'heartbeat', label: 'Sweep: the 6 AM all-quiet line', env: sweepEnv(), now: HB_NOW, world: world({ workflowRuns: { 'claude-notify.yml': [prevSweep(HB_NOW)] } }) },
];
CASES.forEach((c) => { if (!c.now) c.now = T0; });

/* A fake gh over a fixture world, for the dry-run table and the tests. Comments it is asked to write are added
 * to the world, so a second run sees the marker. */
function fakeGh(w) {
  const j = (x) => JSON.stringify(x);
  const notFound = () => { const e = new Error('HTTP 404'); e.stdout = ''; throw e; };
  return (args) => {
    const arg = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
    let m;
    if (args[0] === 'api') {
      const p = String(args[1] || '');
      if ((m = p.match(/\/actions\/runs\/(\d+)\/attempts\/\d+\/jobs/))) return w.runs[m[1]] ? j({ jobs: w.jobs[m[1]] || [] }) : notFound();
      if ((m = p.match(/\/actions\/runs\/(\d+)$/))) return w.runs[m[1]] ? j(w.runs[m[1]]) : notFound();
      if ((m = p.match(/\/actions\/workflows\/([^/]+)\/runs/))) return j({ workflow_runs: w.workflowRuns[m[1]] || [] });
      if (/\/git\/matching-refs\/heads\/claude\/$/.test(p)) return j(w.refs.map((r) => ({ ref: 'refs/heads/' + r })));
      if ((m = p.match(/\/commits\/([0-9a-f]+)\/check-runs/))) return j({ check_runs: w.checkRuns[m[1]] || [] });
      if ((m = p.match(/\/issues\/(\d+)\/comments/))) return j(w.comments[m[1]] || []);
    }
    if (args[0] === 'pr' && args[1] === 'list') {
      const state = arg('--state');
      const head = arg('--head');
      let list = w.prs.filter((p) => !head || p.headRefName === head);
      if (state === 'open') list = list.filter((p) => p.state === 'OPEN');
      if (state === 'merged') list = list.filter((p) => p.state === 'MERGED');
      return j(list.slice(0, Number(arg('--limit') || 30)));
    }
    if (args[0] === 'pr' && args[1] === 'comment') { const n = args[2]; (w.comments[n] = w.comments[n] || []).push({ body: arg('--body') }); return ''; }
    throw new Error('fake gh: unexpected call ' + args.join(' '));
  };
}

async function table(log) {
  log('Claude notify: dry run of every case-table row (fixtures, fake gh). Nothing was sent. The topic is never printed.');
  let code = 0;
  for (const c of CASES) {
    log('');
    log(`[${c.id}] ${c.label}`);
    const lines = [];
    const r = await notify(Object.assign({}, c.env, { DRY_RUN: '1' }), { gh: fakeGh(JSON.parse(JSON.stringify(c.world))), now: () => c.now || T0, log: (m) => lines.push(m) });
    lines.filter((l) => /^(would push|wake):/.test(l)).forEach((l) => log('    ' + l));
    if (!r.pushes.length) log('    push: none');
    if (!r.wakes.length) log('    wake: none');
    if (r.code) code = 1;
  }
  log('');
  log('Dry run finished: nothing was sent.');
  return code;
}

if (require.main === module) {
  const argv = process.argv.slice(2);
  const log = (m) => console.log(m);
  const clean = (e) => String(e && e.message || e).split(process.env.NTFY_TOPIC || '\u0000').join('***');
  const job = argv.includes('--table') || (process.env.MODE === 'table' && process.env.EVENT_NAME === 'workflow_dispatch')
    ? table(log)
    : notify(process.env, { argv, log }).then((r) => r.code);
  job.then((c) => process.exit(c), (e) => { console.log('notify: failed unexpectedly: ' + clean(e)); process.exit(1); });
}
module.exports = { notify, table, decideRunEnd, decideChecks, decideIdle, checkBucket, checksOf, detroitHour, isQuiet, priorityFor, ntfyPost, fakeGh, CASES, MARKER, MERGED_MARKER, LIMIT };
