#!/usr/bin/env node
/* The unified Claude usage ledger (issue #655). One JSON line per Claude run, from a GitHub run (claude-run.yml) or a box run,
 * so the weekly use can be read in one place and a usage baseline exists before any savings change lands.
 *
 * A line (the same keys for both sources):
 *   {"v":1,"source":"actions|box","run":"<id>","at":<end, epoch ms>,"model":"<id|unknown>","effort":"<low..max|null>",
 *    "minutes":<n|null>,"input":<n|null>,"output":<n|null>,"cacheRead":<n|null>,"cacheWrite":<n|null>,
 *    "firstTry":<bool|null>,"firstTryPass":<bool|null>,"item":"<run branch|null>","issue":<n|null>}
 *
 * Missing values stay null, never 0 or false, so a run that gave no tokens is not read as a run that used none:
 *   - minutes: the run's own duration if it gave one, else the time from its start to its end, else null.
 *   - tokens: whatever the run telemetry (scripts/claudeRunFinalMessage.js) read, else null.
 *   - firstTry: false for the automatic retry, a long-run second attempt and a GitHub re-run.
 *   - firstTryPass: only for a first try. True when Claude finished on its own, with no usage limit or sign-in stop, no BLOCKER
 *     line, and its pull request exists. It is null for a retry, a review, a run a person cancelled, and when it is not known.
 *     The CI checks finish after the run, so the report takes them as a third file and a red check turns a pass into a miss.
 * A report counts the runs with no minutes or no tokens, so the gap is visible and not hidden inside a total.
 *
 * Three commands (plain Node, no packages; the first never exits non-zero):
 *   node scripts/lib/usageLedger.js              writes ONE line for this run, from USAGE_* variables (claude-run.yml and the box
 *                                                set them): to the step output as usage_line=, to the step summary, and appended
 *                                                to USAGE_FILE when one is set (a run written twice is one line). claude-run.yml
 *                                                uploads that file as the artifact claude-usage-<run id>-<attempt>.
 *   node scripts/lib/usageLedger.js report <ledger file or folder> <merged.json> [checks.json]
 *                                                the weekly report. A folder is read for every .jsonl under it, which is what
 *                                                `gh run download --pattern 'claude-usage-*' --dir <folder>` leaves. merged.json is
 *                                                `gh pr list --state merged --json number,mergedAt,headRefName`. checks.json is
 *                                                `gh run list --json headBranch,conclusion`.
 *   node scripts/lib/usageLedger.js longrun <issues.json>
 *                                                lines for the weeks before the ledger, from the long-run issues
 *                                                (`gh issue list --label long-run --state all --json number,body`). No tokens.
 * Weeks run Monday to Sunday in Detroit, like the rest of the harness.
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { zoned } = require('./detroitTime.js');
const { RULES, decode } = require('./longRunLedger.js');

const SOURCES = ['actions', 'box'];
const EFFORTS = ['low', 'medium', 'high', 'xhigh', 'max'];
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const RUN_ID_RE = /^[A-Za-z0-9._-]{1,80}$/;
const ITEM_RE = /^[A-Za-z0-9._/-]{1,200}$/;
const ISSUE_IN_BRANCH = /^claude\/issue-(\d+)-/;
const LONG_RUN_LABEL = /^lr\d+-i\d+-a(\d+)-/;   // scripts/claudeQueue.js names its runs this way; a<n> is the attempt
const REVIEW_LABEL = /^pm-plan-review/;            // a comment-only review, as in scripts/claudeRetry.js
const RED_CHECK = ['failure', 'timed_out', 'startup_failure'];

const num = (x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
const round = (x, places) => { const k = 10 ** places; return Math.round(x * k) / k; };
const count = (x) => { const n = num(x); return n === null ? null : Math.round(n); };
const flag = (x) => (typeof x === 'boolean' ? x : null);

/* One run as a clean entry, or null when it has no run id or no end time (a line nobody can place in a week). */
function normalize(x) {
  if (!x || typeof x !== 'object' || Array.isArray(x)) return null;
  const run = String(x.run == null ? '' : x.run);
  const at = num(x.at);
  if (!RUN_ID_RE.test(run) || at === null || at === 0) return null;
  const startedAt = num(x.startedAt != null ? x.startedAt : x.started);
  const given = num(x.minutes);
  const ms = num(x.ms);
  let minutes = null;
  if (given) minutes = given;
  else if (ms) minutes = ms / 60000;
  else if (startedAt && at > startedAt) minutes = (at - startedAt) / 60000;
  const model = typeof x.model === 'string' ? x.model.replace(/\[[^\]]*\]$/, '').trim() : '';
  const item = typeof x.item === 'string' && ITEM_RE.test(x.item) && !x.item.includes('..') ? x.item : null;
  let issue = Number.isInteger(x.issue) && x.issue > 0 ? x.issue : null;
  const m = item ? ISSUE_IN_BRANCH.exec(item) : null;
  if (!issue && m) issue = Number(m[1]);
  const pick = (a, b) => (count(a) !== null ? count(a) : count(b));
  return {
    v: 1,
    source: SOURCES.includes(x.source) ? x.source : 'actions',
    run,
    at: Math.round(at),
    model: MODEL_ID_RE.test(model) ? model : 'unknown',
    effort: EFFORTS.includes(x.effort) ? x.effort : null,
    minutes: minutes === null ? null : round(minutes, 2),
    input: count(x.input),
    output: count(x.output),
    cacheRead: pick(x.cacheRead, x.cache_read),
    cacheWrite: pick(x.cacheWrite, x.cache_write),
    firstTry: flag(x.firstTry),
    firstTryPass: x.firstTry === false ? null : flag(x.firstTryPass),
    item,
    issue,
  };
}

