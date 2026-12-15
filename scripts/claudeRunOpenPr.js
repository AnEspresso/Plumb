#!/usr/bin/env node
/* Opens the pull request for a Claude run that pushed its branch and then ended without one.
 *
 * Why: run 49582105825 pushed its branch, ended its turn waiting for a background check, and nothing
 * opened the pull request. A rule in the brief failed more than twice, so the workflow does it.
 *
 * claude-run.yml runs this in the Claude job, after the Claude and save steps and before the done ping,
 * from the copy on main (Claude edits the checkout, so the checkout's copy is not trusted). Plain Node,
 * no packages, no LLM.
 *
 * Reads from the environment, never the command line:
 *   GH_TOKEN       the job token (pull-requests: write). A pull request opened with it does not start
 *                  other workflows (a GitHub rule), so the body tells Peter to close and reopen it.
 *   REPO, BRANCH   owner/name and the run branch
 *   FINAL_MESSAGE  what Claude ended with, as ONE JSON string from the final-message step. Masked and cut here.
 *   RUN_URL        link to the run
 * Branch not on origin: only a warning (the save step already kept unfinished work on a wip branch).
 * Branch has a pull request: nothing to do. Otherwise: a DRAFT against main, labeled hold so auto-merge
 * skips it. It never merges, never approves and never fails the job: a pull request that cannot be opened
 * is a warning with the compare link, and the done ping then says no_pr.
 */
'use strict';
const { execFileSync } = require('child_process');
const finalMessage = require('./claudeRunFinalMessage.js');

const BRANCH_OK = /^[A-Za-z0-9._/-]{1,200}$/;
const REPO_OK = /^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/;
const NO_FINAL = '(no final message was captured from this run)';

/* gh, run without a shell. `input` goes to stdin (the body, so it is never in an argument list). */
function realGh(args, input) {
  return execFileSync('gh', args, { encoding: 'utf8', input: input === undefined ? undefined : String(input), stdio: [input === undefined ? 'ignore' : 'pipe', 'pipe', 'pipe'], timeout: 60000 });
}

/* The pull request text. The final message is untrusted, so it sits in a fenced block (an @name inside
 * it notifies no one) and a fence inside it cannot close the block. */
function buildBody({ finalText, runUrl }) {
  const text = (finalText || NO_FINAL).replace(/~~~/g, '---').replace(/`/g, "'");
  return [
    'The harness opened this pull request because Claude did not. Claude pushed this branch and ended its turn without opening one.',
    '',
    'This is a draft labeled `hold`, so nothing merges it. The workflow token opened it, and GitHub does not start checks for a pull request opened that way. To start them, close the pull request and reopen it. Look at what Claude did before marking it ready.',
    runUrl ? `\nRun: ${runUrl}` : '',
    '',
    '### What Claude ended with',
    '',
    '~~~text',
    text,
    '~~~',
    '',
    'Is this how Lauren Tan would fix it? Not known: Claude ended before it could answer. Read the diff first.',
    '',
    '🤖 Opened by the claude-run workflow (scripts/claudeRunOpenPr.js)',
  ].join('\n');
}

async function run(env, deps) {
  const d = Object.assign({ gh: realGh, log: (m) => console.log(m) }, deps || {});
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
  const body = buildBody({ finalText: finalMessage.fromOutput(env.FINAL_MESSAGE, env), runUrl: /^https:\/\/\S+$/.test(env.RUN_URL || '') ? env.RUN_URL : '' });
  try {
    const out = d.gh(['pr', 'create', '--repo', repo, '--draft', '--base', 'main', '--head', branch, '--label', 'hold', '--title', title, '--body-file', '-'], body);
    d.log(`::warning::Claude pushed ${branch} but did not open a pull request, so the harness opened a draft labeled hold`);
    d.log(`Pull request: ${String(out || '').trim()}`);
  } catch (e) {
    d.log(`::warning::${branch} was pushed but no pull request was opened, and the harness could not open one. Open one: ${compare}`);
  }
  return 0;
}

if (require.main === module) run(process.env).then((c) => process.exit(c), () => process.exit(0));
module.exports = { run, buildBody };
