/* Shared by scripts/claudeQueue.js and scripts/claudeResume.js, the only two scripts that start a Claude run.
 * Pure helpers, no gh call here (the guard in scripts/workflowGuard.test.js keeps the start itself in those two files).
 *
 * inputsBody: the JSON body for `gh workflow run claude-run.yml --json`. Every value is a STRING. A workflow_dispatch
 *   input arrives as text, and a real JSON true or false (the old retry flag) is a type the dispatch API does not
 *   take, so a boolean input is sent as the text true or false, the same thing `-f retry=true` sends.
 * refusalWhy: one short plain line from the error gh threw (its first line, for example "HTTP 422: ..."), so the log
 *   names the real reason GitHub gave. Never the request body (the brief), never a token.
 */
'use strict';

function inputsBody(inputs) {
  const out = {};
  Object.keys(inputs || {}).forEach((k) => { const v = inputs[k]; if (v !== undefined && v !== null) out[k] = typeof v === 'string' ? v : String(v); });
  return JSON.stringify(out);
}

function refusalWhy(e) {
  const raw = String((e && (e.stderr || e.message)) || e || '');
  const line = (raw.split('\n').map((s) => s.trim()).find(Boolean) || 'no reason given');
  return line.replace(/\b(gh[pousr]_|github_pat_)[A-Za-z0-9_]+/g, '[token]').replace(/(Bearer|token)\s+\S+/gi, '$1 [hidden]').replace(/\s+/g, ' ').slice(0, 200);
}

module.exports = { inputsBody, refusalWhy };
