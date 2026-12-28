/* The ledger of a long run (docs/plans/long-runs.md, section 2). One GitHub issue with the label `long-run`: the body
 * is a small table Peter can read on his phone, and a hidden JSON block that holds the state. The engine
 * (scripts/claudeQueue.js) is the only writer; the notifier and the digest builder only read. State lives in GitHub,
 * not in a bot's memory. Plain Node, no packages.
 *
 * Every number the long-run rules depend on is in RULES below, once, so a test (and a reader) finds each in one place.
 */
'use strict';

const RULES = {
  minLeftMin: 60,        // an item starts only with at least this many minutes left in the window (12/28/2026: was 90, which stranded 10 to 15 minute items at the end of a window; the grace below covers a run that goes over)
  graceMin: 30,          // a run still going at the window end gets this long, then the digest says "still running"
  budgetPct: 85,         // never start an item that would take the weekly run minutes past this percent (a 15 percent reserve)
  opusWeight: 3,         // an Opus run minute counts this many times
  maxItems: 10,
  maxAttempts: 2,        // the first try and ONE retry, on Opus with high effort
  maxStartRefusals: 3,   // GitHub may refuse to start an item this many passes in a row (one warning each) before it is written off
  retryModel: 'claude-opus-5-6',   // the explicit Claude 5.6 id, so a retry is pinned and the run telemetry shows what ran
  retryEffort: 'high',
  startingGraceMin: 15,  // a dispatched run that has not shown up after this long is written off
  checksWaitMin: 45,     // a finished run whose checks are still pending after this long is written off
  stalledMin: 20,        // the notifier says "Long run stalled" after this long with nothing started or running
  defaultEstimateMin: 45,
  minEstimateMin: 15,
  maxEstimateMin: 90,
};
/* The model names a ledger item may carry: the two aliases and the explicit ids claude-run.yml accepts. Anything else reads back as sonnet. */
const MODELS = ['sonnet', 'opus', 'claude-sonnet-5-6', 'claude-opus-5-6', 'claude-sonnet-5-5', 'claude-opus-5-5'];
const EFFORTS = ['low', 'medium', 'high'];
const LABEL = 'long-run';
const MARK_OPEN = '<!-- long-run-ledger ';
const MARK_END = ' -->';
const MAX_ITEMS = RULES.maxItems;
const ITEM_STATES = new Set(['waiting', 'starting', 'running', 'ready', 'needs_you', 'not_started', 'limit', 'waiting_limit', 'still_running']);
const BRANCH_OK = /^[A-Za-z0-9._/-]{1,200}$/;
const URL_OK = /^https:\/\/github\.com\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/(pull|issues)\/\d+$/;
const finite = (x) => typeof x === 'number' && Number.isFinite(x);
const str = (x, n) => String(x == null ? '' : x).slice(0, n);

/* The JSON goes inside an HTML comment, so < and > are escaped (still valid JSON) and "-->" can never end it early. */
function encode(state) {
  return MARK_OPEN + JSON.stringify(state).replace(/</g, '\\u003c').replace(/>/g, '\\u003e') + MARK_END;
}

/* Returns a clean state or null. Every field is checked against a fixed shape, because the engine builds gh
 * arguments from it and the issue body can be edited by anyone with write access. */
function decode(body) {
  const text = String(body == null ? '' : body);
  const a = text.indexOf(MARK_OPEN);
  if (a < 0) return null;
  const b = text.indexOf(MARK_END, a + MARK_OPEN.length);
  if (b < 0) return null;
  let x;
  try { x = JSON.parse(text.slice(a + MARK_OPEN.length, b)); } catch (e) { return null; }
  return validate(x);
}

