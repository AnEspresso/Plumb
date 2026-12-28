#!/usr/bin/env node
/* The unified Claude usage ledger (issue #655). One JSON line per Claude run, from a GitHub run (claude-run.yml) or a box run,
 * so the weekly use can be read in one place and a usage baseline exists before any savings change lands.
 *
 * A line (the same keys for both sources):
 *   {"v":1,"source":"actions|box","run":"<id>","at":<end, epoch ms>,"model":"<id|unknown>","minutes":<n|null>,
 *    "input":<n|null>,"output":<n|null>,"cacheRead":<n|null>,"cacheWrite":<n|null>,"item":"<run branch|null>","issue":<n|null>}
 *
 * Missing values stay null, never 0, so a run that gave no tokens is not read as a run that used none:
 *   - minutes: the run's own duration if it gave one, else the time from its start to its end, else null.
 *   - tokens: whatever the run telemetry (scripts/claudeRunFinalMessage.js) read, else null.
 * A report counts the runs with no minutes or no tokens, so the gap is visible and not hidden inside a total.
 *
 * Two commands (plain Node, no packages, never throws, never exits non-zero):
 *   node scripts/lib/usageLedger.js              writes ONE line for this run, from USAGE_* variables (claude-run.yml and the box
 *                                                set them): to the step output as usage_line=, to the step summary, and appended
 *                                                to USAGE_FILE when one is set (a run written twice is one line).
 *   node scripts/lib/usageLedger.js report <ledger.jsonl> <merged.json>
 *                                                the weekly baseline. merged.json is `gh pr list --state merged
 *                                                --json number,mergedAt,headRefName`.
 * Weeks run Monday to Sunday in Detroit, like the rest of the harness.
 */
'use strict';
const fs = require('fs');
const { zoned } = require('./detroitTime.js');
const { RULES } = require('./longRunLedger.js');

const SOURCES = ['actions', 'box'];
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const RUN_ID_RE = /^[A-Za-z0-9._-]{1,80}$/;
const ITEM_RE = /^[A-Za-z0-9._/-]{1,200}$/;
const ISSUE_IN_BRANCH = /^claude\/issue-(\d+)-/;

const num = (x) => (typeof x === 'number' && Number.isFinite(x) && x >= 0 ? x : null);
const round = (x, places) => { const k = 10 ** places; return Math.round(x * k) / k; };
const count = (x) => { const n = num(x); return n === null ? null : Math.round(n); };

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
    minutes: minutes === null ? null : round(minutes, 2),
    input: count(x.input),
    output: count(x.output),
    cacheRead: pick(x.cacheRead, x.cache_read),
    cacheWrite: pick(x.cacheWrite, x.cache_write),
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
 * (RULES in longRunLedger.js), the same unit as CLAUDE_WEEKLY_RUN_MINUTES. A per-item number is null when the week merged nothing. */
function weeklyUsage(entries, merged) {
  const prs = (Array.isArray(merged) ? merged : []).map((p) => {
    const t = p && p.mergedAt != null ? (typeof p.mergedAt === 'number' ? p.mergedAt : Date.parse(p.mergedAt)) : NaN;
    return Number.isFinite(t) ? { keys: mergedKeys(p), t } : null;
  }).filter(Boolean);
  const mergedKeySet = new Set();
  prs.forEach((p) => p.keys.forEach((k) => mergedKeySet.add(k)));
  const weeks = new Map();
  const get = (week) => {
    if (!weeks.has(week)) {
      weeks.set(week, {
        week, runs: 0, bySource: { actions: 0, box: 0 }, merged: 0,
        minutes: null, minutesMissing: 0, weightedMinutes: null, minutesOnMerged: 0, minutesOnOther: 0,
        input: null, output: null, cacheRead: null, cacheWrite: null, tokensMissing: 0,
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
    if (e.minutes === null) w.minutesMissing++;
    else {
      add(w, 'minutes', e.minutes);
      add(w, 'weightedMinutes', e.minutes * (/opus/i.test(e.model) ? RULES.opusWeight : 1));
      if (entryKeys(e).some((k) => mergedKeySet.has(k))) w.minutesOnMerged += e.minutes; else w.minutesOnOther += e.minutes;
    }
    if (e.input === null && e.output === null) w.tokensMissing++;
    ['input', 'output', 'cacheRead', 'cacheWrite'].forEach((k) => add(w, k, e[k]));
  });
  prs.forEach((p) => { get(weekStart(p.t)).merged++; });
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
    return `Week of ${w.week}: ${plural(w.runs, 'run')} (${w.bySource.actions} on GitHub, ${w.bySource.box} on the box), ${w.merged} merged; ${mins}${gapMin}; ${toks}${gapTok}; ${per}.`;
  }).join('\n') + '\n';
}

/* ---------------- the command line ---------------- */
const digits = (s) => (/^\d{1,15}$/.test(String(s == null ? '' : s)) ? Number(s) : null);

function entryFromEnv(env, now) {
  const started = digits(env.USAGE_STARTED);
  const source = SOURCES.includes(env.USAGE_SOURCE) ? env.USAGE_SOURCE : 'actions';
  return {
    source,
    run: env.USAGE_RUN || env.GITHUB_RUN_ID || `${source}-${now}`,
    at: now,
    startedAt: started === null ? null : (started < 1e11 ? started * 1000 : started),
    model: env.USAGE_MODEL,
    ms: digits(env.USAGE_DURATION_MS),
    minutes: digits(env.USAGE_MINUTES),
    input: digits(env.USAGE_INPUT),
    output: digits(env.USAGE_OUTPUT),
    cacheRead: digits(env.USAGE_CACHE_READ),
    cacheWrite: digits(env.USAGE_CACHE_WRITE),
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

function report(ledgerFile, mergedFile, say) {
  const read = (f) => fs.readFileSync(f, 'utf8');
  const { entries, skipped } = parseLedger(ledgerFile ? read(ledgerFile) : '');
  const merged = mergedFile ? JSON.parse(read(mergedFile)) : [];
  say(renderBaseline(weeklyUsage(entries, merged)).trimEnd());
  if (skipped) say(`${plural(skipped, 'line')} in the ledger could not be read and were skipped.`);
  return 0;
}

if (require.main === module) {
  const a = process.argv.slice(2);
  if (a[0] === 'report') {
    try { process.exit(report(a[1], a[2], (m) => console.log(m))); } catch (err) { console.log('usage report failed: ' + String((err && err.message) || err)); process.exit(1); }
  } else process.exit(main(process.env));
}
module.exports = { normalize, formatLine, parseLedger, weekStart, weeklyUsage, renderBaseline, main, report };