/* The one line for a run. A run that cannot be placed gives an empty string. */
function formatLine(x) {
  const e = normalize(x);
  return e ? JSON.stringify(e) : '';
}

/* A ledger file's text to entries. A line that is not JSON, has another version, or has no run or time is skipped and counted.
 * The same run (same source and id) twice is one entry, the first. */
function parseLedger(text) {
  const entries = [];
  const seen = new Set();
  let skipped = 0;
  String(text == null ? '' : text).split('\n').forEach((raw) => {
    const line = raw.trim();
    if (!line) return;
    let x = null;
    try { x = JSON.parse(line); } catch (err) { x = null; }
    const e = x && x.v === 1 ? normalize(x) : null;
    if (!e) { skipped++; return; }
    const key = e.source + ':' + e.run;
    if (seen.has(key)) return;
    seen.add(key);
    entries.push(e);
  });
  return { entries, skipped };
}

/* The Monday of the Detroit week an instant falls in, as YYYY-MM-DD. */
function weekStart(ms) {
  const z = zoned(ms);
  const back = (new Date(Date.UTC(z.y, z.m - 1, z.d)).getUTCDay() + 6) % 7;
  const d = new Date(Date.UTC(z.y, z.m - 1, z.d - back));
  return d.toISOString().slice(0, 10);
}

const mergedKeys = (p) => {
  const keys = [];
  if (Number.isInteger(p.number)) keys.push('n:' + p.number);
  if (typeof p.headRefName === 'string' && p.headRefName) {
    keys.push('b:' + p.headRefName);
    const m = ISSUE_IN_BRANCH.exec(p.headRefName);
    if (m) keys.push('i:' + m[1]);
  }
  return keys;
};
const entryKeys = (e) => {
  const keys = [];
  if (e.item) keys.push('b:' + e.item);
  if (e.issue) keys.push('i:' + e.issue);
  return keys;
};

/* The weekly usage, oldest week first. `merged` is the merged pull requests ({ number, mergedAt, headRefName }). A run is on a merged
 * item when its branch, or the issue number in its branch, is one a merged pull request has. An Opus minute counts opusWeight times
 * (RULES in longRunLedger.js), the same unit as CLAUDE_WEEKLY_RUN_MINUTES. A per-item number is null when the week merged nothing.
 * `checks` (optional, { headBranch, conclusion }) are the check runs: a red one on a run's branch means it did not pass first try. */
