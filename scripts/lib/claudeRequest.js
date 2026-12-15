/* The request file that claude-run.yml leaves for claude-resume.yml: "start this brief again" (kind retry, now)
 * or "start it after the usage limit resets" (kind blocked, at `until`). Plain Node, no packages.
 *
 * It travels as the artifact `claude-request` (one file, request.json). A public repo shows any reader its
 * contents, and the brief was already visible as a workflow input, so it holds nothing new. Both ends check it
 * with `validate`, because the file is written by a job whose checkout Claude could edit: every field is checked
 * against a fixed shape before anything is dispatched.
 */
'use strict';

const ARTIFACT = 'claude-request';
const FILE = 'request.json';
const MAX_PROMPT = 65000;          // a workflow_dispatch input is limited to 65535 characters
const BRANCH_OK = /^[A-Za-z0-9._/-]{1,200}$/;
const ISO_OK = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/;

/* Returns { ok: true, req } with a clean copy, or { ok: false, why }. */
function validate(x) {
  if (!x || typeof x !== 'object') return { ok: false, why: 'the request is not an object' };
  if (x.kind !== 'retry' && x.kind !== 'blocked') return { ok: false, why: 'unknown kind' };
  if (typeof x.prompt !== 'string' || !x.prompt.trim()) return { ok: false, why: 'the brief is empty' };
  if (x.prompt.length > MAX_PROMPT) return { ok: false, why: 'the brief is too long for a workflow input' };
  if (x.model !== 'sonnet' && x.model !== 'opus') return { ok: false, why: 'model must be sonnet or opus' };
  if (x.effort !== 'medium' && x.effort !== 'high') return { ok: false, why: 'effort must be medium or high' };
  if (typeof x.branch !== 'string' || !BRANCH_OK.test(x.branch) || x.branch.startsWith('-') || x.branch.includes('..')) return { ok: false, why: 'the base branch has characters a branch name should not have' };
  if (typeof x.retry !== 'boolean') return { ok: false, why: 'retry must be true or false' };
  if (x.kind === 'retry' && x.retry !== true) return { ok: false, why: 'a retry request must carry retry=true' };
  if (x.kind === 'blocked' && (typeof x.until !== 'string' || !ISO_OK.test(x.until) || !Number.isFinite(Date.parse(x.until)))) return { ok: false, why: 'blocked needs an ISO time' };
  if (typeof x.from_run !== 'string' || !/^[0-9]{1,20}$/.test(x.from_run)) return { ok: false, why: 'from_run is not a run id' };
  const req = { v: 1, kind: x.kind, prompt: x.prompt, model: x.model, effort: x.effort, branch: x.branch, retry: x.retry, from_run: x.from_run };
  if (x.kind === 'blocked') req.until = x.until;
  return { ok: true, req };
}

module.exports = { validate, ARTIFACT, FILE, BRANCH_OK, ISO_OK, MAX_PROMPT };