function validate(x) {
  if (!x || typeof x !== 'object' || x.v !== 1) return null;
  if (!Array.isArray(x.items) || x.items.length > MAX_ITEMS) return null;
  if (!finite(x.windowEnd) || !finite(x.createdAt)) return null;
  const items = [];
  for (const it of x.items) {
    if (!it || typeof it !== 'object' || !Number.isInteger(it.n) || !Number.isInteger(it.issue) || it.issue < 1 || !ITEM_STATES.has(it.state)) return null;
    const out = {
      n: it.n, issue: it.issue, title: str(it.title, 200), state: it.state, kind: it.kind === 'app' ? 'app' : 'other',
      model: MODELS.includes(it.model) ? it.model : 'sonnet', effort: EFFORTS.includes(it.effort) ? it.effort : 'high',
      attempt: Number.isInteger(it.attempt) && it.attempt >= 0 && it.attempt <= RULES.maxAttempts ? it.attempt : 0,
      reason: str(it.reason, 400), failure: str(it.failure, 1500), retried: it.retried === true, files: Array.isArray(it.files) ? it.files.map((f) => str(f, 200)).slice(0, 300) : [],
      stackedOn: Number.isInteger(it.stackedOn) ? it.stackedOn : 0, version: str(it.version, 20), minutes: finite(it.minutes) ? it.minutes : 0,
    };
    if (it.standalone) out.standalone = str(it.standalone, 300);   // the stack guardrail's reason (scripts/lib/stackRule.js)
    if (it.runId != null) { if (!/^[0-9]{1,20}$/.test(String(it.runId))) return null; out.runId = String(it.runId); }
    if (it.label != null) { if (!/^[A-Za-z0-9._-]{1,80}$/.test(String(it.label))) return null; out.label = String(it.label); }
    if (Number.isInteger(it.startRefusals) && it.startRefusals > 0 && it.startRefusals <= RULES.maxStartRefusals) out.startRefusals = it.startRefusals;
    if (finite(it.dispatchedAt)) out.dispatchedAt = it.dispatchedAt;
    if (finite(it.completedAt)) out.completedAt = it.completedAt;
    ['base', 'branch', 'wip', 'headBranch'].forEach((k) => { if (it[k] != null) { if (!BRANCH_OK.test(String(it[k])) || String(it[k]).startsWith('-') || String(it[k]).includes('..')) return; out[k] = String(it[k]); } });
    ['pr', 'prevPr'].forEach((k) => { const p = it[k]; if (p && Number.isInteger(p.number) && URL_OK.test(String(p.url || ''))) out[k] = { number: p.number, url: p.url, title: str(p.title, 200) }; });
    items.push(out);
  }
  const s = {
    v: 1, id: Number.isInteger(x.id) ? x.id : 0, title: str(x.title, 120), kind: str(x.kind, 20) || 'overnight', status: x.status === 'done' ? 'done' : 'open',
    createdAt: x.createdAt, windowEnd: x.windowEnd, quietStartHour: x.quietStartHour === 23 ? 23 : 22, weeklyMinutes: finite(x.weeklyMinutes) ? x.weeklyMinutes : 0,
    lastActivityAt: finite(x.lastActivityAt) ? x.lastActivityAt : x.createdAt, limit: x.limit && finite(x.limit.resumesAt) ? { resumesAt: x.limit.resumesAt } : null,
    overlaps: Array.isArray(x.overlaps) ? x.overlaps.filter((o) => o && Number.isInteger(o.a) && Number.isInteger(o.b)).map((o) => ({ a: o.a, b: o.b, verdict: ['none', 'version', 'shares'].includes(o.verdict) ? o.verdict : 'none', files: Array.isArray(o.files) ? o.files.map((f) => str(f, 200)).slice(0, 20) : [], stacked: o.stacked === true })) : [],
    items,
  };
  if (x.digest && typeof x.digest === 'object') {
    s.digest = { builtAt: finite(x.digest.builtAt) ? x.digest.builtAt : 0, headline: str(x.digest.headline, 400), click: URL_OK.test(String(x.digest.click || '')) ? x.digest.click : '', text: str(x.digest.text, 20000), title: str(x.digest.title, 120) };
  }
  if (x.stoppedForLimit && finite(x.stoppedForLimit.resumesAt)) s.stoppedForLimit = { resumesAt: x.stoppedForLimit.resumesAt };
  return s;
}

const ICON = { waiting: 'waiting', starting: 'starting', running: 'running', ready: 'ready', needs_you: 'needs you', not_started: 'not started', limit: 'stopped at the limit', waiting_limit: 'waiting for the limit', still_running: 'still running' };

function clock(ms) {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', month: 'numeric', day: 'numeric', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(ms)).replace(/[\u202f\u00a0]/g, ' ');
}

/* What Peter reads on his phone, with the hidden state at the end. */
function render(state) {
  const open = state.status === 'open';
  const lines = [];
  lines.push(open ? `**Long run in progress until ${clock(state.windowEnd)}.** The digest comes when it ends.` : '**Long run finished.** The digest is the last comment below.');
  if (state.limit) lines.push(`**Stopped: Claude limit, resumes at ${clock(state.limit.resumesAt)}.**`);
  lines.push('', '| # | Issue | Model | State | Pull request |', '|---|---|---|---|---|');
  state.items.forEach((it) => {
    const pr = it.pr ? `[#${it.pr.number}](${it.pr.url})` : '';
    const why = it.reason && ['needs_you', 'not_started'].includes(it.state) ? ` (${it.reason.replace(/\|/g, '/').slice(0, 120)})` : '';
    lines.push(`| ${it.n} | #${it.issue} | ${it.attempt > 1 ? 'opus (retry)' : it.model} | ${ICON[it.state] || it.state}${why} | ${pr} |`);
  });
  lines.push('', `Window ends ${clock(state.windowEnd)} Detroit time. Quiet hours start at ${state.quietStartHour === 23 ? '11 PM' : '10 PM'}.`);
  lines.push('Only the long-run engine writes this page. Do not edit it.', '', encode(state));
  return lines.join('\n');
}

module.exports = { RULES, MODELS, EFFORTS, LABEL, MAX_ITEMS, ITEM_STATES, encode, decode, validate, render, clock };
