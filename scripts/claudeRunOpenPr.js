#!/usr/bin/env node
/* Opens the pull request for a Claude run that pushed its branch and then ended without one.
 *
 * Why: run 49582105825 pushed its branch, ended its turn waiting for a background check, and nothing
 * opened the pull request. A rule in the brief failed more than twice, so the workflow does it.
 *
 * It also covers a `gh pr create` that was refused: the Claude App sign-in that `gh` uses stops working 60 minutes into a
 * run, so a long run could push its finished work and get a 401 on the pull request (#551, #719). This job signs in with
 * its own token, so a finished run still ends with a real pull request. Renewing the App sign-in instead was not chosen:
 * the action hands it to Claude's process once, so nothing outside that process can swap in a new one.
 *
 * claude-run.yml runs this in its openpr job (its own runner), after the Claude job ends,
 * from the copy on main (Claude edits the checkout, so the checkout's copy is not trusted). Plain Node,
 * no packages, no LLM.
 *
 * Reads from the environment, never the command line:
 *   GH_TOKEN       CLAUDE_PUSH_TOKEN, or the job token when that secret is not set (pull-requests: write). A pull
 *                  request opened with the job token does not start other workflows (a GitHub rule). So after it
 *                  is opened this waits a minute for checks, and if none appear it closes and reopens the pull
 *                  request once (the reopened event starts them when the token is the push token). If it still
 *                  has none, the body tells Peter to close and reopen it and the hourly notify sweep alerts him.
 *   REPO, BRANCH   owner/name and the run branch
 *   FINAL_MESSAGE  what Claude ended with, as ONE JSON string from the final-message step. Masked and cut here.
 *   RUN_URL        link to the run
 *   JOB_RESULT     how the Claude job ended (needs.claude.result). Only "success" counts as finished. The final message
 *                  cannot say it: a run refused by the expired sign-in ends with a "Blocked:" line.
 * Branch not on origin: only a warning (the save step already kept unfinished work on a wip branch).
 * Branch has a pull request: nothing to do. Otherwise: a pull request against main, labeled hold so auto-merge
 * skips it. It is a real one when the Claude job finished, and a DRAFT when it did not (the pushed work may be
 * half done). It never merges, never approves and never fails the job: a pull request that cannot be opened
 * is a warning with the compare link, and the done ping then says no_pr.
 */
'use strict';
const { execFileSync } = require('child_process');
const finalMessage = require('./claudeRunFinalMessage.js');

const BRANCH_OK = /^[A-Za-z0-9._/-]{1,200}$/;
const REPO_OK = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const NO_FINAL = '(no final message was captured from this run)';
const NUM = (v, def) => (/^[0-9]+$/.test(String(v || '')) ? Number(v) : def);

/* gh, run without a shell. `input` goes to stdin (the body, so it is never in an argument list). */
function realGh(args, input) {
  return execFileSync('gh', args, { encoding: 'utf8', input: input === undefined ? undefined : String(input), stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], timeout: 60000 });
}

/* The pull request text. The final message is untrusted, so it sits in a fenced block (an @name inside
 * it notifies no one) and a fence inside it cannot close the block. */
