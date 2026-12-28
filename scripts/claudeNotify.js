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
 *             gate refused, no push, no PR, harness draft. Then the idle WAKE check (a webhook to the coordinator,
 *             never a phone push). "Claude is idle" is not sent here any more: see sweep.
 *   checks    a check workflow completed on a claude/ branch: once every check on the head commit is done
 *             (or one failed), "Ready to approve" or "Checks failed". A marker comment on the pull request,
 *             written only after the push was accepted, keeps it to one push per commit and verdict.
 *   fix/      a run outside GitHub (#668). A check workflow completed on a fix/ branch: once the checks reach pass or fail, the
 *             phone is told ("Ready to approve", "Checks passed (draft)" or "Checks failed") and the coordinator is woken with
 *             the pull request number, title and verdict ONLY, each once per commit and verdict (a marker comment each, so a
 *             refused one is tried again alone). The sweep adds "Checks never started", "Checks are stuck", "Conflict with
 *             main" (phone only) and a missed pass or fail. The label hold and an open long run silence none of these, and no
 *             fix/ push or marker names the branch.
 *   merged    "Claude auto-merge" completed: "Merged" (low) for a claude/ pull request it merged.
 *   sweep     hourly (schedule): "Claude is idle" (the only sender, 20 quiet minutes, see idlePush) and what the paths
 *             above missed. A run end whose notify run did not
 *             succeed (late), checks with no marker (late), a run queued over 15 minutes with nothing
 *             running, a run in progress over 95 minutes, a pull request with no checks after 10 minutes,
 *             checks pending over 45 minutes. Stateless: it alerts only for thresholds crossed since the
 *             previous sweep started, so a late or skipped sweep cannot double-send. One low "all quiet"
 *             line in the 6 AM Detroit hour shows the sweep is alive.
 *   dispatch  MODE table (default, prints every case-table row, sends nothing), test (one real push),
 *             sweep-dry, sweep.
 *
 * Fewer pushes (Peter, 12/16 6:30 PM ET): Projects Manager reports finished work in chat, so two pushes were mostly duplicates and
 * said things needed him when they did not. (1) "Draft checks passed" is no longer pushed; the coordinator webhook is unchanged
 * (the run-end pr_open wake, and the idle wake that names a green draft). (2) "Claude is idle" is sent only after 20 continuous
 * minutes with no Claude run running or queued, by the hourly sweep, so it is sent between 20 and 80 minutes after the last run
 * ended, and not at all when a run starts first.
 *
 * Quiet hours: 10 PM to 6 AM America/Detroit every push goes at priority 2 (low: listed, no sound). Nothing
 * is held or dropped. By day: ready and idle 3, failures and stuck 4, cancelled by a person and merged 2.
 *
 * Coordinator wakes (rollout step 5, 12/16): this script is the ONLY sender. For the rows marked "wake" in the plan it
 * posts {source,item,status,pr_url,checks,files,run_url} to the work-ready webhook, the same body the retired ping job sent
 * (without final_message and note: the run link carries the final message in its step summary). A refused or missing
 * wake tells the phone ("Coordinator wake failed") and turns the step red. After a wake for a pull request that is ready
 * or failed, the marker comment also carries the old siteplumb-ping marker, so scripts/sweepUnreported.js (the box
 * backstop) still sees that head commit as reported. A long-run item (run title starts with lr) never wakes the coordinator.
 *
 * Work that stopped wakes the coordinator too (Peter, 12/16 4:11 PM ET: "Runs need to be followed through and I need to be
 * updated when work stops"). Runs 49823604039 (#284) and 49859789891 (#285) ended with a pull request, notify logged pr_open
 * and only buzzed the phone, and #285 then went CONFLICTING with nobody told. So:
 *   - every run end with a pull request whose checks are already pass or fail wakes the coordinator with status pr_open, ONCE per
 *     run id. While the checks are still running (checks "none", the usual case) it sends NO wake (Peter, 12/20/2026): the checks
 *     path (ready, failed) or the idle wake tells the coordinator when they finish. Run-end failure wakes are unchanged. Once a wake is accepted
 *     the step prints a ::notice title=siteplumb-notified:: line (a job annotation), and a later pass for the same run (the
 *     hourly late path, a notify re-run) reads the notify runs' annotations and sends no second wake. The late path also skips
 *     a phone push that the earlier pass for that run attempt already delivered.
 *   - the idle wake: when no Claude run is running or queued and an open claude/ pull request waits on the coordinator (a
 *     green draft, a conflict or failed checks; not one labeled hold), status idle, once per waiting set (the PR numbers
 *     and head commits, hashed into a marker comment on the lowest-numbered one). Checked at a run end, when a pull
 *     request's checks finish, and by the hourly sweep. When this pass already woke the coordinator the idle wake is folded
 *     into it (the marker is written, nothing more is posted), because the routine sweeps every pull request on any wake.
 *   - a pull request that turns CONFLICTING wakes it with status conflict, once per head commit (the conflict marker).
 *   - a review (pm-plan-review), a run whose retry is queued and a usage-limit stop still send no wake (#281), and no idle
 *     wake at their run end either. While a long run is open none of these is sent (the digest carries them).
 *
 * One wake per sweep (Peter, 12/20: the hourly pass sent 17 wakes in two minutes, one per open draft, for run ends already delivered):
 *   - the sweep finds a delivered run end by its run id in the notify runs, read page by page back to the window start, since the
 *     check workflows' own notify runs crowd a single page of 100 on a busy night;
 *   - wakes found by the sweep are queued and sent as ONE body at the end (flushWakes): the item's own, or a summary naming all;
 *   - an idle wake of its own needs 20 continuous quiet minutes (idleCheck), once per waiting set. Tests: claudeNotifyStorm.test.js.
 *
 * Reads from the environment, never the command line:
 *   NTFY_TOPIC   the ntfy topic. On public ntfy.sh it is the only password: it goes only inside the JSON
 *                body of the POST, never in a URL, a log line, an argument list or error text.
 *   NTFY_URL     the ntfy server (default https://ntfy.sh). Tests point it at 127.0.0.1.
 *   SITEPLUMB_WORK_READY_SECRET, PING_URL   the second channel: if ntfy refuses a push, the coordinator bot's webhook
 *                gets the same words (status alert). Both failing turns the step red. The daily 6 AM test line and
 *                every alert use it.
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
const ping = require('./workReadyPing.js');
const ntfy = require('./lib/ntfy.js');
const reportOnly = require('./lib/reportOnly.js');
const L = require('./lib/longRunLedger.js');
const dt = require('./lib/detroitTime.js');
const digestLib = require('./longRunDigest.js');
const { isBlocker } = require('./problemBlockers.js');
const crypto = require('crypto');

const CLAUDE_WORKFLOWS = { 'Claude run': 'claude-run.yml', 'Claude issue': 'claude-issue.yml' };
/* The name of an ended run is its run name, not the workflow name: a label makes it "Claude run <label>" (claude-run.yml) and the
 * long-run engine's is "Claude queue <event>" (claude-queue.yml). 12/16: matching the whole name skipped every labeled run, so a
 * labeled run that failed woke nobody. wfKind gives the workflow a run name belongs to, or '' (a check workflow). */
const WF_KINDS = ['Claude run', 'Claude issue', 'Claude queue', 'Claude auto-merge'];
const wfKind = (name) => WF_KINDS.find((k) => name === k || String(name || '').startsWith(k + ' ')) || '';
const AUTOMERGE = 'Claude auto-merge';
const QUEUE = 'Claude queue';
const NOTIFY_FILE = 'claude-notify.yml';
const MIN = 60000;
const LIMIT = { stepMin: 75, jobMin: 90, queuedMin: 10, stuckMin: 95, noChecksMin: 10, checksStuckMin: 45, settleMin: 5, mergedLookbackMin: 120, firstWindowMin: 65, maxWindowMin: 24 * 60,
  remindFirstMin: 120, remindEveryMin: 240, noRunEveryMin: 180, idleMin: 20, notifyPages: 10, notifyLookbackMin: 6 * 60, notifySlackMin: 30,
  stalledMin: L.RULES.stalledMin, overdueMin: 60, lateDigestMin: 30, digestHoldMin: 90, ledgerLookbackMin: 36 * 60, dayOffLookbackMin: 16 * 60 };
const { LOW, NORMAL, HIGH, TOPIC_OK, detroitHour, isQuiet, priorityFor, ntfyPost } = ntfy;
const REPO_OK = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const BRANCH_OK = /^[A-Za-z0-9._/-]{1,200}$/;
const SHA_OK = /^[0-9a-f]{40}$/;
const ID_OK = /^[0-9]{1,20}$/;
const QUEUED = new Set(['queued', 'pending', 'waiting', 'requested']);
const FAIL_CONCLUSIONS = new Set(['failure', 'timed_out', 'cancelled', 'action_required', 'startup_failure', 'stale']);
const MARKER = (sha, verdict) => `<!-- siteplumb-notify sha=${sha} checks=${verdict} -->`;
const MERGED_MARKER = '<!-- siteplumb-notify merged -->';
const STATE_MARKER = (sha, state) => `<!-- siteplumb-notify sha=${sha} state=${state} -->`;
const ISO_OK = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;
/* Long runs (docs/plans/long-runs.md). While a long run is open, or its digest is built and not yet sent, the pushes about
 * single items are held: the digest carries them. A held push writes no marker, so it can still go out afterwards. A
 * BLOCKER: line and every emergency (a usage limit, a sign-in error, a run that never started, a stuck run) are never held. */
const HOLD_ROWS = new Set(['pr_open', 'ready', 'checks_failed', 'run_failed', 'timeout', 'cancelled', 'no_push', 'pushed_no_pr', 'draft_pr', 'denied', 'idle', 'reminder', 'conflict', 'behind', 'auto_merged', 'no_run', 'no_checks', 'checks_stuck']);
const DIGEST_MARKER = '<!-- siteplumb-notify digest sent -->';
const STARTED_MARKER = '<!-- siteplumb-notify long-run started -->';
const SKIPPED_MARKER = '<!-- siteplumb-notify long-run skipped -->';
const OVERDUE_MARKER = '<!-- siteplumb-notify long-run overdue -->';
const STALLED_MARKER = (at) => `<!-- siteplumb-notify long-run stalled at=${at} -->`;
const LONG_RUN_TITLE = /^Claude run lr/;
/* What a pass delivered for one ended run, as a job annotation GitHub keeps: "::notice title=siteplumb-notified::run=<id>
 * attempt=<n> what=wake|push|idle". Plain tokens only, read back with parseNotice's rules. A run-end pass writes at most three,
 * well under GitHub's per-step annotation cap; a sweep that replays many runs at once could pass it, and then a later replay
 * may repeat a wake (never drop one). */
const NOTED = 'siteplumb-notified';
const NOTED_LINE = (runId, attempt, what) => `::notice title=${NOTED}::run=${runId} attempt=${attempt} what=${what}`;
const NOTIFY_TITLE = /^Claude notify .+ (\d{1,20})$/;
/* The idle wake's marker: a hash of the waiting set (each PR number and head commit), so the same set is told once. */
const IDLE_MARKER = (hash) => `<!-- siteplumb-notify idle=${hash} -->`;
/* A comment-only review (title "Claude run pm-plan-review...") opens no pull request on purpose. Peter, 12/16 8:33 AM ET: it never
 * wakes the coordinator for "no pull request", a cancel or a timeout; a Claude job that truly failed still does, once. */
const REVIEW_TITLE = /^Claude run pm-plan-review/;

/* ---------------- time ---------------- */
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
/* When the oldest still-pending check started, and when the newest finished one ended (the sweep's clocks). */
const pendingSince = (pr, runs) => Math.min(...runs.filter((c) => checkBucket(c) === 'pending').map((c) => ms(c.started_at || pr.createdAt)).filter(Number.isFinite));
const lastCheckEnd = (runs) => Math.max(...runs.map((c) => ms(c.completed_at)).filter(Number.isFinite));

/* ---------------- GitHub reads (gh without a shell) ---------------- */
function api(gh, repo) {
  let allPrsCache = null;
  const j = (args, fallback) => ping.json(gh, args, fallback);
  const arr = (x) => (Array.isArray(x) ? x : null);
  return {
    run: (id) => j(['api', `repos/${repo}/actions/runs/${id}`], null),
    jobs: (id, attempt) => arr((j(['api', `repos/${repo}/actions/runs/${id}/attempts/${attempt || 1}/jobs?per_page=100`], null) || {}).jobs),
    refs: () => arr(j(['api', `repos/${repo}/git/matching-refs/heads/claude/`], null)),
    prForBranch: (b, state) => (arr(j(['pr', 'list', '--repo', repo, '--head', b, '--state', state, '--json', 'number,url,title,isDraft,state,headRefName,headRefOid,createdAt', '--limit', '1'], null)) || [])[0] || null,
    openPrs: () => arr(j(['pr', 'list', '--repo', repo, '--state', 'open', '--json', 'number,url,title,isDraft,state,headRefName,headRefOid,createdAt,mergeable,labels', '--limit', '100'], null)),
    // Every pull request, whatever its state, newest first (read once per pass). A run's branch is deleted when its pull request
    // merges, so the pull request is the only record of where a finished run went: see runEndFacts.
    allPrs: () => { if (!allPrsCache) allPrsCache = arr(j(['pr', 'list', '--repo', repo, '--state', 'all', '--json', 'number,url,title,isDraft,state,headRefName,headRefOid,createdAt,mergedAt', '--limit', '100'], null)) || []; return allPrsCache; },
    mergedPrs: () => arr(j(['pr', 'list', '--repo', repo, '--state', 'merged', '--json', 'number,url,title,headRefName,mergedAt,mergedBy', '--limit', '30'], null)) || [],
    // Report-only checks (the nightly mutation job) never decide the verdict: they are dropped here, for every reader.
    checkRuns: (sha) => { const x = arr((j(['api', `repos/${repo}/commits/${sha}/check-runs?per_page=100`], null) || {}).check_runs); return x ? reportOnly.requiredOnly(x) : x; },
    annotations: (jobId) => arr(j(['api', `repos/${repo}/check-runs/${jobId}/annotations?per_page=50`], null)),
    compare: (sha) => j(['api', `repos/${repo}/compare/main...${sha}?per_page=1`], null),
    comments: (n) => arr(j(['api', `repos/${repo}/issues/${n}/comments?per_page=100`], null)) || [],
    comment: (n, body) => gh(['pr', 'comment', String(n), '--repo', repo, '--body', body]),
    // Long runs. A failed read gives [] / '' so an unreadable ledger never stops the ordinary alerts.
    ledgers: () => { try { return arr(j(['issue', 'list', '--repo', repo, '--label', L.LABEL, '--state', 'all', '--json', 'number,state,body,createdAt,updatedAt', '--limit', '5'], null)) || []; } catch (e) { return []; } },
    issueComment: (n, body) => gh(['issue', 'comment', String(n), '--repo', repo, '--body', body]),
    prFiles: (n) => { try { return (((j(['pr', 'view', String(n), '--repo', repo, '--json', 'files'], null) || {}).files) || []).map((f) => f && f.path).filter(Boolean); } catch (e) { return []; } },
    prBody: (n) => { try { return String((j(['pr', 'view', String(n), '--repo', repo, '--json', 'body'], null) || {}).body || ''); } catch (e) { return ''; } },
    // maxPages > 1 reads on while a page is full (newest first), so a busy night cannot push the runs it needs off page one. The
    // list has .truncated set when the last page was still full, and is null only when the first page could not be read.
    runsOf: (file, query, maxPages) => {
      const per = query ? 100 : 50;
      const out = [];
      for (let page = 1; page <= (maxPages || 1); page++) {
        const got = arr((j(['api', `repos/${repo}/actions/workflows/${file}/runs?per_page=${per}${query || ''}${page > 1 ? `&page=${page}` : ''}`], null) || {}).workflow_runs);
        if (!got) { if (page === 1) return null; out.truncated = true; return out; }
        out.push(...got);
        if (got.length < per) return out;
      }
      out.truncated = true;
      return out;
    },
  };
}

/* ---------------- the decision table ---------------- */
const wake = (status, f) => Object.assign({ status, item: f.item, prUrl: f.prUrl || null, checks: f.checks || 'none', runUrl: f.runUrl || null }, f.note ? { note: f.note } : {});
const late = (push, isLate) => (push && isLate ? Object.assign({}, push, { title: 'Late: ' + push.title }) : push);
const isClaudeJob = (j) => j && (j.name === 'claude' || /\/ claude$/.test(j.name || ''));

/* One fixed-format job annotation ("::notice title=<title>::key=value key=value", printed by
 * scripts/claudeRunFinalMessage.js and scripts/claudeRetry.js) as an object. Only plain tokens are accepted, so a
 * changed checkout cannot put free text into an alert. */
function noticeTokens(message) {
  const out = {};
  String(message || '').split(/\s+/).forEach((tok) => { const m = tok.match(/^([a-z_]+)=([A-Za-z0-9:._-]{1,40})$/); if (m) out[m[1]] = m[2]; });
  return out;
}
function parseNotice(list, title) {
  const hit = (list || []).find((x) => x && x.title === title);
  return hit ? noticeTokens(hit.message) : null;
}
const hasLabel = (pr, name) => (pr.labels || []).some((l) => l && l.name === name);
const isRetryJob = (j) => j && (j.name === 'retry' || /\/ retry$/.test(j.name || ''));
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`;
/* A time for Peter, in Detroit. The narrow no-break space newer ICU puts before PM is turned into a plain space. */
function fmtDetroit(iso) {
  const t = Date.parse(iso || '');
  if (!Number.isFinite(t)) return '';
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(t)).replace(/[\u202f\u00a0]/g, ' ');
}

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
    // 12/20 (runs 50685356470 and 50679667457): GitHub deletes a pull request's branch when it merges, so a run that ended well
    // looked like "nothing pushed" hours later and the hourly check sent "Late: Stopped, no PR". A merged or closed pull request
    // from this run's branch (claude/<name>-<run id>) means the work went somewhere: the run end is already handled.
    else f.settledPr = (a.allPrs ? a.allPrs() : []).find((p) => p && /^claude\//.test(p.headRefName || '') && !String(p.headRefName).startsWith('claude/wip-') && String(p.headRefName).endsWith('-' + runId) && (p.state === 'MERGED' || p.state === 'CLOSED')) || null;
    // The pr_open wake is sent only when the checks are already pass or fail; still running (or not started) reads as none, and sends no wake.
    if (f.pr && SHA_OK.test(f.pr.headRefOid || '')) { const v = checksOf(a.checkRuns(f.pr.headRefOid)); f.checks = v === 'pass' || v === 'fail' ? v : 'none'; }
    // How Claude stopped, and what the harness did about it. These come from fixed-format job annotations. If they
    // cannot be read the facts stay at their quiet defaults and the other rows still alert.
    const ra = parseNotice(claudeJob.id ? a.annotations(claudeJob.id) : null, 'siteplumb-run') || {};
    f.denials = /^\d{1,4}$/.test(ra.denials || '') ? Number(ra.denials) : 0;
    f.stop = ra.stop === 'usage_limit' || ra.stop === 'auth' ? ra.stop : '';
    f.blocker = ra.blocker === 'true';
    f.until = ISO_OK.test(ra.until || '') ? ra.until : '';
    const rj = jobs.find(isRetryJob);
    const rr = parseNotice(rj && rj.id ? a.annotations(rj.id) : null, 'siteplumb-retry') || {};
    f.retryKind = ['retry', 'blocked', 'none'].includes(rr.kind) ? rr.kind : '';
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
  const review = REVIEW_TITLE.test(String(run.display_title || ''));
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
  const denied = f.denials > 0 ? ` Claude was denied ${plural(f.denials, 'tool call', 'tool calls')}.` : '';
  const retrying = f.retryKind === 'retry';
  const retryNote = retrying ? ' An automatic retry is queued.' : '';
  // A usage limit and a sign-in error are named first: they are never retried, and Peter has a different thing to do.
  if (f.stop === 'usage_limit') {
    const when = fmtDetroit(f.until);
    return out('usage_limit', { title: `Claude hit its usage limit: ${item}`, message: `The run stopped at the usage limit. It starts again by itself ${when ? 'after ' + when + ' (Detroit time)' : 'when the limit resets'}. Do not relaunch it before then.${denied}`, level: HIGH, tags: ['hourglass'] });
  }
  if (f.stop === 'auth') {
    return out('auth_failed', { title: `Claude could not sign in: ${item}`, message: `The Claude login token may have expired. Renew the repo secret CLAUDE_CODE_OAUTH_TOKEN before starting another run. It was not retried.${denied}`, level: HIGH, tags: ['no_entry'] });
  }
  const jobMin = cj.started_at && cj.completed_at ? minutes(cj.started_at, cj.completed_at) : 0;
  const step = (cj.steps || []).find((s) => /^Claude works/.test(s.name || ''));
  const stepMin = step && step.started_at && step.completed_at ? minutes(step.started_at, step.completed_at) : 0;
  const timedOut = run.conclusion === 'timed_out' || cj.conclusion === 'timed_out'
    || (cj.conclusion !== 'success' && jobMin >= LIMIT.jobMin - 1)
    || (!!step && step.conclusion !== 'success' && stepMin >= LIMIT.stepMin - 1.5);
  if (timedOut) return out('timeout', { title: `Run timed out: ${item}`, message: `The run hit its time limit. ${saved}${denied}`, level: HIGH, tags: ['hourglass'] }, review ? null : wake('timeout', base));
  if (cj.conclusion === 'cancelled') return out('cancelled', { title: `Run cancelled: ${item}`, message: `The run was cancelled after it started. ${saved}`, level: LOW, tags: ['stop_sign'] });
  if (cj.conclusion !== 'success') return out('run_failed', { title: `Run failed: ${item}`, message: `The Claude job ended with ${cj.conclusion || 'an error'}. ${saved}${denied}${retryNote}`, level: HIGH, tags: ['x'] }, retrying ? null : wake('failed', base));
  if (!f.branch && !f.wip && f.settledPr) return out('already_handled', null);
  if (!f.branch) return out('no_push', { title: `Stopped, no PR: ${item}`, message: `Claude ended without pushing anything. Open the run to read why.${denied}${retryNote}`, level: HIGH, tags: ['warning'] }, retrying || review ? null : wake('no_pr', base));
  if (!f.pr) return out('pushed_no_pr', { title: `Stopped, no PR: ${item}`, message: `Claude pushed ${f.branch} but no pull request was opened.${denied}${retryNote}`, level: HIGH, tags: ['warning'] }, retrying ? null : wake('no_pr', base));
  if (f.pr.isDraft && /\(opened by the harness\)/.test(f.pr.title || '')) {
    return out('draft_pr', { title: `Stopped, draft PR needs a look: ${cut(f.pr.title, 100)}`, message: `Claude did not open a pull request, so the harness opened draft #${f.pr.number}. Look at it before marking it ready.`, level: HIGH, click: f.pr.url, tags: ['warning'] }, wake('no_pr', base));
  }
  // The pr_open wake is for a pull request whose checks have an answer (pass or fail). While they are still running (checks "none")
  // there is nothing for the coordinator to do, so no wake is sent: the checks path (ready, failed) or the idle wake tells it when
  // they finish, once. Peter, 12/20/2026. Every run-end failure wake above is unchanged.
  const prOpen = (f.checks || 'none') === 'none' ? null : wake('pr_open', Object.assign({}, base, { checks: f.checks }));
  if (f.denials > 0) {
    return out('denied', { title: `Claude was denied ${plural(f.denials, 'tool call', 'tool calls')}: ${item}`, message: `The run still opened a pull request, so the checks decide what happens next. Open the run to see which calls were denied.`, level: HIGH, click: f.pr.url, tags: ['warning'] }, prOpen);
  }
  // No phone push here (the checks path sends Ready to approve or Checks failed). The coordinator is woken once when the checks
  // were already done at the run end, so the run is followed through. 12/16: #284 and #285 ended here and woke nobody.
  return out('pr_open', null, prOpen);
}

function decideChecks({ pr, verdict }) {
  const title = cut(pr.title, 120);
  const base = { item: ping.itemName(pr.headRefName), prUrl: pr.url, checks: verdict };
  if (verdict === 'pass') {
    // A draft that turns green sends NO phone push (Peter, 12/16 6:30 PM ET: Projects Manager reports finished work in chat, and a
    // push per draft said things needed him when they did not). The coordinator still hears about it: the idle wake (checksFor)
    // names a green draft once nothing runs, and the run-end pr_open wake already went.
    return pr.isDraft
      ? { row: 'ready', push: null, wake: null }
      : { row: 'ready', push: { title: `Ready to approve: ${title}`, message: `Every check is green on #${pr.number}. It waits for your OK.`, level: NORMAL, click: pr.url, tags: ['white_check_mark'] }, wake: wake('ready', base) };
  }
  if (verdict === 'fail') {
    return { row: 'checks_failed', push: { title: `Checks failed: ${title}`, message: `A check failed on #${pr.number}${pr.isDraft ? ' (draft)' : ''}.`, level: HIGH, click: pr.url, tags: ['x'] }, wake: pr.isDraft ? null : wake('failed', base) };
  }
  return { row: 'checks_' + verdict, push: null, wake: null };
}

/* The two "checks are not moving" pushes, the same words for claude/ and fix/ pull requests (number and title, no branch). */
const noChecksPush = (pr) => ({ title: 'Checks never started: close and reopen', message: `#${pr.number} has no checks after ${LIMIT.noChecksMin} minutes: ${cut(pr.title, 80)}. Close the pull request and reopen it to start them.`, level: HIGH, click: pr.url, tags: ['warning'] });
const checksStuckPush = (pr) => ({ title: 'Checks are stuck', message: `#${pr.number} has had a check running over ${LIMIT.checksStuckMin} minutes: ${cut(pr.title, 80)}.`, level: HIGH, click: pr.url, tags: ['hourglass'] });
/* A green or red fix/ pull request (#668). The claude/ words, except that a green draft is told too (nothing else tells of
 * one) and does not ask for an approval. */
function fixChecksPush(pr, verdict) {
  if (verdict === 'pass' && pr.isDraft) return { title: `Checks passed (draft): ${cut(pr.title, 120)}`, message: `Every check is green on draft #${pr.number}. Mark it ready when you want it.`, level: NORMAL, click: pr.url, tags: ['white_check_mark'] };
  return decideChecks({ pr, verdict }).push;
}
const conflictPush = (pr, todo) => ({ title: `Conflict with main: ${cut(pr.title, 100)}`, message: `#${pr.number} cannot merge until main is merged into it. ${todo}`, level: HIGH, click: pr.url, tags: ['warning'] });

/* Is any other Claude run queued or running? A "Claude issue" run counts only when its gate or Claude job
 * is not skipped (a label that is not `claude` starts a run that skips every job). */
function queueFacts(a, endedRunId) {
  const busy = [];
  let lastEnd = NaN;       // when the newest Claude run (the one that just ended included) ended; NaN when none is listed
  for (const [name, file] of Object.entries(CLAUDE_WORKFLOWS)) {
    const runs = a.runsOf(file);
    if (!runs) return { unknown: true, busy };
    for (const r of runs) {
      if (r.status === 'completed' && r.conclusion !== 'skipped' && ms(r.updated_at) > (Number.isFinite(lastEnd) ? lastEnd : -Infinity)) lastEnd = ms(r.updated_at);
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
  return { busy, lastEnd };
}

/* What Claude waits on: each open claude/ pull request and its checks. */
function waitingOn(a, repo) {
  const prs = (a.openPrs() || []).filter((p) => /^claude\//.test(p.headRefName || '')).slice(0, 10);
  return prs.map((p) => {
    const v = SHA_OK.test(p.headRefOid || '') ? checksOf(a.checkRuns(p.headRefOid)) : 'none';
    const what = p.isDraft ? 'draft needs a look' : v === 'pass' ? 'waiting for your OK' : v === 'fail' ? 'has failed checks' : v === 'pending' ? 'checks are running' : 'has no checks yet';
    // Waiting on the coordinator (the idle wake): a green draft, a conflict with main, or failed checks. A green ready pull
    // request waits on Peter (its ready wake already went), and one labeled hold waits for a human.
    const why = !SHA_OK.test(p.headRefOid || '') || hasLabel(p, 'hold') ? ''
      : p.mergeable === 'CONFLICTING' ? 'conflicts with main' : v === 'fail' ? 'has failed checks' : p.isDraft && v === 'pass' ? 'is a draft with green checks' : '';
    return { number: p.number, url: p.url, sha: p.headRefOid, why, line: `#${p.number} ${what}: ${cut(p.title, 70)}` };
  });
}
/* The waiting set's key: each waiting PR number and head commit, sorted, hashed (short, so it fits a marker). */
function waitingKey(list) {
  const key = list.map((w) => `${w.number}@${w.sha}`).sort().join(',');
  return crypto.createHash('sha256').update(key).digest('hex').slice(0, 16);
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

/* Lever 10 (usage audit 12/20/2026): a compact `summary` for the wake body. One short line per open claude/ pull request,
 * "#12 open pass clean: Fix the thing" (state draft or open, checks pass, fail, pending or unknown, merge state clean,
 * conflict or unknown), so the routine rarely needs another GitHub read. Pull requests labeled hold are left out. Bounded
 * (SUMMARY_MAX lines, titles cut, one line each, no logs or diffs). Any failed read gives [] and the caller leaves the
 * field out: the wake never fails because of it. */
const SUMMARY_MAX = 15;
function wakeSummary(a) {
  try {
    const prs = (a.openPrs() || []).filter((p) => p && /^claude\//.test(p.headRefName || '') && !hasLabel(p, 'hold'));
    const lines = prs.slice(0, SUMMARY_MAX).map((p) => {
      let v = 'unknown';
      try { if (SHA_OK.test(p.headRefOid || '')) { const runs = a.checkRuns(p.headRefOid); if (runs) { const x = checksOf(runs); v = x === 'none' ? 'pending' : x; } } } catch (e) { v = 'unknown'; }
      const merge = p.mergeable === 'MERGEABLE' ? 'clean' : p.mergeable === 'CONFLICTING' ? 'conflict' : 'unknown';
      return `#${p.number} ${p.isDraft ? 'draft' : 'open'} ${v} ${merge}: ${cut(p.title, 60)}`;
    });
    if (prs.length > SUMMARY_MAX) { lines.pop(); lines.push(`and ${prs.length - SUMMARY_MAX + 1} more open claude/ pull requests`); }
    return lines;
  } catch (e) { return []; }
}

/* ---------------- running it ---------------- */
function merge(defaults, deps) {
  const out = Object.assign({}, defaults);
  Object.keys(deps || {}).forEach((k) => { if (deps[k] !== undefined) out[k] = deps[k]; });
  return out;
}

async function notify(env, deps) {
  const argv = (deps && deps.argv) || [];
  const d = merge({ gh: ping.realGh, now: Date.now, log: (m) => console.log(m), post: (push) => ntfyPost({ base: env.NTFY_URL, topic: env.NTFY_TOPIC, push }), webhook: (body) => ping.post({ url: env.PING_URL, secret: env.SITEPLUMB_WORK_READY_SECRET, body }) }, deps);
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
  res.held = [];

  /* The long runs, read once per pass. `holding` is true while one is open or its digest is built and not yet sent.
   * `open` needs both: the body says "status":"open" AND the GitHub issue is not closed. A person who closes the issue stops the run,
   * and the body is never rewritten (12/26: #590, closed by hand, went on holding wakes and was still checked for a stall).
   * `quietStart` is 11 PM when the newest long run, started in the last 16 hours, was started with a day off tomorrow (it covers that night only). */
  let lrCache = null;
  /* A built digest that is not marked sent holds item pushes only until it is due (built now, or 6 AM when built in quiet hours) plus
   * LIMIT.digestHoldMin, enough for the queue pass or the hourly sweep to send it. After that it is overdue: the sweep still sends it,
   * late, but it no longer holds every ordinary alert and coordinator wake. 12/16: two closed ledgers with a built digest and no
   * "digest sent" marker held a ready pull request for hours, with no push and no wake. */
  function digestHolds(l) {
    const g = l.state.digest;
    if (!g || l.sent || now - g.builtAt > LIMIT.ledgerLookbackMin * MIN) return false;
    const dueAt = ntfy.isQuiet(g.builtAt, l.state.quietStartHour) ? dt.nextAt(g.builtAt, 6, 0) : g.builtAt;
    return now <= dueAt + LIMIT.digestHoldMin * MIN;
  }
  function getLr() {
    if (lrCache) return lrCache;
    const ledgers = a.ledgers().map((row) => ({ number: row.number, closed: String(row.state || '').toUpperCase() === 'CLOSED', state: L.decode(row.body) })).filter((x) => x.state);
    ledgers.forEach((l) => { l.open = l.state.status === 'open' && !l.closed; });
    ledgers.forEach((l) => { l.sent = l.state.status === 'done' && !!l.state.digest && a.comments(l.number).some((c) => String(c && c.body || '').includes(DIGEST_MARKER)); });
    const fresh = ledgers.filter((l) => now - l.state.createdAt <= LIMIT.dayOffLookbackMin * MIN).sort((x, y) => y.state.createdAt - x.state.createdAt);
    lrCache = {
      ledgers,
      quietStart: fresh.length && fresh[0].state.quietStartHour === 23 ? 23 : 22,
      holding: ledgers.some((l) => l.open || digestHolds(l)),
    };
    return lrCache;
  }
  const blockerLine = (text) => String(text || '').split('\n').some((l) => isBlocker(l));
  const blockerPush = (item, click) => ({ title: `Blocker: ${item}`, message: 'A BLOCKER: line needs you. Open it to read it.', level: HIGH, click, tags: ['no_entry'] });
  /* While a long run is open: an item push is held for the digest, except a BLOCKER: line, which goes at once (low priority
   * at night, so it is listed and silent). Returns the decision to act on, or null when it is held. */
  function holdFilter(decision, prNumber, item, click) {
    if ((!decision.push && !decision.wake) || !HOLD_ROWS.has(decision.row) || !getLr().holding) return decision;
    if (decision.blocker || (prNumber && blockerLine(a.prBody(prNumber)))) return { row: 'blocker', push: blockerPush(item || 'a long-run item', click), wake: null, blocker: true };
    d.log(`held for the digest: ${decision.row} (a long run is open)`);
    res.held.push(decision.row);
    return null;
  }

  async function deliver(push, row) {
    const p = { row, title: push.title, message: push.message, priority: push.level === LOW ? LOW : priorityFor(push.level, now, getLr().quietStart), click: push.click || `https://github.com/${repo}/actions`, tags: push.tags || [], sent: false };
    res.pushes.push(p);
    const line = `push: p${p.priority} "${p.title}" ${p.message.replace(/\n/g, ' | ')} -> ${p.click}`;
    if (dry) { d.log('would ' + line); return false; }
    const r = await d.post(p);
    if (r && r.ok) { p.sent = true; d.log(`${line} (sent, HTTP ${r.code})`); return true; }
    const why = r && r.code ? 'HTTP ' + r.code : (r && r.why) || 'unknown';
    // The second channel: the coordinator bot's webhook (status alert, the push text as the note). It only has to
    // carry the same words. If it is accepted the alert was delivered; if both fail the step goes red.
    const body = ping.buildBody({ source: 'github', item: 'claude-notify', status: 'alert', prUrl: /\/pull\/\d+$/.test(p.click) ? p.click : null, checks: 'none', files: [], runUrl: p.click, note: cut(`${p.title}: ${p.message}`, 600) });
    const w = await d.webhook(body);
    if (w && w.ok) {
      p.sent = true; p.via = 'coordinator';
      d.log(`::warning::ntfy refused the push (${why}), so the coordinator was told instead. Check the NTFY_TOPIC secret.`);
      d.log(`${line} (sent by the coordinator webhook, HTTP ${w.code})`);
      return true;
    }
    res.code = 1;
    d.log(`${line} (NOT delivered: ntfy ${why} and the coordinator ${w && w.code ? 'HTTP ' + w.code : (w && w.why) || 'unknown'}; both channels failed, so the job turns red and the hourly sweep tries again)`);
    return false;
  }
  /* The coordinator wake. Returns true (sent), false (failed: the phone is told and the step goes red) or null (no wake
   * for this row, or none for a long-run item). Dry runs only print the body. */
  /* The hourly sweep sends AT MOST ONE coordinator wake (12/20: it sent 17 in two minutes, one per open draft). While `batching` is
   * set, a wake is queued instead of sent, sendWake answers 'deferred', and flushWakes sends ONE body at the end of the sweep:
   * the item's own body when only one was queued, else a summary that names every item. Whatever must be written once the wake
   * is accepted (the marker comment, the notified annotation) is queued with it as `after`, so a refused wake records nothing
   * and the next sweep tries again. */
  let batching = false;
  const pendingWakes = [];
  /* The summary is read once per pass and added after the old keys, so the body's existing fields are untouched. */
  let summaryCache = null;
  function withSummary(body) {
    if (!summaryCache) summaryCache = wakeSummary(a);
    return summaryCache.length ? Object.assign(body, { summary: summaryCache }) : body;
  }
  async function sendWake(w, after) {
    if (!w) return null;
    const runId = (/-(\d+)$/.exec(String(w.item || '')) || [])[1];
    const run = runId ? a.run(runId) : null;
    if (run && LONG_RUN_TITLE.test(String(run.display_title || ''))) { d.log(`wake: ${w.status} not sent (${w.item} is a long-run item: the digest is its one message)`); return null; }
    // Once per run id: a run-end wake that an earlier pass already delivered (the hourly late path, a notify re-run) is not sent again.
    if (w.runId && notedFor(w.runId).wake) { d.log(`wake: ${w.status} not sent (run ${w.runId} already woke the coordinator)`); return null; }
    const num = (/\/pull\/(\d+)$/.exec(String(w.prUrl || '')) || [])[1];
    const files = num ? a.prFiles(num) : [];
    const body = withSummary(ping.buildBody({ source: 'github', item: w.item, status: w.status, prUrl: w.prUrl, checks: w.checks, files, runUrl: w.runUrl, note: w.note }));
    if (batching) { pendingWakes.push({ w, body, after: after ? [after] : [] }); return 'deferred'; }
    const rec = Object.assign({}, w, { body, sent: false });
    res.wakes.push(rec);
    if (dry) { d.log(`wake: ${w.status} (would send) ${JSON.stringify(body)}`); return null; }
    const r = await d.webhook(body);
    if (r && r.ok) {
      rec.sent = true;
      d.log(`wake: ${w.status} sent to the coordinator (HTTP ${r.code})`);
      if (w.runId) d.log(NOTED_LINE(w.runId, w.attempt || 1, 'wake'));
      return true;
    }
    const why = r && r.code ? 'HTTP ' + r.code : (r && r.why) || 'unknown';
    res.code = 1;
    d.log(`wake: ${w.status} NOT delivered to the coordinator (${why}); the phone is told and the job turns red`);
    await deliver({ title: `Coordinator wake failed: ${cut(w.item, 80)}`, message: `The ${w.status} message for ${cut(w.item, 80)} did not reach the coordinator bot (${why}), so it may not chain the next step. Open the run, or tell the bot by hand.`, level: HIGH, click: w.prUrl || w.runUrl || `https://github.com/${repo}/actions`, tags: ['warning'] }, 'wake_failed');
    return false;
  }
  /* Most urgent first: the status that leads a batched wake. */
  const WAKE_RANK = ['failed', 'timeout', 'no_pr', 'conflict', 'pr_open', 'ready', 'auto_merged', 'idle'];
  const wakeRank = (status) => { const i = WAKE_RANK.indexOf(status); return i < 0 ? WAKE_RANK.length : i; };
  async function flushWakes() {
    batching = false;
    const items = pendingWakes.splice(0);
    if (!items.length) return;
    const lead = items.slice().sort((x, y) => wakeRank(x.w.status) - wakeRank(y.w.status))[0].w;
    let w = lead;
    let body = items.length === 1 ? items[0].body : null;
    if (!body) {
      // The routine sweeps every pull request and run on any wake, so one body that names what was missed is enough.
      const names = items.map((x) => `${x.w.status} ${x.w.item}`);
      const note = cut(`The hourly check found ${items.length} things for the coordinator, sent as one wake: ${names.join('; ')}.`, 600);
      w = wake(lead.status, { item: 'claude-sweep', prUrl: lead.prUrl, checks: 'none', runUrl: `https://github.com/${repo}/actions`, note });
      body = withSummary(ping.buildBody({ source: 'github', item: w.item, status: w.status, prUrl: w.prUrl, checks: 'none', files: [], runUrl: w.runUrl, note }));
    }
    const rec = Object.assign({}, w, { body, sent: false, covers: items.length });
    res.wakes.push(rec);
    if (dry) { d.log(`wake: ${w.status} (would send, ${plural(items.length, 'item', 'items')} in one wake) ${JSON.stringify(body)}`); return; }
    const r = await d.webhook(body);
    if (r && r.ok) {
      rec.sent = true;
      d.log(`wake: ${w.status} sent to the coordinator (HTTP ${r.code}), ${plural(items.length, 'item', 'items')} in one wake`);
      items.forEach((x) => {
        if (x.w.runId) d.log(NOTED_LINE(x.w.runId, x.w.attempt || 1, 'wake'));
        x.after.forEach((f) => f());
      });
      return;
    }
    const why = r && r.code ? 'HTTP ' + r.code : (r && r.why) || 'unknown';
    res.code = 1;
    d.log(`wake: ${w.status} NOT delivered to the coordinator (${why}); the phone is told and the job turns red`);
    await deliver({ title: `Coordinator wake failed: ${cut(w.item, 80)}`, message: `The ${w.status} message for ${cut(w.item, 80)} did not reach the coordinator bot (${why}), so it may not chain the next step. Open the run, or tell the bot by hand.`, level: HIGH, click: w.prUrl || w.runUrl || `https://github.com/${repo}/actions`, tags: ['warning'] }, 'wake_failed');
  }
  async function act(decision0, isLate) {
    const decision = holdFilter(decision0, decision0.prNumber, decision0.item, decision0.click);
    if (!decision) return { held: true };     // held for the digest: no push and no coordinator wake (PM is not in the chain)
    const sent = decision.push ? await deliver(late(decision.push, isLate), decision.row) : null;
    const woke = await sendWake(decision.wake);
    return { sent, woke };
  }
  async function marked(pr, marker0, decision0, isLate) {
    let marker = marker0;
    let decision = holdFilter(decision0, pr.number, ping.itemName(pr.headRefName), pr.url);
    if (!decision) return;
    if (decision.row === 'blocker') marker = STATE_MARKER(pr.headRefOid || '', 'blocker');
    if (a.comments(pr.number).some((c) => String(c && c.body || '').includes(marker))) { d.log(`#${pr.number}: already sent (${decision.row})`); return; }
    const okSent = decision.push ? await deliver(late(decision.push, isLate), decision.row) : false;
    // The marker comment is written once the wake is accepted: at once, or (a sweep) when its one batched wake is.
    const finish = (woke) => {
      if (!(okSent && woke !== false)) return;
      // The old ping marker too, once the coordinator really was woken for a ready or failed pull request: the box sweep
      // (scripts/sweepUnreported.js) reads it.
      const old = woke === true && pr.headRefOid && ['ready', 'failed'].includes(decision.wake.status) ? `\n${ping.MARKER(pr.headRefOid)}\nCoordinator woken (${decision.wake.status}).` : '';
      try { a.comment(pr.number, `${marker}\nPhone alert sent: ${decision.row}.${old}`); } catch (e) { d.log(`#${pr.number}: sent, but the marker comment could not be written, so the sweep may send it again`); }
    };
    const woke = await sendWake(decision.wake, () => finish(true));
    if (woke === 'deferred') return;
    // A refused coordinator wake (woke === false) leaves NO marker, even when the phone push went through: a marker would make
    // the hourly check think this commit was fully sent, and the wake would never be retried. The retry sends the phone push again
    // (labelled late); that is the price of a coordinator that is never silently left out. A row with no wake (null) is marked as before.
    finish(woke);
  }
  /* What earlier notify passes delivered for one ended run, read from the annotations on the notify runs titled with its id
   * ("Claude notify <name> <id>"). { wake: true when any pass woke the coordinator, push and idle: the attempts whose phone
   * push or idle push went }. A list that cannot be read counts as nothing sent: a repeat beats silence. */
  let notifyRunsCache = null;
  let notifySince = NaN;         // the sweep sets this to the start of its window (minus slack) before the list is first read
  const notedCache = {};
  /* The notify runs that started for a workflow_run event, newest first, read PAGE BY PAGE back to `notifySince` (or 6 hours). One
   * page of 100 was not enough: every check workflow that ends on a claude/ branch starts a notify run too, so on 12/20 an overnight
   * batch of 17 pull requests pushed the run-end notify runs off page one and the sweep woke the coordinator again for each. */
  function notifyRuns() {
    if (notifyRunsCache) return notifyRunsCache;
    const since = new Date(Number.isFinite(notifySince) ? notifySince : now - LIMIT.notifyLookbackMin * MIN).toISOString();
    notifyRunsCache = a.runsOf(NOTIFY_FILE, `&event=workflow_run&created=${encodeURIComponent('>=' + since)}`, LIMIT.notifyPages) || [];
    if (notifyRunsCache.truncated) d.log(`notify runs: read ${notifyRunsCache.length} and not yet back to ${since}; a run end older than the list may be replayed (the one-wake limit bounds it)`);
    return notifyRunsCache;
  }
  /* Did a notify run for this ended run succeed? The list above reads newest first and stops after LIMIT.notifyPages pages, so on a
   * busy day (every check workflow on a claude/ branch starts a notify run) the OLDEST run ends of the window fall off its end and
   * look undelivered: 12/20 6:40 PM ET, five afternoon runs were replayed as "Late". When the list was cut short and does not
   * show the run, ask GitHub for just the notify runs created in the hour after that run ended. A run still not found is
   * replayed, as before: a repeat beats silence. */
  const targetedCache = {};
  function notifyDone(r) {
    const id = String(r.id);
    const ok = (list) => list.some((n) => n && n.event === 'workflow_run' && notifyRunIdOf(n) === id && n.conclusion === 'success');
    const seen = (list) => list.some((n) => n && notifyRunIdOf(n) === id);
    const cached = notifyRuns();
    if (ok(cached)) return true;
    if (!cached.truncated || seen(cached)) return false;
    if (!targetedCache[id]) {
      const end = ms(r.updated_at);
      const iso = (t) => new Date(t).toISOString().replace(/\.\d{3}Z$/, 'Z');
      targetedCache[id] = Number.isFinite(end) ? (a.runsOf(NOTIFY_FILE, `&event=workflow_run&created=${encodeURIComponent(iso(end - 2 * MIN) + '..' + iso(end + 60 * MIN))}`, LIMIT.notifyPages) || []) : [];
    }
    return ok(targetedCache[id]);
  }
  const notifyRunIdOf = (r) => (NOTIFY_TITLE.exec(String(r && r.display_title || '')) || [])[1];
  function notedFor(runId) {
    const id = String(runId);
    if (notedCache[id]) return notedCache[id];
    const out = { wake: false, push: new Set(), idle: new Set() };
    for (const r of notifyRuns().filter((x) => x && notifyRunIdOf(x) === id)) {
      for (let n = 1; n <= Math.min(Number(r.run_attempt) || 1, 3); n++) {
        for (const j of a.jobs(r.id, n) || []) {
          if (!j || !ID_OK.test(String(j.id || ''))) continue;
          for (const x of a.annotations(j.id) || []) {
            if (!x || x.title !== NOTED) continue;
            const m = noticeTokens(x.message);
            if (m.run !== id) continue;
            if (m.what === 'wake') out.wake = true;
            else if (m.what === 'push' || m.what === 'idle') out[m.what].add(String(m.attempt || 1));
          }
        }
      }
    }
    notedCache[id] = out;
    return out;
  }
  /* The idle wake: nothing is running or queued and an open claude/ pull request waits on the coordinator (a green draft, a
   * conflict, failed checks). Once per waiting set: a marker with the set's hash on its lowest-numbered pull request. If this
   * pass already woke the coordinator, the routine sweeps every pull request on that wake, so the idle wake is folded into it. */
  async function idleWake(waiting, quiet) {
    const list = waiting.filter((w) => w.why).sort((x, y) => x.number - y.number);
    if (!list.length) { d.log('idle wake: nothing waits on the coordinator'); return; }
    if (getLr().holding) { d.log('idle wake: held for the digest (a long run is open)'); return; }
    const mark = IDLE_MARKER(waitingKey(list));
    const first = list[0];
    if (a.comments(first.number).some((c) => String(c && c.body || '').includes(mark))) { d.log(`idle wake: already sent for this waiting set (${list.map((w) => '#' + w.number).join(', ')})`); return; }
    const writeMark = () => {
      if (dry) return;
      try { a.comment(first.number, `${mark}\nCoordinator woken: idle (${list.map((w) => '#' + w.number).join(', ')}).`); } catch (e) { d.log(`#${first.number}: woken, but the idle marker could not be written, so the next pass may wake it again`); }
    };
    // A wake this pass already sent, or queued for the sweep's one batched wake, carries it: the routine sweeps every pull request.
    // That fold costs nothing, so it is allowed at any time. A dry run counts a wake it would send.
    if (pendingWakes.length) { pendingWakes[0].after.push(writeMark); d.log('idle wake: folded into the wake this sweep already queued'); return; }
    if (res.wakes.some((w) => w.sent || dry)) { d.log('idle wake: folded into the wake this pass already sent'); writeMark(); return; }
    // A wake of its own needs 20 continuous quiet minutes, so the gap between two queued runs wakes nobody.
    if (!quiet) { d.log(`idle wake: a Claude run ended less than ${LIMIT.idleMin} minutes ago, so not yet (the hourly check sends it once those minutes pass)`); return; }
    const note = cut(`No Claude run is running or queued. Waiting on the coordinator: ${list.map((w) => `#${w.number} ${w.why}`).join('; ')}.`, 600);
    const woke = await sendWake(wake('idle', { item: 'claude-idle', prUrl: first.url, checks: 'none', runUrl: `https://github.com/${repo}/pulls`, note }), writeMark);
    if (woke === true) writeMark();
  }
  /* o.wake: the idle wake (a webhook to the coordinator, never a phone push). */
  async function idleCheck(endedRunId, o) {
    const q = queueFacts(a, endedRunId);
    if (!q.unknown && q.busy.length) { d.log(`queue: ${q.busy.length} other Claude run(s) queued or running, so Claude is not idle`); return; }
    const waiting = q.unknown ? [] : waitingOn(a, repo);
    const quiet = !Number.isFinite(q.lastEnd) || now - q.lastEnd >= LIMIT.idleMin * MIN;
    if (o.wake && !q.unknown) await idleWake(waiting, quiet);
  }
  /* The one "Claude is idle" phone push. Peter, 12/16 6:30 PM ET: it fired in the few minutes between two queued items. Now it
   * goes only when no Claude run has been running or queued for LIMIT.idleMin (20) minutes: the last run ended at least that long
   * ago and nothing is running or queued now. The sweep is the only sender and is stateless like its other rows: it sends when
   * the 20 minute mark (last end + 20) fell since the previous sweep, so an item that starts inside the 20 minutes means the mark
   * is never reached and nothing is sent, and the next sweep never repeats it. */
  async function idlePush(all, crossed) {
    const ends = all.filter((x) => x.status === 'completed' && x.conclusion !== 'skipped').map((x) => ms(x.updated_at)).filter(Number.isFinite);
    if (!ends.length) return;
    const lastEnd = Math.max(...ends);
    if (!crossed(lastEnd + LIMIT.idleMin * MIN)) return;
    const q = queueFacts(a, null);
    if (q.unknown || q.busy.length) { d.log('idle push: a Claude run is queued or running, so Claude is not idle'); return; }
    await act(decideIdle({ q, waiting: waitingOn(a, repo), repo }), false);
  }
  async function runEnd(runId, attempt, isLate) {
    const facts = runEndFacts(a, repo, runId, attempt);
    let decision = decideRunEnd(facts);
    const att = String(attempt || 1);
    if (facts.blocker) decision.blocker = true;
    if (facts.pr) decision.prNumber = facts.pr.number;
    decision.item = decision.push ? decision.push.title.replace(/^[^:]*:\s*/, '') : '';
    decision.click = facts.runUrl;
    if (decision.wake) Object.assign(decision.wake, { runId: String(runId), attempt: att });
    d.log(`run ${runId}: ${decision.row}${isLate ? ' (late)' : ''}`);
    // A late replay, or a re-run of this notify run, does not repeat a phone push the earlier pass already delivered.
    if (decision.push && notedFor(runId).push.has(att)) { d.log(`run ${runId}: the phone push for this attempt was already delivered; not sent again`); decision = Object.assign({}, decision, { push: null }); }
    const r = await act(decision, isLate);
    if (r.sent === true && !dry) d.log(NOTED_LINE(runId, att, 'push'));
    if (decision.row === 'not_claude') return;
    // No idle wake at the end of a review, a run whose retry is queued or a usage-limit stop (#281: they send no wake, and the
    // hourly sweep still checks the waiting set). The phone push is unchanged.
    const review = REVIEW_TITLE.test(String(facts.run && facts.run.display_title || ''));
    const quiet = review || facts.retryKind === 'retry' || facts.stop === 'usage_limit';
    // No idle push here: "Claude is idle" waits 20 quiet minutes and is sent by the hourly sweep (idlePush), so the gap between two queued items buzzes nobody.
    await idleCheck(runId, { wake: !quiet });
  }
  async function checksFor(pr, sha, isLate) {
    const runs = a.checkRuns(sha);
    if (!runs) { d.log(`#${pr.number}: could not read the checks`); res.code = 1; return; }
    const verdict = checksOf(runs);
    const decision = decideChecks({ pr, verdict });
    if (!decision.push && !(verdict === 'pass' && pr.isDraft)) { d.log(`#${pr.number}: checks ${verdict}, nothing to send yet`); return; }
    if (decision.push) await marked(pr, MARKER(sha, verdict), decision, isLate);
    else d.log(`#${pr.number}: draft checks passed, no phone push (the coordinator hears of it through the idle wake)`);
    // A pull request's checks finished: if nothing runs now, is something waiting on the coordinator? (12/16: draft #284 went
    // green with nothing running and nothing woke anyone.)
    await idleCheck(null, { wake: true });
  }

  /* A fix/ pull request (a run outside GitHub, #668). Its alerts skip holdFilter and the label hold: the long-run digest does
   * not carry these, and a fix/ pull request often wears hold while it still needs Peter. Nothing here names the branch. */
  const commented = (n, marker) => a.comments(n).some((c) => String(c && c.body || '').includes(marker));
  const fixComment = (n, text) => {
    if (!text) return;
    try { a.comment(n, text); } catch (e) { d.log(`#${n}: sent, but the marker comment could not be written, so it may be sent again`); }
  };
  const pushedNote = (marker, row) => `${marker}\nPhone alert sent: ${row}.`;
  /* One phone push, once per marker, with no coordinator wake (the sweep's stuck and conflict alerts). */
  async function fixAlert(pr, state, row, push) {
    const marker = STATE_MARKER(pr.headRefOid, state);
    if (commented(pr.number, marker)) { d.log(`#${pr.number}: already sent (${row})`); return; }
    if (await deliver(push, row)) fixComment(pr.number, pushedNote(marker, row));
  }
  /* Checks that reached pass or fail: the phone and the coordinator, each once per commit and verdict, each with its own
   * marker, so whichever was refused is tried again without repeating the other. The wake body is number, title and verdict
   * and nothing else: no branch, files, body or summary. Drafts count, because nothing else reports them. The old ping marker
   * goes with the wake marker, so the box sweep does not ping again. In a sweep the wake joins the one batched wake. */
  async function fixChecks(pr, sha, isLate) {
    const runs = a.checkRuns(sha);
    if (!runs) { d.log(`#${pr.number}: could not read the checks`); res.code = 1; return; }
    const verdict = checksOf(runs);
    if (verdict !== 'pass' && verdict !== 'fail') { d.log(`#${pr.number}: checks ${verdict}, nothing to send yet`); return; }
    const mark = MARKER(sha, verdict);
    const pushMark = STATE_MARKER(sha, `push-${verdict}`);
    const needPush = !commented(pr.number, pushMark);
    const needWake = !commented(pr.number, mark);
    if (!needPush && !needWake) { d.log(`#${pr.number}: already sent (checks ${verdict})`); return; }
    const row = verdict === 'pass' ? 'ready' : 'checks_failed';
    const pushed = needPush && await deliver(late(fixChecksPush(pr, verdict), isLate), row);
    const pushNote = pushed ? pushedNote(pushMark, row) : '';
    if (!needWake) { fixComment(pr.number, pushNote); return; }
    const wakeNote = `${mark}\n${ping.MARKER(sha)}\nCoordinator woken (checks ${verdict}).`;
    const body = { number: pr.number, title: cut(pr.title, 200), checks: verdict };
    if (batching) {
      fixComment(pr.number, pushNote);
      pendingWakes.push({ w: { status: verdict === 'pass' ? 'ready' : 'failed', item: `#${pr.number}`, prUrl: pr.url }, body, after: [() => fixComment(pr.number, wakeNote)] });
      return;
    }
    const rec = { status: 'checks', item: `#${pr.number}`, body, sent: false };
    res.wakes.push(rec);
    if (dry) { d.log(`wake: checks ${verdict} (would send) ${JSON.stringify(body)}`); return; }
    const r = await d.webhook(body);
    if (r && r.ok) {
      rec.sent = true;
      d.log(`wake: checks ${verdict} on #${pr.number} sent to the coordinator (HTTP ${r.code})`);
      fixComment(pr.number, [pushNote, wakeNote].filter(Boolean).join('\n'));
      return;
    }
    const why = r && r.code ? 'HTTP ' + r.code : (r && r.why) || 'unknown';
    res.code = 1;
    d.log(`wake: checks ${verdict} on #${pr.number} NOT delivered to the coordinator (${why}); the phone is told and the job turns red`);
    fixComment(pr.number, pushNote);
    await deliver({ title: `Coordinator wake failed: #${pr.number}`, message: `The checks on #${pr.number} ended (${verdict}) and the coordinator bot was not told (${why}).`, level: HIGH, click: pr.url, tags: ['warning'] }, 'wake_failed');
  }

  /* ---- long runs: the digest, "started", "stalled" ---- */
  const hasMarker = (n, marker) => a.comments(n).some((c) => String(c && c.body || '').includes(marker));
  const writeMarker = (n, text) => { if (dry) return; try { a.issueComment(n, text); } catch (e) { d.log(`#${n}: sent, but the marker comment could not be written, so it may be sent again`); } };
  const timeOnly = (t) => fmtDetroit(new Date(t).toISOString()).replace(/^.*?,\s*(?=\d+:\d\d)/, '').replace(/^[A-Za-z]{3}\s+\d+,?\s*/, '');
  const ledgerUrl = (n) => `https://github.com/${repo}/issues/${n}`;
  /* The hourly resume (claude-resume.yml) goes red when GitHub refuses to start the saved Claude run three passes in a row,
   * or when it cannot list or delete a request. claude-notify.yml does not start on that workflow, so the sweep reads it:
   * ONE alert per sweep that names the real problem, whatever GitHub's own failure mail calls it. */
  async function resumeCheck(crossed) {
    const failed = (a.runsOf('claude-resume.yml', '&status=failure') || []).filter((r) => r && r.conclusion === 'failure' && crossed(ms(r.updated_at) + LIMIT.settleMin * MIN));
    if (!failed.length) return;
    const newest = failed.sort((x, y) => ms(y.updated_at) - ms(x.updated_at))[0];
    await act({ row: 'resume_failed', push: { title: 'Claude resume could not start a Claude run', message: 'The hourly resume tried to start the saved Claude run and failed. Most often GitHub refused three times in a row. The saved request is kept, and nothing runs until it is fixed. Open the run to read the reason.', level: HIGH, click: newest.html_url || `https://github.com/${repo}/actions/workflows/claude-resume.yml`, tags: ['x'] } }, false);
  }
  /* 12/28/2026: a queue that opens with items it will skip says so at once, once, with each issue number and the reason,
   * instead of the digest hours later. Numbers and the engine's own reason lines only: the topic is public, so no issue title. */
  async function skippedCheck(l) {
    const skipped = l.state.items.filter((i) => i.state === 'not_started' && i.attempt === 0);
    if (!skipped.length || hasMarker(l.number, SKIPPED_MARKER)) return;
    const lines = skipped.slice(0, 5).map((i) => `#${i.issue}: ${cut(i.reason || 'no reason was written', 100)}`);
    const more = skipped.length > 5 ? ` and ${skipped.length - 5} more` : '';
    const ok = await deliver({ title: `Long run: ${plural(skipped.length, 'item', 'items')} skipped`, message: `${lines.join(' ')}${more} The rest keeps going. Open the page.`, level: NORMAL, click: ledgerUrl(l.number), tags: ['warning'] }, 'long_run_skipped');
    if (ok) writeMarker(l.number, `${SKIPPED_MARKER}\nPhone alert sent: the long run opened with skipped items.`);
  }
  async function startedCheck() {
    for (const l of getLr().ledgers) {
      const s = l.state;
      if (!l.open || now - s.createdAt > 3 * 60 * MIN) continue;
      if (hasMarker(l.number, STARTED_MARKER)) { await skippedCheck(l); continue; }
      const go = s.items.filter((i) => i.state !== 'not_started').length;
      const skipped = s.items.length - go;
      const digestAt = ntfy.isQuiet(s.windowEnd, s.quietStartHour) ? dt.nextAt(s.windowEnd, 6, 0) : s.windowEnd;
      const ok = await deliver({ title: 'Long run started', message: `${plural(go, 'item', 'items')}${skipped ? ` (${skipped} skipped, see the page)` : ''}, ends ${timeOnly(s.windowEnd)}, your digest comes at ${timeOnly(digestAt)}, or sooner if every item is done.`, level: NORMAL, click: ledgerUrl(l.number), tags: ['rocket'] }, 'long_run_started');
      if (ok) writeMarker(l.number, `${STARTED_MARKER}\nPhone alert sent: long run started.`);
      await skippedCheck(l);
    }
  }
  /* The digest: ONE ntfy push (the headline, counts and a link) and ONE webhook with the whole text for the routine. ntfy is
   * always tried first and never depends on the routine. In quiet hours the digest waits for 6 AM, and its priority comes from
   * the time it is SENT. */
  async function digestCheck() {
    for (const l of getLr().ledgers) {
      const s = l.state;
      if (s.status !== 'done' || !s.digest || l.sent || now - s.digest.builtAt > LIMIT.ledgerLookbackMin * MIN) continue;
      if (ntfy.isQuiet(now, s.quietStartHour)) { d.log(`digest for #${l.number} is ready and held until 6 AM (quiet hours)`); continue; }
      const dueAt = ntfy.isQuiet(s.digest.builtAt, s.quietStartHour) ? dt.nextAt(s.digest.builtAt, 6, 0) : s.digest.builtAt;
      const isLate = now - dueAt > LIMIT.lateDigestMin * MIN;
      const url = s.digest.click || ledgerUrl(l.number);
      const ok = await deliver(late({ title: s.digest.title || s.title || 'Long run', message: s.digest.headline, level: NORMAL, click: url, tags: ['clipboard'] }, isLate), 'digest');
      if (!dry) {
        const w = canWebhook() ? await d.webhook(digestLib.webhookBody(s.digest.title || s.title, url, s.digest.text)) : null;
        if (!(w && w.ok)) { res.code = 1; d.log('::warning::the full digest was not accepted by the work-ready routine (the ntfy headline is the main channel); the job turns red so GitHub emails Peter'); }
      }
      if (ok) writeMarker(l.number, `${DIGEST_MARKER}\nPhone alert sent: long run digest.`);
    }
  }
  /* A long run that stopped moving: items wait, the window is open, and nothing has started or run for 20 minutes. Or it is an
   * hour past the window end and the digest was never built. Said once. An emergency: low priority at night, never held. */
  async function stalledCheck() {
    for (const l of getLr().ledgers) {
      const s = l.state;
      if (!l.open) continue;
      if (now > s.windowEnd + LIMIT.overdueMin * MIN) {
        if (hasMarker(l.number, OVERDUE_MARKER)) continue;
        const ok = await deliver({ title: 'Long run is overdue', message: 'The window ended over an hour ago and the digest was not built. Open the page to see where it stopped.', level: HIGH, click: ledgerUrl(l.number), tags: ['warning'] }, 'long_run_overdue');
        if (ok) writeMarker(l.number, `${OVERDUE_MARKER}\nPhone alert sent: long run overdue.`);
        continue;
      }
      const live = s.items.find((i) => i.state === 'starting' || i.state === 'running');
      let running = false;
      if (live && live.runId) { const r = a.run(live.runId); running = !!(r && r.status && r.status !== 'completed'); }
      else if (live) running = now - (live.dispatchedAt || s.lastActivityAt) < LIMIT.stalledMin * MIN;
      if (running || !s.items.some((i) => i.state === 'waiting') || now >= s.windowEnd || now - s.lastActivityAt <= LIMIT.stalledMin * MIN) continue;
      const mark = STALLED_MARKER(s.lastActivityAt);
      if (hasMarker(l.number, mark)) continue;
      const ok = await deliver({ title: 'Long run stalled', message: `Items are waiting, but nothing has started or run for ${Math.round((now - s.lastActivityAt) / MIN)} minutes. The hourly pass tries to restart it. Open the page.`, level: HIGH, click: ledgerUrl(l.number), tags: ['warning'] }, 'long_run_stalled');
      if (ok) writeMarker(l.number, `${mark}\nPhone alert sent: long run stalled.`);
    }
  }
  const canWebhook = () => !!(env.SITEPLUMB_WORK_READY_SECRET && env.PING_URL);
  /* Mondays at 6 AM Detroit: the same sweep also tests the routine end to end. source heartbeat, status test: the routine
   * stays silent unless the webhook itself failed, and then ntfy says so. One Grok turn a week. */
  async function routineHeartbeat() {
    if (dt.weekday(now) !== 'Mon') return;
    const body = ping.buildBody({ source: 'heartbeat', item: 'claude-notify', status: 'test', prUrl: null, checks: 'none', files: [], runUrl: `https://github.com/${repo}/actions/workflows/${NOTIFY_FILE}`, note: 'Weekly test of the work-ready routine. Stay silent unless this webhook failed.' });
    if (dry) { d.log(`would test the work-ready routine: ${JSON.stringify(body)}`); return; }
    const w = canWebhook() ? await d.webhook(body) : null;
    if (w && w.ok) { d.log('heartbeat: the work-ready routine accepted the weekly test'); return; }
    res.code = 1;
    await deliver({ title: 'The work-ready routine did not accept the weekly test', message: `${canWebhook() ? 'The webhook refused it' : 'The secret or the address is missing'}, so a ready pull request or a digest may not reach you through the routine. ntfy still works. Check the routine and the repo setting SITEPLUMB_WORK_READY_URL.`, level: HIGH, click: `https://github.com/${repo}/actions/workflows/${NOTIFY_FILE}`, tags: ['warning'] }, 'heartbeat_routine');
  }
  async function queueEnd() {
    if (['failure', 'timed_out', 'startup_failure'].includes(env.WF_CONCLUSION)) {
      await deliver({ title: 'Long run: the engine failed', message: 'The long-run engine stopped with an error (a form that could not start, a missing setting, or GitHub refusing). Open the run to read why. The hourly pass tries again.', level: HIGH, click: `https://github.com/${repo}/actions/runs/${ID_OK.test(env.WF_ID || '') ? env.WF_ID : ''}`.replace(/\/runs\/$/, '/workflows/claude-queue.yml'), tags: ['x'] }, 'queue_failed');
    }
    await startedCheck();
    await digestCheck();
  }

  const event = env.EVENT_NAME || '';
  if (event === 'workflow_run') {
    const name = wfKind(env.WF_NAME || '');
    if (name === QUEUE) {
      await queueEnd();
    } else if (CLAUDE_WORKFLOWS[name]) {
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
      const fix = /^fix\//.test(branch);
      if (!(fix || /^claude\//.test(branch)) || !BRANCH_OK.test(branch) || !SHA_OK.test(sha)) { d.log('not a claude/ or fix/ branch commit; nothing to report'); return res; }
      const pr = a.prForBranch(branch, 'open');
      if (!pr) { d.log(`${fix ? 'a fix/ branch' : branch}: no open pull request; nothing to report`); return res; }
      if (pr.headRefOid !== sha) { d.log(`#${pr.number}: these checks are for an older commit; nothing to report`); return res; }
      if (fix) await fixChecks(pr, sha, false);
      else await checksFor(pr, sha, false);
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
    const scheduleRuns = a.runsOf(NOTIFY_FILE, '&event=schedule') || [];
    const prev = scheduleRuns.filter((r) => r.event === 'schedule' && String(r.id) !== String(env.NOTIFY_RUN_ID || '') && ms(r.created_at) < now).map((r) => ms(r.created_at)).sort((x, y) => y - x)[0];
    const from = Number.isFinite(prev) ? Math.max(prev, now - LIMIT.maxWindowMin * MIN) : now - LIMIT.firstWindowMin * MIN;
    const crossed = (t) => Number.isFinite(t) && t > from && t <= now;
    d.log(`sweep: looking at ${new Date(from).toISOString()} to ${new Date(now).toISOString()}`);
    // The notify runs of every run end in the window, read page by page (see notifyRuns), not just the newest 100.
    notifySince = from - LIMIT.notifySlackMin * MIN;
    // At most ONE coordinator wake for the whole sweep (12/20: 17 in two minutes). Wakes are queued and sent together at the end.
    batching = true;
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
      // The notify run is titled "Claude notify <run name> <run id>", and a labeled run's name has its label in it, which the list
      // does not always give. The run id is exact, so the run id decides.
      if (!notifyDone(r)) await runEnd(String(r.id), r.run_attempt || 1, true);
    }
    const running = all.filter((x) => x.status === 'in_progress');
    // Queued over 10 minutes (Peter, 12/15): no runner is free, the Actions minutes are used up, or the workflow is
    // disabled. A run GitHub holds behind another run of the same group is "pending", not "queued", and is normal
    // while that other run is in progress.
    for (const r of all.filter((x) => QUEUED.has(x.status))) {
      if (r.status === 'pending' && running.length) continue;
      if (!crossed(ms(r.created_at) + LIMIT.queuedMin * MIN)) continue;
      await act({ row: 'not_started', push: { title: 'Run has not started', message: `${r.wf} ${r.id} has waited over ${LIMIT.queuedMin} minutes. No runner may be free, the Actions minutes may be used up, or the workflow may be disabled. Open it in Actions.`, level: HIGH, click: r.html_url, tags: ['hourglass'] } }, false);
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
        if (crossed(ms(pr.createdAt) + LIMIT.noChecksMin * MIN)) await act({ row: 'no_checks', push: noChecksPush(pr) }, false);
      } else if (verdict === 'pending') {
        if (crossed(pendingSince(pr, runs) + LIMIT.checksStuckMin * MIN)) await act({ row: 'checks_stuck', push: checksStuckPush(pr) }, false);
      } else {
        const last = lastCheckEnd(runs);
        if (crossed(last + LIMIT.settleMin * MIN)) await marked(pr, MARKER(pr.headRefOid, verdict), decideChecks({ pr, verdict }), true);
        // A ready pull request still waiting on Peter: a reminder 2 hours after it turned green, then every 4 hours.
        // Stateless: the reminder times are fixed from the moment it turned green, and each is sent when it falls
        // inside this sweep's window, so a skipped sweep still catches it once and the next sweep does not repeat it.
        if (verdict === 'pass' && !pr.isDraft && pr.mergeable !== 'CONFLICTING' && !hasLabel(pr, 'hold') && Number.isFinite(last)) {
          const first = last + LIMIT.remindFirstMin * MIN;
          if (now >= first) {
            const n = Math.floor((now - first) / (LIMIT.remindEveryMin * MIN));
            const due = first + n * LIMIT.remindEveryMin * MIN;
            if (crossed(due)) {
              const hrs = Math.round((now - last) / 3600000);
              await act({ row: 'reminder', push: { title: `Still waiting for your OK: ${cut(pr.title, 100)}`, message: `#${pr.number} has been ready for ${plural(hrs, 'hour', 'hours')} (every check is green). It waits for your OK.`, level: NORMAL, click: pr.url, tags: ['alarm_clock'] } }, false);
            }
          }
        }
      }
    }
    // Open claude/ pull requests that conflict with main or have fallen behind it. One alert per head commit and
    // state (a marker comment on the pull request, written after the push was accepted), so the hourly sweep does
    // not repeat it, and a new commit that still conflicts is reported again. A pull request labeled hold is left alone.
    for (const pr of (prs || []).filter((p) => /^claude\//.test(p.headRefName || '') && SHA_OK.test(p.headRefOid || '') && !hasLabel(p, 'hold'))) {
      if (pr.mergeable === 'CONFLICTING') {
        // The coordinator is woken too (status conflict), so it starts the rebuild run. 12/16: #285 went conflicting and nobody knew.
        await marked(pr, STATE_MARKER(pr.headRefOid, 'conflicting'), { row: 'conflict', push: conflictPush(pr, `Start a Claude run to merge origin/main into ${pr.headRefName}.`), wake: wake('conflict', { item: ping.itemName(pr.headRefName), prUrl: pr.url, checks: 'none' }) }, false);
        continue;
      }
      const cmp = a.compare(pr.headRefOid);
      const behind = cmp && Number.isFinite(cmp.behind_by) ? cmp.behind_by : 0;
      if (behind > 0) {
        await marked(pr, STATE_MARKER(pr.headRefOid, 'behind'), { row: 'behind', push: { title: `Behind main: ${cut(pr.title, 100)}`, message: `#${pr.number} is ${plural(behind, 'commit', 'commits')} behind main. It can still merge if nothing conflicts; merge main into it if you want it current.`, level: NORMAL, click: pr.url, tags: ['information_source'] }, wake: null }, false);
      }
    }
    // Open fix/ pull requests (#668): the same stuck, missed and conflict limits, hold or not (see fixAlert and fixChecks).
    for (const pr of (prs || []).filter((p) => /^fix\//.test(p.headRefName || '') && SHA_OK.test(p.headRefOid || ''))) {
      const runs = a.checkRuns(pr.headRefOid);
      if (runs) {
        const verdict = checksOf(runs);
        if (verdict === 'none') {
          if (crossed(ms(pr.createdAt) + LIMIT.noChecksMin * MIN)) await fixAlert(pr, 'no_checks', 'no_checks', noChecksPush(pr));
        } else if (verdict === 'pending') {
          if (crossed(pendingSince(pr, runs) + LIMIT.checksStuckMin * MIN)) await fixAlert(pr, 'checks_stuck', 'checks_stuck', checksStuckPush(pr));
        } else if (crossed(lastCheckEnd(runs) + LIMIT.settleMin * MIN)) {
          await fixChecks(pr, pr.headRefOid, true);
        }
      }
      if (pr.mergeable === 'CONFLICTING') await fixAlert(pr, 'conflicting', 'conflict', conflictPush(pr, 'Start a run to merge origin/main into its branch.'));
    }
    // The idle wake (a webhook, not a phone push): something waits on the coordinator and nothing runs.
    await idleCheck(null, { wake: true });
    // The idle phone push, after 20 quiet minutes (see idlePush). The "No Claude run in N hours" line below is a separate, later alert.
    await idlePush(all, crossed);
    // "No Claude run in N hours": nothing is running or queued, and the last run ended 3, 6, 9 ... hours ago. Each time
    // falls inside one sweep's window, so each is sent once. It is a separate, later line from the 20 minute idle push above.
    if (!all.some((x) => x.status !== 'completed')) {
      const ends = all.filter((x) => x.status === 'completed' && x.conclusion !== 'skipped').map((x) => ms(x.updated_at)).filter(Number.isFinite);
      if (ends.length) {
        const lastEnd = Math.max(...ends);
        const n = Math.floor((now - lastEnd) / (LIMIT.noRunEveryMin * MIN));
        if (n >= 1 && crossed(lastEnd + n * LIMIT.noRunEveryMin * MIN)) {
          await act({ row: 'no_run', push: { title: `No Claude run in ${plural(n * 3, 'hour', 'hours')}`, message: `The last Claude run ended ${plural(n * 3, 'hour', 'hours')} ago and none is queued. If work is waiting, ask Projects Manager to start the next item.`, level: NORMAL, click: `https://github.com/${repo}/actions/workflows/claude-run.yml`, tags: ['zzz'] } }, false);
        }
      }
    }
    await resumeCheck(crossed);
    await startedCheck();
    await digestCheck();
    await stalledCheck();
    await flushWakes();
    if (detroitHour(now) === 6) {
      const n = res.pushes.length - before;
      await act({ row: 'heartbeat', push: { title: 'Claude notify is on', message: `Daily test: the hourly check ran. ${n ? `It sent ${n} alert${n === 1 ? '' : 's'} above.` : 'Nothing was missed.'} If this line is missing some morning, the hourly check is down.`, level: LOW, click: `https://github.com/${repo}/actions/workflows/${NOTIFY_FILE}`, tags: ['white_check_mark'] } }, false);
      await routineHeartbeat();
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
  const w = Object.assign({ runs: {}, jobs: {}, refs: [], prs: [], checkRuns: {}, comments: {}, annotations: {}, compare: {} }, o || {});
  w.workflowRuns = Object.assign({ 'claude-run.yml': [], 'claude-issue.yml': [], 'claude-notify.yml': [] }, (o && o.workflowRuns) || {});
  Object.keys(w.workflowRuns).forEach((f) => w.workflowRuns[f].forEach((r) => { if (r.name && !w.runs[r.id]) w.runs[r.id] = r; }));
  return w;
}
const runEndEnv = (id, name, conclusion) => ({ EVENT_NAME: 'workflow_run', REPO: FIX_REPO, WF_NAME: name || 'Claude run', WF_ID: String(id), WF_ATTEMPT: '1', WF_CONCLUSION: conclusion || 'success', WF_HEAD_BRANCH: 'main', WF_HEAD_SHA: SHA3, NOTIFY_RUN_ID: '5000' });
const checksEnv = (branch, sha) => ({ EVENT_NAME: 'workflow_run', REPO: FIX_REPO, WF_NAME: 'SitePlumb QA', WF_ID: '7001', WF_ATTEMPT: '1', WF_CONCLUSION: 'success', WF_HEAD_BRANCH: branch, WF_HEAD_SHA: sha, NOTIFY_RUN_ID: '5000' });
const sweepEnv = () => ({ EVENT_NAME: 'schedule', REPO: FIX_REPO, NOTIFY_RUN_ID: '5000' });
const prevSweep = (now) => ({ id: 4999, name: 'Claude notify', event: 'schedule', status: 'completed', conclusion: 'success', display_title: 'Claude notify schedule', created_at: ago(60, now) });
/* A Claude run that ended: claude job `c`, branches pushed, pull requests, and whether another run is queued. */
const notice = (title, message) => [{ title, message, annotation_level: 'notice', path: '.github' }];
function ended(id, c, o) {
  const opt = o || {};
  const annotations = {};
  if (c && (opt.denials !== undefined || opt.stop)) {
    c.id = 8000 + id;
    annotations[c.id] = notice('siteplumb-run', `denials=${opt.denials || 0} stop=${opt.stop || 'none'} until=${opt.until || 'none'} blocker=false`);
  }
  const retryJob = opt.retryKind ? { id: 9000 + id, name: 'retry', status: 'completed', conclusion: 'success', steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }] } : null;
  if (retryJob) annotations[retryJob.id] = notice('siteplumb-retry', `kind=${opt.retryKind} reason=${opt.retryKind === 'retry' ? 'failed' : 'x'}`);
  return world({
    workflowRuns: { 'claude-run.yml': [wfRun(id, 'Claude run', Object.assign({ conclusion: opt.runConclusion || (c && c.conclusion === 'success' ? 'success' : (c ? c.conclusion : 'failure')) }, opt.run || {}))].concat(opt.idle ? [] : [BUSY()]) },
    jobs: { [id]: [c, retryJob, pingJob].filter(Boolean) }, refs: opt.refs || [], prs: opt.prs || [], checkRuns: opt.checkRuns || {}, annotations,
  });
}
/* A sweep world: one open claude/ pull request (number, branch) with the given extra fields and check runs. */
const sweepPr = (n, extra) => Object.assign({ number: n, url: prUrlOf(n), title: 'Plain words in the office', isDraft: false, state: 'OPEN', headRefName: `claude/sweep-${n}`, headRefOid: SHA2, createdAt: ago(400), mergeable: 'MERGEABLE', labels: [] }, extra || {});
const notifyOk = (id, runName, runId) => ({ id, name: 'Claude notify', event: 'workflow_run', status: 'completed', conclusion: 'success', display_title: `Claude notify ${runName} ${runId}`, created_at: ago(2) });
const WIP = (id) => `claude/wip-fix-thing-${id}`;
const HB_NOW = Date.parse('2026-12-15T11:30:00Z'); // 6:30 AM in Detroit
const CASES = [
  { id: 'ready', label: 'PR open, checks green', env: checksEnv('claude/fix-thing-101', SHA1), world: world({ prs: [PR12], checkRuns: { [SHA1]: green() } }) },
  { id: 'checks_failed', label: 'PR open, a check red', env: checksEnv('claude/fix-thing-101', SHA1), world: world({ prs: [PR12], checkRuns: { [SHA1]: green().map((c, i) => (i === 0 ? Object.assign({}, c, { conclusion: 'failure' }) : c)) } }) },
  { id: 'run_failed', label: 'Run failed (an error, or 200 turns)', env: runEndEnv(101, 'Claude run', 'failure'), world: ended(101, claudeJob('failure', { jobFrom: 30, stepFrom: 29, stepTo: 4 }), { refs: [WIP(101)] }) },
  { id: 'timeout', label: 'Run timed out (90 minute job limit)', env: runEndEnv(102, 'Claude run', 'cancelled'), world: ended(102, claudeJob('cancelled', { jobFrom: 95, jobTo: 5, stepFrom: 94, stepTo: 20, stepConclusion: 'cancelled' }), { refs: [WIP(102)] }) },
  { id: 'step_timeout', label: 'Run timed out (75 minute Claude step limit)', env: runEndEnv(103, 'Claude run', 'failure'), world: ended(103, claudeJob('failure', { jobFrom: 82, jobTo: 2, stepFrom: 80, stepTo: 5 }), { refs: [WIP(103)] }) },
  { id: 'no_push', label: 'Run ended, nothing pushed (the blocker is in the run log)', env: runEndEnv(104), world: ended(104, claudeJob('success')) },
  { id: 'already_handled', label: 'Run ended well, its pull request merged and its branch was deleted (no alert, no wake)', env: runEndEnv(130), world: ended(130, claudeJob('success'), { prs: [{ number: 14, url: prUrlOf(14), title: 'Fix the thing (merged)', isDraft: false, state: 'MERGED', headRefName: 'claude/fix-thing-130', headRefOid: SHA2, createdAt: ago(300) }] }) },
  { id: 'pushed_no_pr', label: 'Pushed, no PR, and the harness could not open one', env: runEndEnv(105), world: ended(105, claudeJob('success'), { refs: ['claude/fix-thing-105'] }) },
  { id: 'draft_pr', label: 'Pushed, no PR, the harness opened a held draft', env: runEndEnv(106), world: ended(106, claudeJob('success'), { refs: ['claude/fix-thing-106'], prs: [{ number: 13, url: prUrlOf(13), title: 'Claude run: fix-thing-106 (opened by the harness)', isDraft: true, state: 'OPEN', headRefName: 'claude/fix-thing-106', headRefOid: SHA2, createdAt: ago(3) }] }) },
  { id: 'cancelled', label: 'Cancelled by a person after it started', env: runEndEnv(107, 'Claude run', 'cancelled'), world: ended(107, claudeJob('cancelled', { jobFrom: 20, stepFrom: 19, stepTo: 3, stepConclusion: 'cancelled' })) },
  { id: 'never_started', label: 'Cancelled before it started (a person, or a newer queued run replaced it)', env: runEndEnv(108, 'Claude run', 'cancelled'), world: ended(108, claudeJob('cancelled', { noSteps: true }), { runConclusion: 'cancelled' }) },
  { id: 'gate_refused', label: 'Label start stopped by the gate', env: runEndEnv(109, 'Claude issue'), world: world({ workflowRuns: { 'claude-issue.yml': [wfRun(109, 'Claude issue', { display_title: 'Tidy the crew packet copy' })], 'claude-run.yml': [BUSY()] }, jobs: { 109: [{ name: 'gate', status: 'completed', conclusion: 'success', steps: [{ name: 'Set up job', status: 'completed', conclusion: 'success' }] }, { name: 'run', status: 'completed', conclusion: 'skipped', steps: [] }] } }) },
  { id: 'unreadable', label: 'Run ended but GitHub would not say how', env: runEndEnv(110), world: world({ workflowRuns: { 'claude-run.yml': [BUSY()] } }) },
  { id: 'pr_open', label: 'Run ended with a PR whose checks are already green (pr_open wake, checks pass)', env: runEndEnv(111), world: ended(111, claudeJob('success'), { refs: ['claude/fix-thing-111'], prs: [Object.assign({}, PR12, { headRefName: 'claude/fix-thing-111' })], checkRuns: { [SHA1]: green() } }) },
  // 12/20/2026: the usual run end. The checks are still running (none), so no pr_open wake: the checks path or the idle wake tells the coordinator later.
  { id: 'pr_open_checks_running', label: 'Run ended with a PR, checks still running (no wake until they finish)', env: runEndEnv(113), world: ended(113, claudeJob('success'), { refs: ['claude/fix-thing-113'], prs: [Object.assign({}, PR12, { headRefName: 'claude/fix-thing-113' })], checkRuns: { [SHA1]: [{ name: 'qa', status: 'in_progress', conclusion: null, started_at: ago(3) }] } }) },
  { id: 'not_claude', label: 'Issue labeled something other than claude (every job skipped)', env: runEndEnv(112, 'Claude issue'), world: world({ workflowRuns: { 'claude-issue.yml': [wfRun(112, 'Claude issue', { conclusion: 'skipped' })] }, jobs: { 112: [{ name: 'gate', status: 'completed', conclusion: 'skipped', steps: [] }, { name: 'run', status: 'completed', conclusion: 'skipped', steps: [] }] } }) },
  { id: 'idle_nothing', label: 'Sweep: nothing running or queued for 20+ minutes, no PR open (the one Claude is idle push)', env: sweepEnv(), world: world({ workflowRuns: { 'claude-run.yml': [wfRun(403, 'Claude run', { updated_at: ago(25) })], 'claude-notify.yml': [prevSweep(), notifyOk(4403, 'Claude run', 403)] } }) },
  { id: 'idle_waiting', label: 'Sweep: idle for 20+ minutes and a PR waits for your OK', env: sweepEnv(), world: world({ workflowRuns: { 'claude-run.yml': [wfRun(404, 'Claude run', { updated_at: ago(25) })], 'claude-notify.yml': [prevSweep(), notifyOk(4404, 'Claude run', 404)] }, prs: [PR12], checkRuns: { [SHA1]: green(T0 - 40 * MIN) }, comments: { 12: [{ body: MARKER(SHA1, 'pass') }] } }) },
  { id: 'idle_too_soon', label: 'Sweep: the last run ended 10 minutes ago, so under 20 minutes idle (no idle push)', env: sweepEnv(), world: world({ workflowRuns: { 'claude-run.yml': [wfRun(405, 'Claude run', { updated_at: ago(10) })], 'claude-notify.yml': [prevSweep(), notifyOk(4405, 'Claude run', 405)] } }) },
  { id: 'idle_next_item_started', label: 'Sweep: the last run ended 25 minutes ago but the next item is queued (a run started inside the 20 minutes: no idle push)', env: sweepEnv(), world: world({ workflowRuns: { 'claude-run.yml': [wfRun(406, 'Claude run', { updated_at: ago(25) }), wfRun(407, 'Claude run', { status: 'queued', conclusion: null, created_at: ago(4), run_started_at: null })], 'claude-notify.yml': [prevSweep(), notifyOk(4406, 'Claude run', 406)] } }) },
  { id: 'failed_then_idle', label: 'Run failed and nothing else is queued (no idle push at a run end: the sweep sends it after 20 quiet minutes)', env: runEndEnv(115, 'Claude run', 'failure'), world: ended(115, claudeJob('failure', { jobFrom: 30, stepFrom: 29, stepTo: 4 }), { idle: true, refs: [WIP(115)] }) },
  { id: 'auto_merged', label: 'Auto-merged (a safe change)', env: Object.assign(runEndEnv(7100, AUTOMERGE), { WF_NAME: AUTOMERGE }), world: world({ prs: [{ number: 14, url: prUrlOf(14), title: 'Tidy the docs', state: 'MERGED', headRefName: 'claude/docs-tidy-77', mergedAt: ago(3), mergedBy: { login: 'app/github-actions' } }] }) },
  { id: 'merged_by_peter', label: 'Merged by Peter (no push, no wake)', env: Object.assign(runEndEnv(7101, AUTOMERGE), { WF_NAME: AUTOMERGE }), world: world({ prs: [{ number: 15, url: prUrlOf(15), title: 'K4 sync fix', state: 'MERGED', headRefName: 'claude/k4-fix-78', mergedAt: ago(3), mergedBy: { login: 'AnEspresso' } }] }) },
  { id: 'not_started', label: 'Sweep: queued over 15 minutes, nothing running', env: sweepEnv(), world: world({ workflowRuns: { 'claude-run.yml': [wfRun(201, 'Claude run', { status: 'queued', conclusion: null, created_at: ago(30), run_started_at: null })], 'claude-notify.yml': [prevSweep()] } }) },
  { id: 'stuck', label: 'Sweep: in progress over 95 minutes', env: sweepEnv(), world: world({ workflowRuns: { 'claude-run.yml': [wfRun(202, 'Claude run', { status: 'in_progress', conclusion: null, created_at: ago(110), run_started_at: ago(100) })], 'claude-notify.yml': [prevSweep()] } }) },
  { id: 'no_checks', label: 'Sweep: PR has no checks after 10 minutes', env: sweepEnv(), world: world({ workflowRuns: { 'claude-notify.yml': [prevSweep()] }, prs: [{ number: 16, url: prUrlOf(16), title: 'Harness draft', isDraft: true, state: 'OPEN', headRefName: 'claude/x-203', headRefOid: SHA2, createdAt: ago(20) }] }) },
  { id: 'checks_stuck', label: 'Sweep: checks pending over 45 minutes', env: sweepEnv(), world: world({ workflowRuns: { 'claude-notify.yml': [prevSweep()] }, prs: [{ number: 17, url: prUrlOf(17), title: 'Slow QA', isDraft: false, state: 'OPEN', headRefName: 'claude/y-204', headRefOid: SHA2, createdAt: ago(70) }], checkRuns: { [SHA2]: [{ name: 'qa', status: 'in_progress', conclusion: null, started_at: ago(50) }] } }) },
  { id: 'late_run_end', label: 'Sweep: a run end the notifier missed (sent late)', env: Object.assign(sweepEnv(), { LATE_RUN_ID: '301' }), world: world({ workflowRuns: { 'claude-run.yml': [wfRun(301, 'Claude run', { conclusion: 'failure', updated_at: ago(20) }), wfRun(302, 'Claude run', { status: 'in_progress', conclusion: null, created_at: ago(10), run_started_at: ago(10) })], 'claude-notify.yml': [prevSweep(), { id: 4998, name: 'Claude notify', event: 'workflow_run', status: 'completed', conclusion: 'failure', display_title: 'Claude notify Claude run 301', created_at: ago(19) }] }, jobs: { 301: [claudeJob('failure', { jobFrom: 50, jobTo: 21, stepFrom: 49, stepTo: 22 })] }, refs: [WIP(301)] }) },
  { id: 'late_checks', label: 'Sweep: checks finished and the notifier missed it (sent late)', env: sweepEnv(), world: world({ workflowRuns: { 'claude-notify.yml': [prevSweep()] }, prs: [{ number: 18, url: prUrlOf(18), title: 'Plain words in the office', isDraft: false, state: 'OPEN', headRefName: 'claude/z-205', headRefOid: SHA2, createdAt: ago(40) }], checkRuns: { [SHA2]: green(T0 - 18 * MIN) } }) },
  { id: 'heartbeat', label: 'Sweep: the 6 AM daily test line (low priority; if ntfy and the coordinator both fail the step goes red)', env: sweepEnv(), now: HB_NOW, world: world({ workflowRuns: { 'claude-notify.yml': [prevSweep(HB_NOW)] } }) },
  { id: 'usage_limit', label: 'Run stopped at the usage limit (never retried; it starts again by itself after the reset time)', env: runEndEnv(120), world: ended(120, claudeJob('failure', { jobFrom: 6, stepFrom: 5, stepTo: 3 }), { stop: 'usage_limit', until: '2026-12-15T23:00:00.000Z', denials: 0, retryKind: 'blocked' }) },
  { id: 'auth_failed', label: 'Run could not sign in to Claude (never retried; Peter renews the login token)', env: runEndEnv(121), world: ended(121, claudeJob('failure', { jobFrom: 6, stepFrom: 5, stepTo: 3 }), { stop: 'auth', denials: 0, retryKind: 'none' }) },
  { id: 'denied_with_pr', label: 'Run ended with a PR but Claude was denied tool calls', env: runEndEnv(122), world: ended(122, claudeJob('success'), { refs: ['claude/fix-thing-122'], prs: [Object.assign({}, PR12, { headRefName: 'claude/fix-thing-122' })], checkRuns: { [SHA1]: green() }, denials: 2, retryKind: 'none' }) },
  { id: 'denied_no_push', label: 'Run ended with nothing pushed and Claude was denied tool calls', env: runEndEnv(123), world: ended(123, claudeJob('success'), { denials: 3, retryKind: 'none' }) },
  { id: 'run_failed_retrying', label: 'Run failed and the automatic retry is queued (no coordinator wake)', env: runEndEnv(124, 'Claude run', 'failure'), world: ended(124, claudeJob('failure', { jobFrom: 30, stepFrom: 29, stepTo: 4 }), { refs: [WIP(124)], denials: 0, retryKind: 'retry' }) },
  { id: 'no_push_retrying', label: 'Run ended with nothing pushed and no Blocked: line, so the automatic retry is queued', env: runEndEnv(125), world: ended(125, claudeJob('success'), { denials: 0, retryKind: 'retry' }) },
  { id: 'queued_runner', label: 'Sweep: queued over 10 minutes while another run is in progress (no runner, minutes used up, workflow disabled)', env: sweepEnv(), world: world({ workflowRuns: { 'claude-run.yml': [wfRun(203, 'Claude run', { status: 'queued', conclusion: null, created_at: ago(30), run_started_at: null }), wfRun(204, 'Claude run', { status: 'in_progress', conclusion: null, created_at: ago(20), run_started_at: ago(20) })], 'claude-notify.yml': [prevSweep()] } }) },
  { id: 'reminder_2h', label: 'Sweep: a ready PR still waits for Peter, 2 hours after it turned green', env: sweepEnv(), world: world({ workflowRuns: { 'claude-notify.yml': [prevSweep()] }, prs: [sweepPr(30)], checkRuns: { [SHA2]: green(T0 - 128 * MIN) }, comments: { 30: [{ body: MARKER(SHA2, 'pass') }] } }) },
  { id: 'reminder_6h', label: 'Sweep: the same PR, 6 hours after it turned green (then every 4 hours)', env: sweepEnv(), world: world({ workflowRuns: { 'claude-notify.yml': [prevSweep()] }, prs: [sweepPr(31)], checkRuns: { [SHA2]: green(T0 - 368 * MIN) }, comments: { 31: [{ body: MARKER(SHA2, 'pass') }] } }) },
  { id: 'conflict', label: 'Sweep: an open claude/ PR conflicts with main', env: sweepEnv(), world: world({ workflowRuns: { 'claude-notify.yml': [prevSweep()] }, prs: [sweepPr(32, { mergeable: 'CONFLICTING' })], checkRuns: { [SHA2]: green(T0 - 300 * MIN) }, comments: { 32: [{ body: MARKER(SHA2, 'pass') }] } }) },
  { id: 'behind', label: 'Sweep: an open claude/ PR is behind main', env: sweepEnv(), world: world({ workflowRuns: { 'claude-notify.yml': [prevSweep()] }, prs: [sweepPr(33)], checkRuns: { [SHA2]: green(T0 - 300 * MIN) }, comments: { 33: [{ body: MARKER(SHA2, 'pass') }] }, compare: { [SHA2]: { behind_by: 3, ahead_by: 1, status: 'diverged' } } }) },
  { id: 'idle_hour_later', label: 'Sweep: nothing queued, the last run ended over an hour ago and the sweep half an hour ago already passed the 20 minute mark (sends nothing)', env: sweepEnv(), world: world({ workflowRuns: { 'claude-run.yml': [wfRun(401, 'Claude run', { updated_at: ago(66) })], 'claude-notify.yml': [prevSweep(T0 + 30 * MIN), notifyOk(4401, 'Claude run', 401)] } }) },
  { id: 'resume_failed', label: 'Sweep: the hourly resume could not start a Claude run (GitHub refused three times in a row)', env: sweepEnv(), world: world({ workflowRuns: { 'claude-resume.yml': [{ id: 7600, name: 'Claude resume', status: 'completed', conclusion: 'failure', event: 'schedule', html_url: runUrlOf(7600), created_at: ago(20), updated_at: ago(12) }, { id: 7599, name: 'Claude resume', status: 'completed', conclusion: 'success', event: 'schedule', html_url: runUrlOf(7599), created_at: ago(80), updated_at: ago(72) }], 'claude-notify.yml': [prevSweep()] } }) },
  { id: 'no_run_3h', label: 'Sweep: no Claude run in 3 hours', env: sweepEnv(), world: world({ workflowRuns: { 'claude-run.yml': [wfRun(402, 'Claude run', { updated_at: ago(186) })], 'claude-notify.yml': [prevSweep(), notifyOk(4402, 'Claude run', 402)] } }) },
];
/* Long-run rows (docs/plans/long-runs.md). A fixture ledger: a state with a few items, as the engine would write it. */
const LR_START = Date.parse('2026-12-16T03:00:00Z');          // 10 PM Detroit on 12/15
const lrItem = (n, o) => Object.assign({ n, issue: 200 + n, title: `Item ${n}`, state: 'ready', kind: 'other', model: 'sonnet', effort: 'high', attempt: 1, reason: '', retried: false, files: [], stackedOn: 0, version: '', minutes: 10 }, o || {});
const lrState = (o) => Object.assign({ v: 1, id: 300, title: 'Long run 12/15 overnight', kind: 'overnight', status: 'open', createdAt: LR_START, windowEnd: Date.parse('2026-12-16T11:00:00Z'), quietStartHour: 22, weeklyMinutes: 1000, lastActivityAt: LR_START + 10 * MIN, limit: null, overlaps: [], items: [lrItem(1), lrItem(2, { state: 'waiting', attempt: 0 })] }, o || {});
const lrRow = (st) => ({ number: st.id, state: st.status === 'open' ? 'OPEN' : 'CLOSED', body: L.render(st), createdAt: iso(st.createdAt), updatedAt: iso(st.lastActivityAt) });
const lrDone = () => lrState({ status: 'done', items: [lrItem(1)], digest: { builtAt: Date.parse('2026-12-16T09:00:00Z'), headline: 'Overnight run done: 1 ready to merge. Tap to read.', click: 'https://github.com/o/r/issues/300', text: '**Overnight run done at 4:00 AM.** 1 of 1 item finished.', title: 'Long run 12/15 overnight' } });
const queueRunEnv = (conclusion) => ({ EVENT_NAME: 'workflow_run', REPO: FIX_REPO, WF_NAME: QUEUE, WF_ID: '7500', WF_ATTEMPT: '1', WF_CONCLUSION: conclusion || 'success', WF_HEAD_BRANCH: 'main', WF_HEAD_SHA: SHA3, NOTIFY_RUN_ID: '5000' });
const lrWorld = (o) => world(Object.assign({ runs: { 7500: { id: 7500, name: QUEUE, event: 'workflow_dispatch', status: 'completed', conclusion: 'success' } }, workflowRuns: { 'claude-notify.yml': [prevSweep(Date.parse('2026-12-16T11:30:00Z'))] } }, o || {}));
const LR_BODY_BLOCKER = '2026-12-16 BLOCKER: the billing test key is missing. Peter: add the secret.';
CASES.push(
  { id: 'long_run_started', label: 'Long run: the form was submitted (one push, written once)', env: queueRunEnv(), now: Date.parse('2026-12-16T03:01:00Z'), world: lrWorld({ ledgers: [lrRow(lrState())] }) },
  { id: 'long_run_digest', label: 'Long run: the digest at 6 AM (one ntfy headline, plus the full text to the routine; held to 6 AM if built in quiet hours)', env: Object.assign(queueRunEnv(), { SITEPLUMB_WORK_READY_SECRET: 'x', PING_URL: 'https://example.invalid/h' }), now: Date.parse('2026-12-16T11:00:00Z'), world: lrWorld({ ledgers: [lrRow(lrDone())] }) },
  { id: 'long_run_held', label: 'Long run open: Ready to approve is held for the digest', env: checksEnv('claude/fix-thing-101', SHA1), world: world({ prs: [PR12], checkRuns: { [SHA1]: green() }, ledgers: [lrRow(lrState())] }) },
  { id: 'long_run_blocker', label: 'Long run open: a BLOCKER: line in a pull request goes at once (low priority at night)', env: checksEnv('claude/fix-thing-101', SHA1), world: world({ prs: [Object.assign({}, PR12, { body: LR_BODY_BLOCKER })], checkRuns: { [SHA1]: green() }, ledgers: [lrRow(lrState())] }) },
  { id: 'long_run_stalled', label: 'Sweep: a long run with items waiting and nothing started or running for 20 minutes', env: sweepEnv(), now: Date.parse('2026-12-16T07:00:00Z'), world: world({ workflowRuns: { 'claude-notify.yml': [prevSweep(Date.parse('2026-12-16T07:00:00Z'))] }, ledgers: [lrRow(lrState({ lastActivityAt: Date.parse('2026-12-16T06:30:00Z') }))] }) },
  { id: 'queue_failed', label: 'Long run: the engine (or a form) failed', env: queueRunEnv('failure'), now: Date.parse('2026-12-16T03:01:00Z'), world: lrWorld() },
);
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
      if ((m = p.match(/\/actions\/workflows\/([^/]+)\/runs/))) {
        // Like GitHub: pages of per_page runs, and only the runs created at or after a created=>=<time> filter.
        const q = new URLSearchParams(p.split('?')[1] || '');
        const per = Number(q.get('per_page')) || 30;
        const page = Number(q.get('page')) || 1;
        const since = /^>=(.+)$/.exec(q.get('created') || '');
        const range = /^(.+)\.\.(.+)$/.exec(q.get('created') || '');
        const list = (w.workflowRuns[m[1]] || []).filter((r) => (!since || !(Date.parse(r.created_at) < Date.parse(since[1]))) && (!range || (Date.parse(r.created_at) >= Date.parse(range[1]) && Date.parse(r.created_at) <= Date.parse(range[2]))));
        return j({ workflow_runs: list.slice((page - 1) * per, page * per) });
      }
      if (/\/git\/matching-refs\/heads\/claude\/$/.test(p)) return j(w.refs.map((r) => ({ ref: 'refs/heads/' + r })));
      if ((m = p.match(/\/commits\/([0-9a-f]+)\/check-runs/))) return j({ check_runs: w.checkRuns[m[1]] || [] });
      if ((m = p.match(/\/issues\/(\d+)\/comments/))) return j(w.comments[m[1]] || []);
      if ((m = p.match(/\/check-runs\/(\d+)\/annotations/))) return j((w.annotations || {})[m[1]] || []);
      if ((m = p.match(/\/compare\/main\.\.\.([0-9a-f]+)/))) return j((w.compare || {})[m[1]] || { behind_by: 0, ahead_by: 0, status: 'identical' });
    }
    if (args[0] === 'pr' && args[1] === 'list') {
      const state = arg('--state');
      const head = arg('--head');
      let list = w.prs.filter((p) => !head || p.headRefName === head);
      if (state === 'open') list = list.filter((p) => p.state === 'OPEN');
      if (state === 'merged') list = list.filter((p) => p.state === 'MERGED');
      if (state === 'closed') list = list.filter((p) => p.state === 'CLOSED');
      return j(list.slice(0, Number(arg('--limit') || 30)));
    }
    if (args[0] === 'pr' && args[1] === 'comment') { const n = args[2]; (w.comments[n] = w.comments[n] || []).push({ body: arg('--body') }); return ''; }
    // Long runs: the ledger issues, a comment on one, and a pull request's body.
    if (args[0] === 'issue' && args[1] === 'list') return j(w.ledgers || []);
    if (args[0] === 'issue' && args[1] === 'comment') { const n = args[2]; (w.comments[n] = w.comments[n] || []).push({ body: arg('--body') }); return ''; }
    if (args[0] === 'pr' && args[1] === 'view') { const p = w.prs.find((x) => String(x.number) === String(args[2])); return arg('--json') === 'files' ? j({ files: ((p && p.files) || []).map((f) => ({ path: f })) }) : j({ body: (p && p.body) || '' }); }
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
module.exports = { notify, table, wakeSummary, decideRunEnd, decideChecks, decideIdle, checkBucket, checksOf, detroitHour, isQuiet, priorityFor, ntfyPost, fakeGh, CASES, MARKER, MERGED_MARKER, STATE_MARKER, LIMIT, fmtDetroit, parseNotice };
