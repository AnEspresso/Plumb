#!/usr/bin/env node
/* What a GitHub Claude run says it ended with. The Claude action hides Claude's own output ("full output
 * hidden for security"), so a run that ends "success" with no push and no pull request cannot be explained
 * from the log. This reads the action's execution file and builds a short, masked note for the done ping.
 *
 * claude-run.yml runs `main` in the Claude job (always, even on failure) and workReadyPing.js runs
 * `fromOutput` in the ping job, which cleans the text a second time with the copy of this file on main.
 * Plain Node, no packages, no LLM.
 *
 * Reads from the environment, never the command line:
 *   CLAUDE_EXECUTION_FILE   default /home/runner/work/_temp/claude-execution-output.json
 *   CLAUDE_PROBLEMS_FILE    default $GITHUB_WORKSPACE/claude-problems.md (only if the run made one)
 *   GITHUB_STEP_SUMMARY     the note is appended here, for a person reading the run page
 *   GITHUB_OUTPUT           gets ONE line: final_message=<the note as one JSON string>
 * Also, for the notifier and the retry job (never free text, only fixed keys and plain values):
 *   GITHUB_OUTPUT   denials=<n>, stop_reason=<usage_limit|auth|empty>, blocked_until=<ISO time|empty>, has_blocker=<true|false>
 *   GITHUB_OUTPUT   also the run telemetry: resolved_model, input_tokens, output_tokens, cache_read_tokens, cache_write_tokens, duration_ms
 *   job log         ONE line "::notice title=siteplumb-run::denials=<n> stop=<..> until=<..> blocker=<..> model=<id> in=<n>
 *                   out=<n> cache_read=<n> cache_write=<n> ms=<n>", which GitHub keeps as a job annotation that
 *                   claude-notify.yml reads (job outputs are not readable by the API). The telemetry (12/21/2026, the
 *                   holiday 2-arm test) is the model the run really used, its tokens and its duration, all read from the
 *                   execution file and cleaned to plain ids and whole numbers, so two arms can be compared per run.
 *   CLAUDE_NOW      tests set the clock (epoch ms)
 * The note: turns and cost, the denied tools (tool name and command only), the last result text, and the
 * last 20 lines of the problem log. Masked first. The step summary on the run page gets the WHOLE masked note.
 * The job output (the done ping and the pull request body) gets it whole when it is at most 4000 characters, and
 * otherwise it is cut at the end of a sentence or line and ends with a line that links to the run page, where the
 * full text is. It is never cut mid-sentence without that pointer (run 49681598533 was cut mid-warning with "...").
 * It never throws and never exits non-zero, so reading it can not turn a good run red. It never prints the note
 * to the job log, because a line starting with :: in the log is a workflow command.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const LIMIT = 4000;
const SUMMARY_LIMIT = 200000;
const PROBLEM_LINES = 20;
const PROBLEM_TAIL_BYTES = 65536;
const MAX_DENIALS = 8;
const MAX_COMMAND = 160;
const DEFAULT_EXEC = '/home/runner/work/_temp/claude-execution-output.json';

/* Mask anything that looks like a key. Known token shapes, then name=value pairs, then long unbroken
 * letters-and-digits blobs. A branch name or a link has dashes and slashes, so it stays readable. */
const SECRET_ENV_NAME = /(TOKEN|SECRET|KEY|PASSWORD|PASSWD|CREDENTIAL|AUTH)/i;
function mask(text, env) {
  let s = String(text == null ? '' : text);
  // The exact values of secret-looking environment variables.
  Object.keys(env || {}).forEach((k) => {
    const v = env[k];
    if (SECRET_ENV_NAME.test(k) && typeof v === 'string' && v.length >= 8) s = s.split(v).join('***');
  });
  const rules = [
    [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '***'],
    [/\bsk-ant-[A-Za-z0-9_-]{8,}/g, '***'],
    [/\bsk-[A-Za-z0-9_-]{20,}/g, '***'],
    [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, '***'],
    [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, '***'],
    [/\bAIza[A-Za-z0-9_-]{30,}/g, '***'],
    [/\bxox[abposr]-[A-Za-z0-9-]{10,}/g, '***'],
    [/\b(?:sk|pk|rk)_(?:live|test)_[A-Za-z0-9]{10,}/g, '***'],
    [/\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{4,}\.[A-Za-z0-9_-]{4,}/g, '***'],
    [/\b(Bearer|Basic)\s+[A-Za-z0-9._~+\/=-]{6,}/gi, '$1 ***'],
    [/\b([A-Za-z0-9_.-]*(?:token|secret|password|passwd|api[_-]?key|private[_-]?key|authorization|credential)[A-Za-z0-9_.-]*)(\s*[:=]\s*)(?!\*\*\*)\S+/gi, '$1$2***'],
  ];
  rules.forEach(([re, to]) => { s = s.replace(re, to); });
  // A long unbroken run of letters, digits, underscore, plus or equals that mixes letters and digits.
  s = s.replace(/[A-Za-z0-9_+=]{32,}/g, (w) => (/[A-Za-z]/.test(w) && /[0-9]/.test(w) ? '***' : w));
  return s;
}