function weeklyUsage(entries, merged, checks) {
  const prs = (Array.isArray(merged) ? merged : []).map((p) => {
    const t = p && p.mergedAt != null ? (typeof p.mergedAt === 'number' ? p.mergedAt : Date.parse(p.mergedAt)) : NaN;
    return Number.isFinite(t) ? { keys: mergedKeys(p), t } : null;
  }).filter(Boolean);
  const mergedKeySet = new Set();
  prs.forEach((p) => p.keys.forEach((k) => mergedKeySet.add(k)));
  const runKeySet = new Set();
  (entries || []).forEach((e) => entryKeys(e).forEach((k) => runKeySet.add(k)));
  const checked = Array.isArray(checks);
  const red = new Set((checked ? checks : []).filter((c) => c && RED_CHECK.includes(c.conclusion)).map((c) => c.headBranch));
  const weeks = new Map();
  const get = (week) => {
    if (!weeks.has(week)) {
      weeks.set(week, {
        week, runs: 0, bySource: { actions: 0, box: 0 }, merged: 0, mergedWithRuns: 0,
        minutes: null, minutesMissing: 0, weightedMinutes: null, minutesOnMerged: 0, minutesOnOther: 0,
        input: null, output: null, cacheRead: null, cacheWrite: null, tokensMissing: 0,
        effort: Object.assign({ unknown: 0 }, ...EFFORTS.map((k) => ({ [k]: 0 }))), firstTries: 0, firstTryPasses: 0, checked,
        weightedMinutesPerMerged: null, tokensPerMerged: null,
      });
    }
    return weeks.get(week);
  };
  const add = (w, k, v) => { if (v !== null) w[k] = (w[k] || 0) + v; };
  (entries || []).forEach((e) => {
    const w = get(weekStart(e.at));
    w.runs++;
    w.bySource[e.source] = (w.bySource[e.source] || 0) + 1;
    w.effort[e.effort || 'unknown']++;
    if (e.firstTryPass !== null) {
      w.firstTries++;
      if (e.firstTryPass && !(e.item && red.has(e.item))) w.firstTryPasses++;
    }
    if (e.minutes === null) w.minutesMissing++;
    else {
      add(w, 'minutes', e.minutes);
      add(w, 'weightedMinutes', e.minutes * (/opus/i.test(e.model) ? RULES.opusWeight : 1));
      if (entryKeys(e).some((k) => mergedKeySet.has(k))) w.minutesOnMerged += e.minutes; else w.minutesOnOther += e.minutes;
    }
    if (e.input === null && e.output === null) w.tokensMissing++;
    ['input', 'output', 'cacheRead', 'cacheWrite'].forEach((k) => add(w, k, e[k]));
  });
  prs.forEach((p) => {
    const w = get(weekStart(p.t));
    w.merged++;
    if (p.keys.some((k) => runKeySet.has(k))) w.mergedWithRuns++;
  });
  return [...weeks.values()].sort((a, b) => (a.week < b.week ? -1 : 1)).map((w) => {
    const out = Object.assign({}, w);
    ['minutes', 'weightedMinutes', 'minutesOnMerged', 'minutesOnOther'].forEach((k) => { if (out[k] !== null) out[k] = round(out[k], 2); });
    if (out.merged > 0 && out.weightedMinutes !== null) out.weightedMinutesPerMerged = round(out.weightedMinutes / out.merged, 2);
    if (out.merged > 0 && (out.input !== null || out.output !== null)) out.tokensPerMerged = Math.round(((out.input || 0) + (out.output || 0)) / out.merged);
    return out;
  });
}

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;
const grp = (n) => String(Math.round(n)).replace(/\B(?=(\d{3})+$)/g, ',');

/* The weeks as plain lines a person can read. Where nothing was recorded it says unknown. */
function renderBaseline(weeks) {
  if (!weeks || !weeks.length) return 'No runs recorded yet.\n';
  return weeks.map((w) => {
    const mins = w.minutes === null ? 'minutes unknown' : `${w.minutes.toFixed(1)} min (${w.weightedMinutes.toFixed(1)} weighted)`;
    const gapMin = w.minutesMissing ? `, ${plural(w.minutesMissing, 'run')} gave none` : '';
    const toks = w.input === null && w.output === null ? 'tokens unknown' : `tokens ${grp(w.input || 0)} in, ${grp(w.output || 0)} out`;
    const gapTok = w.tokensMissing ? `, ${plural(w.tokensMissing, 'run')} gave none` : '';
    const per = w.weightedMinutesPerMerged === null && w.tokensPerMerged === null
      ? 'per merged item unknown'
      : `per merged item ${w.weightedMinutesPerMerged === null ? 'minutes unknown' : w.weightedMinutesPerMerged.toFixed(1) + ' weighted min'}, ${w.tokensPerMerged === null ? 'tokens unknown' : grp(w.tokensPerMerged) + ' tokens'}`;
    const effort = [...EFFORTS, 'unknown'].filter((k) => w.effort[k]).map((k) => `${w.effort[k]} ${k}`).join(', ') || 'no runs';
    const first = w.firstTries ? `first-try pass ${w.firstTryPasses} of ${w.firstTries}${w.checked ? '' : ' (no checks file)'}` : 'first-try pass unknown';
    return `Week of ${w.week}: ${plural(w.runs, 'run')} (${w.bySource.actions} on GitHub, ${w.bySource.box} on the box), ${w.merged} merged (${w.mergedWithRuns} with a run on record); ${mins}${gapMin}; ${toks}${gapTok}; ${per}; effort: ${effort}; ${first}.`;
  }).join('\n') + '\n';
}