function buildBody({ finalText, runUrl, draft }) {
  const text = (finalText || NO_FINAL).replace(/~~~/g, '---').replace(/`/g, "'");
  return [
    'The harness opened this pull request because Claude did not. Claude pushed this branch and ended without one: it did not try, or GitHub refused it.',
    '',
    (draft ? 'This is a draft labeled `hold`, because the Claude job did not finish, so the work may be half done. Nothing merges it. Look at what Claude did before marking it ready.'
      : 'This is labeled `hold`, so nothing merges it by itself. The Claude job finished. Look at what Claude did, including any title or text it wrote below, before approving.')
      + ' The harness closes and reopens a pull request it opened if no checks start, because GitHub does not start checks for a pull request opened with the workflow token. If no checks appear within 10 minutes, close the pull request and reopen it yourself (Peter\'s phone is alerted if it comes to that).',
    runUrl ? `\nRun: ${runUrl}` : '',
    '',
    '### What Claude ended with',
    '',
    '~~~text',
    text,
    '~~~',
    '',
    'Is this how Lauren Tan would fix it? Not answered by the harness. Read what Claude ended with and the diff first.',
    '',
    '🤖 Opened by the claude-run workflow (scripts/claudeRunOpenPr.js)',
  ].join('\n');
}

/* A pull request opened by a bot token may never get its checks (GitHub does not start workflows for events the job token
 * makes). Wait for the first check to show up; if none does, close and reopen the pull request once, which starts them when
 * the token is the push token. Never throws and never fails the job. A pull request left closed would be worse than one with
 * no checks, so the reopen is tried three times and a failure is a loud warning with the link. */
async function startChecks(d, repo, number, env) {
  const tries = NUM(env.CHECK_WAIT_TRIES, 6);
  const pollMs = NUM(env.CHECK_POLL_SECONDS, 10) * 1000;
  for (let i = 0; i < tries; i++) {
    let rollup = [];
    try { rollup = (JSON.parse(d.gh(['pr', 'view', number, '--repo', repo, '--json', 'statusCheckRollup']) || '{}') || {}).statusCheckRollup || []; } catch (e) { rollup = []; }
    if (rollup.length) { d.log(`Checks started on #${number}`); return; }
    if (i < tries - 1) await d.sleep(pollMs);
  }
  d.log(`No checks started on #${number}, so the harness closes and reopens it once`);
  try { d.gh(['pr', 'close', number, '--repo', repo]); } catch (e) { d.log(`::warning::could not close #${number} to restart its checks; close it and reopen it yourself`); return; }
  for (let i = 0; i < 3; i++) {
    try { d.gh(['pr', 'reopen', number, '--repo', repo]); d.log(`Reopened #${number}`); return; } catch (e) { if (i < 2) await d.sleep(2000); }
  }
  d.log(`::warning::#${number} was closed to restart its checks and could not be reopened. Reopen it: https://github.com/${repo}/pull/${number}`);
}

async function run(env, deps) {
  const d = Object.assign({ gh: realGh, log: (m) => console.log(m), sleep: (ms) => new Promise((r) => setTimeout(r, ms)) }, deps || {});
  const repo = env.REPO || '';
  const branch = env.BRANCH || '';
  if (!branch) return 0;
  if (!BRANCH_OK.test(branch) || !REPO_OK.test(repo) || branch === 'main') { d.log('open pr: the branch or repository name is not one a Claude run makes; nothing was opened'); return 0; }
  const compare = `https://github.com/${repo}/compare/main...${branch}`;

  // Is the branch on origin? A branch that was never pushed has nothing to open a pull request from.
  try {
    d.gh(['api', `repos/${repo}/git/ref/heads/${branch}`, '--silent']);
  } catch (e) {
    d.log(`::warning::Claude did not push ${branch}, so there is nothing to open a pull request from`);
    return 0;
  }

  // Any pull request for the branch, open, closed or merged, means Claude (or Peter) already handled it.
  let existing = [];
  try { existing = JSON.parse(d.gh(['pr', 'list', '--repo', repo, '--head', branch, '--state', 'all', '--json', 'number,url', '--limit', '1']) || '[]'); } catch (e) { existing = []; }
  if (existing[0]) { d.log(`Pull request: ${existing[0].url}`); return 0; }

  const title = `Claude run: ${branch.replace(/^claude\//, '')} (opened by the harness)`.slice(0, 200);
  const draft = env.JOB_RESULT !== 'success';
  const body = buildBody({ finalText: finalMessage.fromOutput(env.FINAL_MESSAGE, env), runUrl: /^https:\/\/\S+$/.test(env.RUN_URL || '') ? env.RUN_URL : '', draft });
  try {
    const out = d.gh(['pr', 'create', '--repo', repo, ...(draft ? ['--draft'] : []), '--base', 'main', '--head', branch, '--label', 'hold', '--title', title, '--body-file', '-'], body);
    d.log(`::warning::Claude pushed ${branch} but did not open a pull request, so the harness opened ${draft ? 'a draft' : 'one'} labeled hold`);
    d.log(`Pull request: ${String(out || '').trim()}`);
    const num = (String(out || '').match(/\/pull\/(\d+)/) || [])[1];
    if (num) await startChecks(d, repo, num, env);
  } catch (e) {
    d.log(`::warning::${branch} was pushed but no pull request was opened, and the harness could not open one. Open one: ${compare}`);
  }
  return 0;
}

if (require.main === module) run(process.env).then((c) => process.exit(c), () => process.exit(0));
module.exports = { run, buildBody, startChecks };