/* Cut a text to at most `limit` characters. A text that fits is returned as it is. A longer one is cut at the end of
 * a sentence or a line (else at a space) and ends with a plain line that says it was cut and where the full text is,
 * so a reader never meets a sentence that just stops. `where` is a link to the run page, or empty. */
function truncate(text, limit, where) {
  const max = limit || LIMIT;
  const s = String(text == null ? '' : text);
  if (s.length <= max) return s;
  const url = /^https:\/\/\S+$/.test(where || '') ? where : '';
  const note = url ? `\n[Cut here. The full text is on the run page: ${url}]` : '\n[Cut here. The full text is on the run page.]';
  const room = Math.max(0, max - note.length);
  const head = s.slice(0, room);
  const floor = Math.floor(room * 0.5);
  let at = -1;
  for (let i = head.length - 1; i >= floor; i--) {
    const c = head[i];
    if (c === '\n' || ((c === '.' || c === '!' || c === '?') && (i + 1 >= s.length || /\s/.test(s[i + 1])))) { at = c === '\n' ? i : i + 1; break; }
  }
  if (at < 0) { const sp = head.lastIndexOf(' '); at = sp >= floor ? sp : room; }
  return head.slice(0, at).replace(/\s+$/, '') + note;
}

/* The action writes a JSON array of messages; older versions wrote one JSON object per line. */
function parseMessages(raw) {
  const whole = tryJson(raw);
  if (Array.isArray(whole)) return whole;
  if (whole && typeof whole === 'object') return [whole];
  return String(raw || '').split('\n').map((l) => tryJson(l.trim())).filter((x) => x && typeof x === 'object');
}
function tryJson(s) {
  if (!s) return null;
  try { return JSON.parse(s); } catch (e) { return null; }
}

function lastResult(messages) {
  for (let i = messages.length - 1; i >= 0; i--) {
    if (messages[i] && messages[i].type === 'result') return messages[i];
  }
  return null;
}

/* The run telemetry, from the init entry (the model Claude really ran, which an alias like opus resolves to) and the last
 * result entry (tokens and duration). Nothing here is free text: the model is cleaned to an id, the rest are whole
 * numbers, and anything missing is "unknown" or 0. modelUsage (per model, camelCase) fills in when usage is absent. */
const MODEL_ID_RE = /^[A-Za-z0-9][A-Za-z0-9._-]{0,39}$/;
const whole = (n) => (Number.isFinite(n) && n >= 0 ? Math.round(n) : 0);
function cleanModel(m) {
  const id = String(m == null ? '' : m).replace(/\[[^\]]*\]$/, '').trim();   // "claude-opus-5-6[1m]" is the same model
  return MODEL_ID_RE.test(id) ? id : '';
}
function telemetry(messages, res) {
  const out = { model: 'unknown', input: 0, output: 0, cacheRead: 0, cacheWrite: 0, ms: 0 };
  const init = (messages || []).find((x) => x && x.type === 'system' && x.subtype === 'init' && cleanModel(x.model));
  let model = init ? cleanModel(init.model) : '';
  if (!res || typeof res !== 'object') { if (model) out.model = model; return out; }
  const mu = res.modelUsage && typeof res.modelUsage === 'object' ? res.modelUsage : {};
  if (!model) model = Object.keys(mu).map(cleanModel).find(Boolean) || '';
  if (model) out.model = model;
  const u = res.usage && typeof res.usage === 'object' ? res.usage : null;
  if (u) {
    out.input = whole(u.input_tokens); out.output = whole(u.output_tokens);
    out.cacheRead = whole(u.cache_read_input_tokens); out.cacheWrite = whole(u.cache_creation_input_tokens);
  } else {
    Object.keys(mu).forEach((k) => {
      const e = mu[k] || {};
      out.input += whole(e.inputTokens); out.output += whole(e.outputTokens);
      out.cacheRead += whole(e.cacheReadInputTokens); out.cacheWrite += whole(e.cacheCreationInputTokens);
    });
  }
  out.ms = whole(res.duration_ms);
  return out;
}
const telemetryNotice = (x) => `model=${x.model} in=${x.input} out=${x.output} cache_read=${x.cacheRead} cache_write=${x.cacheWrite} ms=${x.ms}`;
function telemetryLines(x) {
  const mins = x.ms ? `${(x.ms / 60000).toFixed(1)} minutes` : 'unknown';
  return `Model: ${x.model}\nTokens: ${x.input} in, ${x.output} out, ${x.cacheRead} cache read, ${x.cacheWrite} cache write\nDuration: ${mins} (${x.ms} ms)`;
}
function telemetryFromFile(execFile) {
  try {
    const st = fs.lstatSync(execFile);
    if (!st.isFile()) return telemetry([], null);
    const msgs = parseMessages(fs.readFileSync(execFile, 'utf8'));
    return telemetry(msgs, lastResult(msgs));
  } catch (err) { return telemetry([], null); }
}

