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
 * The note: turns and cost, the denied tools (tool name and command only), the last result text, and the
 * last 20 lines of the problem log. Masked, then cut to 1500 characters. It never throws and never exits
 * non-zero, so reading it can not turn a good run red. It never prints the note to the job log, because a
 * line starting with :: in the log is a workflow command.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const LIMIT = 1500;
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

function truncate(text, limit) {
  const max = limit || LIMIT;
  const s = String(text == null ? '' : text);
  if (s.length <= max) return s;
  return s.slice(0, max - 3) + '...';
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

function build({ execFile, problemsFile, env }) {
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
  return truncate(mask(parts.join('\n'), e));
}

/* The ping job gets the note as one JSON string. Clean it again there, with the copy of this file on main,
 * because the Claude job's checkout is the one place Claude can edit. Anything odd gives an empty string. */
function fromOutput(value, env) {
  const v = tryJson(String(value || ''));
  return typeof v === 'string' ? truncate(mask(v, env)) : '';
}

function main(env, log) {
  const say = log || ((m) => console.log(m));
  try {
    const workspace = env.GITHUB_WORKSPACE || process.cwd();
    const text = build({
      execFile: env.CLAUDE_EXECUTION_FILE || DEFAULT_EXEC,
      problemsFile: env.CLAUDE_PROBLEMS_FILE || path.join(workspace, 'claude-problems.md'),
      env,
    });
    if (env.GITHUB_STEP_SUMMARY) {
      // Backticks would let the note break out of the code block on the run page.
      fs.appendFileSync(env.GITHUB_STEP_SUMMARY, '### What Claude ended with\n\n~~~text\n' + text.replace(/~~~/g, '---').replace(/`/g, "'") + '\n~~~\n');
    }
    if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, 'final_message=' + JSON.stringify(text) + '\n');
    say(`final message: ${text.length} characters saved to the step summary and the job output`);
  } catch (err) {
    say('final message: could not be read (' + String((err && err.code) || 'error') + '); the run result is unchanged');
  }
  return 0;
}

if (require.main === module) process.exit(main(process.env));
module.exports = { mask, truncate, build, fromOutput, main, lastResult, parseMessages, tailLines, LIMIT };