/* The weeks before the ledger: one line for each long-run item that ran, from the block in its long-run issue. The minutes are all
 * the attempts together and there are no tokens. Ready on the first attempt means the checks passed first try. */
function longRunLines(issues) {
  const lines = [];
  (Array.isArray(issues) ? issues : []).forEach((issue) => {
    const state = decode(issue && issue.body);
    (state ? state.items : []).forEach((it) => {
      if (!it.runId || !it.completedAt || it.state === 'running') return;
      const line = formatLine({
        source: 'actions', run: it.runId, at: it.completedAt, model: it.model, effort: it.effort, minutes: it.minutes,
        item: it.branch || it.headBranch, issue: it.issue, firstTry: true, firstTryPass: it.state === 'ready' && it.attempt === 1 && !it.retried,
      });
      if (line) lines.push(line);
    });
  });
  return lines;
}

/* ---------------- the command line ---------------- */
const digits = (s) => (/^\d{1,15}$/.test(String(s == null ? '' : s)) ? Number(s) : null);

/* Is this run the first try for its brief? The box says it (USAGE_FIRST_TRY). On GitHub a re-run is not, a long-run label names the
 * attempt (the engine starts its first attempt with retry=true, so retry alone would lie), and else the retry input answers. */
function firstTryFromEnv(env) {
  if (env.USAGE_FIRST_TRY === 'true' || env.USAGE_FIRST_TRY === 'false') return env.USAGE_FIRST_TRY === 'true';
  if (digits(env.GITHUB_RUN_ATTEMPT) > 1) return false;
  const m = LONG_RUN_LABEL.exec(env.USAGE_RUN_TAG || '');
  if (m) return Number(m[1]) === 1;
  if (env.USAGE_RETRY === 'true') return false;
  return env.USAGE_RETRY === 'false' ? true : null;
}

/* Did it pass? The box says it (USAGE_PASS). On GitHub: the Claude step's outcome, how it stopped, and whether its pull request exists
 * (USAGE_PRS is the number of them, empty when GitHub could not be asked). */
function passFromEnv(env) {
  if (env.USAGE_PASS === 'true' || env.USAGE_PASS === 'false') return env.USAGE_PASS === 'true';
  const outcome = env.USAGE_OUTCOME;
  if (!outcome || outcome === 'cancelled' || outcome === 'skipped' || REVIEW_LABEL.test(env.USAGE_RUN_TAG || '')) return null;
  if (outcome !== 'success' || env.USAGE_STOP || env.USAGE_BLOCKER === 'true') return false;
  const prs = digits(env.USAGE_PRS);
  return prs === null ? null : prs > 0;
}

function entryFromEnv(env, now) {
  const started = digits(env.USAGE_STARTED);
  const source = SOURCES.includes(env.USAGE_SOURCE) ? env.USAGE_SOURCE : 'actions';
  const attempt = digits(env.GITHUB_RUN_ATTEMPT);
  const actionsRun = env.GITHUB_RUN_ID && attempt > 1 ? `${env.GITHUB_RUN_ID}.${attempt}` : env.GITHUB_RUN_ID;
  // The telemetry step writes 0 for every count when the run left none. No run uses no tokens at all, so that is missing.
  const tokens = [env.USAGE_INPUT, env.USAGE_OUTPUT, env.USAGE_CACHE_READ, env.USAGE_CACHE_WRITE].map(digits);
  const [input, output, cacheRead, cacheWrite] = tokens.some((n) => n > 0) ? tokens : [null, null, null, null];
  return {
    source,
    run: env.USAGE_RUN || actionsRun || `${source}-${now}`,
    at: now,
    startedAt: started === null ? null : (started < 1e11 ? started * 1000 : started),
    model: env.USAGE_MODEL,
    effort: env.USAGE_EFFORT,
    firstTry: firstTryFromEnv(env),
    firstTryPass: passFromEnv(env),
    ms: digits(env.USAGE_DURATION_MS),
    minutes: digits(env.USAGE_MINUTES),
    input,
    output,
    cacheRead,
    cacheWrite,
    item: env.USAGE_ITEM,
  };
}