/* A denied tool, as "Tool: command". Only the tool name and the command, never a file body. */
function describeDenial(d) {
  const tool = String((d && d.tool_name) || 'unknown').slice(0, 40);
  const input = (d && d.tool_input) || {};
  const cmd = typeof input.command === 'string' ? input.command.replace(/\s+/g, ' ').trim().slice(0, MAX_COMMAND) : '';
  return cmd ? `${tool}: ${cmd}` : tool;
}

/* The last n lines of a regular file. A link is never followed: Claude edits that folder and a link to a
 * secret file would otherwise be read out into the ping. */
function tailLines(file, n) {
  try {
    const st = fs.lstatSync(file);
    if (!st.isFile()) return '';
    const fd = fs.openSync(file, 'r');
    try {
      const size = Math.min(st.size, PROBLEM_TAIL_BYTES);
      const buf = Buffer.alloc(size);
      fs.readSync(fd, buf, 0, size, st.size - size);
      return buf.toString('utf8').replace(/\s+$/, '').split('\n').slice(-n).join('\n');
    } finally { fs.closeSync(fd); }
  } catch (e) {
    return '';
  }
}


/* ---------------- what kind of stop was it (items 2, 7 and 11 of the notify-build-2 brief) ---------------- */
const USAGE_RE = /(?:usage|session|weekly|5[- ]hour|five[- ]hour|opus|sonnet|rate)?\s*limit\s+reached|reached\s+(?:your|the)\s+(?:usage\s+)?limit|usage\s+limit|hit\s+your\s+limit/i;
const AUTH_RE = /oauth token (?:has )?(?:expired|revoked)|please run \/login|not logged in|invalid (?:api key|x-api-key|bearer token|token)|authentication[_ ]error|failed to authenticate|\b401\b|unauthorized/i;
const BLOCKER_RE = /^\s*(?:blocked|blocker)\b\s*[:\-–—]/im;
const FIVE_HOURS = 5 * 3600000;
const MAX_BLOCK = 8 * 86400000;
const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

/* The wall clock in a time zone at an instant, as the same wall clock read as UTC (so the offset is the difference). */
function wallAsUtc(tz, t) {
  const p = {};
  new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' })
    .formatToParts(new Date(t)).forEach((x) => { p[x.type] = Number(x.value); });
  return { utc: Date.UTC(p.year, p.month - 1, p.day, p.hour % 24, p.minute), y: p.year, mo: p.month, d: p.day };
}
/* The instant when the wall clock in `tz` reads y-mo-d h:mi. A bad zone name falls back to UTC. */
function zonedToEpoch(tz, y, mo, d, h, mi) {
  const want = Date.UTC(y, mo - 1, d, h, mi);
  let zone = tz;
  try { wallAsUtc(zone, want); } catch (e) { zone = 'UTC'; }
  let t = want;
  for (let i = 0; i < 3; i++) t = want - (wallAsUtc(zone, t).utc - t);
  return t;
}

/* When a usage-limit message says the limit resets. Three shapes: "limit reached|<epoch>", an ISO time, and
 * "resets [Mon D[,] [at]] h[:mm]am|pm [(Zone/Name)]". Anything else, or a time that is past or over 8 days away,
 * is not trusted: the answer is then the 5 hour window from now, never "right now". */
