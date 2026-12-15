#!/usr/bin/env node
/* Workflow guard (break-it run 3, F1).
 *
 * F1: "Run workflow" on an unreviewed branch ran that branch's code with the live
 * Firebase service account, so server code (Cloud Functions) could be deployed to
 * plumb-467a0 from any branch, and the repair scripts could write live data from
 * any branch. This check fails while any workflow can do that again.
 *
 * Rules, for every file in .github/workflows:
 *   1. A job that holds a secret (secrets.*, other than GITHUB_TOKEN) or deploys
 *      (environment:, actions/deploy-pages) runs only on main: its job-level `if:`
 *      requires github.ref == 'refs/heads/main', joined with && only. The one
 *      exception is a workflow that can only ever start on main (push to main,
 *      schedule), which has no other ref to run on.
 *   2. No secret is written to a file with echo '${{ secrets.X }}'. That pastes the
 *      secret into the shell script itself. Pass it through env: and printf instead.
 *   3. A workflow that holds a secret declares a top-level permissions: block, so
 *      the job token is not left at the repository default.
 *
 * claude-run.yml also carries the done ping (the rules for it are in checkClaudePing below).
 *
 * Pure Node, no packages. It reads the workflow files as text (the shapes this repo
 * uses), and its self-test below proves it catches the F1 shape before it looks at
 * the real files. Run: node scripts/workflowGuard.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');

const MAIN_GATE = /github\.ref\s*==\s*'refs\/heads\/main'/;
// Triggers that can only ever start a run on the default branch (main).
const MAIN_ONLY_TRIGGERS = new Set(['schedule', 'repository_dispatch']);

const indentOf = (l) => l.match(/^ */)[0].length;
const isBlankOrComment = (l) => /^\s*(#|$)/.test(l);
const stripComment = (l) => l.replace(/\s+#.*$/, '');

/* Top-level block under `key:` (column 0), as the lines below it up to the next column-0 key. */
function topBlock(lines, key) {
  const i = lines.findIndex((l) => new RegExp('^' + key + ':').test(l));
  if (i < 0) return null;
  const head = stripComment(lines[i]).slice(key.length + 1).trim();
  const body = [];
  for (let j = i + 1; j < lines.length; j++) {
    if (!isBlankOrComment(lines[j]) && indentOf(lines[j]) === 0) break;
    body.push(lines[j]);
  }
  return { head, body };
}

/* Children of a block: key -> lines below it, for the first indent level inside the block. */
function children(body) {
  const out = [];
  let ind = null;
  let cur = null;
  for (const l of body) {
    if (isBlankOrComment(l)) { if (cur) cur.body.push(l); continue; }
    const n = indentOf(l);
    if (ind === null) ind = n;
    if (n === ind) {
      const m = l.match(/^\s*([A-Za-z0-9_-]+):\s*(.*)$/);
      cur = { key: m ? m[1] : l.trim(), value: m ? stripComment(m[2]).trim() : '', body: [] };
      out.push(cur);
    } else if (n > ind && cur) {
      cur.body.push(l);
    } else if (n < ind) break;
  }
  return out;
}

function triggers(lines) {
  const on = topBlock(lines, 'on') || topBlock(lines, '"on"') || topBlock(lines, "'on'");
  if (!on) return [];
  if (on.head && on.head !== '|') {
    const inline = on.head.replace(/^\[|\]$/g, '');
    return inline.split(',').map((s) => ({ key: s.trim(), value: '', body: [] })).filter((t) => t.key);
  }
  return children(on.body);
}

/* Can this workflow start a run on some ref other than main? */
function runsOffMain(trigs) {
  return trigs.some((t) => {
    if (MAIN_ONLY_TRIGGERS.has(t.key)) return false;
    if (t.key === 'push') {
      const text = t.body.map(stripComment).join('\n');
      if (/branches-ignore|tags/.test(text)) return true;
      const m = text.match(/branches:\s*\[([^\]]*)\]/);
      if (!m) return true; // no branch filter: every branch
      const branches = m[1].split(',').map((s) => s.trim().replace(/^['"]|['"]$/g, ''));
      return !(branches.length === 1 && branches[0] === 'main');
    }
    return true; // workflow_dispatch, pull_request, workflow_call, ...: the caller picks the ref
  });
}

const holdsSecret = (text) => /secrets\.(?!GITHUB_TOKEN\b)[A-Za-z_]/.test(text) || /secrets:\s*inherit/.test(text);
const deploys = (text) => /^\s*environment:/m.test(text) || /uses:\s*actions\/deploy-pages/.test(text);

function checkWorkflow(name, src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const problems = [];
  const code = lines.filter((l) => !isBlankOrComment(l)).map(stripComment);
  const trigs = triggers(lines);
  const offMain = runsOffMain(trigs);
  const wfEnv = topBlock(lines, 'env');
  const wfSecret = !!(wfEnv && holdsSecret(wfEnv.body.map(stripComment).join('\n')));
  const jobsBlock = topBlock(lines, 'jobs');
  const jobs = jobsBlock ? children(jobsBlock.body) : [];
  let anySecret = wfSecret;

  for (const job of jobs) {
    const text = job.body.filter((l) => !isBlankOrComment(l)).map(stripComment).join('\n');
    const secret = wfSecret || holdsSecret(text);
    if (secret) anySecret = true;
    if (!(secret || deploys(text)) || !offMain) continue;
    const ifLine = children(job.body).find((c) => c.key === 'if');
    const cond = ifLine ? ifLine.value : '';
    if (!cond) {
      problems.push(`job "${job.key}" holds a secret or deploys but has no if: gate, so "Run workflow" on any branch runs it`);
    } else if (!MAIN_GATE.test(cond)) {
      problems.push(`job "${job.key}" if: does not require github.ref == 'refs/heads/main' (${cond})`);
    } else if (/\|\|/.test(cond)) {
      problems.push(`job "${job.key}" if: joins the main gate with || so it can be bypassed (${cond})`);
    }
  }

  code.forEach((l) => {
    if (/\b(echo|printf)\b[^\n]*\$\{\{\s*secrets\./.test(l)) {
      problems.push(`writes a secret with echo/printf of \${{ secrets.* }} (use env: and printf '%s' "$VAR"): ${l.trim()}`);
    }
  });

  if (anySecret && !topBlock(lines, 'permissions')) {
    problems.push('holds a secret but has no top-level permissions: block (add permissions: contents: read)');
  }
  return problems;
}

/* claude-issue.yml: the label-to-start workflow. Gates are enforced by the workflow, not by habit:
 *   - starts only when an issue is labeled; every job needs the repo owner as actor AND the `claude`
 *     label, joined with && only (a || could bypass the owner gate);
 *   - one job (gate) runs scripts/claudeIssueGate.js from main (template, 5 hour and per-day limits) and
 *     holds no secret; the run job needs it (needs.gate.outputs.go == 'true') and calls claude-run.yml;
 *   - issue text reaches a step only through env:, never inside a run: line (shell injection);
 *   - actions are pinned, nothing pushes to main or merges, runs queue (never cancel);
 *   - the top-level token is no wider than claude-run.yml's, and the gate job gets only read plus issues write. */
function checkClaudeIssue(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const code = lines.filter((l) => !isBlankOrComment(l)).map(stripComment);
  const text = code.join('\n');
  const problems = [];
  const uses = [...text.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)].map((m) => m[1]);
  uses.filter((u) => !u.startsWith('./') && !/@[0-9a-f]{40}$/.test(u)).forEach((u) => problems.push(`action is not pinned to a full commit SHA: ${u}`));
  const trigs = triggers(lines);
  if (trigs.map((x) => x.key).join(',') !== 'issues') problems.push(`must start only on issues (found: ${trigs.map((x) => x.key).join(', ') || 'none'})`);
  const tbody = trigs.length === 1 ? trigs[0].body.join('\n') : '';
  if (!/types:\s*\[\s*labeled\s*\]/.test(tbody)) problems.push('must start only when an issue is labeled (types: [labeled])');
  const jobsBlock = topBlock(lines, 'jobs');
  const jobs = jobsBlock ? children(jobsBlock.body) : [];
  if (jobs.length !== 2 || jobs.map((j) => j.key).join(',') !== 'gate,run') problems.push(`must have exactly the jobs gate and run (found: ${jobs.map((j) => j.key).join(', ') || 'none'})`);
  jobs.forEach((job) => {
    const cond = (children(job.body).find((c) => c.key === 'if') || { value: '' }).value;
    if (!/github\.actor\s*==\s*'AnEspresso'/.test(cond)) problems.push(`job "${job.key}" if: does not require github.actor == 'AnEspresso' (the repo owner)`);
    if (!/github\.event\.label\.name\s*==\s*'claude'/.test(cond)) problems.push(`job "${job.key}" if: does not require the claude label`);
    if (/\|\|/.test(cond)) problems.push(`job "${job.key}" if: joins its gates with || so they can be bypassed (${cond})`);
  });
  const gate = jobs.find((j) => j.key === 'gate');
  const run = jobs.find((j) => j.key === 'run');
  if (gate) {
    const gt = gate.body.filter((l) => !isBlankOrComment(l)).map(stripComment).join('\n');
    if (!/^\s*run:\s*node scripts\/claudeIssueGate\.js\s*$/m.test(gt)) problems.push('the gate job must run exactly: node scripts/claudeIssueGate.js');
    if (/\bsecrets\./.test(gt)) problems.push('the gate job must not hold a secret');
    if (/ref:\s*\S/.test(gt)) problems.push('the gate job checks out a named ref; it must use the default ref (main), never the issue or a branch');
    const perm = children(gate.body).find((c) => c.key === 'permissions');
    const plist = perm ? children(perm.body).map((c) => `${c.key}: ${c.value}`).sort().join(', ') : '(none)';
    if (plist !== 'actions: read, contents: read, issues: write') problems.push(`the gate job permissions must be exactly actions read, contents read, issues write (found: ${plist})`);
    if (!/^\s*outputs:/m.test(gt)) problems.push('the gate job must pass its answer on through outputs:');
  }
  if (run) {
    const rt = run.body.filter((l) => !isBlankOrComment(l)).map(stripComment).join('\n');
    if (!/^\s*uses:\s*\.\/\.github\/workflows\/claude-run\.yml\s*$/m.test(rt)) problems.push('the run job does not call ./.github/workflows/claude-run.yml');
    if (!/^\s*needs:\s*gate\s*$/m.test(rt)) problems.push('the run job must wait for the gate (needs: gate)');
    const cond = (children(run.body).find((c) => c.key === 'if') || { value: '' }).value;
    if (!/needs\.gate\.outputs\.go\s*==\s*'true'/.test(cond)) problems.push("the run job if: must require needs.gate.outputs.go == 'true'");
    if (!/github\.ref\s*==\s*'refs\/heads\/main'/.test(cond)) problems.push("the run job if: must require github.ref == 'refs/heads/main'");
    if (!/^\s*secrets:\s*inherit\s*$/m.test(rt)) problems.push('the run job must pass secrets (secrets: inherit)');
    ['prompt', 'model', 'effort'].forEach((k) => { if (!new RegExp('^\\s+' + k + ':\\s*\\$\\{\\{\\s*needs\\.gate\\.outputs\\.' + k + '\\s*\\}\\}\\s*$', 'm').test(rt)) problems.push(`the run job must take ${k} from the gate (needs.gate.outputs.${k})`); });
  }
  // Issue text may only travel through env:. Inside a run: block it would be shell.
  let inRun = false; let runIndent = 0;
  code.forEach((l) => {
    const m = l.match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (m) { inRun = true; runIndent = m[1].length; if (/\$\{\{\s*github\.event\.(issue|comment)/.test(m[2])) problems.push(`issue text inside a run: line: ${l.trim()}`); return; }
    if (inRun && (l.match(/^ */)[0].length <= runIndent)) inRun = false;
    if (inRun && /\$\{\{\s*github\.event\.(issue|comment)/.test(l)) problems.push(`issue text inside a run: block (pass it through env:): ${l.trim()}`);
  });
  if (/cancel-in-progress:\s*true/.test(text)) problems.push('cancels a Claude run in progress (queue it instead)');
  if (!/^concurrency:/m.test(text)) problems.push('has no concurrency group, so two label runs could overlap');
  const perms = topBlock(lines, 'permissions');
  const granted = perms ? children(perms.body).map((c) => `${c.key}: ${c.value}`).sort().join(', ') : '(none)';
  if (granted !== 'checks: read, contents: write, id-token: write, pull-requests: write, statuses: read') problems.push(`top-level permissions must be exactly what claude-run.yml needs (contents, pull-requests, id-token write; checks, statuses read) (found: ${granted})`);
  code.forEach((l) => {
    if (/\bgit\s+push\b.*\b(main|refs\/heads\/main)\b/.test(l)) problems.push(`pushes to main: ${l.trim()}`);
    if (/\bgh pr (merge|review)\b|gh workflow run|firebase deploy/.test(l)) problems.push(`merges, approves, deploys or starts a workflow: ${l.trim()}`);
  });
  return [...new Set(problems)];
}

/* Extra rules for claude-run.yml, the workflow that lets Claude push a branch and open a pull request.
 *   a. Every `uses:` is pinned to a full 40-character commit SHA (a tag can be moved).
 *   b. It starts only by hand (workflow_dispatch) or when claude-issue.yml calls it (workflow_call).
 *   c. Its token may write contents, pull requests and id-token, and nothing more.
 *   d. Claude may push only the run branch: no wildcard git/git push allow rule, and the deny list
 *      names main pushes, force pushes, merges, other workflows and deploys.
 *   e. No step pushes to main or deploys by itself. */
const CLAUDE_RUN_DENY = [
  'git push origin main', 'git push origin HEAD:main', 'git push origin HEAD:refs/heads/main',
  'git push --force', 'git push -f', 'git merge', 'gh pr merge', 'gh workflow', 'gh run',
  'firebase', 'gcloud',
];
/* The done ping in claude-run.yml (PR: one done-ping). One run sends one ping, from its own job.
 *   - exactly one job holds the ping secret, it needs the Claude job, runs with if: always() (so a
 *     failed or timed-out run still pings) and has its own permissions: block that writes only
 *     pull-requests (the marker comment). That job never runs Claude and never checks out anything
 *     but the default ref, so the secret and Claude's checkout are never on the same runner.
 *   - the secret is read only through an env: line, is never echoed and shell tracing is never on.
 *   - the Claude job has a job timeout of at most 90 minutes, a shorter step timeout on the Claude
 *     step, and --max-turns, so a run stops well inside GitHub's 6 hour cap.
 *   - the step that saves unfinished work runs with if: always(), disables git hooks (Claude edits
 *     this checkout) and pushes only to refs/heads/claude/wip-*. */
const PING_SECRET = 'SITEPLUMB_WORK_READY_SECRET';
const stepBlocks = (code) => code.join('\n').split(/^\s*-\s+(?=name:|uses:|id:|run:|if:)/m).slice(1);
function checkClaudePing(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const code = lines.filter((l) => !isBlankOrComment(l)).map(stripComment);
  const text = code.join('\n');
  const problems = [];
  const jobsBlock = topBlock(lines, 'jobs');
  const jobs = jobsBlock ? children(jobsBlock.body) : [];
  const codeOf = (job) => job.body.filter((l) => !isBlankOrComment(l)).map(stripComment);
  const pingJobs = jobs.filter((j) => codeOf(j).join('\n').includes(PING_SECRET));
  if (pingJobs.length !== 1) problems.push(`exactly one job must hold the ping secret, so a run sends one ping (found ${pingJobs.length})`);
  pingJobs.forEach((job) => {
    const kids = children(job.body);
    const jc = codeOf(job);
    const jt = jc.join('\n');
    const cond = (kids.find((c) => c.key === 'if') || { value: '' }).value;
    if (!/^always\(\)/.test(cond)) problems.push('the ping job must run with if: always(), so a failed run still pings');
    if (!kids.some((c) => c.key === 'needs')) problems.push('the ping job must wait for the Claude job (needs:)');
    const perm = kids.find((c) => c.key === 'permissions');
    if (!perm) problems.push('the ping job needs its own permissions: block');
    else {
      const list = children(perm.body);
      const writes = list.filter((c) => c.value === 'write').map((c) => c.key).sort().join(', ');
      const others = list.filter((c) => c.value !== 'write' && c.value !== 'read');
      if (writes !== 'pull-requests' || others.length) problems.push(`the ping job may write only pull-requests (found: ${list.map((c) => `${c.key}: ${c.value}`).join(', ')})`);
    }
    if (/anthropics\/claude-code-action/.test(jt)) problems.push('the ping job runs Claude, so the secret and Claude share a runner');
    if (/ref:\s*\S/.test(jt)) problems.push('the ping job checks out a named ref; it must use the default ref (main)');
    const holders = stepBlocks(jc).filter((b) => b.includes(PING_SECRET));
    if (holders.length !== 1) problems.push(`exactly one step must hold the ping secret (found ${holders.length})`);
    holders.forEach((b) => {
      if (!/^\s*run:\s*node scripts\/workReadyPing\.js\s*$/m.test(b)) problems.push('the ping step must run exactly: node scripts/workReadyPing.js');
    });
  });
  code.forEach((l) => {
    if (new RegExp(PING_SECRET).test(l) && /\bsecrets\./.test(l) && !new RegExp('^\\s+' + PING_SECRET + ':\\s*\\$\\{\\{\\s*secrets\\.' + PING_SECRET + '\\s*\\}\\}\\s*$').test(l)) problems.push(`the ping secret must be read only through an env: line: ${l.trim()}`);
    if (/\b(echo|printf|cat)\b/.test(l) && new RegExp(PING_SECRET).test(l)) problems.push(`prints the ping secret: ${l.trim()}`);
    if (/\bcurl\b/.test(l) && /Bearer/.test(l)) problems.push(`the ping secret is in a curl argument: ${l.trim()}`);
    if (/\bset\s+-[a-z]*x|xtrace/.test(l)) problems.push(`turns on shell tracing, which would print secrets: ${l.trim()}`);
    if (/^\s*git\b.*\bpush\b/.test(l) && !/refs\/heads\/claude\/wip-/.test(l)) problems.push(`a step pushes somewhere other than claude/wip-*: ${l.trim()}`);
  });
  // Claude's final message is untrusted text. It may reach a job output and an env: line, and nothing else.
  code.forEach((l) => {
    if (/final_message/.test(l) && /\$\{\{/.test(l) && !/^\s+(final_message|FINAL_MESSAGE):\s*\$\{\{\s*(steps\.final|needs\.claude)\.outputs\.final_message\s*\}\}\s*$/.test(l)) problems.push(`the final message is used outside an outputs: or env: line: ${l.trim()}`);
  });
  if (/cancel-in-progress:\s*true/.test(text)) problems.push('cancels a Claude run in progress (queue it instead)');
  if (/api2\.cursor\.sh|automations\/webhook/.test(text)) problems.push('has the webhook address in the file; this repo is public, so read it from vars.SITEPLUMB_WORK_READY_URL');
  if (!/^\s+PING_URL:\s*\$\{\{\s*vars\.SITEPLUMB_WORK_READY_URL\s*\}\}\s*$/m.test(text)) problems.push('the ping step must read its address from vars.SITEPLUMB_WORK_READY_URL');

  const claudeJob = jobs.find((j) => /anthropics\/claude-code-action/.test(codeOf(j).join('\n')));
  if (!claudeJob) problems.push('has no Claude job');
  else {
    const kids = children(claudeJob.body);
    const tm = (kids.find((c) => c.key === 'timeout-minutes') || { value: '' }).value;
    if (!/^\d+$/.test(tm) || Number(tm) > 90) problems.push(`the Claude job needs timeout-minutes of 90 or less (found: ${tm || 'none'})`);
    const claudeStep = stepBlocks(codeOf(claudeJob)).find((b) => /anthropics\/claude-code-action/.test(b)) || '';
    const stm = (claudeStep.match(/^\s*timeout-minutes:\s*(\d+)\s*$/m) || [])[1];
    if (!stm || (/^\d+$/.test(tm) && Number(stm) > Number(tm) - 10)) problems.push(`the Claude step needs its own timeout-minutes, at least 10 minutes shorter than the job, so there is time to save the work (found: ${stm || 'none'})`);
    const turns = (claudeStep.match(/--max-turns\s+(\d+)/) || [])[1];
    if (!turns || Number(turns) > 300) problems.push(`the Claude step needs --max-turns of 300 or less (found: ${turns || 'none'})`);
    const outs = children((kids.find((c) => c.key === 'outputs') || { body: [] }).body).map((c) => c.key).sort().join(',');
    if (outs !== 'branch,final_message,timed_out,wip_branch') problems.push(`the Claude job must pass branch, timed_out, wip_branch and final_message to the ping job (found: ${outs || 'none'})`);
    const fin = stepBlocks(codeOf(claudeJob)).find((b) => /id:\s*final\b/.test(b)) || '';
    if (!fin) problems.push('has no final-message step (id: final), so a run that ends without a pull request cannot be explained');
    else {
      if (!/^\s*if:\s*always\(\)/m.test(fin)) problems.push('the final-message step must run with if: always(), so a failed run still says why');
      if (!/^\s*continue-on-error:\s*true\s*$/m.test(fin)) problems.push('the final-message step must have continue-on-error: true, so reading it can not turn a good run red');
      if (!/git show "\$MAIN_SHA:scripts\/claudeRunFinalMessage\.js"/.test(fin)) problems.push('the final-message step must run the copy of the script that is on main, not the checkout copy Claude can edit');
    }
    const save = stepBlocks(codeOf(claudeJob)).find((b) => /id:\s*save\b/.test(b)) || '';
    if (!save) problems.push('has no save step (id: save) to keep unfinished work');
    else {
      if (!/^\s*if:\s*always\(\)/m.test(save)) problems.push('the save step must run with if: always(), so a timeout still saves the work');
      if (!/core\.hooksPath/.test(save)) problems.push('the save step must turn git hooks off (core.hooksPath), because Claude edits this checkout');
      if (!/refs\/heads\/claude\/wip-/.test(save)) problems.push('the save step must push to refs/heads/claude/wip-*');
    }
    const openpr = stepBlocks(codeOf(claudeJob)).find((b) => /id:\s*openpr\b/.test(b)) || '';
    if (!openpr) problems.push('has no open-the-pull-request step (id: openpr), so a run that pushed and did not open a pull request ends with none');
    else {
      if (!/^\s*if:\s*always\(\)/m.test(openpr)) problems.push('the open-pull-request step must run with if: always()');
      if (!/git show "\$MAIN_SHA:scripts\/claudeRunOpenPr\.js"/.test(openpr)) problems.push('the open-pull-request step must run the copy of the script that is on main, not the checkout copy Claude can edit');
      if (!/^\s*GH_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}\s*$/m.test(openpr)) problems.push('the open-pull-request step must use the job token (github.token), which has pull-requests write');
      if (/\bgh\s+pr\s+(merge|review|ready)\b|--approve|--admin/.test(openpr)) problems.push('the open-pull-request step must only open a draft: it never merges, approves or marks ready');
      const saveAt = codeOf(claudeJob).findIndex((l) => /id:\s*save\b/.test(l));
      const openAt = codeOf(claudeJob).findIndex((l) => /id:\s*openpr\b/.test(l));
      if (saveAt > openAt) problems.push('the open-pull-request step must come after the save step, inside the Claude job, so the pull request exists before the done ping');
    }
  }
  return problems;
}

/* Tools that let Claude end its turn waiting on background work (run 49582105825 pushed, then waited for a
 * monitor, and no pull request was ever opened). They stay denied; claude-run.yml also turns background
 * tasks off for the Claude step. Names as in the Claude Code version the pinned action installs. */
const CLAUDE_RUN_DENY_TOOLS = ['BashOutput', 'KillShell', 'KillBash', 'Monitor', 'TaskOutput', 'TaskStop'];

function checkClaudeRun(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const code = lines.filter((l) => !isBlankOrComment(l)).map(stripComment);
  const text = code.join('\n');
  const problems = [];
  const uses = [...text.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)].map((m) => m[1]);
  if (!uses.some((u) => /^anthropics\/claude-code-action@/.test(u))) problems.push('does not use anthropics/claude-code-action');
  uses.filter((u) => !/@[0-9a-f]{40}$/.test(u)).forEach((u) => problems.push(`action is not pinned to a full commit SHA: ${u}`));
  const trigs = triggers(lines).map((x) => x.key);
  if (trigs.slice().sort().join(',') !== 'workflow_call,workflow_dispatch') problems.push(`must start only on workflow_dispatch or workflow_call (found: ${trigs.join(', ') || 'none'})`);
  const perms = topBlock(lines, 'permissions');
  const granted = perms ? children(perms.body).map((c) => `${c.key}: ${c.value}`).sort().join(', ') : '(none)';
  if (granted !== 'contents: write, id-token: write, pull-requests: write') problems.push(`permissions must be exactly contents, pull-requests and id-token write (found: ${granted})`);
  const allow = (text.match(/--allowedTools\s+"([^"]*)"/) || [, ''])[1];
  const deny = (text.match(/--disallowedTools\s+"([^"]*)"/) || [, ''])[1];
  if (!allow) problems.push('has no --allowedTools list');
  allow.split(',').map((s) => s.trim()).forEach((rule) => {
    if (/^Bash\((\*|git:\*|gh:\*)\)?$/.test(rule) || /^Bash\(git push[^)]*:\*\)$/.test(rule) || /^Bash\(gh (api|workflow|run|pr merge)\b/.test(rule)) problems.push(`allow rule is too wide: ${rule}`);
  });
  CLAUDE_RUN_DENY.forEach((d) => { if (!deny.includes(`Bash(${d}`)) problems.push(`--disallowedTools is missing: ${d}`); });
  const denied = deny.split(',').map((x) => x.trim());
  CLAUDE_RUN_DENY_TOOLS.forEach((d) => { if (!denied.includes(d)) problems.push(`--disallowedTools is missing the background-wait tool: ${d}`); });
  if (!/^\s+CLAUDE_CODE_DISABLE_BACKGROUND_TASKS:\s*'?1'?\s*$/m.test(text)) problems.push('the Claude step must set CLAUDE_CODE_DISABLE_BACKGROUND_TASKS to 1, so no turn can end waiting on a background task');
  if (!/Run every check in the foreground/i.test(text.replace(/\s+/g, ' ')) || !/turn ends only after the push and the pull request/i.test(text.replace(/\s+/g, ' '))) problems.push('the prompt must say every check runs in the foreground and the turn ends only after the push and the pull request');
  if (/--permission-mode\s+(bypassPermissions|dontAsk)|--dangerously-skip-permissions/.test(text)) problems.push('turns permission checks off');
  code.forEach((l) => {
    if (/^\s*--disallowedTools/.test(l)) return; // the deny list names these on purpose
    if (/\bgit\s+push\b.*\b(main|refs\/heads\/main)\b/.test(l)) problems.push(`pushes to main: ${l.trim()}`);
    if (/\b(firebase deploy|gcloud\s+\S*\s*deploy|gh workflow run)\b/.test(l)) problems.push(`deploys or starts a workflow: ${l.trim()}`);
  });
  checkClaudePing(src).forEach((p) => problems.push(p));
  return [...new Set(problems)];
}

/* claude-automerge.yml: safe Claude pull requests merge themselves, and nothing else does.
 *   - starts only when a check workflow finishes (workflow_run, completed), so it always runs the
 *     workflow and scripts from main; it never checks out the pull request;
 *   - its job needs a same-repository claude/ branch and the main gate (it holds the ping secret);
 *   - the merge is made by scripts/autoMerge.js (safe + green + head commit pinned); the workflow itself
 *     never calls gh pr merge or approves, and never uses admin rights;
 *   - the Secret scan and Workflow guard checks are among the REQUIRED checks and the workflow list;
 *   - the ping secret is read only through env:, goes to curl on stdin (-H @-), is never echoed. */
function checkAutomerge(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const code = lines.filter((l) => !isBlankOrComment(l)).map(stripComment);
  const text = code.join('\n');
  const problems = [];
  const uses = [...text.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)].map((m) => m[1]);
  uses.filter((u) => !/@[0-9a-f]{40}$/.test(u)).forEach((u) => problems.push(`action is not pinned to a full commit SHA: ${u}`));
  const trigs = triggers(lines);
  if (trigs.map((x) => x.key).join(',') !== 'workflow_run') problems.push(`must start only on workflow_run, so the rules come from main (found: ${trigs.map((x) => x.key).join(', ') || 'none'})`);
  const tb = trigs.length === 1 ? trigs[0].body.join('\n') : '';
  if (!/types:\s*\[\s*completed\s*\]/.test(tb)) problems.push('must start only when a workflow is completed (types: [completed])');
  if (!/"Secret scan"/.test(tb) || !/"Workflow guard"/.test(tb)) problems.push('the workflow list must include "Secret scan" and "Workflow guard"');
  const jobsBlock = topBlock(lines, 'jobs');
  const jobs = jobsBlock ? children(jobsBlock.body) : [];
  if (jobs.length !== 1) problems.push(`must have exactly one job (found ${jobs.length})`);
  jobs.forEach((job) => {
    const cond = (children(job.body).find((c) => c.key === 'if') || { value: '' }).value;
    if (!/startsWith\(github\.event\.workflow_run\.head_branch,\s*'claude\/'\)/.test(cond)) problems.push(`job "${job.key}" if: does not require a claude/ branch`);
    if (!/github\.event\.workflow_run\.head_repository\.full_name\s*==\s*github\.repository/.test(cond)) problems.push(`job "${job.key}" if: does not require a branch in this repository (a fork must never merge)`);
    if (!/github\.ref\s*==\s*'refs\/heads\/main'/.test(cond)) problems.push(`job "${job.key}" if: does not require github.ref == 'refs/heads/main'`);
    if (/\|\|/.test(cond)) problems.push(`job "${job.key}" if: joins its gates with || so they can be bypassed (${cond})`);
  });
  if (/ref:\s*\S/.test(text) || /github\.event\.workflow_run\.head_(sha|branch)\s*\}\}\s*$/m.test(text.split('\n').filter((l) => /^\s*ref:/.test(l)).join('\n'))) problems.push('checks out a named ref; it must run main\'s scripts, never the pull request\'s');
  if (!/^\s*run:\s*node scripts\/autoMerge\.js\s*$/m.test(text)) problems.push('the merge step must run exactly: node scripts/autoMerge.js');
  if (!/REQUIRED:\s*gitleaks,guard\b/.test(text)) problems.push('REQUIRED must name at least gitleaks and guard');
  code.forEach((l) => {
    if (/\bgh pr (merge|review|approve)\b|--approve|--admin|--auto\b/.test(l)) problems.push(`the workflow must not merge or approve by itself (autoMerge.js does, pinned to the head commit): ${l.trim()}`);
    if (/\bgit\s+push\b|firebase deploy|gh workflow run|gh run (rerun|cancel)/.test(l)) problems.push(`pushes, deploys or starts a workflow: ${l.trim()}`);
    if (/\bset\s+-[a-z]*x|xtrace/.test(l)) problems.push(`turns on shell tracing, which would print secrets: ${l.trim()}`);
    if (/\b(echo|cat)\b/.test(l) && /SITEPLUMB_WORK_READY_SECRET/.test(l)) problems.push(`prints the ping secret: ${l.trim()}`);
    if (/\bcurl\b/.test(l) && (/Bearer/.test(l) || /SITEPLUMB_WORK_READY_SECRET/.test(l))) problems.push(`the ping secret is in a curl argument (pass the header with -H @-): ${l.trim()}`);
    if (/SITEPLUMB_WORK_READY_SECRET/.test(l) && /\bsecrets\./.test(l) && !/^\s+SITEPLUMB_WORK_READY_SECRET:\s*\$\{\{\s*secrets\.SITEPLUMB_WORK_READY_SECRET\s*\}\}\s*$/.test(l)) problems.push(`the ping secret must be read only through an env: line: ${l.trim()}`);
  });
  const holders = amStepBlocks(code).filter((b) => b.includes("SITEPLUMB_WORK_READY_SECRET"));
  if (holders.length !== 1) problems.push(`exactly one step must hold the ping secret (found ${holders.length})`);
  holders.forEach((b) => {
    if (!/-H\s+@-/.test(b)) problems.push('the ping step must pass the Authorization header to curl on stdin (-H @-)');
    if (!/^\s*if:\s*steps\.merge\.outputs\.merged == 'true'/m.test(b)) problems.push("the ping step must run only after a merge (if: steps.merge.outputs.merged == 'true')");
    if (/node\s+scripts\//.test(b)) problems.push('the step that holds the ping secret runs a script from the checkout');
  });
  const perms = topBlock(lines, 'permissions');
  const granted = perms ? children(perms.body).map((c) => `${c.key}: ${c.value}`).sort().join(', ') : '(none)';
  if (granted !== 'checks: read, contents: write, pull-requests: write, statuses: read') problems.push(`permissions must be exactly contents and pull-requests write, checks and statuses read (found: ${granted})`);
  if (/cancel-in-progress:\s*true/.test(text)) problems.push('cancels a run in progress');
  return [...new Set(problems)];
}
const amStepBlocks = (code) => code.join('\n').split(/^\s*-\s+(?=name:|uses:|id:|run:|if:)/m).slice(1);

/* ---------------- self-test: the guard must catch the F1 shape ---------------- */
let fails = 0;
const t = (label, ok) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) fails++; };

const F1_OLD = `name: Deploy Cloud Functions
on:
  push:
    branches: [main]
    paths: ['functions/**']
  workflow_dispatch:
    inputs:
      force:
        type: boolean

jobs:
  deploy:
    runs-on: ubuntu-latest
    steps:
      - name: Auth with the Firebase service account
        run: echo '\${{ secrets.FIREBASE_SERVICE_ACCOUNT_PLUMB }}' > "$RUNNER_TEMP/sa.json"
`;
const F1_FIXED = `name: Deploy Cloud Functions
on:
  push:
    branches: [main]
  workflow_dispatch:

permissions:
  contents: read

jobs:
  deploy:
    if: github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    steps:
      - name: Auth with the Firebase service account
        env:
          SA_JSON: \${{ secrets.FIREBASE_SERVICE_ACCOUNT_PLUMB }}
        run: printf '%s' "$SA_JSON" > "$RUNNER_TEMP/sa.json"
`;
const old = checkWorkflow('fixture', F1_OLD);
t('self-test: the F1 shape (dispatch, no gate) is caught', old.some((p) => /no if: gate/.test(p)));
t('self-test: echo of a secret is caught', old.some((p) => /echo\/printf/.test(p)));
t('self-test: missing permissions is caught', old.some((p) => /permissions/.test(p)));
t('self-test: the fixed shape passes', checkWorkflow('fixture', F1_FIXED).length === 0);
t('self-test: a gate joined with || is caught',
  checkWorkflow('fixture', F1_FIXED.replace("if: github.ref == 'refs/heads/main'", "if: github.ref == 'refs/heads/main' || inputs.force")).some((p) => /\|\|/.test(p)));
t('self-test: a gate on the event alone is caught',
  checkWorkflow('fixture', F1_FIXED.replace("if: github.ref == 'refs/heads/main'", "if: github.event_name == 'workflow_dispatch'")).some((p) => /does not require/.test(p)));
t('self-test: event && main gate passes',
  checkWorkflow('fixture', F1_FIXED.replace("if: github.ref == 'refs/heads/main'", "if: github.event_name == 'workflow_dispatch' && github.ref == 'refs/heads/main'")).length === 0);
t('self-test: a secret on pull_request is caught',
  checkWorkflow('fixture', F1_FIXED.replace('  workflow_dispatch:\n', '  pull_request:\n').replace("    if: github.ref == 'refs/heads/main'\n", '')).some((p) => /no if: gate/.test(p)));
t('self-test: push to every branch is caught',
  checkWorkflow('fixture', F1_FIXED.replace('    branches: [main]\n  workflow_dispatch:\n', "    branches-ignore: ['wip/**']\n").replace("    if: github.ref == 'refs/heads/main'\n", '')).some((p) => /no if: gate/.test(p)));
t('self-test: push to main only needs no gate',
  checkWorkflow('fixture', F1_FIXED.replace('  workflow_dispatch:\n', '').replace("    if: github.ref == 'refs/heads/main'\n", '')).length === 0);
t('self-test: schedule only needs no gate',
  checkWorkflow('fixture', F1_FIXED.replace("  push:\n    branches: [main]\n  workflow_dispatch:\n", "  schedule:\n    - cron: '0 6 * * *'\n").replace("    if: github.ref == 'refs/heads/main'\n", '')).length === 0);
t('self-test: a deploy-pages job without a gate is caught',
  checkWorkflow('fixture', 'on:\n  workflow_dispatch:\npermissions:\n  pages: write\njobs:\n  deploy:\n    runs-on: ubuntu-latest\n    environment:\n      name: github-pages\n    steps:\n      - uses: actions/deploy-pages@v4\n').some((p) => /no if: gate/.test(p)));
t('self-test: a job with no secret needs no gate',
  checkWorkflow('fixture', 'on:\n  workflow_dispatch:\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - run: echo "${{ github.ref }}"\n').length === 0);

/* claude-issue.yml: the owner, the label, the gate, one run at a time. */
const ciPath = path.join(__dirname, '..', '.github', 'workflows', 'claude-issue.yml');
const ciSrc = fs.existsSync(ciPath) ? fs.readFileSync(ciPath, 'utf8') : '';
const ciBreak = (from, to) => checkClaudeIssue(ciSrc.replace(from, to));
t('claude-issue.yml exists', ciSrc.length > 0);
t('claude-issue.yml: owner only, claude label, gated, pinned, queued, no push to main', checkClaudeIssue(ciSrc).length === 0);
checkClaudeIssue(ciSrc).forEach((p) => console.log('       - ' + p));
t('claude-issue.yml: its run job holds secrets, so it needs the main gate too', checkWorkflow('claude-issue.yml', ciSrc).length === 0);
t('self-test: claude-issue without the owner gate is caught',
  ciBreak(/ && github\.actor == 'AnEspresso'/g, '').some((p) => /AnEspresso/.test(p)));
t('self-test: claude-issue gated on someone else is caught',
  ciBreak(/github\.actor == 'AnEspresso'/g, "github.actor == 'someone-else'").some((p) => /AnEspresso/.test(p)));
t('self-test: claude-issue without the label gate is caught',
  ciBreak(/github\.event\.label\.name == 'claude'/g, "github.event.label.name != ''").some((p) => /claude label/.test(p)));
t('self-test: claude-issue with the owner gate joined by || is caught',
  ciBreak(/ && github\.actor == 'AnEspresso'/g, " || github.actor == 'AnEspresso'").some((p) => /\|\|/.test(p)));
t('self-test: claude-issue starting on every issue event is caught',
  ciBreak('types: [labeled]', 'types: [opened, labeled]').some((p) => /labeled/.test(p)));
t('self-test: claude-issue also starting by hand is caught',
  ciBreak('on:\n  issues:', 'on:\n  workflow_dispatch:\n  issues:').some((p) => /only on issues/.test(p)));
t('self-test: claude-issue with an unpinned action is caught',
  ciBreak(/actions\/checkout@[0-9a-f]{40}/, 'actions/checkout@v5').some((p) => /not pinned/.test(p)));
t('self-test: claude-issue running without the gate is caught',
  ciBreak(/\n\s+needs: gate/, '').some((p) => /needs: gate/.test(p)));
t('self-test: claude-issue ignoring the gate answer is caught',
  ciBreak("needs.gate.outputs.go == 'true' && ", '').some((p) => /outputs\.go/.test(p)));
t('self-test: claude-issue taking the model from somewhere else is caught',
  ciBreak('${{ needs.gate.outputs.model }}', 'opus').some((p) => /model from the gate/.test(p)));
t('self-test: claude-issue with a different gate command is caught',
  ciBreak('run: node scripts/claudeIssueGate.js', 'run: echo go').some((p) => /exactly: node/.test(p)));
t('self-test: claude-issue putting issue text in a run: block is caught',
  ciBreak('run: node scripts/claudeIssueGate.js', 'run: |\n          echo "${{ github.event.issue.body }}"\n          node scripts/claudeIssueGate.js').some((p) => /issue text/.test(p)));
t('self-test: claude-issue checking out the issue ref is caught',
  ciBreak('persist-credentials: false', 'persist-credentials: false\n          ref: ${{ github.event.issue.number }}').some((p) => /named ref/.test(p)));
t('self-test: claude-issue giving the gate job a secret is caught',
  ciBreak('GH_TOKEN: ${{ github.token }}', 'GH_TOKEN: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}').some((p) => /must not hold a secret/.test(p)));
t('self-test: claude-issue widening the gate job permissions is caught',
  ciBreak('      issues: write', '      issues: write\n      contents: write').some((p) => /gate job permissions/.test(p)));
t('self-test: claude-issue pushing to main is caught',
  ciBreak('run: node scripts/claudeIssueGate.js', 'run: git push origin HEAD:main').some((p) => /pushes to main/.test(p)));
t('self-test: claude-issue cancelling a run in progress is caught',
  ciBreak('cancel-in-progress: false', 'cancel-in-progress: true').some((p) => /cancels a Claude run/.test(p)));
t('self-test: claude-issue with no concurrency group is caught',
  ciBreak(/concurrency:\n  group: [^\n]*\n  cancel-in-progress: false\n/, '').some((p) => /concurrency/.test(p)));
t('self-test: claude-issue with wider top-level permissions is caught',
  ciBreak('  id-token: write', '  id-token: write\n  actions: write').some((p) => /top-level permissions/.test(p)));
t('self-test: claude-issue no longer calling claude-run is caught',
  ciBreak('./.github/workflows/claude-run.yml', './.github/workflows/other.yml').some((p) => /does not call/.test(p)));
t('self-test: claude-issue merging a PR is caught',
  ciBreak('run: node scripts/claudeIssueGate.js', 'run: gh pr merge 1 --squash').some((p) => /merges, approves/.test(p)));
t('the Claude item issue template exists with the three parts the gate checks',
  (() => { const f = path.join(__dirname, '..', '.github', 'ISSUE_TEMPLATE', 'claude-item.md'); const x = fs.existsSync(f) ? fs.readFileSync(f, 'utf8') : ''; return /## Goal and why/.test(x) && /## Files/.test(x) && /## Done check/.test(x); })());

/* claude-run.yml: the real file must pass, and each rule must catch its own break. */
const crPath = path.join(__dirname, '..', '.github', 'workflows', 'claude-run.yml');
const crSrc = fs.existsSync(crPath) ? fs.readFileSync(crPath, 'utf8') : '';
const crBreak = (from, to) => checkClaudeRun(crSrc.replace(from, to));
t('claude-run.yml exists', crSrc.length > 0);
t('claude-run.yml: pinned, manual only, least privilege, no push to main', checkClaudeRun(crSrc).length === 0);
checkClaudeRun(crSrc).forEach((p) => console.log('       - ' + p));
t('self-test: claude-run with a tag instead of a SHA is caught',
  crBreak(/anthropics\/claude-code-action@[0-9a-f]{40}/, 'anthropics/claude-code-action@v1').some((p) => /not pinned/.test(p)));
t('self-test: claude-run with an unpinned checkout is caught',
  crBreak(/actions\/checkout@[0-9a-f]{40}/, 'actions/checkout@v5').some((p) => /not pinned/.test(p)));
t('self-test: claude-run starting on push is caught',
  crBreak('on:\n  workflow_dispatch:', 'on:\n  push:\n  workflow_dispatch:').some((p) => /workflow_dispatch/.test(p)));
t('self-test: claude-run starting only by hand (no workflow_call) is caught',
  crBreak('  workflow_call:', '  workflow_dispatch_2:').some((p) => /workflow_dispatch or workflow_call/.test(p)));
t('self-test: claude-run with wider permissions is caught',
  crBreak('  id-token: write ', '  id-token: write\n  actions: write ').some((p) => /permissions/.test(p)));
t('self-test: claude-run without the main gate is caught by the main-only rule',
  checkWorkflow('fixture', crSrc.replace("    if: github.ref == 'refs/heads/main'\n", '')).some((p) => /no if: gate/.test(p)));
t('self-test: claude-run allowing every git command is caught',
  crBreak('Bash(git status:*)', 'Bash(git:*)').some((p) => /too wide/.test(p)));
t('self-test: claude-run allowing git push with a wildcard is caught',
  crBreak('Bash(git status:*)', 'Bash(git push:*)').some((p) => /too wide/.test(p)));
t('self-test: claude-run losing a main-push deny rule is caught',
  crBreak('Bash(git push origin main:*),', '').some((p) => /missing: git push origin main/.test(p)));
t('self-test: claude-run losing the deploy denies is caught',
  crBreak('Bash(firebase:*),', '').some((p) => /missing: firebase/.test(p)));
t('self-test: claude-run turning permission checks off is caught',
  crBreak('--effort ', '--permission-mode bypassPermissions --effort ').some((p) => /permission checks/.test(p)));
t('self-test: claude-run with a step that pushes to main is caught',
  crBreak('git switch -c "$BRANCH"', 'git push origin HEAD:main').some((p) => /pushes to main/.test(p)));

const dirForUrlScan = path.join(__dirname, '..', '.github', 'workflows');
/* The done ping, the run limits and the saved work in claude-run.yml. */
t('claude-run.yml: pings once from its own job, stops inside the limits, saves unfinished work', checkClaudePing(crSrc).length === 0);
checkClaudePing(crSrc).forEach((p) => console.log('       - ' + p));
t('self-test: losing the final_message job output is caught',
  crBreak('      final_message: ${{ steps.final.outputs.final_message }}\n', '').some((p) => /final_message/.test(p)));
t('self-test: a final-message step without if: always() is caught',
  crBreak('        id: final\n        if: always()\n', '        id: final\n').some((p) => /final-message step must run with if: always/.test(p)));
t('self-test: a final-message step that can fail the job is caught',
  crBreak('        continue-on-error: true\n', '').some((p) => /continue-on-error/.test(p)));
t('self-test: running the final-message script from the checkout is caught',
  crBreak('git show "$MAIN_SHA:scripts/claudeRunFinalMessage.js"', 'cat scripts/claudeRunFinalMessage.js').some((p) => /copy of the script that is on main/.test(p)));
t('self-test: the final message pasted into a shell command is caught',
  crBreak('run: node scripts/workReadyPing.js', 'run: echo ${{ needs.claude.outputs.final_message }}').some((p) => /outside an outputs: or env: line/.test(p)));
t('self-test: the ping job losing if: always() is caught',
  crBreak('    if: always() && github.ref', '    if: success() && github.ref').some((p) => /if: always/.test(p)));
t('self-test: the ping job not waiting for the Claude job is caught',
  crBreak('    needs: claude\n', '').some((p) => /needs:/.test(p)));
t('self-test: the ping job with write access to contents is caught',
  crBreak('      contents: read\n      pull-requests: write', '      contents: write\n      pull-requests: write').some((p) => /write only pull-requests/.test(p)));
t('self-test: the ping job with no permissions block is caught',
  crBreak(/    permissions:\n      contents: read\n[^\n]*\n      checks: read\n      statuses: read\n/, '').some((p) => /permissions|pull-requests/.test(p)));
t('self-test: echoing the ping secret is caught',
  crBreak('run: node scripts/workReadyPing.js', 'run: echo "$SITEPLUMB_WORK_READY_SECRET"').some((p) => /prints the ping secret|exactly: node/.test(p)));
t('self-test: reading the ping secret outside an env: line is caught',
  crBreak('SITEPLUMB_WORK_READY_SECRET: ${{ secrets.SITEPLUMB_WORK_READY_SECRET }}', 'SITEPLUMB_WORK_READY_SECRET: x-${{ secrets.SITEPLUMB_WORK_READY_SECRET }}').some((p) => /env: line/.test(p)));
t('self-test: a different command in the ping step is caught',
  crBreak('run: node scripts/workReadyPing.js', 'run: bash scripts/other.sh').some((p) => /exactly: node/.test(p)));
t('self-test: the secret handed to the Claude job as well is caught',
  crBreak('          RUN_ID: ${{ github.run_id }}\n', '          RUN_ID: ${{ github.run_id }}\n          SITEPLUMB_WORK_READY_SECRET: ${{ secrets.SITEPLUMB_WORK_READY_SECRET }}\n').some((p) => /exactly one job/.test(p)));
t('self-test: the ping job checking out another ref is caught',
  crBreak('persist-credentials: false\n\n      - name: Send', 'persist-credentials: false\n          ref: ${{ github.event.pull_request.head.sha }}\n\n      - name: Send').some((p) => /named ref/.test(p)));
t('self-test: a Claude job with no timeout is caught',
  crBreak('    timeout-minutes: 90\n', '').some((p) => /timeout-minutes of 90 or less/.test(p)));
t('self-test: a Claude job timeout over 90 minutes is caught',
  crBreak('    timeout-minutes: 90\n', '    timeout-minutes: 360\n').some((p) => /timeout-minutes of 90 or less/.test(p)));
t('self-test: a Claude step with no timeout of its own is caught',
  crBreak('        timeout-minutes: 75\n', '').some((p) => /its own timeout-minutes/.test(p)));
t('self-test: a Claude step timeout as long as the job is caught',
  crBreak('        timeout-minutes: 75\n', '        timeout-minutes: 90\n').some((p) => /its own timeout-minutes/.test(p)));
t('self-test: no --max-turns is caught',
  crBreak(/--max-turns \d+\n\s+/, '').some((p) => /max-turns/.test(p)));
t('self-test: a huge --max-turns is caught',
  crBreak(/--max-turns \d+/, '--max-turns 5000').some((p) => /max-turns/.test(p)));
t('self-test: the save step losing if: always() is caught',
  crBreak('        id: save\n        if: always()', '        id: save\n        if: failure()').some((p) => /if: always/.test(p)));
t('self-test: the save step leaving git hooks on is caught',
  crBreak('GIT_CONFIG_KEY_1=core.hooksPath', 'GIT_CONFIG_KEY_1=core.pager').some((p) => /hooksPath/.test(p)));
t('self-test: the save step pushing somewhere else is caught',
  crBreak('git push origin "HEAD:refs/heads/claude/wip-$NAME"', 'git push origin HEAD:refs/heads/release').some((p) => /claude\/wip-/.test(p)));
t('self-test: the save step pushing to main is caught',
  crBreak('git push origin "HEAD:refs/heads/claude/wip-$NAME"', 'git push origin HEAD:main').some((p) => /pushes to main|claude\/wip-/.test(p)));
CLAUDE_RUN_DENY_TOOLS.forEach((tool) => {
  t(`self-test: claude-run losing the ${tool} deny is caught`,
    crBreak(new RegExp(`(--disallowedTools ")(.*?)\\b${tool},`), '$1$2').some((p) => new RegExp('background-wait tool: ' + tool).test(p)));
});
t('self-test: claude-run losing the background-tasks switch is caught',
  crBreak(/\s+CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1'[^\n]*/, '').some((p) => /CLAUDE_CODE_DISABLE_BACKGROUND_TASKS/.test(p)));
t('self-test: claude-run losing the foreground line in the prompt is caught',
  crBreak('Run every check in the foreground', 'Run checks as you like').some((p) => /foreground/.test(p)));
t('self-test: claude-run without the open-pull-request step is caught',
  crBreak('id: openpr', 'id: other').some((p) => /id: openpr/.test(p)));
t('self-test: the open-pull-request step without if: always() is caught',
  crBreak('        id: openpr\n        if: always()', '        id: openpr\n        if: failure()').some((p) => /open-pull-request step must run with if: always/.test(p)));
t('self-test: the open-pull-request step running the checkout copy is caught',
  crBreak('git show "$MAIN_SHA:scripts/claudeRunOpenPr.js"', 'cat scripts/claudeRunOpenPr.js').some((p) => /open-pull-request step must run the copy/.test(p)));
t('self-test: the open-pull-request step with another token is caught',
  crBreak('          GH_TOKEN: ${{ github.token }}\n          REPO:', '          GH_TOKEN: ${{ secrets.OTHER_PAT }}\n          REPO:').some((p) => /job token/.test(p)));
t('self-test: the open-pull-request step merging is caught',
  crBreak('node "$RUNNER_TEMP/openpr/claudeRunOpenPr.js" ||', 'gh pr merge 1 && node "$RUNNER_TEMP/openpr/claudeRunOpenPr.js" ||').some((p) => /only open a draft/.test(p)));
t('self-test: the webhook address written into the workflow is caught',
  crBreak('PING_URL: ${{ vars.SITEPLUMB_WORK_READY_URL }}', 'PING_URL: https://api2.cursor.sh/automations/webhook/x').some((p) => /public/.test(p)));
t('self-test: the ping step with no address variable is caught',
  crBreak('          PING_URL: ${{ vars.SITEPLUMB_WORK_READY_URL }}\n', '').some((p) => /vars\.SITEPLUMB_WORK_READY_URL/.test(p)));
t('the webhook address is nowhere in the public repo scripts or workflows',
  [].concat(fs.readdirSync(__dirname).filter((f) => /\.(js|mjs|sh)$/.test(f)).map((f) => path.join(__dirname, f)),
            fs.readdirSync(path.join(__dirname, 'harness-tests')).map((f) => path.join(__dirname, 'harness-tests', f)),
            fs.readdirSync(dirForUrlScan).map((f) => path.join(dirForUrlScan, f)))
    .filter((f) => !/workflowGuard\.test\.js$/.test(f))
    .every((f) => !/api2\.cursor\.sh/.test(fs.readFileSync(f, 'utf8'))));
t('self-test: cancelling a run in progress is caught',
  crBreak('cancel-in-progress: false', 'cancel-in-progress: true').some((p) => /cancels a Claude run/.test(p)));
t('self-test: the Claude job not passing the branch to the ping job is caught',
  crBreak('      branch: ${{ steps.plan.outputs.name }}\n', '').some((p) => /pass branch/.test(p)));

/* ---------------- the real workflows ---------------- */
const dir = path.join(__dirname, '..', '.github', 'workflows');
const files = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
t('workflows found', files.length > 0);
for (const f of files) {
  const problems = checkWorkflow(f, fs.readFileSync(path.join(dir, f), 'utf8'));
  t(`${f}: secrets and deploys run only on main`, problems.length === 0);
  problems.forEach((p) => console.log('       - ' + p));
}

/* claude-automerge.yml: safe pull requests only, merged by scripts/autoMerge.js only. */
const amPath = path.join(__dirname, '..', '.github', 'workflows', 'claude-automerge.yml');
const amSrc = fs.existsSync(amPath) ? fs.readFileSync(amPath, 'utf8') : '';
const amBreak = (from, to) => checkAutomerge(amSrc.replace(from, to));
t('claude-automerge.yml exists', amSrc.length > 0);
t('claude-automerge.yml: claude/ branches only, rules from main, merge only through autoMerge.js', checkAutomerge(amSrc).length === 0);
checkAutomerge(amSrc).forEach((p) => console.log('       - ' + p));
t('claude-automerge.yml: holds the ping secret, so it needs the main gate too', checkWorkflow('claude-automerge.yml', amSrc).length === 0);
t('self-test: automerge without the claude/ branch gate is caught',
  amBreak(/startsWith\(github\.event\.workflow_run\.head_branch, 'claude\/'\) && /g, '').some((p) => /claude\/ branch/.test(p)));
t('self-test: automerge without the same-repository gate is caught',
  amBreak(/ && github\.event\.workflow_run\.head_repository\.full_name == github\.repository/g, '').some((p) => /fork/.test(p)));
t('self-test: automerge gates joined by || are caught',
  amBreak(/ && github\.ref == 'refs\/heads\/main'/g, " || github.ref == 'refs/heads/main'").some((p) => /\|\|/.test(p)));
t('self-test: automerge starting on pull_request (code from the branch) is caught',
  amBreak('workflow_run:', 'pull_request:').some((p) => /workflow_run/.test(p)));
t('self-test: automerge also starting by hand is caught',
  amBreak('on:\n  workflow_run:', 'on:\n  workflow_dispatch:\n  workflow_run:').some((p) => /only on workflow_run/.test(p)));
t('self-test: automerge checking out the pull request is caught',
  amBreak('persist-credentials: false', 'persist-credentials: false\n          ref: ${{ github.event.workflow_run.head_sha }}').some((p) => /named ref/.test(p)));
t('self-test: automerge merging in the workflow itself is caught',
  amBreak('run: node scripts/autoMerge.js', 'run: gh pr merge 1 --squash').some((p) => /must not merge|exactly: node/.test(p)));
t('self-test: automerge merging with admin rights is caught',
  amBreak('run: node scripts/autoMerge.js', 'run: node scripts/autoMerge.js --admin').some((p) => /exactly: node/.test(p)));
t('self-test: automerge approving a pull request is caught',
  amBreak('run: node scripts/autoMerge.js', 'run: gh pr review 1 --approve').some((p) => /must not merge or approve/.test(p)));
t('self-test: automerge running a different script is caught',
  amBreak('run: node scripts/autoMerge.js', 'run: node scripts/other.js').some((p) => /exactly: node/.test(p)));
t('self-test: automerge dropping gitleaks from the required checks is caught',
  amBreak('REQUIRED: gitleaks,guard', 'REQUIRED: guard').some((p) => /REQUIRED/.test(p)));
t('self-test: automerge dropping the guard from the required checks is caught',
  amBreak('REQUIRED: gitleaks,guard', 'REQUIRED: gitleaks').some((p) => /REQUIRED/.test(p)));
t('self-test: automerge no longer waiting for the Secret scan is caught',
  amBreak('"Secret scan", ', '').some((p) => /Secret scan/.test(p)));
/* autoMerge.js must keep skipping the labels that keep a pull request for Peter (the hold skip was added after
 * #239 merged overnight although it was meant to wait). Removing a skip fails here; the behaviour itself is
 * tested in scripts/harness-tests/autoMerge.test.js. */
const amJsPath = path.join(__dirname, 'autoMerge.js');
const amJs = fs.existsSync(amJsPath) ? fs.readFileSync(amJsPath, 'utf8') : '';
const amSkipsLabel = (src, label) => new RegExp("labels[^\\n]*some\\([^\\n]*l\\.name === '" + label + "'\\)[^\\n]*\\bno\\(").test(src);
t('autoMerge.js skips a pull request labeled hold', amSkipsLabel(amJs, 'hold'));
t('autoMerge.js skips a pull request labeled no-auto-merge', amSkipsLabel(amJs, 'no-auto-merge'));
t('self-test: removing the hold skip from autoMerge.js is caught', !amSkipsLabel(amJs.replace(/^.*l\.name === 'hold'.*\n/m, ''), 'hold'));
t('self-test: automerge with an unpinned action is caught',
  amBreak(/actions\/checkout@[0-9a-f]{40}/, 'actions/checkout@v5').some((p) => /not pinned/.test(p)));
t('self-test: automerge with wider permissions is caught',
  amBreak('  contents: write', '  contents: write\n  actions: write').some((p) => /permissions/.test(p)));
t('self-test: automerge pushing is caught',
  amBreak('run: node scripts/autoMerge.js', 'run: git push origin HEAD:main').some((p) => /pushes/.test(p)));
t('self-test: the ping step running without a merge is caught',
  amBreak("if: steps.merge.outputs.merged == 'true'", "if: always()").some((p) => /only after a merge/.test(p)));
t('self-test: putting the secret in a curl argument is caught',
  amBreak(' -H @-', ' -H "Authorization: Bearer $SITEPLUMB_WORK_READY_SECRET"').some((p) => /curl argument|-H @-/.test(p)));
t('self-test: echoing the secret is caught',
  amBreak('set -eu\n          [ -n "$PING_URL" ]', 'set -eu\n          echo "$SITEPLUMB_WORK_READY_SECRET"\n          [ -n "$PING_URL" ]').some((p) => /prints the ping secret/.test(p)));
t('self-test: reading the secret outside an env: line is caught',
  amBreak('SITEPLUMB_WORK_READY_SECRET: ${{ secrets.SITEPLUMB_WORK_READY_SECRET }}', 'SITEPLUMB_WORK_READY_SECRET: x-${{ secrets.SITEPLUMB_WORK_READY_SECRET }}').some((p) => /env: line/.test(p)));
t('self-test: shell tracing is caught',
  amBreak('set -eu\n          [ -n "$PING_URL" ]', 'set -eux\n          [ -n "$PING_URL" ]').some((p) => /tracing/.test(p)));

/* The guard runs on every push and pull request, so a new workflow cannot skip it. */
const guardWf = files.includes('workflow-guard.yml') ? fs.readFileSync(path.join(dir, 'workflow-guard.yml'), 'utf8') : '';
const guardTrigs = triggers(guardWf.split('\n')).map((x) => x.key);
t('workflow-guard.yml runs this check on push and pull_request',
  /node scripts\/workflowGuard\.test\.js/.test(guardWf) && guardTrigs.includes('push') && guardTrigs.includes('pull_request'));

t('workflow-guard.yml also runs every scripts/harness-tests/*.test.js, so a new harness test needs no workflow edit',
  /scripts\/harness-tests\/\*\.test\.js/.test(guardWf) && fs.readdirSync(path.join(__dirname, 'harness-tests')).some((f) => /\.test\.js$/.test(f)));

console.log(fails ? `\nWorkflow guard: FAIL (${fails})` : '\nWorkflow guard: PASS');
process.exit(fails ? 1 : 0);
