#!/usr/bin/env node
/* Claude Code PostToolUse hook for this repo (registered in .claude/settings.json): at 40 of the 75 minutes a GitHub runner
 * allows, tell Claude once to commit, push and open the pull request.
 *
 * Why (docs/audits/2026-12-25-failure-evals.md, E7): some runs hit the 75 minute limit with nothing committed and the work
 * was lost. The Claude App sign-in that `gh` uses also stops working 60 minutes after a run starts, so the warning comes at 40,
 * with time left to open the pull request.
 *
 * How Claude Code calls it: JSON on stdin ({ session_id, cwd, ... }) after each tool call. The message goes out as
 * hookSpecificOutput.additionalContext on stdout with exit 0. Not exit code 2: an open Claude Code bug report
 * (anthropics/claude-code#113090) says exit 2 from this hook does not reach Claude in unattended mode. The hook blocks nothing.
 *
 * The rules, each proved in scripts/harness-tests/claudeTimeHook.test.js:
 *   1. Only on a GitHub runner (GITHUB_ACTIONS=true). Anywhere else it prints nothing.
 *   2. The first call saves a start time in a file in the temp folder (keyed by session) and prints nothing.
 *   3. Under 40 minutes after the start: nothing.
 *   4. At 40 minutes or more: the message, once. The file is marked, so a second call prints nothing.
 *   5. Anything it cannot judge (bad input, no writable temp folder) prints nothing and exits 0.
 * Plain Node, no packages.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const crypto = require('crypto');

const LIMIT_MIN = 75;
const WARN_MIN = 40;
const MESSAGE = `${WARN_MIN} of ${LIMIT_MIN} minutes used. Commit now, push, and open the pull request. List anything unfinished in the body. For a report, write the file with what you have.`;

function stateFile(input, cwd) {
  const key = String((input && input.session_id) || cwd).replace(/[^A-Za-z0-9_-]/g, '_');
  const hash = crypto.createHash('sha1').update(key + '|' + cwd).digest('hex').slice(0, 16);
  return path.join(os.tmpdir(), `claude-time-hook-${hash}.json`);
}

function readState(file) {
  try {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    return s && Number.isFinite(s.start) ? { start: s.start, fired: s.fired === true } : null;
  } catch (e) { return null; }
}
function writeState(file, s) {
  try { fs.writeFileSync(file, JSON.stringify(s)); return true; } catch (e) { return false; }
}

/* d is for the test: { env, now (ms), cwd, file }. Returns { stdout } (empty when there is nothing to say). */
function decide(input, d) {
  const o = d || {};
  const env = o.env || process.env;
  const none = { stdout: '' };
  if (env.GITHUB_ACTIONS !== 'true') return none;
  const now = Number.isFinite(o.now) ? o.now : Date.now();
  const cwd = o.cwd || (input && input.cwd) || process.cwd();
  const file = o.file || stateFile(input, cwd);
  const s = readState(file);
  if (!s) { writeState(file, { start: now, fired: false }); return none; }
  if (s.fired || now - s.start < WARN_MIN * 60 * 1000) return none;
  // Mark it first: if the file cannot be written the message would repeat on every call, so stay quiet instead.
  if (!writeState(file, { start: s.start, fired: true })) return none;
  return { stdout: JSON.stringify({ hookSpecificOutput: { hookEventName: 'PostToolUse', additionalContext: MESSAGE } }) + '\n' };
}

function main() {
  let input = {};
  try { const raw = fs.readFileSync(0, 'utf8'); if (raw.trim()) input = JSON.parse(raw); } catch (e) { input = {}; }
  let r = { stdout: '' };
  try { r = decide(input); } catch (e) { r = { stdout: '' }; }
  if (r.stdout) process.stdout.write(r.stdout);
  return 0;
}

if (require.main === module) process.exit(main());
module.exports = { decide, stateFile, MESSAGE, WARN_MIN, LIMIT_MIN };