function parseReset(text, now) {
  const s = String(text || '');
  const fallback = now + FIVE_HOURS;
  const ok = (t) => (Number.isFinite(t) && t > now && t <= now + MAX_BLOCK ? t : NaN);
  let m = s.match(/limit[^|\n]*\|\s*(\d{10}|\d{13})\b/i);
  if (m) { const t = ok(m[1].length === 13 ? Number(m[1]) : Number(m[1]) * 1000); if (Number.isFinite(t)) return t; }
  m = s.match(/\b(\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:\d{2}))/);
  if (m) { const t = ok(Date.parse(m[1])); if (Number.isFinite(t)) return t; }
  m = s.match(/resets?\s+(?:at\s+)?(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(?:at\s+)?)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b(?:\s*\(([A-Za-z_]+(?:\/[A-Za-z_+-]+){0,2})\))?/i);
  if (m) {
    const tz = m[6] || 'UTC';
    let h = Number(m[3]) % 12;
    if (m[5].toLowerCase() === 'pm') h += 12;
    const mi = m[4] ? Number(m[4]) : 0;
    let zone = tz;
    try { wallAsUtc(zone, now); } catch (e) { zone = 'UTC'; }
    const today = wallAsUtc(zone, now);
    let t;
    if (m[1]) {
      const mo = MONTHS.indexOf(m[1].toLowerCase()) + 1;
      t = zonedToEpoch(zone, today.y, mo, Number(m[2]), h, mi);
      if (t < now - 86400000) t = zonedToEpoch(zone, today.y + 1, mo, Number(m[2]), h, mi);
    } else {
      t = zonedToEpoch(zone, today.y, today.mo, today.d, h, mi);
      if (t <= now) t += 86400000;
    }
    const v = ok(t);
    if (Number.isFinite(v)) return v;
  }
  return fallback;
}

/* The facts the notifier and the retry job need about how a run stopped, from the last result entry. A usage
 * limit or a sign-in error counts only when the result says it is an error, so a good run that merely talks about
 * limits is never read as a stop. */
function classifyResult(res, now) {
  const out = { denials: 0, stop: '', blockedUntil: '', blocker: false };
  if (!res) return out;
  out.denials = Array.isArray(res.permission_denials) ? res.permission_denials.length : 0;
  const text = typeof res.result === 'string' ? res.result : '';
  const isError = res.is_error === true || (res.subtype && res.subtype !== 'success');
  out.blocker = BLOCKER_RE.test(text);
  if (isError) {
    if (USAGE_RE.test(text)) { out.stop = 'usage_limit'; out.blockedUntil = new Date(parseReset(text, now)).toISOString(); }
    else if (AUTH_RE.test(text)) out.stop = 'auth';
  }
  return out;
}

function classify({ execFile, now }) {
  let raw = null;
  try { const st = fs.lstatSync(execFile); if (st.isFile()) raw = fs.readFileSync(execFile, 'utf8'); } catch (err) { raw = null; }
  return classifyResult(raw === null ? null : lastResult(parseMessages(raw)), Number.isFinite(now) ? now : Date.now());
}

/* The whole masked note, uncut. */
function compose({ execFile, problemsFile, env }) {
  const e = env || {};
  const parts = [];
  let raw = null;
  try {
    const st = fs.lstatSync(execFile);
    if (st.isFile()) raw = fs.readFileSync(execFile, 'utf8');
  } catch (err) {
    raw = null;
  }
  if (raw === null) {
    parts.push('No execution file was found, so Claude never started or the action did not write it.');
  } else {
    const res = lastResult(parseMessages(raw));
    if (!res) {
      parts.push('The execution file has no result entry (the run stopped before Claude gave a final answer, or the file could not be read).');
    } else {
      const bits = [];
      if (Number.isFinite(res.num_turns)) bits.push(`${res.num_turns} turns`);
      if (Number.isFinite(res.total_cost_usd)) bits.push(`$${res.total_cost_usd.toFixed(2)}`);
      if (res.subtype && res.subtype !== 'success') bits.push(String(res.subtype).slice(0, 60));
      if (res.is_error === true) bits.push('error');
      if (bits.length) parts.push(bits.join(', '));
      const denials = Array.isArray(res.permission_denials) ? res.permission_denials : [];
      if (denials.length) {
        const shown = denials.slice(0, MAX_DENIALS).map(describeDenial);
        const more = denials.length > MAX_DENIALS ? ` (and ${denials.length - MAX_DENIALS} more)` : '';
        parts.push(`Denied: ${shown.join(' | ')}${more}`);
      }
      parts.push('Final message: ' + (typeof res.result === 'string' && res.result.trim() ? res.result.trim() : '(empty)'));
    }
  }
  const problems = problemsFile ? tailLines(problemsFile, PROBLEM_LINES) : '';
  if (problems) parts.push('Problem log (last lines):\n' + problems);
  return mask(parts.join('\n'), e);
}