/* Appends a line to the ledger file unless that run is already in it. A link or a folder is never written through. */
function appendLine(file, entry, line, say) {
  try {
    let have = '';
    try {
      const st = fs.lstatSync(file);
      if (!st.isFile()) { say(`usage ledger: ${file} is not a plain file, so nothing was written`); return; }
      have = fs.readFileSync(file, 'utf8');
    } catch (err) {
      if (!err || err.code !== 'ENOENT') throw err;
    }
    if (parseLedger(have).entries.some((e) => e.source === entry.source && e.run === entry.run)) return;
    fs.appendFileSync(file, (have && !have.endsWith('\n') ? '\n' : '') + line + '\n');
  } catch (err) {
    say(`usage ledger: could not write the file (${String((err && err.code) || 'error')}); the run result is unchanged`);
  }
}

function main(env, log) {
  const say = log || ((m) => console.log(m));
  try {
    const e = env || {};
    const now = digits(e.USAGE_NOW) || Date.now();
    const entry = normalize(entryFromEnv(e, now));
    if (!entry) { say('usage ledger: no usable run id, so no line was written'); return 0; }
    const line = JSON.stringify(entry);
    if (e.GITHUB_OUTPUT) fs.appendFileSync(e.GITHUB_OUTPUT, 'usage_line=' + line + '\n');
    if (e.GITHUB_STEP_SUMMARY) fs.appendFileSync(e.GITHUB_STEP_SUMMARY, '### Usage ledger line\n\n~~~text\n' + line + '\n~~~\n');
    if (e.USAGE_FILE) appendLine(e.USAGE_FILE, entry, line, say);
    say(`usage ledger: ${entry.source} run ${entry.run}, ${entry.minutes === null ? 'minutes unknown' : entry.minutes + ' min'}, ${entry.input === null && entry.output === null ? 'tokens unknown' : 'tokens read'}`);
  } catch (err) {
    say('usage ledger: could not write a line (' + String((err && err.code) || 'error') + '); the run result is unchanged');
  }
  return 0;
}

/* The ledger text of one file, or of every .jsonl under a folder. A link is never followed. */
function readLedger(target) {
  if (!fs.statSync(target).isDirectory()) return fs.readFileSync(target, 'utf8');
  return fs.readdirSync(target, { withFileTypes: true }).sort((a, b) => (a.name < b.name ? -1 : 1)).map((d) => {
    const full = path.join(target, d.name);
    if (d.isDirectory()) return readLedger(full);
    return d.isFile() && d.name.endsWith('.jsonl') ? fs.readFileSync(full, 'utf8') : '';
  }).join('\n');
}

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8'));

function report(ledger, mergedFile, checksFile, say) {
  const { entries, skipped } = parseLedger(ledger ? readLedger(ledger) : '');
  const merged = mergedFile ? readJson(mergedFile) : [];
  const checks = checksFile ? readJson(checksFile) : undefined;
  say(renderBaseline(weeklyUsage(entries, merged, checks)).trimEnd());
  if (skipped) say(`${plural(skipped, 'line')} in the ledger could not be read and were skipped.`);
  return 0;
}

if (require.main === module) {
  const a = process.argv.slice(2);
  const say = (m) => console.log(m);
  if (a[0] === 'report' || a[0] === 'longrun') {
    try {
      if (a[0] === 'longrun') longRunLines(readJson(a[1])).forEach(say);
      else report(a[1], a[2], a[3], say);
      process.exitCode = 0;
    } catch (err) { say(`usage ${a[0]} failed: ` + String((err && err.message) || err)); process.exitCode = 1; }
  } else process.exit(main(process.env));
}
module.exports = { normalize, formatLine, parseLedger, weekStart, weeklyUsage, renderBaseline, longRunLines, readLedger, main, report };