function build({ execFile, problemsFile, env }) {
  const e = env || {};
  return truncate(compose({ execFile, problemsFile, env: e }), LIMIT, runUrlOf(e));
}

/* A link to this run's page, from the variables GitHub sets (or RUN_URL in the ping job), or empty. */
function runUrlOf(env) {
  const e = env || {};
  if (/^https:\/\/\S+$/.test(e.RUN_URL || '')) return e.RUN_URL;
  const url = `${e.GITHUB_SERVER_URL || ''}/${e.GITHUB_REPOSITORY || ''}/actions/runs/${e.GITHUB_RUN_ID || ''}`;
  return /^https:\/\/[A-Za-z0-9.-]+\/[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+\/actions\/runs\/\d+$/.test(url) ? url : '';
}

/* The ping job gets the note as one JSON string. Clean it again there, with the copy of this file on main,
 * because the Claude job's checkout is the one place Claude can edit. Anything odd gives an empty string. */
function fromOutput(value, env) {
  const v = tryJson(String(value || ''));
  return typeof v === 'string' ? truncate(mask(v, env), LIMIT, runUrlOf(env)) : '';
}

function main(env, log) {
  const say = log || ((m) => console.log(m));
  try {
    const workspace = env.GITHUB_WORKSPACE || process.cwd();
    const full = compose({
      execFile: env.CLAUDE_EXECUTION_FILE || DEFAULT_EXEC,
      problemsFile: env.CLAUDE_PROBLEMS_FILE || path.join(workspace, 'claude-problems.md'),
      env,
    });
    const text = truncate(full, LIMIT, runUrlOf(env));
    const tele = telemetryFromFile(env.CLAUDE_EXECUTION_FILE || DEFAULT_EXEC);
    if (env.GITHUB_STEP_SUMMARY) {
      // The run page gets the whole note: the cut text in the done ping points here. Backticks would let the note
      // break out of the code block on the run page.
      fs.appendFileSync(env.GITHUB_STEP_SUMMARY, '### Run telemetry\n\n~~~text\n' + telemetryLines(tele) + '\n~~~\n\n');
      fs.appendFileSync(env.GITHUB_STEP_SUMMARY, '### What Claude ended with\n\n~~~text\n' + truncate(full, SUMMARY_LIMIT, '').replace(/~~~/g, '---').replace(/`/g, "'") + '\n~~~\n');
    }
    const now = /^\d{10,13}$/.test(env.CLAUDE_NOW || '') ? Number(env.CLAUDE_NOW) : Date.now();
    const facts = classify({ execFile: env.CLAUDE_EXECUTION_FILE || DEFAULT_EXEC, now });
    if (env.GITHUB_OUTPUT) {
      fs.appendFileSync(env.GITHUB_OUTPUT, 'final_message=' + JSON.stringify(text) + '\n'
        + `denials=${facts.denials}\nstop_reason=${facts.stop}\nblocked_until=${facts.blockedUntil}\nhas_blocker=${facts.blocker}\n`
        + `resolved_model=${tele.model}\ninput_tokens=${tele.input}\noutput_tokens=${tele.output}\ncache_read_tokens=${tele.cacheRead}\ncache_write_tokens=${tele.cacheWrite}\nduration_ms=${tele.ms}\n`);
    }
    // One fixed-format line. GitHub keeps it as a job annotation, which claude-notify.yml can read.
    say(`::notice title=siteplumb-run::denials=${facts.denials} stop=${facts.stop || 'none'} until=${facts.blockedUntil || 'none'} blocker=${facts.blocker} ${telemetryNotice(tele)}`);
    say(`final message: ${text.length} characters saved to the step summary and the job output`);
  } catch (err) {
    say('final message: could not be read (' + String((err && err.code) || 'error') + '); the run result is unchanged');
  }
  return 0;
}

if (require.main === module) process.exit(main(process.env));
module.exports = { mask, truncate, compose, build, runUrlOf, fromOutput, main, lastResult, parseMessages, tailLines, classify, classifyResult, parseReset, telemetry, telemetryFromFile, LIMIT };
