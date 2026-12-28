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
 *   4. A job that reads a live key (any secret but the Claude and phone tooling ones)
 *      names a main-only environment (environment: live-keys, or rules-publish), on
 *      every trigger. Rule 1 lives in the branch's own copy of the file, so a branch
 *      can edit it out; with the keys kept in that environment, GitHub refuses them
 *      to any branch but main whatever the file says (see MAIN_ONLY_ENVIRONMENTS).
 *
 * Every workflow file also pins every action that is not local to a full 40-character commit SHA, because a tag
 * can be moved to other code (unpinnedUses below).
 *
 * claude-run.yml also carries the done ping (the rules for it are in checkClaudePing below), and
 * claude-notify.yml pushes every stop to Peter's phone (checkClaudeNotify below).
 *
 * Pure Node, no packages. It reads the workflow files as text (the shapes this repo
 * uses), and its self-test below proves it catches the F1 shape before it looks at
 * the real files. Run: node scripts/workflowGuard.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const { isReportOnly } = require('./lib/reportOnly.js');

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

// secrets['X'], secrets[format(...)] and toJSON(secrets) read a secret without the secrets.X shape.
const DYNAMIC_SECRET = /\bsecrets\s*\[|\(\s*secrets\s*\)/;
const holdsSecret = (text) => /secrets\.(?!GITHUB_TOKEN\b)[A-Za-z_]/.test(text) || /secrets:\s*inherit/.test(text) || DYNAMIC_SECRET.test(text);
const deploys = (text) => /^\s*environment:/m.test(text) || /uses:\s*actions\/deploy-pages/.test(text);

/* Rule 4 (F1, the gap #207 left open): the if: gate lives in the branch's own copy of the workflow, so a
 * branch can edit it out (or add a new workflow on push) and still get the key. Only GitHub can refuse it:
 * a secret kept in an Environment whose deployment branches are limited to main is handed only to a job,
 * on main, that names that environment, whatever the branch's file says. So every job that reads a live
 * key names one of these environments. The Claude and phone tooling secrets reach no live data and no
 * deploy, and claude-run.yml, claude-notify.yml and claude-automerge.yml have their own checks below. */
const MAIN_ONLY_ENVIRONMENTS = new Set(['live-keys', 'rules-publish']);
const TOOLING_SECRETS = new Set(['GITHUB_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_PUSH_TOKEN', 'CLAUDE_QUEUE_DISPATCH_TOKEN', 'NTFY_TOPIC', 'SITEPLUMB_WORK_READY_SECRET']);
function liveKeys(text) {
  const names = [...new Set([...text.matchAll(/\bsecrets\.([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]))].filter((n) => !TOOLING_SECRETS.has(n));
  if (DYNAMIC_SECRET.test(text)) names.push('a secret read by expression');
  return names;
}
/* The environment a job names: environment: X, or environment: with name: X below it. '' when none. */
function jobEnvironment(job) {
  const e = children(job.body).find((c) => c.key === 'environment');
  if (!e) return '';
  const unquote = (s) => s.replace(/^['"]|['"]$/g, '');
  if (e.value) return unquote(e.value);
  const n = children(e.body).find((c) => c.key === 'name');
  return n ? unquote(n.value) : '';
}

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
  const wfLive = wfEnv ? liveKeys(wfEnv.body.map(stripComment).join('\n')) : [];
  if (wfLive.length) problems.push(`the top-level env: reads a live key (${wfLive.join(', ')}); move it into the job that names environment: live-keys`);

  for (const job of jobs) {
    const text = job.body.filter((l) => !isBlankOrComment(l)).map(stripComment).join('\n');
    const secret = wfSecret || holdsSecret(text);
    if (secret) anySecret = true;
    const live = liveKeys(text);
    if (live.length && !MAIN_ONLY_ENVIRONMENTS.has(jobEnvironment(job))) {
      problems.push(`job "${job.key}" reads a live key (${live.join(', ')}) but names no main-only environment (add environment: live-keys), so a branch that edits out the if: gate still gets the key`);
    }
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

/* Every action, in every workflow file, is pinned to a full 40-character commit SHA: a tag such as @v4 can be moved
 * to other code after review. Local uses (./...) run the file from this commit, so they have nothing to pin. */
function unpinnedUses(src) {
  const code = src.replace(/\r\n/g, '\n').split('\n').filter((l) => !isBlankOrComment(l)).map(stripComment).join('\n');
  return [...code.matchAll(/(?:^[ \t]*(?:-[ \t]+)?|[{,][ \t]*)uses:[ \t]*([^\s,}]+)/gm)]
    .map((m) => m[1].replace(/^['"]|['"]$/g, ''))
    .filter((u) => !u.startsWith('./') && !/@[0-9a-f]{40}$/.test(u));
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
  'git push --force', 'git push -f', 'git rebase', 'gh pr merge', 'gh workflow', 'gh run',
  'firebase', 'gcloud',
];
/* Claude may merge main INTO its own branch (notify-build-2: run 49619367563 stopped on a merge conflict because
 * `git fetch origin main` and `git merge origin/main` were denied). Only these four git rules are added; a bare
 * `git merge`, any other fetch, `git rebase` and every force push stay out. */
const CLAUDE_RUN_ALLOW_MERGE = ['git fetch origin main', 'git merge origin/main:*', 'git merge --abort', 'git switch:*'];
/* The push credential of the Claude job (Peter, 12/15: workflow edits run on GitHub). The Claude app credential cannot
 * push a change under .github/workflows, so git push authenticates with CLAUDE_PUSH_TOKEN when that secret is set and
 * with the app credential when it is not. This replaces the older rule "the Claude job never holds the token", because the
 * token is now read in the Claude job, but only like this:
 *   - by one step (id: pushauth) that runs BEFORE the Claude step, through one env: line; the Claude step and every step
 *     after it (including the wip save) never name the secret, so nothing Claude can change on the runner reads it;
 *   - an empty secret exits that step with no change (the fallback);
 *   - the only place it is written is a root-only file (umask 077) under /usr/local, /opt or /etc, never the checkout,
 *     RUNNER_TEMP, HOME, GITHUB_ENV, GITHUB_OUTPUT or the summary, and it is never echoed or printed;
 *   - git reaches it only through a credential helper set in GITHUB_ENV (a reset helper, the helper, useHttpPath, an
 *     emptied extraheader and a secret-free pushurl for origin), so it is never an environment variable or in git config. */
function checkClaudePushAuth(jobCode) {
  const problems = [];
  const steps = stepBlocks(jobCode);
  const claudeAt = steps.findIndex((b) => /anthropics\/claude-code-action/.test(b));
  const armAt = steps.findIndex((b) => /^\s*id:\s*pushauth\s*$/m.test(b));
  const arm = armAt >= 0 ? steps[armAt] : '';
  if (armAt < 0) { problems.push('the Claude job has no "Arm the push credential" step (id: pushauth), so workflow edits cannot be pushed with CLAUDE_PUSH_TOKEN'); return problems; }
  if (claudeAt >= 0 && armAt > claudeAt) problems.push('the push credential must be armed before the Claude step, never after Claude has run on the runner');
  steps.forEach((b, i) => {
    if (i !== armAt && /CLAUDE_PUSH_TOKEN|PUSH_TOKEN/.test(b)) problems.push('only the "Arm the push credential" step (id: pushauth) of the Claude job may name CLAUDE_PUSH_TOKEN (the Claude step and later steps must not)');
  });
  if (!/^\s+PUSH_TOKEN:\s*\$\{\{\s*secrets\.CLAUDE_PUSH_TOKEN\s*\}\}\s*$/m.test(arm)) problems.push('the push step must read the token only through PUSH_TOKEN: ${{ secrets.CLAUDE_PUSH_TOKEN }} on an env: line');
  if (!/\[ -z "\$PUSH_TOKEN" \]/.test(arm) || !/\bexit 0\b/.test(arm.split(/\[ -z "\$PUSH_TOKEN" \]/)[1] || '')) problems.push('the push step must fall back to the current credential (exit 0) when the secret is empty');
  const dir = (arm.match(/^\s+PUSH_DIR:\s*(\S+)\s*$/m) || [])[1] || '';
  if (!/^\/(usr\/local|opt|etc)\//.test(dir)) problems.push(`the token file must live outside the checkout, under /usr/local, /opt or /etc (found PUSH_DIR: ${dir || 'none'})`);
  const okWrite = /^\s*printf '%s' "\$PUSH_TOKEN" \| sudo sh -c 'umask 077 && cat > "\$1"' sh "\$PUSH_DIR\/token"\s*$/;
  const tokenUses = arm.split('\n').filter((l) => /PUSH_TOKEN/.test(l) && !/^\s+PUSH_TOKEN:\s*\$\{\{/.test(l) && !/\[ -z "\$PUSH_TOKEN" \]/.test(l));
  if (tokenUses.length !== 1 || !okWrite.test(tokenUses[0])) problems.push(`the token may be used in one place only: printed by builtin printf into a root-only file under PUSH_DIR (umask 077) (found: ${tokenUses.map((l) => l.trim()).join(' | ') || 'none'})`);
  if (/GITHUB_(ENV|OUTPUT|STEP_SUMMARY|PATH)/.test(tokenUses.join('\n'))) problems.push('the token is written to a GitHub file');
  const envBlock = (arm.match(/\{\n([\s\S]*?)\n\s*\} >> "\$GITHUB_ENV"/) || [])[1] || '';
  if (/PUSH_TOKEN/.test(envBlock)) problems.push('the token is written to GITHUB_ENV, where every later step and Claude would read it');
  const want = ['GIT_CONFIG_KEY_0=credential.helper', 'GIT_CONFIG_VALUE_0=', 'GIT_CONFIG_KEY_1=credential.helper', 'GIT_CONFIG_VALUE_1=!$PUSH_DIR/helper', 'GIT_CONFIG_KEY_2=credential.https://github.com.useHttpPath', 'GIT_CONFIG_KEY_3=http.https://github.com/.extraheader', 'GIT_CONFIG_VALUE_3=', 'GIT_CONFIG_KEY_4=remote.origin.pushurl', 'GIT_CONFIG_VALUE_4=https://github.com/$REPO.git', 'GIT_CONFIG_COUNT=5', 'CLAUDE_PUSH_ARMED=1'];
  want.forEach((w) => { if (!envBlock.split('\n').some((l) => l.replace(/^\s*echo\s+"?/, '').replace(/"\s*$/, '') === w)) problems.push(`the push step must set ${w} in GITHUB_ENV, so git push uses the helper and not an address or header with another credential`); });
  if (/\bset\s+-[a-z]*x/.test(arm)) problems.push('the push step turns on shell tracing, which would print the token');
  if (/\b(echo|printf)\b[^\n]*\bPUSH_TOKEN\b/.test(arm.replace(/^\s*printf '%s' "\$PUSH_TOKEN" \| sudo sh -c [^\n]*$/m, ''))) problems.push('the push step prints the token');
  const save = steps.find((b) => /^\s*id:\s*save\s*$/m.test(b)) || '';
  if (!/CLAUDE_PUSH_ARMED/.test(save)) problems.push('the save step must push with the same credential rule (CLAUDE_PUSH_ARMED), so the wip push can carry a workflow edit too');
  return problems;
}
/* claude-run.yml sends no message since rollout step 5 (12/16, docs/plans/run-notifications.md). The old `ping` job is
 * gone: claude-notify.yml wakes the coordinator and buzzes the phone from a workflow GitHub starts when this run ends,
 * so a run that dies still sends both. The rules here:
 *   - there is no job named ping, and no job reads the coordinator secret, its address or NTFY_TOPIC (a second sender
 *     would wake the coordinator twice), so the one place that sends is claude-notify.yml (checkClaudeNotify);
 *   - the secret rules below stay for any future use: read only through an env: line, never echoed, no shell tracing;
 *   - the Claude job has a job timeout of at most 90 minutes, a shorter step timeout on the Claude
 *     step, and --max-turns, so a run stops well inside GitHub's 6 hour cap.
 *   - the step that saves unfinished work runs with if: always() (so a failed or timed-out run keeps its work), disables
 *     git hooks (Claude edits this checkout) and pushes only to refs/heads/claude/wip-*. */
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
  if (jobs.some((j) => j.key === 'ping')) problems.push('claude-run.yml still has a ping job; since rollout step 5 claude-notify.yml is the one sender, so a run cannot wake the coordinator twice');
  jobs.filter((j) => new RegExp(PING_SECRET + '|PING_URL|NTFY_TOPIC|workReadyPing').test(codeOf(j).join('\n'))).forEach((j) => problems.push(`job "${j.key}" reads the coordinator secret, its address, NTFY_TOPIC or the ping script; only claude-notify.yml sends (a second sender would wake the coordinator twice)`));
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
    if (outs !== 'blocked_until,branch,denials,final_message,has_blocker,stop_reason,timed_out,wip_branch') problems.push(`the Claude job must pass branch, timed_out, wip_branch, final_message, denials, stop_reason, blocked_until and has_blocker to the later jobs (found: ${outs || 'none'})`);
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
      if ((save.match(/core\.hooksPath/g) || []).length < 2) problems.push('the save step must turn git hooks off (core.hooksPath) on both the armed and the fallback credential path, because Claude edits this checkout');
      if (!/refs\/heads\/claude\/wip-/.test(save)) problems.push('the save step must push to refs/heads/claude/wip-*');
    }
    checkClaudePushAuth(codeOf(claudeJob)).forEach((p) => problems.push(p));
  }
  // The harness pull request (PR #246) is opened by its own job on a fresh runner, with the push token so the
  // pull request gets checks (a pull request opened with the job token never does, a GitHub rule). The token is
  // never on Claude's runner: Claude's step can write GITHUB_ENV and GITHUB_PATH and replace binaries, and every
  // later step in the same job would run what it left.
  const openJob = jobs.find((j) => j.key === 'openpr');
  if (!openJob) problems.push('has no openpr job, so a run that pushed and did not open a pull request ends with none');
  else {
    const kids = children(openJob.body);
    const oc = codeOf(openJob);
    const ot = oc.join('\n');
    const cond = (kids.find((c) => c.key === 'if') || { value: '' }).value;
    if (!/^always\(\)/.test(cond)) problems.push('the openpr job must run with if: always(), so a failed run still gets its pull request');
    if ((kids.find((c) => c.key === 'needs') || { value: '' }).value !== 'claude') problems.push('the openpr job must wait for the Claude job (needs: claude)');
    if (/anthropics\/claude-code-action/.test(ot)) problems.push('the openpr job runs Claude, so the push token and Claude share a runner');
    if (/ref:\s*\S/.test(ot)) problems.push('the openpr job checks out a named ref; it must use the default ref (main), never Claude\'s branch');
    if (!/^\s*run:\s*node scripts\/claudeRunOpenPr\.js\b/m.test(ot)) problems.push('the openpr job must run node scripts/claudeRunOpenPr.js from its own checkout of main');
    if (!/^\s*GH_TOKEN:\s*\$\{\{\s*secrets\.CLAUDE_PUSH_TOKEN\s*\|\|\s*github\.token\s*\}\}\s*$/m.test(ot)) problems.push('the openpr step must use the push token with the job token as fallback (secrets.CLAUDE_PUSH_TOKEN || github.token), so the harness pull request gets checks');
    if (/\bgh\s+pr\s+(merge|review|ready)\b|--approve|--admin/.test(ot)) problems.push('the openpr job must only open a draft: it never merges, approves or marks ready');
    const perm = kids.find((c) => c.key === 'permissions');
    const plist = perm ? children(perm.body).map((c) => `${c.key}: ${c.value}`).sort().join(', ') : '(none)';
    if (plist !== 'contents: read, pull-requests: write') problems.push(`the openpr job permissions must be exactly contents read and pull-requests write (found: ${plist})`);
  }
  jobs.filter((j) => j.key !== 'openpr' && j.key !== 'claude' && /CLAUDE_PUSH_TOKEN/.test(codeOf(j).join('\n'))).forEach((j) => problems.push(`job "${j.key}" holds CLAUDE_PUSH_TOKEN; only the openpr job and the Claude job's push step may`));
  const tokenLines = code.filter((l) => /CLAUDE_PUSH_TOKEN/.test(l));
  if (tokenLines.length > 2) problems.push(`CLAUDE_PUSH_TOKEN may appear on two env: lines only, the openpr step and the "Arm the push credential" step (found ${tokenLines.length})`);
  // The phone topic never lives in claude-run.yml any more (claude-notify.yml is the one sender): no line may name it.
  code.filter((l) => /NTFY_TOPIC/.test(l)).forEach((l) => problems.push(`claude-run.yml names NTFY_TOPIC; only claude-notify.yml tells the phone: ${l.trim()}`));
  checkClaudeRetry(src, lines, code, jobs, codeOf).forEach((p) => problems.push(p));
  return problems;
}

/* The one automatic retry (notify-build-2, items 3 and 11). claude-run.yml has a `retry` input and a `retry` job. The
 * job only DECIDES (scripts/claudeRetry.js) and uploads a request file; it never starts a run. claude-resume.yml starts
 * it. So this job needs no write permission at all, holds no secret and checks out only main. */
function checkClaudeRetry(src, lines, code, jobs, codeOf) {
  const problems = [];
  const trigs = triggers(lines);
  ['workflow_dispatch', 'workflow_call'].forEach((k) => {
    const tr = trigs.find((x) => x.key === k);
    const inputs = tr ? children(tr.body.map(stripComment).filter((l) => !isBlankOrComment(l)).slice(0)) : [];
    const inp = inputs.find((c) => c.key === 'inputs');
    const retryIn = inp ? children(inp.body).find((c) => c.key === 'retry') : null;
    const kids = retryIn ? children(retryIn.body) : [];
    if (!retryIn) problems.push(`${k} has no retry input, so a retried run cannot be told from a first run`);
    else {
      if ((kids.find((c) => c.key === 'type') || {}).value !== 'boolean') problems.push(`the retry input on ${k} must be type: boolean`);
      if (String((kids.find((c) => c.key === 'default') || {}).value) !== 'false') problems.push(`the retry input on ${k} must default to false`);
    }
  });
  const job = jobs.find((j) => j.key === 'retry');
  if (!job) { problems.push('has no retry job, so a failed run is never retried and a usage limit is never recorded'); return problems; }
  const kids = children(job.body);
  const jc = codeOf(job);
  const jt = jc.join('\n');
  const cond = (kids.find((c) => c.key === 'if') || { value: '' }).value;
  const needs = (kids.find((c) => c.key === 'needs') || { value: '' }).value;
  if (!/^always\(\)/.test(cond) || !MAIN_GATE.test(cond) || /\|\|/.test(cond)) problems.push('the retry job must run with if: always() && github.ref == main (joined with && only), so a failed run is still looked at, and only from main');
  if (!/\bclaude\b/.test(needs) || !/\bopenpr\b/.test(needs)) problems.push('the retry job must wait for the claude and openpr jobs (needs: [claude, openpr]), so it knows whether a pull request exists');
  const tm = (kids.find((c) => c.key === 'timeout-minutes') || { value: '' }).value;
  if (!/^\d+$/.test(tm) || Number(tm) > 10) problems.push(`the retry job needs timeout-minutes of 10 or less (found: ${tm || 'none'})`);
  const perm = kids.find((c) => c.key === 'permissions');
  const plist = perm ? children(perm.body).map((c) => `${c.key}: ${c.value}`).sort().join(', ') : '(none)';
  if (plist !== 'contents: read, pull-requests: read') problems.push(`the retry job permissions must be exactly contents read and pull-requests read (found: ${plist}); it only decides, claude-resume.yml starts the run`);
  if (holdsSecret(jt)) problems.push('the retry job holds a secret; it needs none');
  if (/anthropics\/claude-code-action/.test(jt)) problems.push('the retry job runs Claude');
  if (/^\s*ref:\s*\S/m.test(jt)) problems.push('the retry job checks out a named ref; it must use the default ref (main)');
  if (!/^\s*run:\s*node scripts\/claudeRetry\.js\s*$/m.test(jt)) problems.push('the retry job must run exactly: node scripts/claudeRetry.js (main\'s copy)');
  if (/\bgh\s+(workflow|run|api)\b|\bgit\s+push\b|gh pr (merge|review)/.test(jt)) problems.push('the retry job must not start workflows, push or merge (claude-resume.yml starts the retry)');
  let inRun = false; let runIndent = 0;
  jc.forEach((l) => {
    const m = l.match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (m) { inRun = true; runIndent = m[1].length; if (/\$\{\{/.test(m[2])) problems.push(`the retry job has an expression inside a run: line (pass it through env:): ${l.trim()}`); return; }
    if (inRun && indentOf(l) <= runIndent) inRun = false;
    if (inRun && /\$\{\{/.test(l)) problems.push(`the retry job has an expression inside a run: block (pass it through env:): ${l.trim()}`);
  });
  const outs = children((kids.find((c) => c.key === 'outputs') || { body: [] }).body).map((c) => c.key).sort().join(',');
  if (outs !== 'kind,reason') problems.push(`the retry job must output kind and reason (found: ${outs || 'none'})`);
  const up = stepBlocks(jc).find((b) => /actions\/upload-artifact@/.test(b)) || '';
  if (!up) problems.push('the retry job has no upload-artifact step, so the request never reaches claude-resume.yml');
  else {
    if (!/^\s*name:\s*claude-request\s*$/m.test(up)) problems.push('the request must be uploaded as the artifact named claude-request');
    if (!/^\s*if:\s*steps\.retry\.outputs\.kind\s*!=\s*'none'/m.test(up)) problems.push("the request is uploaded only when there is one (if: steps.retry.outputs.kind != 'none')");
    const ret = Number((up.match(/retention-days:\s*(\d+)/) || [])[1]);
    if (!(ret >= 8 && ret <= 30)) problems.push(`the request must be kept 8 to 30 days (found: ${ret || 'none'}), so a blocked run outlives a weekly limit`);
  }
  const mainSteps = stepBlocks(jc).filter((b) => /run:\s*node scripts\/claudeRetry\.js/.test(b));
  mainSteps.forEach((b) => { if (!/id:\s*retry\b/.test(b)) problems.push('the step that runs claudeRetry.js must have id: retry'); });
  // Peter, 12/16: a comment-only review (label pm-plan-review...) is never retried. The script can only see it if the run label reaches it through env:.
  mainSteps.forEach((b) => { if (!/^\s*LABEL:\s*\$\{\{\s*inputs\.label\s*\}\}\s*$/m.test(b)) problems.push('the claudeRetry.js step must pass LABEL: ${{ inputs.label }} through env:, or a review would be retried'); });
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
    if (/^Bash\(git merge/.test(rule) && !/^Bash\(git merge (origin\/main:\*|--abort)\)$/.test(rule)) problems.push(`allow rule is too wide: ${rule} (only git merge origin/main and git merge --abort)`);
    if (/^Bash\(git fetch/.test(rule) && rule !== 'Bash(git fetch origin main)') problems.push(`allow rule is too wide: ${rule} (only git fetch origin main)`);
    if (/^Bash\(git push[^)]*\b(main|refs\/heads\/main)\b/.test(rule)) problems.push(`allow rule pushes to main: ${rule}`);
    if (/^Bash\(git rebase/.test(rule)) problems.push(`allow rule is too wide: ${rule} (rebase stays banned)`);
  });
  CLAUDE_RUN_ALLOW_MERGE.forEach((r) => { if (!allow.split(',').map((x) => x.trim()).includes(`Bash(${r})`)) problems.push(`--allowedTools is missing: ${r}, so Claude cannot merge main into a conflicting branch`); });
  if (/Bash\(git merge/.test(deny)) problems.push('--disallowedTools denies git merge, so Claude cannot merge main into a conflicting branch (deny git rebase, not git merge)');
  CLAUDE_RUN_DENY.forEach((d) => { if (!deny.includes(`Bash(${d}`)) problems.push(`--disallowedTools is missing: ${d}`); });
  const denied = deny.split(',').map((x) => x.trim());
  CLAUDE_RUN_DENY_TOOLS.forEach((d) => { if (!denied.includes(d)) problems.push(`--disallowedTools is missing the background-wait tool: ${d}`); });
  if (!/^\s+CLAUDE_CODE_DISABLE_BACKGROUND_TASKS:\s*'?1'?\s*$/m.test(text)) problems.push('the Claude step must set CLAUDE_CODE_DISABLE_BACKGROUND_TASKS to 1, so no turn can end waiting on a background task');
  if (!/Run every check in the foreground/i.test(text.replace(/\s+/g, ' ')) || !/turn ends only after the push and the pull request/i.test(text.replace(/\s+/g, ' '))) problems.push('the prompt must say every check runs in the foreground and the turn ends only after the push and the pull request');
  const flat = text.replace(/\s+/g, ' ');
  if (!/resolve (?:the )?conflicts by merging origin\/main/i.test(flat)) problems.push('the prompt must tell Claude to resolve conflicts by merging origin/main');
  if (!/first line of your final message with "?Blocked:/i.test(flat)) problems.push('the prompt must tell Claude to start the first line of its final message with Blocked: when it stops (the retry job reads it)');
  if (/--permission-mode\s+(bypassPermissions|dontAsk)|--dangerously-skip-permissions/.test(text)) problems.push('turns permission checks off');
  /* Queue-started runs (12/16, run 49796976426): claude-queue.yml and claude-resume.yml start this workflow with the
   * workflow token, so the actor is the github-actions bot and the Claude action refuses it ("non-human actor"). The Claude
   * step must allow exactly that one bot: never '*', never another name, and only when the actor is that bot, so a run a
   * person starts keeps the action's stricter default. */
  const claudeStepText = (text.match(/- name: Claude works on the run branch[\s\S]*?\n      #/) || [text])[0];
  const bots = (claudeStepText.match(/^\s+allowed_bots:\s*(.*)$/m) || [])[1];
  const okBots = [`github-actions`, `\${{ github.actor == 'github-actions[bot]' && 'github-actions' || '' }}`];
  if (bots === undefined) problems.push('the Claude step has no allowed_bots, so a run started by the queue or the resume workflow (actor github-actions) is refused as a non-human actor');
  else if (!okBots.includes(bots.trim())) problems.push(`allowed_bots must allow only the github-actions bot, never * or another bot (found: ${bots.trim()})`);
  code.forEach((l) => {
    if (/^\s*--(disallowedTools|allowedTools)/.test(l)) return; // the deny list names these on purpose; the allow list is checked rule by rule above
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

/* Every job in the Claude workflows has timeout-minutes (rollout of docs/plans/run-notifications.md): a job with
 * no limit can hang for GitHub's 6 hours, and nothing alerts on a run that has not ended. With a limit a stall
 * becomes a failure and a failure becomes an alert. A job that only calls a reusable workflow (uses:) takes the
 * limits of the jobs it calls. Every workflow file now has the rule (harness test workflowTimeouts.test.js proves it too). */
function jobsWithoutTimeout(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const jobsBlock = topBlock(lines, 'jobs');
  return (jobsBlock ? children(jobsBlock.body) : []).filter((j) => {
    const kids = children(j.body);
    if (kids.some((c) => c.key === 'uses')) return false;
    return !/^\d+$/.test((kids.find((c) => c.key === 'timeout-minutes') || { value: '' }).value);
  }).map((j) => j.key);
}
const TIMEOUT_REQUIRED = fs.readdirSync(path.join(__dirname, '..', '.github', 'workflows')).filter((f) => /\.ya?ml$/.test(f)).sort();

/* claude-notify.yml: every stop of a Claude run or pull request buzzes Peter's phone (ntfy), from a workflow
 * GitHub starts, never only from a step inside the run that might die.
 *   - starts only on workflow_run (completed), the hourly sweep (schedule) and workflow_dispatch;
 *   - listens to "Claude run", "Claude issue", "Claude auto-merge" and exactly the check workflows that
 *     claude-automerge.yml lists, so a check added there cannot be missed here;
 *   - the sweep runs HOURLY (Peter, 12/15 12:40 PM ET): one cron, a fixed minute, every hour;
 *   - its job runs only on main, has timeout-minutes of 15 or less, checks out only the default ref and runs
 *     exactly node scripts/claudeNotify.js (main's copy), never Claude;
 *   - NTFY_TOPIC (the only password on public ntfy.sh) is read only through an env: line, never printed, and
 *     the workflow holds no secret but NTFY_TOPIC and the coordinator secret (which sends the coordinator wake, rollout
 *     step 5, and is the fallback if ntfy refuses a push): never CLAUDE_PUSH_TOKEN;
 *   - event data (branch names, titles) and inputs reach a step only through env:, never a run: line;
 *   - its token reads and writes only one marker comment; it never pushes, merges, approves, cancels or starts
 *     a workflow. */
const NOTIFY_SECRETS_OK = ['NTFY_TOPIC', 'SITEPLUMB_WORK_READY_SECRET'];
/* Evaluate the small part of the Actions expression language the notifier's job if: and concurrency group use (contains, startsWith,
 * format, fromJSON, ==, !=, !, && and ||), against a fake workflow_run event. Why: on 12/16 the job if: listed the run names
 * exactly, so "Claude run <label>" and "Claude queue ..." were skipped (a label puts the label in the run name) and a labeled run
 * that failed woke nobody. A check that only reads the text cannot see that; this one starts the event. Returns undefined if
 * the expression uses anything else, so a new function cannot pass by being unreadable. */
function evalActionsExpr(expr, ev) {
  const ctx = { 'github.ref': ev.ref || 'refs/heads/main', 'github.event_name': ev.event || 'workflow_run', 'github.repository': ev.repo || 'o/r', 'github.event.workflow_run.name': ev.name, 'github.event.workflow_run.id': ev.id || 1001, 'github.event.workflow_run.run_attempt': ev.attempt || 1, 'github.event.workflow_run.conclusion': ev.conclusion || 'success', 'github.event.workflow_run.head_branch': ev.branch || 'main', 'github.event.workflow_run.head_sha': ev.sha || 'c3'.repeat(20), 'github.event.workflow_run.head_repository.full_name': ev.headRepo || 'o/r' };
  let js = String(expr).replace(/^\s*\$\{\{|\}\}\s*$/g, '');
  const lits = [];
  js = js.replace(/'((?:[^']|'')*)'/g, (m, x) => { lits.push(x.replace(/''/g, "'")); return `__s${lits.length - 1}__`; });
  if (/[;`\\]|=>|\bfunction\b/.test(js)) return undefined;
  js = js.replace(/github(?:\.[A-Za-z_]+)+/g, (m) => (m in ctx ? `__c[${JSON.stringify(m)}]` : '__bad__'));
  if (/__bad__/.test(js)) return undefined;
  js = js.replace(/__s(\d+)__/g, (m, i) => JSON.stringify(lits[Number(i)]));
  js = js.replace(/\b(contains|startsWith|format|fromJSON)\(/g, '__f.$1(');
  js = js.replace(/(?<![=!<>])==(?!=)/g, '===').replace(/!=(?!=)/g, '!==');
  if (/[A-Za-z_]\w*\s*\(/.test(js.replace(/__f\.(contains|startsWith|format|fromJSON)\(/g, '('))) return undefined;
  const lower = (x) => String(x).toLowerCase();
  const f = {
    fromJSON: (x) => JSON.parse(x),
    contains: (a, b) => (Array.isArray(a) ? a.some((x) => lower(x) === lower(b)) : lower(a).includes(lower(b))),
    startsWith: (a, b) => lower(a).startsWith(lower(b)),
    format: (fmt, ...args) => String(fmt).replace(/\{(\d+)\}/g, (m, i) => String(args[Number(i)])),
  };
  try { return new Function('__c', '__f', `return (${js});`)(ctx, f); } catch (e) { return undefined; }
}
const NOTIFY_STARTS = [
  ['Claude run', 'a plain Claude run'],
  ['Claude run step5-coordinator-wake', 'a labeled Claude run (the label is part of the run name)'],
  ['Claude run lr1-sonnet', 'a long-run item'],
  ['Claude issue', 'a Claude issue run'],
  ['Claude queue schedule', 'a long-run engine pass (its run name has the event after Claude queue)'],
  ['Claude queue workflow_dispatch', 'a long-run form submission'],
  ['Claude auto-merge', 'an auto-merge run'],
];
const workflowList = (body) => { const m = body.match(/workflows:\s*\[([^\]]*)\]/); return m ? m[1].split(',').map((s) => s.trim().replace(/^["']|["']$/g, '')).filter(Boolean) : []; };
function checkClaudeNotify(src, amSrc) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const code = lines.filter((l) => !isBlankOrComment(l)).map(stripComment);
  const text = code.join('\n');
  const problems = [];
  const uses = [...text.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)].map((m) => m[1]);
  uses.filter((u) => !/@[0-9a-f]{40}$/.test(u)).forEach((u) => problems.push(`action is not pinned to a full commit SHA: ${u}`));
  if (uses.some((u) => /anthropics\/claude-code-action/.test(u))) problems.push('runs Claude; the notifier must be plain Node with no LLM in the alert path');
  const trigs = triggers(lines);
  const keys = trigs.map((x) => x.key).sort().join(',');
  if (keys !== 'schedule,workflow_dispatch,workflow_run') problems.push(`must start only on workflow_run, schedule and workflow_dispatch (found: ${keys || 'none'})`);
  const wr = trigs.find((x) => x.key === 'workflow_run');
  const wrBody = wr ? wr.body.map(stripComment).join('\n') : '';
  if (!/types:\s*\[\s*completed\s*\]/.test(wrBody)) problems.push('workflow_run must start only when a workflow is completed (types: [completed])');
  const listed = workflowList(wrBody);
  ['Claude run', 'Claude issue', 'Claude auto-merge', 'Claude queue'].forEach((n) => { if (!listed.includes(n)) problems.push(`the workflow list must include "${n}"`); });
  const amListed = workflowList(((triggers((amSrc || '').split('\n')).find((x) => x.key === 'workflow_run') || { body: [] }).body).map(stripComment).join('\n'));
  if (!amListed.length) problems.push('could not read the check workflows from claude-automerge.yml');
  amListed.forEach((n) => { if (!listed.includes(n)) problems.push(`the workflow list is missing the check workflow "${n}" that claude-automerge.yml listens to`); });
  listed.filter((n) => !['Claude run', 'Claude issue', 'Claude auto-merge', 'Claude queue'].includes(n) && !amListed.includes(n)).forEach((n) => problems.push(`the workflow list has "${n}", which claude-automerge.yml does not list as a check`));
  const crons = [...text.matchAll(/cron:\s*['"]([^'"]+)['"]/g)].map((m) => m[1].trim());
  if (crons.length !== 1 || !/^([0-5]?\d) \* \* \* \*$/.test(crons[0] || '')) problems.push(`the sweep must run hourly at a fixed minute, one cron like '17 * * * *' (found: ${crons.join(' | ') || 'none'})`);
  const jobsBlock = topBlock(lines, 'jobs');
  const jobs = jobsBlock ? children(jobsBlock.body) : [];
  if (!jobs.length) problems.push('has no job');
  jobs.forEach((job) => {
    const kids = children(job.body);
    const cond = (kids.find((c) => c.key === 'if') || { value: '' }).value;
    if (!MAIN_GATE.test(cond)) problems.push(`job "${job.key}" if: does not require github.ref == 'refs/heads/main'`);
    if (/\|\|/.test(cond)) problems.push(`job "${job.key}" if: uses ||, so its main gate could be bypassed (${cond})`);
    const tm = (kids.find((c) => c.key === 'timeout-minutes') || { value: '' }).value;
    if (!/^\d+$/.test(tm) || Number(tm) > 15) problems.push(`job "${job.key}" needs timeout-minutes of 15 or less (found: ${tm || 'none'})`);
  });
  // The job must start for every Claude run name (a label or a queue event is part of the name), on main only, and for nothing else.
  const jobIf = (jobs[0] && (children(jobs[0].body).find((c) => c.key === 'if') || {}).value) || '';
  NOTIFY_STARTS.forEach(([name, what]) => {
    const r = evalActionsExpr(jobIf, { name, branch: 'main' });
    if (r === undefined) problems.push(`the job if: could not be read as a plain Actions expression, so "${name}" cannot be checked (use only contains, startsWith, format, fromJSON, ==, !=, !, &&)`);
    else if (!r) problems.push(`the job if: does not start for ${what} ("${name}"), so that run's alert and coordinator wake would never be sent`);
  });
  // An auto-merge run that did not end in success (skipped, replaced, failed) must start nothing: the script returns at once for it.
  ['skipped', 'cancelled', 'failure'].forEach((conclusion) => {
    if (evalActionsExpr(jobIf, { name: 'Claude auto-merge', conclusion }) === true) problems.push(`the job if: starts for an auto-merge run that ended ${conclusion}, which only wastes a notifier job`);
  });
  if (evalActionsExpr(jobIf, { name: 'Claude run', conclusion: 'failure' }) === false) problems.push('the job if: does not start for a Claude run that failed, so its alert would never be sent');
  if (evalActionsExpr(jobIf, { name: 'Claude run', conclusion: 'skipped' }) === false) problems.push('the job if: does not start for a Claude run that was skipped');
  if (evalActionsExpr(jobIf, { name: 'Claude run label', ref: 'refs/heads/other' }) === true) problems.push('the job if: starts off main');
  if (evalActionsExpr(jobIf, { name: 'Some other workflow', branch: 'main' }) === true) problems.push('the job if: starts for a workflow that is neither a Claude workflow nor a check on a claude/ branch');
  // A check on a claude/ or fix/ branch of this repository starts the notifier; a fork's branch and any other branch do not.
  ['claude/', 'fix/'].forEach((prefix) => {
    const check = { name: 'Workflow guard', branch: prefix + 'x' };
    if (evalActionsExpr(jobIf, check) !== true) problems.push(`the job if: does not start for a check on a ${prefix} branch, so its finished checks would wake nobody`);
    if (evalActionsExpr(jobIf, Object.assign({ headRepo: 'someone/fork' }, check)) !== false) problems.push(`the job if: starts for a fork's ${prefix} branch`);
  });
  if (evalActionsExpr(jobIf, { name: 'Workflow guard', branch: 'chore/x' }) !== false) problems.push('the job if: starts for a check on a branch that is neither claude/ nor fix/');
  // Each ended Claude run attempt has its own concurrency group: a labeled run in a shared group would replace a waiting alert (cancel-in-progress false still drops a pending run).
  const groupLine = (((text.match(/^\s*group:\s*(.+)$/m) || [])[1] || '').match(/\$\{\{(.*)\}\}/) || [])[1] || '';
  const grp = (name, id, sha) => evalActionsExpr(groupLine, { name, id, sha });
  if (grp('Claude run', 1) === undefined) problems.push('the concurrency group could not be read as a plain Actions expression');
  else {
    const g1 = grp('Claude run step5-x', 11); const g2 = grp('Claude run other-label', 12); const g3 = grp('Claude queue schedule', 13); const g4 = grp('SitePlumb QA', 14, 'a1'.repeat(20));
    if (g1 === g2 || g1 === g3 || g1 === g4 || g1 !== grp('Claude run step5-x', 11, 'b2'.repeat(20))) problems.push('the concurrency group is not one per ended Claude run attempt (labeled runs and queue runs must each get their own, or a waiting alert is dropped)');
  }
  if (/^\s*ref:\s*\S/m.test(text)) problems.push('checks out a named ref; it must run main\'s scripts, never a pull request\'s');
  if (/actions\/checkout@/.test(text) && !/persist-credentials:\s*false/.test(text)) problems.push('the checkout must set persist-credentials: false');
  const holders = amStepBlocks(code).filter((b) => /NTFY_TOPIC/.test(b));
  if (holders.length !== 1) problems.push(`exactly one step must hold NTFY_TOPIC (found ${holders.length})`);
  holders.forEach((b) => { if (!/^\s*run:\s*node scripts\/claudeNotify\.js\s*$/m.test(b)) problems.push('the step that holds NTFY_TOPIC must run exactly: node scripts/claudeNotify.js'); });
  // Rollout step 5: this step is the one place the coordinator is woken, so it must hold the secret and the address too.
  holders.forEach((b) => {
    if (!/^\s+SITEPLUMB_WORK_READY_SECRET:\s*\$\{\{\s*secrets\.SITEPLUMB_WORK_READY_SECRET\s*\}\}\s*$/m.test(b) || !/^\s+PING_URL:\s*\$\{\{\s*vars\.SITEPLUMB_WORK_READY_URL\s*\}\}\s*$/m.test(b)) problems.push('the step that runs claudeNotify.js must hold the coordinator secret and address itself (rollout step 5: it sends the coordinator wake)');
  });
  const usedSecrets = [...new Set([...text.matchAll(/secrets\.([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]))];
  usedSecrets.filter((x) => !NOTIFY_SECRETS_OK.includes(x)).forEach((x) => problems.push(`holds the secret ${x}; the notifier may hold only ${NOTIFY_SECRETS_OK.join(' and ')}`));
  if (/secrets:\s*inherit/.test(text)) problems.push('passes every secret on (secrets: inherit)');
  // The daily test ping and every alert fall back to the coordinator webhook if ntfy fails (item 6): both must be wired.
  if (!/^\s+SITEPLUMB_WORK_READY_SECRET:\s*\$\{\{\s*secrets\.SITEPLUMB_WORK_READY_SECRET\s*\}\}\s*$/m.test(text)) problems.push('the notify step must read SITEPLUMB_WORK_READY_SECRET through an env: line, so a refused ntfy push falls back to the coordinator');
  if (!/^\s+PING_URL:\s*\$\{\{\s*vars\.SITEPLUMB_WORK_READY_URL\s*\}\}\s*$/m.test(text)) problems.push('the notify step must read the coordinator address from vars.SITEPLUMB_WORK_READY_URL (the address is not kept in this public repo)');
  code.forEach((l) => {
    if (/NTFY_TOPIC/.test(l) && /\bsecrets\./.test(l) && !/^\s+NTFY_TOPIC:\s*\$\{\{\s*secrets\.NTFY_TOPIC\s*\}\}\s*$/.test(l)) problems.push(`NTFY_TOPIC must be read only through an env: line: ${l.trim()}`);
    if (/\b(echo|printf|cat|curl)\b/.test(l) && /NTFY_TOPIC/.test(l)) problems.push(`prints or sends NTFY_TOPIC from the shell: ${l.trim()}`);
    if (/\b(echo|printf|cat|curl)\b/.test(l) && /SITEPLUMB_WORK_READY_SECRET/.test(l)) problems.push(`prints or sends the coordinator secret from the shell: ${l.trim()}`);
    if (/SITEPLUMB_WORK_READY_SECRET/.test(l) && /\bsecrets\./.test(l) && !/^\s+SITEPLUMB_WORK_READY_SECRET:\s*\$\{\{\s*secrets\.SITEPLUMB_WORK_READY_SECRET\s*\}\}\s*$/.test(l)) problems.push(`the coordinator secret must be read only through an env: line: ${l.trim()}`);
    if (/\bset\s+-[a-z]*x|xtrace/.test(l)) problems.push(`turns on shell tracing, which would print secrets: ${l.trim()}`);
    if (/\bgit\s+push\b|\bgh pr (merge|review)\b|--approve|--admin|gh workflow run|gh run (cancel|rerun)|firebase deploy/.test(l)) problems.push(`pushes, merges, approves, cancels or starts a workflow: ${l.trim()}`);
  });
  // Event data and inputs may only travel through env:. Inside a run: block they would be shell.
  let inRun = false; let runIndent = 0;
  code.forEach((l) => {
    const m = l.match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (m) { inRun = true; runIndent = m[1].length; if (/\$\{\{/.test(m[2])) problems.push(`an expression inside a run: line (pass it through env:): ${l.trim()}`); return; }
    if (inRun && indentOf(l) <= runIndent) inRun = false;
    if (inRun && /\$\{\{/.test(l)) problems.push(`an expression inside a run: block (pass it through env:): ${l.trim()}`);
  });
  const perms = topBlock(lines, 'permissions');
  const granted = perms ? children(perms.body).map((c) => `${c.key}: ${c.value}`).sort().join(', ') : '(none)';
  if (granted !== 'actions: read, checks: read, contents: read, issues: write, pull-requests: write') problems.push(`permissions must be exactly actions, checks and contents read, issues and pull-requests write (issues write is for the marker on the long-run ledger page) (found: ${granted})`);
  if (jobs.some((j) => children(j.body).some((c) => c.key === 'permissions'))) problems.push('a job widens its own permissions; keep the one top-level block');
  if (/cancel-in-progress:\s*true/.test(text)) problems.push('cancels a notify run in progress, which could drop an alert');
  return [...new Set(problems)];
}

/* claude-resume.yml: starts the one automatic retry and, hourly, the runs a usage limit blocked (notify-build-2,
 * items 3, 7 and 11). It is the only workflow allowed to start a Claude run, so it is the narrowest one:
 *   - starts only when a "Claude run" or "Claude issue" run ends (workflow_run), hourly (schedule) or by hand;
 *   - its token is exactly actions write (to start claude-run.yml and delete the request) and contents read;
 *   - it holds no secret, never checks out anything but main, runs exactly node scripts/claudeResume.js and
 *     nothing in the file starts a workflow itself (the script does, and its tests prove the limits);
 *   - event data reaches the script only through env:, runs are queued one at a time and never cancelled. */
function checkClaudeResume(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const code = lines.filter((l) => !isBlankOrComment(l)).map(stripComment);
  const text = code.join('\n');
  const problems = [];
  const uses = [...text.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)].map((m) => m[1]);
  uses.filter((u) => !/@[0-9a-f]{40}$/.test(u)).forEach((u) => problems.push(`action is not pinned to a full commit SHA: ${u}`));
  if (uses.some((u) => /anthropics\/claude-code-action/.test(u))) problems.push('runs Claude; the resume workflow is plain Node');
  const trigs = triggers(lines);
  const keys = trigs.map((x) => x.key).sort().join(',');
  if (keys !== 'schedule,workflow_dispatch,workflow_run') problems.push(`must start only on workflow_run, schedule and workflow_dispatch (found: ${keys || 'none'})`);
  const wr = trigs.find((x) => x.key === 'workflow_run');
  const wrBody = wr ? wr.body.map(stripComment).join('\n') : '';
  if (!/types:\s*\[\s*completed\s*\]/.test(wrBody)) problems.push('workflow_run must start only when a workflow is completed (types: [completed])');
  if (workflowList(wrBody).sort().join(',') !== 'Claude issue,Claude run') problems.push('workflow_run must list exactly "Claude run" and "Claude issue"');
  const crons = [...text.matchAll(/cron:\s*['"]([^'"]+)['"]/g)].map((m) => m[1].trim());
  if (crons.length !== 1 || !/^([0-5]?\d) \* \* \* \*$/.test(crons[0] || '')) problems.push(`the blocked-run check must run hourly at a fixed minute (Peter, 12/15 12:40 PM ET), one cron like '47 * * * *' (found: ${crons.join(' | ') || 'none'})`);
  const perms = topBlock(lines, 'permissions');
  const granted = perms ? children(perms.body).map((c) => `${c.key}: ${c.value}`).sort().join(', ') : '(none)';
  if (granted !== 'actions: write, contents: read') problems.push(`permissions must be exactly actions write and contents read (found: ${granted})`);
  const jobsBlock = topBlock(lines, 'jobs');
  const jobs = jobsBlock ? children(jobsBlock.body) : [];
  if (jobs.length !== 1) problems.push(`must have exactly one job (found ${jobs.length})`);
  jobs.forEach((job) => {
    const kids = children(job.body);
    const cond = (kids.find((c) => c.key === 'if') || { value: '' }).value;
    if (!MAIN_GATE.test(cond)) problems.push(`job "${job.key}" if: does not require github.ref == 'refs/heads/main'`);
    if (/\|\|/.test(cond)) problems.push(`job "${job.key}" if: uses ||, so its main gate could be bypassed (${cond})`);
    const tm = (kids.find((c) => c.key === 'timeout-minutes') || { value: '' }).value;
    if (!/^\d+$/.test(tm) || Number(tm) > 15) problems.push(`job "${job.key}" needs timeout-minutes of 15 or less (found: ${tm || 'none'})`);
    if (kids.some((c) => c.key === 'permissions')) problems.push(`job "${job.key}" sets its own permissions; keep the one top-level block`);
  });
  if (/secrets\.(?!GITHUB_TOKEN\b)[A-Za-z_]/.test(text) || /secrets:\s*inherit/.test(text)) problems.push('holds a secret; the resume workflow needs none (the job token is enough)');
  if (/^\s*ref:\s*\S/m.test(text)) problems.push('checks out a named ref; it must run main\'s script');
  if (/actions\/checkout@/.test(text) && !/persist-credentials:\s*false/.test(text)) problems.push('the checkout must set persist-credentials: false');
  if (!/^\s*run:\s*node scripts\/claudeResume\.js\s*$/m.test(text)) problems.push('the job must run exactly: node scripts/claudeResume.js');
  if (!/group:\s*claude-resume\b/.test(text) || /cancel-in-progress:\s*true/.test(text)) problems.push('runs must queue one at a time under the group claude-resume and never cancel in progress, so one request cannot start twice');
  code.forEach((l) => {
    if (/\bgh\s+workflow\b|\bgh\s+run\b|\bgit\s+push\b|\bgh pr (merge|review)\b|--approve|--admin|firebase deploy/.test(l)) problems.push(`starts, pushes, merges or approves from the workflow file (only scripts/claudeResume.js starts a run): ${l.trim()}`);
    if (/\bset\s+-[a-z]*x|xtrace/.test(l)) problems.push(`turns on shell tracing: ${l.trim()}`);
  });
  let inRun = false; let runIndent = 0;
  code.forEach((l) => {
    const m = l.match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (m) { inRun = true; runIndent = m[1].length; if (/\$\{\{/.test(m[2])) problems.push(`an expression inside a run: line (pass it through env:): ${l.trim()}`); return; }
    if (inRun && indentOf(l) <= runIndent) inRun = false;
    if (inRun && /\$\{\{/.test(l)) problems.push(`an expression inside a run: block (pass it through env:): ${l.trim()}`);
  });
  return [...new Set(problems)];
}

/* claude-queue.yml: the long-run engine (docs/plans/long-runs.md, section 2). It and claude-resume.yml are the ONLY
 * two workflows allowed to start a Claude run, and both are as narrow as that allows:
 *   - starts only from the form (workflow_dispatch), when a "Claude run" or "Claude issue" run ends (workflow_run), and
 *     once an hour (schedule, so a lost end event cannot stop the chain; the guard fails if the schedule is removed);
 *   - its token is exactly actions write (start claude-run.yml), checks read, contents read, issues write (the ledger
 *     issue) and pull-requests write (close a pull request a retry replaced). No id-token, no secret of any kind;
 *   - one job, main only, runs main's scripts/claudeQueue.js and nothing else, queued one at a time under the group
 *     claude-queue and never cancelled (a second start could double-start an item);
 *   - the form's text reaches the script through env: only, never inside a run: line. */
const QUEUE_DISPATCH_SECRET = 'CLAUDE_QUEUE_DISPATCH_TOKEN';
function checkClaudeQueue(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const code = lines.filter((l) => !isBlankOrComment(l)).map(stripComment);
  const text = code.join('\n');
  const problems = [];
  const uses = [...text.matchAll(/^\s*(?:-\s*)?uses:\s*(\S+)/gm)].map((m) => m[1]);
  uses.filter((u) => !/@[0-9a-f]{40}$/.test(u)).forEach((u) => problems.push(`action is not pinned to a full commit SHA: ${u}`));
  if (uses.some((u) => /anthropics\/claude-code-action/.test(u))) problems.push('runs Claude; the queue workflow is plain Node');
  const trigs = triggers(lines);
  const keys = trigs.map((x) => x.key).sort().join(',');
  if (keys !== 'schedule,workflow_dispatch,workflow_run') problems.push(`must start only on workflow_run, schedule and workflow_dispatch (found: ${keys || 'none'})`);
  const wr = trigs.find((x) => x.key === 'workflow_run');
  const wrBody = wr ? wr.body.map(stripComment).join('\n') : '';
  if (!/types:\s*\[\s*completed\s*\]/.test(wrBody)) problems.push('workflow_run must start only when a workflow is completed (types: [completed])');
  if (workflowList(wrBody).sort().join(',') !== 'Claude issue,Claude run,SitePlumb QA,Workflow guard') problems.push('workflow_run must list exactly "Claude run", "Claude issue", "SitePlumb QA" and "Workflow guard" (a run started with the job token sends no event, so a pull request check ending is what wakes the chain; Workflow guard runs on every pull request, QA only when app files change)');
  const crons = [...text.matchAll(/cron:\s*['"]([^'"]+)['"]/g)].map((m) => m[1].trim());
  if (crons.length !== 1 || !/^([0-5]?\d)(,[0-5]?\d)* \* \* \* \*$/.test(crons[0] || '') || /^(0|00)(,|\s)/.test(crons[0] || '')) problems.push(`the engine needs a backup pass at fixed minutes off the top of the hour so a lost end event cannot stop the chain, one cron like '17,47 * * * *' (found: ${crons.join(' | ') || 'none'})`);
  const modeOpts = (text.match(/mode:[\s\S]*?options:\s*\[([^\]]*)\]/) || [, ''])[1].split(',').map((x) => x.trim().replace(/^['"]|['"]$/g, '')).filter(Boolean).sort().join(',');
  if (modeOpts !== 'plan only,start,tick') problems.push(`the form's mode must offer exactly start, plan only and tick, so Peter can move an open run forward by hand (found: ${modeOpts || 'none'})`);
  if (/items:[\s\S]*?required:\s*true/.test((text.match(/inputs:[\s\S]*?(?=\n {6}window:)/) || [''])[0])) problems.push('the items input must not be required, since mode tick needs none (the script refuses empty items for start and plan only)');
  const perms = topBlock(lines, 'permissions');
  const granted = perms ? children(perms.body).map((c) => `${c.key}: ${c.value}`).sort().join(', ') : '(none)';
  if (granted !== 'actions: write, checks: read, contents: read, issues: write, pull-requests: write') problems.push(`permissions must be exactly actions write, checks read, contents read, issues write and pull-requests write (found: ${granted})`);
  const jobsBlock = topBlock(lines, 'jobs');
  const jobs = jobsBlock ? children(jobsBlock.body) : [];
  if (jobs.length !== 1) problems.push(`must have exactly one job (found ${jobs.length})`);
  jobs.forEach((job) => {
    const kids = children(job.body);
    const cond = (kids.find((c) => c.key === 'if') || { value: '' }).value;
    if (!MAIN_GATE.test(cond)) problems.push(`job "${job.key}" if: does not require github.ref == 'refs/heads/main'`);
    if (/\|\|/.test(cond)) problems.push(`job "${job.key}" if: uses ||, so its main gate could be bypassed (${cond})`);
    const tm = (kids.find((c) => c.key === 'timeout-minutes') || { value: '' }).value;
    if (!/^\d+$/.test(tm) || Number(tm) > 15) problems.push(`job "${job.key}" needs timeout-minutes of 15 or less (found: ${tm || 'none'})`);
    if (kids.some((c) => c.key === 'permissions')) problems.push(`job "${job.key}" sets its own permissions; keep the one top-level block`);
  });
  // The ONE secret allowed is the narrow dispatch token, and only as DISPATCH_TOKEN (it starts claude-run.yml so that run's end wakes the queue).
  const secretUses = [...text.matchAll(/secrets\.([A-Za-z_][A-Za-z0-9_]*)/g)].map((m) => m[1]).filter((n) => n !== 'GITHUB_TOKEN');
  if (secretUses.some((n) => n !== QUEUE_DISPATCH_SECRET) || /secrets:\s*inherit/.test(text)) problems.push('holds a secret other than CLAUDE_QUEUE_DISPATCH_TOKEN; the queue workflow may hold only that narrow dispatch token (never the Claude login, the push token, a webhook, the phone topic or a deploy key)');
  if (secretUses.length && !/^\s*DISPATCH_TOKEN:\s*\$\{\{\s*secrets\.CLAUDE_QUEUE_DISPATCH_TOKEN\s*\|\|\s*github\.token\s*\}\}\s*$/m.test(text)) problems.push('CLAUDE_QUEUE_DISPATCH_TOKEN must be passed only as DISPATCH_TOKEN: ${{ secrets.CLAUDE_QUEUE_DISPATCH_TOKEN || github.token }} (the job token is the fallback)');
  if (/^\s*GH_TOKEN:/m.test(text) && !/^\s*GH_TOKEN:\s*\$\{\{\s*github\.token\s*\}\}\s*$/m.test(text)) problems.push('GH_TOKEN must stay the job token (github.token); the dispatch token is used only to start claude-run.yml');
  if (/^\s*ref:\s*\S/m.test(text)) problems.push('checks out a named ref; it must run main\'s script');
  if (/actions\/checkout@/.test(text) && !/persist-credentials:\s*false/.test(text)) problems.push('the checkout must set persist-credentials: false');
  if (!/^\s*run:\s*node scripts\/claudeQueue\.js\s*$/m.test(text)) problems.push('the job must run exactly: node scripts/claudeQueue.js');
  if (!/group:\s*claude-queue\b/.test(text) || /cancel-in-progress:\s*true/.test(text)) problems.push('runs must queue one at a time under the group claude-queue and never cancel in progress, so one item cannot start twice');
  code.forEach((l) => {
    if (/\bgh\s+workflow\b|\bgh\s+run\b|\bgit\s+push\b|\bgh pr (merge|review)\b|--approve|--admin|firebase deploy/.test(l)) problems.push(`starts, pushes, merges or approves from the workflow file (only scripts/claudeQueue.js starts a run): ${l.trim()}`);
    if (/\bset\s+-[a-z]*x|xtrace/.test(l)) problems.push(`turns on shell tracing: ${l.trim()}`);
  });
  let inRun = false; let runIndent = 0;
  code.forEach((l) => {
    const m = l.match(/^(\s*)(?:-\s+)?run:\s*(.*)$/);
    if (m) { inRun = true; runIndent = m[1].length; if (/\$\{\{/.test(m[2])) problems.push(`an expression inside a run: line (pass it through env:): ${l.trim()}`); return; }
    if (inRun && indentOf(l) <= runIndent) inRun = false;
    if (inRun && /\$\{\{/.test(l)) problems.push(`an expression inside a run: block (pass it through env:): ${l.trim()}`);
  });
  return [...new Set(problems)];
}

/* Only claude-resume.yml and claude-queue.yml (through scripts/claudeResume.js and scripts/claudeQueue.js) may start a
 * Claude run. Reads every workflow and every script as text. `files` is { name: text }. */
const RUN_STARTERS_WF = ['claude-resume.yml', 'claude-queue.yml'];
const RUN_STARTERS_JS = ['scripts/claudeResume.js', 'scripts/claudeQueue.js'];
function checkRunStarters(workflowsRaw, scriptsRaw) {
  const problems = [];
  const live = (text, re) => String(text).split('\n').filter((l) => !re.test(l)).join('\n');   // comments are not starts
  const workflows = {}; Object.keys(workflowsRaw).forEach((k) => { workflows[k] = live(workflowsRaw[k], /^\s*(#|$)/); });
  const scripts = {}; Object.keys(scriptsRaw).forEach((k) => { scripts[k] = live(scriptsRaw[k], /^\s*(\/\/|\*|\/\*|$)/); });
  Object.keys(workflows).forEach((name) => {
    if (RUN_STARTERS_WF.includes(name)) return;
    if (/scripts\/claude(Resume|Queue)\.js/.test(workflows[name])) problems.push(`${name} runs a script that starts Claude runs; only ${RUN_STARTERS_WF.join(' and ')} may`);
    if (/\bgh\s+workflow\s+run\s+claude-run\.yml/.test(workflows[name])) problems.push(`${name} starts a Claude run; only ${RUN_STARTERS_WF.join(' and ')} may`);
  });
  // The two starters must build the dispatch body with inputsBody (scripts/lib/dispatchInputs.js): every input a string. A raw
  // JSON.stringify body sent a JSON true for retry, and GitHub refused both the queue's and the resume job's start.
  RUN_STARTERS_JS.forEach((name) => {
    if (!(name in scripts) || !/'workflow',\s*'run'/.test(scripts[name])) return;
    if (!/inputsBody\(/.test(scripts[name]) || /JSON\.stringify\(\{\s*prompt/.test(scripts[name])) problems.push(`${name} must build the start body with inputsBody (every input a string), not JSON.stringify`);
  });
  Object.keys(scripts).forEach((name) => {
    if (RUN_STARTERS_JS.includes(name) || /\.test\.(js|mjs)$/.test(name)) return;
    if (/'workflow',\s*'run',\s*(?:'claude-run\.yml'|RUN_WORKFLOW)/.test(scripts[name]) || /\bgh\s+workflow\s+run\s+claude-run\.yml/.test(scripts[name])) problems.push(`${name} starts a Claude run; only ${RUN_STARTERS_JS.join(' and ')} may`);
  });
  return problems;
}

/* A newer push cancels the branch's older run; each main run gets its own group, so none is cancelled or dropped. qa.yml
 * (issue 465) and money.yml (issue 588) use the same block. */
const queueOk = (src, prefix) => new RegExp("^concurrency:\\n  group: " + prefix + "-\\$\\{\\{ github\\.ref == 'refs/heads/main' && github\\.run_id \\|\\| github\\.ref \\}\\}\\n  cancel-in-progress: \\$\\{\\{ github\\.ref != 'refs/heads/main' \\}\\}$", 'm').test(src.replace(/\r\n/g, '\n'));

/* money.yml (notify-build-2, item 14): the report-only mutation run (the Stryker ledger step, about 55 minutes in one job)
 * runs nightly and by hand, never on a push. Same thresholds, still report only. The ledger part is cut into the slices of
 * money-checks/ledger.cjs, one job each (mutation-slice), and the mutation job joins them and fails when one is missing. */
const LEDGER_SLICES = require('../money-checks/ledger.cjs').SLICES.length;
function checkMoney(src) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const code = lines.filter((l) => !isBlankOrComment(l)).map(stripComment);
  const problems = [];
  const trigs = triggers(lines);
  const keys = trigs.map((x) => x.key);
  if (!keys.includes('schedule')) problems.push('the mutation job needs a nightly schedule');
  if (!keys.includes('workflow_dispatch')) problems.push('the mutation job needs workflow_dispatch');
  const crons = [...code.join('\n').matchAll(/cron:\s*['"]([^'"]+)['"]/g)].map((m) => m[1].trim());
  if (crons.length !== 1 || !/^[0-5]?\d ([0-9]|1\d|2[0-3]) \* \* \*$/.test(crons[0] || '')) problems.push(`mutation must run once a night, one cron like '23 7 * * *' (found: ${crons.join(' | ') || 'none'})`);
  const jobsBlock = topBlock(lines, 'jobs');
  const jobs = jobsBlock ? children(jobsBlock.body) : [];
  const jobOf = (k) => jobs.find((j) => j.key === k);
  const textOf = (j) => j.body.filter((l) => !isBlankOrComment(l)).map(stripComment).join('\n');
  ['mutation-slice', 'mutation'].forEach((n) => {
    const j = jobOf(n);
    if (!j) { problems.push(`has no ${n} job`); return; }
    const cond = (children(j.body).find((c) => c.key === 'if') || { value: '' }).value;
    if (!/github\.event_name\s*==\s*'schedule'/.test(cond) || !/github\.event_name\s*==\s*'workflow_dispatch'/.test(cond) || /push/.test(cond)) problems.push(`the ${n} job must run only on schedule or workflow_dispatch (if: github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'), never on a push`);
    if (/continue-on-error:\s*false/.test(textOf(j))) problems.push('mutation must stay report only');
  });
  ['flows', 'types'].forEach((n) => {
    const j = jobOf(n);
    if (!j) problems.push(`the ${n} job is missing`);
    else if (/github\.event_name/.test(((children(j.body).find((c) => c.key === 'if') || { value: '' }).value))) problems.push(`the ${n} job must keep running on every push (it is blocking); only mutation moves`);
  });
  /* issue 588 */
  if (!queueOk(src, 'money')) problems.push('money.yml needs the concurrency block of qa.yml (group money-...): older runs of a branch are cancelled, a main run never');
  const env = topBlock(lines, 'env');
  if (!env || !env.body.some((l) => /^\s+PUPPETEER_SKIP_DOWNLOAD:\s*'1'/.test(l))) problems.push("money.yml must set PUPPETEER_SKIP_DOWNLOAD: '1' for every job (top-level env): none of them opens Chrome");
  const flows = jobOf('flows');
  if (!flows || !/run:\s*node scripts\/ledger-props\.test\.js\s*$/m.test(textOf(flows))) problems.push('the flows job must run node scripts/ledger-props.test.js');
  const props = jobOf('sync-props');
  if (!props || !/run:\s*node scripts\/sync-props\.test\.js\s*$/m.test(textOf(props))) problems.push('the nightly sync-props job must run node scripts/sync-props.test.js');
  else if ((children(props.body).find((c) => c.key === 'if') || { value: '' }).value !== "github.event_name == 'schedule' || github.event_name == 'workflow_dispatch'" || /continue-on-error|PROPS_RUNS/.test(textOf(props))) problems.push('the sync-props job must run nightly and by hand, with all its sequences, and fail when one breaks a promise');
  const mut = jobOf('mutation');
  const cut = jobOf('mutation-slice');
  if (!mut || !cut) return problems;
  const st = textOf(cut);
  const mt = textOf(mut);
  const list = ((/slice:\s*\[([^\]]*)\]/.exec(st) || [, ''])[1]).split(',').map((x) => x.trim()).filter(Boolean);
  const want = Array.from({ length: LEDGER_SLICES }, (_, k) => String(k + 1));
  if (list.join() !== want.join()) problems.push(`the slice matrix must be every slice of money-checks/ledger.cjs, 1 to ${LEDGER_SLICES} (found: ${list.join(',') || 'none'})`);
  if (!/fail-fast:\s*false/.test(st)) problems.push('the slice matrix needs fail-fast: false, so one failed slice does not cancel the others');
  if (!/MONEY_LEDGER_SLICE:\s*\$\{\{\s*matrix\.slice\s*\}\}/.test(st)) problems.push('the slice job must pass MONEY_LEDGER_SLICE: ${{ matrix.slice }} to Stryker');
  const paperAt = /if:\s*matrix\.slice == (\d+)\s*\n\s*run:\s*npx stryker run money-checks\/stryker\.paper\.mjs/.exec(st);
  if (!paperAt || !want.includes(paperAt[1]) || !/stryker run money-checks\/stryker\.ledger\.mjs/.test(st)) problems.push('mutation must still run both Stryker configs: the paper trail in one slice (if: matrix.slice == N) and the ledger in every slice');
  if (!/needs:\s*\[\s*mutation-slice\s*\]/.test(mt) || !/!cancelled\(\)/.test(mt)) problems.push('the mutation job must need mutation-slice and still run (!cancelled()) when a slice failed, so the night is red and not skipped');
  if (!/node money-checks\/mutation-merge\.mjs/.test(mt) || !/node money-checks\/mutation-report\.cjs "\$MONEY_REPORTS\/paper\.json" "\$MONEY_REPORTS\/ledger\.json"/.test(mt)) problems.push('the mutation job must join the slices and print the report of both runs (same thresholds)');
  if (!isReportOnly('mutation') || !isReportOnly('mutation slice 1 of ' + LEDGER_SLICES) || !/name: mutation slice \$\{\{ matrix\.slice \}\} of /.test(st)) problems.push('the mutation jobs must be named so scripts/lib/reportOnly.js knows them as report only');
  return problems;
}

/* qa.yml and the sim (issues 249, 250 and 584): the sim runs once per push, as parts side by side on one machine that
   together run every block, and the job named `ritual` (a required check) only passes when the sim and both browser legs
   passed, the gate saw every part, and the legs between them ran QA_FLOOR qa.js checks. Also
   claude-run.yml tells a run not to run the full sim a second time. The job named `engines` is a gate too: it only passes
   when every engine lane job passed, the lane jobs between them run every lane of app/qa-smoke.js once, and the checks add
   up to ENGINE_FLOOR or more. */
const ENGINE_FLOOR = 457;   // checks the one engines job ran before it was split (12/25/2026)
const QA_FLOOR = 172;   // checks the one qa.js run had before the browser job was split in two legs (12/26/2026)
const SIM_PARTS = require('./simShard.js').DEFAULT_PARTS;   // how many parts `npm run sim` runs, here and in CI
const QA_SRC = fs.readFileSync(path.join(__dirname, '..', 'app', 'qa.js'), 'utf8');
const qaHalves = (src) => { const m = /^const KEYS=\[([^\]]*)\];/m.exec(src); return m ? [...m[1].matchAll(/'([a-z]+)'/g)].map((x) => x[1]) : []; };
const QA_SMOKE = fs.readFileSync(path.join(__dirname, '..', 'app', 'qa-smoke.js'), 'utf8');
const laneKeys = (smoke) => [...new Set([...smoke.matchAll(/^\s*\['([a-z]+)',\s*\(\)=>/gm)].map((m) => m[1]))];
function checkEngines(body, smoke) {
  const problems = [];
  const lanes = body('engine-lanes');
  const gate = body('engines');
  if (!/fail-fast:\s*false/.test(lanes)) problems.push('the engine lane matrix needs fail-fast: false, so one failed lane does not cancel the others');
  if (!/\bnode qa-smoke\.js\b/.test(lanes) || !/QA_ONLY:\s*\$\{\{\s*matrix\.only\s*\}\}/.test(lanes) || !/QA_COUNTS:/.test(lanes) || !/if-no-files-found:\s*error/.test(lanes)) problems.push('each engine lane job must run node qa-smoke.js with QA_ONLY: ${{ matrix.only }} and upload its QA_COUNTS file');
  const want = laneKeys(smoke);
  const got = [...lanes.matchAll(/\bonly:\s*'([^']*)'/g)].flatMap((m) => m[1].split(',').map((x) => x.trim()));
  if (!want.length || got.slice().sort().join() !== want.slice().sort().join()) problems.push(`the engine lane matrix must run every lane of app/qa-smoke.js exactly once (smoke: ${want.join(',') || 'none'}; matrix: ${got.join(',') || 'none'})`);
  if (!/needs:\s*\[\s*engine-lanes\s*\]/.test(gate)) problems.push('the engines job must need engine-lanes');
  if (!/if:\s*(\$\{\{\s*always\(\)\s*\}\}|always\(\))/.test(gate)) problems.push('the engines job must use if: always(), so a failed lane is reported as a failure, not skipped');
  if (!/needs\.engine-lanes\.result/.test(gate) || !/test "\$LANES" = success/.test(gate)) problems.push('the engines job must check that every engine lane finished with success');
  const floor = /engineGate\.js engine-counts (\d+)/.exec(gate);
  if (!floor || Number(floor[1]) < ENGINE_FLOOR) problems.push(`the engines gate must count the checks with a floor of ${ENGINE_FLOOR} or more (found: ${floor ? floor[1] : 'none'})`);
  return problems;
}
function checkQa(src, crSrc, otherSims, smoke = QA_SMOKE, qaSrc = QA_SRC) {
  const lines = src.replace(/\r\n/g, '\n').split('\n');
  const code = lines.filter((l) => !isBlankOrComment(l)).map(stripComment);
  const text = code.join('\n');
  const problems = [];
  const jobsBlock = topBlock(lines, 'jobs');
  const jobs = jobsBlock ? children(jobsBlock.body) : [];
  const job = (k) => jobs.find((j) => j.key === k);
  const body = (k) => (job(k) ? job(k).body.filter((l) => !isBlankOrComment(l)).map(stripComment).join('\n') : '');
  ['sim', 'browser', 'ritual', 'engine-lanes', 'engines'].forEach((k) => { if (!job(k)) problems.push(`qa.yml needs a ${k} job (ritual and engines are required checks, so their names cannot change)`); });
  checkEngines(body, smoke).forEach((p) => problems.push(p));
  ['ritual', 'engines'].forEach((k) => { if (job(k) && /^\s{4}name:/m.test(body(k))) problems.push(`the ${k} job must not have a name: line, so its check name stays "${k}"`); });
  // the sim runs once: exactly one run: line mentions the sim, and it is `npm run sim` (every part side by side, then the gate)
  const simRuns = code.filter((l) => /\brun:/.test(l) && /sim\.js|npm run sim|simShard\.js/.test(l));
  const simStep = code.filter((l) => /\brun:\s*npm run sim\s*$/.test(l));
  if (simRuns.length !== 1 || simStep.length !== 1) problems.push(`the sim must run in exactly one step, "npm run sim" (found ${simRuns.length} sim steps)`);
  if (!/\brun:\s*npm run sim\s*$/m.test(body('sim'))) problems.push('the sim step must be in the sim job');
  if (/sim\.js|npm run sim/.test(body('browser')) || /sim\.js|npm run sim/.test(body('ritual'))) problems.push('the sim must not also run in the browser or ritual job');
  // every part on one machine: no matrix in the sim job, its check lists are kept and uploaded, and the gate counts the parts
  if (/\bmatrix:/.test(body('sim'))) problems.push('the sim runs every part on one machine, so the sim job must have no matrix');
  if (!/SIM_KEEP:\s*\S+/.test(body('sim')) || !/upload-artifact/.test(body('sim')) || !/name:\s*sim-labels\s*$/m.test(body('sim')) || !/if-no-files-found:\s*error/.test(body('sim'))) problems.push("the sim job must keep the parts' check lists (SIM_KEEP) and upload them as sim-labels, or the ritual gate has nothing to read");
  // a re-run replaces the first try's lists, so the gate judges the newest attempt (issue 588)
  if (!/overwrite:\s*true/.test(body('sim'))) problems.push("the sim-labels upload needs overwrite: true, so a re-run replaces the first try's lists and the gate judges the newest attempt");
  const gate = /simShardGate\.js sim-labels (\d+)/.exec(body('ritual'));
  if (!gate || Number(gate[1]) !== SIM_PARTS) problems.push(`the ritual gate must check the same N parts that npm run sim runs (scripts/simShard.js says ${SIM_PARTS}, gate ${gate ? gate[1] : 'none'})`);
  if (!/name:\s*sim-labels\s*$/m.test(body('ritual'))) problems.push('the ritual job must download the sim-labels artifact before it runs the gate');
  // the browser job: two legs side by side; the halves of app/qa.js run once each, and the legs add up to the floor
  const bb = body('browser');
  const halves = qaHalves(qaSrc);
  const only = [...bb.matchAll(/\bonly:\s*'([^']*)'/g)].flatMap((x) => x[1].split(',').map((v) => v.trim()));
  const legs = [...bb.matchAll(/\bleg:\s*([a-z]+)\b/g)].map((x) => x[1]);
  if (!/fail-fast:\s*false/.test(bb)) problems.push('the browser matrix needs fail-fast: false, so one failed leg does not hide the other');
  if (legs.length !== 2 || new Set(legs).size !== 2) problems.push(`the browser job must run in exactly two legs (found: ${legs.join(',') || 'none'})`);
  if (!halves.length || only.slice().sort().join() !== halves.slice().sort().join()) problems.push(`the browser legs must run every half of app/qa.js exactly once (qa.js: ${halves.join(',') || 'none'}; legs: ${only.join(',') || 'none'})`);
  if (!/QA_ONLY:\s*\$\{\{\s*matrix\.only\s*\}\}/.test(bb) || !/QA_COUNTS:\s*qa-\$\{\{\s*matrix\.only\s*\}\}\.json/.test(bb) || !/\bnode qa\.js\b/.test(bb) || !/path:\s*app\/qa-\$\{\{\s*matrix\.only\s*\}\}\.json/.test(bb) || !/name:\s*qa-counts-\$\{\{\s*matrix\.only\s*\}\}/.test(bb) || !/if-no-files-found:\s*error/.test(bb)) problems.push('each browser leg must run node qa.js with QA_ONLY: ${{ matrix.only }} and upload its QA_COUNTS file');
  if (!/name:\s*qa-shots-\$\{\{\s*matrix\.leg\s*\}\}/.test(bb)) problems.push('each browser leg must upload its screenshots under its own name (qa-shots-${{ matrix.leg }}); one name for both legs fails the second upload');
  // the steps that must run once, not in both legs (and not in neither): each has an if: for exactly one leg
  const bsteps = bb.split(/\n(?=      - )/);
  [['node breakit.js', 'b'], ['node subfilter.js', 'a'], ['node scripts/siteScroll.js', 'b'], ['node --check plumb.js', 'a'], ['scripts/build-site.sh', 'a']].forEach(([cmd, leg]) => {
    const st = bsteps.filter((x) => x.includes(cmd));
    if (st.length !== 1 || !new RegExp(`\\bif:\\s*matrix\\.leg == '${leg}'`).test(st[0])) problems.push(`the browser step that runs "${cmd}" must run once, in leg ${leg} only (if: matrix.leg == '${leg}')`);
  });
  // the ritual gate adds the legs' counts up
  const qaGate = /engineGate\.js qa-counts (\d+)/.exec(body('ritual'));
  if (!qaGate || Number(qaGate[1]) < QA_FLOOR) problems.push(`the ritual job must fail when the two legs ran fewer than ${QA_FLOOR} qa.js checks (engineGate.js qa-counts N, found: ${qaGate ? qaGate[1] : 'none'})`);
  if (!/pattern:\s*qa-counts-\*/.test(body('ritual'))) problems.push('the ritual job must download the legs\' qa-counts-* files before it counts them');
  // the ritual job joins everything
  const rb = body('ritual');
  if (!/needs:\s*\[\s*(sim\s*,\s*browser|browser\s*,\s*sim)\s*\]/.test(rb)) problems.push('the ritual job must need both sim and browser');
  if (!/if:\s*(\$\{\{\s*always\(\)\s*\}\}|always\(\))/.test(rb)) problems.push('the ritual job must use if: always(), so a failed job before it is reported as a failure, not skipped');
  if (!/needs\.sim\.result/.test(rb) || !/needs\.browser\.result/.test(rb) || !/= success/.test(rb)) problems.push('the ritual job must check that sim and browser both finished with success');
  if (/continue-on-error/.test(text)) problems.push('qa.yml must not use continue-on-error');
  // nothing from the old ritual job went missing
  ['node subfilter.js', 'node breakit.js', 'node qa.js', 'node --check plumb.js', 'scripts/build-site.sh'].forEach((x) => { if (!text.includes(x)) problems.push(`qa.yml no longer runs "${x}"`); });
  ['sim', 'browser'].forEach((k) => { if (!/npm ci --no-audit --no-fund/.test(body(k)) || !/cache:\s*'?npm'?/.test(body(k))) problems.push(`the ${k} job installs with npm ci and keeps the npm cache (setup-node cache: npm)`); });
  // nowhere else runs the sim
  (otherSims || []).forEach((f) => problems.push(`${f} runs the sim too, so it would run twice`));
  // a Claude run must not run the full sim a second time
  if (crSrc != null && !/do not run it yourself/.test(crSrc.replace(/\s+/g, ' '))) problems.push('claude-run.yml must tell a run not to run the full sim, it runs once in QA');
  // and the sim it describes is the one npm run sim runs: N parts, about 3 minutes, never the old 4 shards in 9 minutes
  if (crSrc != null) {
    const said = crSrc.replace(/\s+/g, ' ');
    const current = [`npm run sim, about 3 minutes`, `as ${SIM_PARTS} parts side by side`, `node scripts/simShard.js N/${SIM_PARTS}.`];
    if (!current.every((x) => said.includes(x)) || /about 9 minutes|\b4 (parallel )?shards|simShard\.js N\/4\b/.test(said)) problems.push(`claude-run.yml must describe the sim as ${SIM_PARTS} parts in about 3 minutes (${current.join(' | ')})`);
  }
  return problems;
}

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
    environment: live-keys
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
t('self-test: a live key with no environment is caught (a branch could edit out the gate)',
  checkWorkflow('fixture', F1_FIXED.replace('    environment: live-keys\n', '')).some((p) => /names no main-only environment/.test(p)));
t('self-test: a live key on push to main only still needs the environment',
  checkWorkflow('fixture', F1_FIXED.replace('  workflow_dispatch:\n', '').replace("    if: github.ref == 'refs/heads/main'\n", '').replace('    environment: live-keys\n', '')).some((p) => /names no main-only environment/.test(p)));
t('self-test: an environment that is not main-only is caught',
  checkWorkflow('fixture', F1_FIXED.replace('environment: live-keys', 'environment: staging')).some((p) => /names no main-only environment/.test(p)));
t('self-test: an environment picked by expression is caught',
  checkWorkflow('fixture', F1_FIXED.replace('environment: live-keys', 'environment: ${{ inputs.env }}')).some((p) => /names no main-only environment/.test(p)));
t('self-test: the environment as name: below environment: passes',
  checkWorkflow('fixture', F1_FIXED.replace('    environment: live-keys\n', "    environment:\n      name: 'live-keys'\n")).length === 0);
t('self-test: a live key in the top-level env: is caught',
  checkWorkflow('fixture', F1_FIXED.replace('permissions:\n', 'env:\n  K: ${{ secrets.STRIPE_SECRET_KEY }}\npermissions:\n')).some((p) => /top-level env: reads a live key/.test(p)));
t('self-test: toJSON(secrets) with no gate and no environment is caught',
  (() => { const p = checkWorkflow('fixture', F1_FIXED.replace("    if: github.ref == 'refs/heads/main'\n    environment: live-keys\n", '').replace('${{ secrets.FIREBASE_SERVICE_ACCOUNT_PLUMB }}', '${{ toJSON(secrets) }}')); return p.some((x) => /no if: gate/.test(x)) && p.some((x) => /names no main-only environment/.test(x)); })());
t("self-test: secrets['X'] with no environment is caught",
  checkWorkflow('fixture', F1_FIXED.replace('    environment: live-keys\n', '').replace('secrets.FIREBASE_SERVICE_ACCOUNT_PLUMB', "secrets['FIREBASE_SERVICE_ACCOUNT_PLUMB']")).some((p) => /names no main-only environment/.test(p)));
t('self-test: a tooling secret alone needs no environment',
  checkWorkflow('fixture', F1_FIXED.replace('    environment: live-keys\n', '').replace('secrets.FIREBASE_SERVICE_ACCOUNT_PLUMB', 'secrets.NTFY_TOPIC')).length === 0);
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
t('claude-run.yml: the Claude step allows the github-actions bot (queue and resume start it as that actor), and only that bot',
  checkClaudeRun(crSrc).filter((p) => /allowed_bots/.test(p)).length === 0);
t('self-test: claude-run with no allowed_bots (a queue-started run is refused as a bot) is caught',
  crBreak(/\n\s+allowed_bots:[^\n]*/, '').some((p) => /no allowed_bots/.test(p)));
t('self-test: claude-run allowing every bot is caught',
  crBreak(/(allowed_bots:).*/, "$1 '*'").some((p) => /only the github-actions bot/.test(p)));
t('self-test: claude-run allowing a second bot is caught',
  crBreak(/(allowed_bots:).*/, '$1 github-actions,dependabot').some((p) => /only the github-actions bot/.test(p)));
t('self-test: claude-run with a step that pushes to main is caught',
  crBreak('git switch -c "$BRANCH"', 'git push origin HEAD:main').some((p) => /pushes to main/.test(p)));

const dirForUrlScan = path.join(__dirname, '..', '.github', 'workflows');
/* The done ping, the run limits and the saved work in claude-run.yml. */
t('claude-run.yml: sends nothing itself, stops inside the limits, saves unfinished work', checkClaudePing(crSrc).length === 0);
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
  crBreak('run: node scripts/claudeRunOpenPr.js', 'run: echo ${{ needs.claude.outputs.final_message }}').some((p) => /outside an outputs: or env: line/.test(p)));
/* Rollout step 5: claude-run.yml sends nothing. The old ping job, put back in any shape, is caught. */
const PING_JOB_BACK = `
  ping:
    needs: [claude, openpr, retry]
    if: always() && github.ref == 'refs/heads/main'
    runs-on: ubuntu-latest
    timeout-minutes: 40
    steps:
      - name: Send the one done ping
        env:
          SITEPLUMB_WORK_READY_SECRET: \${{ secrets.SITEPLUMB_WORK_READY_SECRET }}
          PING_URL: \${{ vars.SITEPLUMB_WORK_READY_URL }}
        run: node scripts/workReadyPing.js
`;
const crWith = (extra) => checkClaudeRun(crSrc.replace(/\n*$/, '\n') + extra);
t('claude-run.yml has no ping job (rollout step 5: claude-notify.yml is the one sender)', !/^  ping:/m.test(crSrc) && !/SITEPLUMB_WORK_READY_SECRET|workReadyPing/.test(crSrc));
t('self-test: a ping job put back in claude-run.yml is caught',
  crWith(PING_JOB_BACK).some((p) => /still has a ping job/.test(p)));
t('self-test: any job reading the coordinator secret or the ping script in claude-run.yml is caught',
  crWith(PING_JOB_BACK.replace('  ping:', '  notifyme:')).some((p) => /job "notifyme" reads the coordinator secret/.test(p)));
t('self-test: the coordinator secret handed to the Claude job is caught',
  crBreak('          RUN_ID: ${{ github.run_id }}\n', '          RUN_ID: ${{ github.run_id }}\n          SITEPLUMB_WORK_READY_SECRET: ${{ secrets.SITEPLUMB_WORK_READY_SECRET }}\n').some((p) => /reads the coordinator secret/.test(p)));
t('self-test: the ntfy topic anywhere in claude-run.yml is caught',
  crBreak('          RUN_ID: ${{ github.run_id }}\n', '          RUN_ID: ${{ github.run_id }}\n          NTFY_TOPIC: ${{ secrets.NTFY_TOPIC }}\n').some((p) => /names NTFY_TOPIC|reads the coordinator secret/.test(p)));
t('self-test: the push token on a ping job is caught',
  crWith(PING_JOB_BACK.replace('        env:\n', '        env:\n          GH_TOKEN: ${{ secrets.CLAUDE_PUSH_TOKEN }}\n')).some((p) => /"ping" holds CLAUDE_PUSH_TOKEN/.test(p)));
t('self-test: the webhook address written into the workflow is caught',
  crBreak('          RUN_ID: ${{ github.run_id }}\n', '          RUN_ID: ${{ github.run_id }}\n          PING_URL: https://api2.cursor.sh/automations/webhook/x\n').some((p) => /public/.test(p)));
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
t('self-test: claude-run without the openpr job is caught',
  crBreak('\n  openpr:\n', '\n  openpr2:\n').some((p) => /no openpr job/.test(p)));
t('self-test: the openpr job without if: always() is caught',
  crBreak(/(\n  openpr:\n    needs: claude\n    if: )always\(\) && /, '$1').some((p) => /openpr job must run with if: always/.test(p)));
t('self-test: the openpr job not waiting for the Claude job is caught',
  crBreak(/(\n  openpr:\n)    needs: claude\n/, '$1').some((p) => /needs: claude/.test(p)));
t('self-test: the openpr job checking out Claude\'s branch is caught',
  crBreak(/(\n  openpr:[\s\S]*?persist-credentials: false)/, '$1\n          ref: ${{ needs.claude.outputs.branch }}').some((p) => /openpr job checks out a named ref/.test(p)));
t('self-test: the openpr job running Claude is caught',
  crBreak('run: node scripts/claudeRunOpenPr.js', 'uses: anthropics/claude-code-action@bbf0250c9672175517039bce8e01e0ec1dfc7b23\n        run: node scripts/claudeRunOpenPr.js').some((p) => /share a runner/.test(p)));
t('self-test: the openpr step with only the job token is caught',
  crBreak('${{ secrets.CLAUDE_PUSH_TOKEN || github.token }}', '${{ github.token }}').some((p) => /push token with the job token as fallback/.test(p)));
t('self-test: the openpr step with no fallback is caught',
  crBreak('${{ secrets.CLAUDE_PUSH_TOKEN || github.token }}', '${{ secrets.CLAUDE_PUSH_TOKEN }}').some((p) => /fallback/.test(p)));
t('self-test: the push token on the Claude job is caught',
  crBreak('          RUN_ID: ${{ github.run_id }}\n', '          RUN_ID: ${{ github.run_id }}\n          GH_TOKEN: ${{ secrets.CLAUDE_PUSH_TOKEN }}\n').some((p) => /only the "Arm the push credential" step/.test(p)));
t('claude-run.yml: the push credential is armed by one step before Claude, with the fallback, and never printed', checkClaudePing(crSrc).filter((p) => /push step|push credential|push token|Arm the push/.test(p)).length === 0);
t('self-test: the push step missing is caught', crBreak('id: pushauth', 'id: other').some((p) => /no "Arm the push credential" step/.test(p)));
t('self-test: the push token read by the Claude step is caught',
  crBreak("          CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1'", "          CLAUDE_CODE_DISABLE_BACKGROUND_TASKS: '1'\n          X: ${{ secrets.CLAUDE_PUSH_TOKEN }}").some((p) => /only the "Arm the push credential" step/.test(p)));
t('self-test: the push step with no fallback for an empty secret is caught',
  crBreak('[ -z "$PUSH_TOKEN" ]', '[ -n "$PUSH_TOKEN" ]').some((p) => /fall back to the current credential/.test(p)));
t('self-test: the push token echoed is caught',
  crBreak('          sudo install -d -m 0755', '          echo "$PUSH_TOKEN"\n          sudo install -d -m 0755').some((p) => /used in one place only|prints the token/.test(p)));
t('self-test: the push token written to GITHUB_ENV is caught',
  crBreak('            echo "CLAUDE_PUSH_ARMED=1"', '            echo "CLAUDE_PUSH_ARMED=1"\n            echo "T=$PUSH_TOKEN"').some((p) => /written to GITHUB_ENV|used in one place only/.test(p)));
t('self-test: the push token file in the checkout is caught',
  crBreak('PUSH_DIR: /usr/local/lib/claude-push', 'PUSH_DIR: ${{ github.workspace }}/.push').some((p) => /outside the checkout/.test(p)));
t('self-test: the push token file readable by everyone is caught',
  crBreak("umask 077 && cat", "umask 022 && cat").some((p) => /one place only/.test(p)));
t('self-test: losing the secret-free push address is caught',
  crBreak('GIT_CONFIG_KEY_4=remote.origin.pushurl', 'GIT_CONFIG_KEY_4=remote.origin.url').some((p) => /remote\.origin\.pushurl/.test(p)));
t('self-test: losing the emptied extraheader is caught',
  crBreak('GIT_CONFIG_KEY_3=http.https://github.com/.extraheader', 'GIT_CONFIG_KEY_3=core.pager').some((p) => /extraheader/.test(p)));
t('self-test: the save step with its own credential rule is caught',
  crBreak('CLAUDE_PUSH_ARMED:-', 'SOMETHING_ELSE:-').some((p) => /same credential rule/.test(p)));
t('self-test: the push step running after Claude is caught',
  (() => { const a = crSrc.indexOf('      # The push credential (Peter'); const b = crSrc.indexOf('      - name: Claude works on the run branch'); const c = crSrc.indexOf('      # What Claude ended with'); return checkClaudeRun(crSrc.slice(0, a) + crSrc.slice(b, c) + crSrc.slice(a, b) + crSrc.slice(c)).some((p) => /before the Claude step/.test(p)); })());
t('self-test: the openpr job running something else is caught',
  crBreak('run: node scripts/claudeRunOpenPr.js', 'run: node scripts/other.js').some((p) => /must run node scripts\/claudeRunOpenPr\.js/.test(p)));
t('self-test: the openpr job merging is caught',
  crBreak('run: node scripts/claudeRunOpenPr.js', 'run: gh pr merge 1 && node scripts/claudeRunOpenPr.js').some((p) => /only open a draft/.test(p)));
t('self-test: the openpr job with wider permissions is caught',
  crBreak(/(\n  openpr:[\s\S]*?permissions:\n      pull-requests: write[^\n]*\n      contents: )read/, '$1write').some((p) => /openpr job permissions/.test(p)));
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

/* notify-build-2 item 1: Claude may merge origin/main into its own branch. Rebase and force push stay banned. */
CLAUDE_RUN_ALLOW_MERGE.forEach((rule) => {
  t(`claude-run allows Bash(${rule})`, crSrc.includes(`Bash(${rule})`));
  t(`self-test: claude-run losing the Bash(${rule}) allow is caught`,
    crBreak(`Bash(${rule}),`, '').some((p) => new RegExp('allowedTools is missing: ' + rule.replace(/[*.\/]/g, '\\$&')).test(p)));
});
t('self-test: claude-run denying git merge again is caught',
  crBreak('Bash(git rebase:*),', 'Bash(git rebase:*),Bash(git merge:*),').some((p) => /denies git merge/.test(p)));
t('self-test: claude-run allowing every git merge is caught',
  crBreak('Bash(git merge origin/main:*)', 'Bash(git merge:*)').some((p) => /too wide: Bash\(git merge:\*\)/.test(p)));
t('self-test: claude-run allowing any git fetch is caught',
  crBreak('Bash(git fetch origin main)', 'Bash(git fetch:*)').some((p) => /too wide: Bash\(git fetch:\*\)/.test(p)));
t('self-test: claude-run allowing git rebase is caught',
  crBreak('Bash(git switch:*)', 'Bash(git rebase:*)').some((p) => /rebase stays banned/.test(p)));
t('self-test: claude-run losing the rebase deny is caught',
  crBreak('Bash(git rebase:*),', '').some((p) => /missing: git rebase/.test(p)));
t('self-test: claude-run losing the force-push deny is caught',
  crBreak('Bash(git push --force:*),', '').some((p) => /missing: git push --force/.test(p)));
t('self-test: claude-run losing the "resolve conflicts by merging origin/main" prompt line is caught',
  crBreak(/resolve the conflicts by merging origin\/main/i, 'resolve the conflicts somehow').some((p) => /merging origin\/main/.test(p)));
t('self-test: claude-run losing the Blocked: prompt line is caught',
  crBreak('first line of your final message with Blocked:', 'final message').some((p) => /Blocked:/.test(p)));

/* notify-build-2 items 3 and 11: one automatic retry, decided by a job that cannot start anything. */
t('claude-run.yml has the retry input on both triggers and a retry job that only decides', checkClaudeRun(crSrc).filter((p) => /retry/i.test(p)).length === 0);
t('self-test: claude-run without the retry job is caught',
  crBreak('\n  retry:\n', '\n  retry2:\n').some((p) => /no retry job/.test(p)));
t('self-test: claude-run without the retry input is caught',
  crBreak(/      retry:\n        description:[^\n]*\n        required: false\n        type: boolean\n        default: false\n/, '').some((p) => /no retry input/.test(p)));
t('self-test: a retry input that defaults to true is caught',
  crBreak('        type: boolean\n        default: false', '        type: boolean\n        default: true').some((p) => /must default to false/.test(p)));
t('self-test: the retry job not waiting for the openpr job is caught',
  crBreak(/(\n  retry:\n)    needs: \[claude, openpr\]\n/, '$1    needs: claude\n').some((p) => /retry job must wait for the claude and openpr/.test(p)));
t('self-test: the retry job losing if: always() is caught',
  crBreak(/(\n  retry:\n    needs: \[claude, openpr\]\n    if: )always\(\) && /, '$1').some((p) => /retry job must run with if: always/.test(p)));
t('self-test: the retry job with write permissions is caught',
  crBreak(/(\n  retry:[\s\S]*?permissions:\n      contents: read\n      pull-requests: )read/, '$1write').some((p) => /retry job permissions/.test(p)));
t('self-test: the retry job holding a secret is caught',
  crBreak(/(\n  retry:[\s\S]*?          GH_TOKEN: )\$\{\{ github\.token \}\}/, '$1${{ secrets.CLAUDE_PUSH_TOKEN }}').some((p) => /retry job holds a secret|holds CLAUDE_PUSH_TOKEN/.test(p)));
t('self-test: the retry job starting a workflow is caught',
  crBreak('run: node scripts/claudeRetry.js', 'run: gh workflow run claude-run.yml && node scripts/claudeRetry.js').some((p) => /must not start workflows|exactly: node scripts\/claudeRetry/.test(p)));
t('self-test: the retry job without the run label is caught',
  crBreak('LABEL: ${{ inputs.label }}', 'LABEL: x').some((p) => /must pass LABEL/.test(p)));
t('self-test: the retry job running something else is caught',
  crBreak('run: node scripts/claudeRetry.js', 'run: node scripts/other.js').some((p) => /exactly: node scripts\/claudeRetry\.js/.test(p)));
t('self-test: the retry job checking out another ref is caught',
  crBreak(/(\n  retry:[\s\S]*?persist-credentials: false)/, '$1\n          ref: ${{ needs.claude.outputs.branch }}').some((p) => /retry job checks out a named ref/.test(p)));
t('self-test: the brief pasted into the retry job run: block is caught',
  crBreak('run: node scripts/claudeRetry.js', 'run: echo ${{ inputs.prompt }} && node scripts/claudeRetry.js').some((p) => /expression inside a run/.test(p)));
t('self-test: the retry job without a timeout is caught',
  crBreak(/(\n  retry:[\s\S]*?)\n    timeout-minutes: \d+/, '$1').some((p) => /retry job needs timeout-minutes/.test(p)));
t('self-test: the request artifact kept for under 8 days is caught',
  crBreak('retention-days: 10', 'retention-days: 2').some((p) => /kept 8 to 30 days/.test(p)));
t('self-test: the request uploaded under another name is caught',
  crBreak('name: claude-request', 'name: other').some((p) => /named claude-request/.test(p)));
t('self-test: an unpinned upload-artifact is caught',
  crBreak(/actions\/upload-artifact@[0-9a-f]{40}/, 'actions/upload-artifact@v5').some((p) => /not pinned/.test(p)));
t('self-test: the Claude job losing the denials output is caught',
  crBreak('      denials: ${{ steps.final.outputs.denials }}\n', '').some((p) => /denials/.test(p)));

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

/* Every job in the Claude workflows has a time limit. */
TIMEOUT_REQUIRED.forEach((f) => {
  const p = path.join(dir, f);
  const src = fs.existsSync(p) ? fs.readFileSync(p, 'utf8') : '';
  const missing = src ? jobsWithoutTimeout(src) : ['(file is missing)'];
  t(`${f}: every job has timeout-minutes`, missing.length === 0);
  missing.forEach((j) => console.log('       - no timeout-minutes: ' + j));
});
t('self-test: a Claude workflow job with no timeout-minutes is caught',
  jobsWithoutTimeout(crSrc.replace(/\n*$/, '\n') + PING_JOB_BACK.replace('    timeout-minutes: 40\n', '')).includes('ping'));
t('self-test: a job that only calls a reusable workflow needs no timeout of its own', jobsWithoutTimeout(ciSrc).length === 0);

/* claude-notify.yml: every stop buzzes Peter's phone, from main's script, with only the ntfy topic. */
const cnPath = path.join(dir, 'claude-notify.yml');
const cnSrc = fs.existsSync(cnPath) ? fs.readFileSync(cnPath, 'utf8') : '';
const cnBreak = (from, to) => checkClaudeNotify(cnSrc.replace(from, to), amSrc);
t('claude-notify.yml exists', cnSrc.length > 0);
t('claude-notify.yml: main only, same checks as auto-merge, hourly sweep, topic only through env, main\'s script', cnSrc.length > 0 && checkClaudeNotify(cnSrc, amSrc).length === 0);
if (cnSrc) checkClaudeNotify(cnSrc, amSrc).forEach((p) => console.log('       - ' + p));
t('claude-notify.yml: holds a secret, so the main-only rule passes too', cnSrc.length > 0 && checkWorkflow('claude-notify.yml', cnSrc).length === 0);
t('self-test: notify without the main gate is caught',
  cnBreak("github.ref == 'refs/heads/main' && ", '').some((p) => /does not require github\.ref/.test(p)));
t('self-test: notify with the main gate joined by || is caught',
  cnBreak("github.ref == 'refs/heads/main' && ", "github.ref == 'refs/heads/main' || ").some((p) => /\|\|/.test(p)));
t('self-test: notify starting on pull_request (code from a branch) is caught',
  cnBreak('  workflow_dispatch:', '  pull_request:').some((p) => /must start only on/.test(p)));
t('self-test: notify checking out a pull request is caught',
  cnBreak('persist-credentials: false', 'persist-credentials: false\n          ref: ${{ github.event.workflow_run.head_sha }}').some((p) => /named ref/.test(p)));
t('self-test: notify no longer listening to Claude run is caught',
  cnBreak('"Claude run", ', '').some((p) => /include "Claude run"/.test(p)));
t('self-test: notify missing a check workflow that auto-merge lists is caught',
  cnBreak('"Secret scan", ', '').some((p) => /missing the check workflow "Secret scan"/.test(p)));
t('self-test: a check workflow added to auto-merge and not to notify is caught',
  checkClaudeNotify(cnSrc, amSrc.replace('"Secret scan", ', '"Secret scan", "New check", ')).some((p) => /missing the check workflow "New check"/.test(p)));
t('self-test: a sweep every 15 minutes is caught (Peter chose hourly)',
  cnBreak(/cron: '[^']*'/, "cron: '*/15 * * * *'").some((p) => /hourly/.test(p)));
t('self-test: a second schedule is caught',
  cnBreak(/(    - cron: '[^']*')/, "$1\n    - cron: '47 * * * *'").some((p) => /hourly/.test(p)));
t('self-test: notify with no timeout is caught',
  cnBreak(/\n    timeout-minutes: \d+/, '').some((p) => /timeout-minutes of 15 or less/.test(p)));
t('self-test: notify running a different command is caught',
  cnBreak('run: node scripts/claudeNotify.js', 'run: node scripts/other.js').some((p) => /exactly: node scripts\/claudeNotify\.js/.test(p)));
t('self-test: echoing the topic is caught',
  cnBreak('run: node scripts/claudeNotify.js', 'run: echo "$NTFY_TOPIC"').some((p) => /prints or sends NTFY_TOPIC|exactly: node/.test(p)));
t('self-test: reading the topic outside an env: line is caught',
  cnBreak('NTFY_TOPIC: ${{ secrets.NTFY_TOPIC }}', 'NTFY_TOPIC: x-${{ secrets.NTFY_TOPIC }}').some((p) => /env: line/.test(p)));
t('self-test: giving the notifier the push token is caught',
  cnBreak('GH_TOKEN: ${{ github.token }}', 'GH_TOKEN: ${{ secrets.CLAUDE_PUSH_TOKEN }}').some((p) => /CLAUDE_PUSH_TOKEN/.test(p)));
t('self-test: a branch name pasted into a run: line is caught',
  cnBreak('run: node scripts/claudeNotify.js', 'run: node scripts/claudeNotify.js "${{ github.event.workflow_run.head_branch }}"').some((p) => /inside a run: line/.test(p)));
t('self-test: notify with wider permissions is caught',
  cnBreak('  actions: read', '  actions: write').some((p) => /permissions must be exactly/.test(p)));
t('self-test: notify cancelling a run is caught',
  cnBreak('run: node scripts/claudeNotify.js', 'run: gh run cancel 1').some((p) => /cancels|exactly: node/.test(p)));
t('self-test: notify cancelling a notify run in progress is caught',
  cnBreak('cancel-in-progress: false', 'cancel-in-progress: true').some((p) => /cancels a notify run/.test(p)));
t('self-test: notify running Claude is caught',
  cnBreak(/actions\/checkout@[0-9a-f]{40}/, 'anthropics/claude-code-action@bbf0250c9672175517039bce8e01e0ec1dfc7b23').some((p) => /no LLM/.test(p)));
t('self-test: notify no longer listening to the long-run queue is caught (the digest would never be sent)',
  cnBreak(/"Claude queue", ?/, '').some((p) => /must include "Claude queue"/.test(p)));
t('self-test: notify holding the long-run ledger without issues write is caught',
  cnBreak('issues: write', 'issues: read').some((p) => /permissions must be exactly/.test(p)));
t('self-test: notify with a wider token (contents write) is caught',
  cnBreak('contents: read', 'contents: write').some((p) => /permissions must be exactly/.test(p)));
t('self-test: the job if: listing run names exactly (a labeled run or a queue run is skipped) is caught',
  cnBreak(/!startsWith\(github\.event\.workflow_run\.name, 'Claude run'\) && !startsWith\(github\.event\.workflow_run\.name, 'Claude issue'\) && !startsWith\(github\.event\.workflow_run\.name, 'Claude queue'\) && github\.event\.workflow_run\.name != 'Claude auto-merge'/, "!contains(fromJSON('[\"Claude run\",\"Claude issue\",\"Claude auto-merge\",\"Claude queue\"]'), github.event.workflow_run.name)").some((p) => /does not start for a labeled Claude run/.test(p)) && cnBreak(/!startsWith\(github\.event\.workflow_run\.name, 'Claude queue'\) && /, '').some((p) => /does not start for a long-run engine pass/.test(p)));
t('self-test: a job if: that drops the auto-merge name or a Claude prefix is caught',
  cnBreak(/ && github\.event\.workflow_run\.name != 'Claude auto-merge'/, '').some((p) => /does not start for an auto-merge run/.test(p)) && cnBreak(/!startsWith\(github\.event\.workflow_run\.name, 'Claude run'\) && /, '').some((p) => /does not start for a labeled Claude run/.test(p)));
const amClause = / && !\(github\.event_name == 'workflow_run' && github\.event\.workflow_run\.name == 'Claude auto-merge' && github\.event\.workflow_run\.conclusion != 'success'\)/;
t('self-test: a notify job if: that starts for a skipped auto-merge is caught',
  amClause.test(cnSrc) && cnBreak(amClause, '').some((p) => /auto-merge run that ended skipped/.test(p)));
t('self-test: a notify job if: that no longer starts for a successful auto-merge is caught',
  cnBreak("workflow_run.conclusion != 'success')", "workflow_run.conclusion == 'success')").some((p) => /does not start for an auto-merge run/.test(p)));
const fixClause = / && !\(startsWith\(github\.event\.workflow_run\.head_branch, 'fix\/'\) && github\.event\.workflow_run\.head_repository\.full_name == github\.repository\)/;
t('self-test: a notify job if: that no longer starts for a check on a fix/ branch is caught',
  fixClause.test(cnSrc) && cnBreak(fixClause, '').some((p) => /does not start for a check on a fix\/ branch/.test(p)));
t('self-test: a notify job if: that starts for a fork\'s fix/ branch is caught',
  cnBreak("startsWith(github.event.workflow_run.head_branch, 'fix/') && github.event.workflow_run.head_repository.full_name == github.repository", "startsWith(github.event.workflow_run.head_branch, 'fix/')").some((p) => /starts for a fork's fix\/ branch/.test(p)));
t('self-test: a concurrency group shared by labeled runs is caught',
  cnBreak("(startsWith(github.event.workflow_run.name, 'Claude run') || startsWith(github.event.workflow_run.name, 'Claude issue') || startsWith(github.event.workflow_run.name, 'Claude queue'))", "contains(fromJSON('[\"Claude run\",\"Claude issue\",\"Claude queue\"]'), github.event.workflow_run.name)").some((p) => /not one per ended Claude run attempt/.test(p)));
t('self-test: notify with an unpinned action is caught',
  cnBreak(/actions\/checkout@[0-9a-f]{40}/, 'actions/checkout@v5').some((p) => /not pinned/.test(p)));

/* claude-resume.yml: the only workflow that starts a Claude run, so the narrowest. */
const crsPath = path.join(dir, 'claude-resume.yml');
const crsSrc = fs.existsSync(crsPath) ? fs.readFileSync(crsPath, 'utf8') : '';
const crsBreak = (from, to) => checkClaudeResume(crsSrc.replace(from, to));
t('claude-resume.yml exists', crsSrc.length > 0);
t('claude-resume.yml: main only, actions write and nothing else, no secret, main\'s script, one at a time', crsSrc.length > 0 && checkClaudeResume(crsSrc).length === 0);
if (crsSrc) checkClaudeResume(crsSrc).forEach((p) => console.log('       - ' + p));
t('claude-resume.yml: passes the general main-only rule', crsSrc.length > 0 && checkWorkflow('claude-resume.yml', crsSrc).length === 0);
t('self-test: resume without the main gate is caught',
  crsBreak("github.ref == 'refs/heads/main'", "github.event_name != ''").some((p) => /does not require github\.ref/.test(p)));
t('self-test: resume with the main gate joined by || is caught',
  crsBreak("github.ref == 'refs/heads/main'", "github.ref == 'refs/heads/main' || true").some((p) => /\|\|/.test(p)));
t('self-test: resume starting on push is caught',
  crsBreak('  workflow_dispatch:', '  push:\n  workflow_dispatch:').some((p) => /must start only on/.test(p)));
t('self-test: resume with a second schedule is caught',
  crsBreak(/(    - cron: '[^']*')/, "$1\n    - cron: '*/15 * * * *'").some((p) => /hourly/.test(p)));
t('self-test: resume every 15 minutes is caught',
  crsBreak(/cron: '[^']*'/, "cron: '*/15 * * * *'").some((p) => /hourly/.test(p)));
t('self-test: resume with wider permissions is caught',
  crsBreak('  actions: write', '  actions: write\n  contents: write').some((p) => /permissions must be exactly/.test(p)));
t('self-test: resume without actions write is caught',
  crsBreak('  actions: write', '  actions: read').some((p) => /permissions must be exactly/.test(p)));
t('self-test: resume holding a secret is caught',
  crsBreak('GH_TOKEN: ${{ github.token }}', 'GH_TOKEN: ${{ secrets.CLAUDE_PUSH_TOKEN }}').some((p) => /holds a secret/.test(p)));
t('self-test: resume checking out another ref is caught',
  crsBreak('persist-credentials: false', 'persist-credentials: false\n          ref: ${{ github.event.workflow_run.head_sha }}').some((p) => /named ref/.test(p)));
t('self-test: resume running a different command is caught',
  crsBreak('run: node scripts/claudeResume.js', 'run: node scripts/other.js').some((p) => /exactly: node scripts\/claudeResume/.test(p)));
t('self-test: resume starting a workflow from the file is caught',
  crsBreak('run: node scripts/claudeResume.js', 'run: gh workflow run claude-run.yml').some((p) => /starts, pushes/.test(p)));
t('self-test: resume cancelling in progress is caught',
  crsBreak('cancel-in-progress: false', 'cancel-in-progress: true').some((p) => /never cancel/.test(p)));
t('self-test: resume with no timeout is caught',
  crsBreak(/\n    timeout-minutes: \d+/, '').some((p) => /timeout-minutes of 15 or less/.test(p)));
t('self-test: resume with an unpinned action is caught',
  crsBreak(/actions\/checkout@[0-9a-f]{40}/, 'actions/checkout@v5').some((p) => /not pinned/.test(p)));
t('self-test: resume listening to other workflows is caught',
  crsBreak('workflows: ["Claude run", "Claude issue"]', 'workflows: ["Claude run", "Claude issue", "Secret scan"]').some((p) => /exactly "Claude run" and "Claude issue"/.test(p)));
t('self-test: an expression pasted into the resume run: line is caught',
  crsBreak('run: node scripts/claudeResume.js', 'run: node scripts/claudeResume.js "${{ github.event.workflow_run.id }}"').some((p) => /inside a run: line/.test(p)));
t('self-test: resume running Claude is caught',
  crsBreak(/actions\/checkout@[0-9a-f]{40}/, 'anthropics/claude-code-action@bbf0250c9672175517039bce8e01e0ec1dfc7b23').some((p) => /runs Claude/.test(p)));

/* claude-notify.yml: the coordinator fallback (item 6). */
t('self-test: notify without the coordinator secret (no fallback channel) is caught',
  cnBreak('          SITEPLUMB_WORK_READY_SECRET: ${{ secrets.SITEPLUMB_WORK_READY_SECRET }}\n', '').some((p) => /SITEPLUMB_WORK_READY_SECRET through an env: line/.test(p)));
t('self-test: the notify step holding the coordinator secret on another step (so it cannot send the wake) is caught',
  cnBreak('          SITEPLUMB_WORK_READY_SECRET: ${{ secrets.SITEPLUMB_WORK_READY_SECRET }}\n', '').concat(cnBreak('        run: node scripts/claudeNotify.js\n', '        run: node scripts/claudeNotify.js\n\n      - name: Other\n        env:\n          SITEPLUMB_WORK_READY_SECRET: ${{ secrets.SITEPLUMB_WORK_READY_SECRET }}\n        run: node scripts/other.js\n')).some((p) => /must hold the coordinator secret and address itself/.test(p)));
t('self-test: notify without the coordinator address variable is caught',
  cnBreak('          PING_URL: ${{ vars.SITEPLUMB_WORK_READY_URL }}\n', '').some((p) => /vars\.SITEPLUMB_WORK_READY_URL/.test(p)));
t('self-test: notify reading the coordinator secret outside an env: line is caught',
  cnBreak('SITEPLUMB_WORK_READY_SECRET: ${{ secrets.SITEPLUMB_WORK_READY_SECRET }}', 'SITEPLUMB_WORK_READY_SECRET: x-${{ secrets.SITEPLUMB_WORK_READY_SECRET }}').some((p) => /env: line/.test(p)));

/* money.yml: the report-only mutation job is nightly, not per push (item 14). */
const moneyPath = path.join(dir, 'money.yml');
const moneySrc = fs.existsSync(moneyPath) ? fs.readFileSync(moneyPath, 'utf8') : '';
const moneyBreak = (from, to) => checkMoney(moneySrc.replace(from, to));
t('money.yml exists', moneySrc.length > 0);
t('money.yml: mutation runs nightly and by hand only, flows and types still run on every push', moneySrc.length > 0 && checkMoney(moneySrc).length === 0);
if (moneySrc) checkMoney(moneySrc).forEach((p) => console.log('       - ' + p));
t('self-test: mutation with no schedule is caught',
  moneyBreak(/  schedule:\n    - cron: '[^']*'[^\n]*\n/, '').some((p) => /nightly schedule/.test(p)));
t('self-test: mutation without workflow_dispatch is caught',
  moneyBreak('  workflow_dispatch:\n', '').some((p) => /workflow_dispatch/.test(p)));
t('self-test: mutation running on every push again is caught',
  moneyBreak(/    if: github\.event_name == 'schedule'[^\n]*\n/, '').some((p) => /mutation-slice job must run only on schedule or workflow_dispatch/.test(p)));
t('self-test: mutation allowed on push is caught',
  moneyBreak("github.event_name == 'workflow_dispatch'", "github.event_name == 'push'").some((p) => /must run only on schedule or workflow_dispatch/.test(p)));
t('self-test: a slice left out of the matrix is caught', moneyBreak('slice: [1, 2, 3, 4]', 'slice: [1, 2, 3]').some((p) => /every slice of money-checks\/ledger\.cjs/.test(p)));
t('self-test: the paper-trail run dropped is caught', moneyBreak('run: npx stryker run money-checks/stryker.paper.mjs', 'run: echo skipped').some((p) => /both Stryker configs/.test(p)));
t('self-test: the paper-trail run tied to a slice that does not exist is caught', moneyBreak('if: matrix.slice == 4', 'if: matrix.slice == 9').some((p) => /both Stryker configs/.test(p)));
t('self-test: slices that all run the whole ledger (no slice passed on) are caught', moneyBreak('MONEY_LEDGER_SLICE: ${{ matrix.slice }}', 'OTHER: x').some((p) => /MONEY_LEDGER_SLICE/.test(p)));
t('self-test: a mutation job that skips the join is caught', moneyBreak('node money-checks/mutation-merge.mjs', 'echo').some((p) => /join the slices/.test(p)));
t('self-test: a mutation job skipped when a slice fails is caught', moneyBreak('!cancelled() && ', '').some((p) => /still run/.test(p)));
t('self-test: a slice name the phone alerts would treat as blocking is caught', moneyBreak('name: mutation slice ${{ matrix.slice }} of 4', 'name: ledger ${{ matrix.slice }}').some((p) => /reportOnly/.test(p)));
t('self-test: a mutation schedule every few minutes is caught',
  moneyBreak(/cron: '[^']*'/, "cron: '*/5 * * * *'").some((p) => /once a night/.test(p)));
t('self-test: the blocking flows job being moved off push is caught',
  moneyBreak(/(  flows:\n)/, "$1    if: github.event_name == 'schedule'\n").some((p) => /flows job must keep running/.test(p)));
t('self-test: dropping the mutation report step is caught',
  moneyBreak('node money-checks/mutation-report.cjs', 'node money-checks/other.cjs').some((p) => /same thresholds/.test(p)));
t('self-test: a money.yml that cancels main runs is caught', moneyBreak("cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}", 'cancel-in-progress: true').some((p) => /concurrency block/.test(p)));
t('self-test: a money.yml where main runs share one group is caught', moneyBreak("github.ref == 'refs/heads/main' && github.run_id || ", '').some((p) => /concurrency block/.test(p)));
t('self-test: a money.yml that downloads Chrome again is caught', moneyBreak("PUPPETEER_SKIP_DOWNLOAD: '1'", "OTHER: '1'").some((p) => /PUPPETEER_SKIP_DOWNLOAD/.test(p)));
t('self-test: the ledger property test dropped from flows is caught', moneyBreak('run: node scripts/ledger-props.test.js', 'run: echo skipped').some((p) => /flows job must run node scripts\/ledger-props/.test(p)));
t('self-test: the sync property test dropped from the night is caught', moneyBreak('run: node scripts/sync-props.test.js', 'run: echo skipped').some((p) => /must run node scripts\/sync-props/.test(p)));
t('self-test: the sync property test cut to a few sequences is caught', moneyBreak('run: node scripts/sync-props.test.js', 'env: { PROPS_RUNS: 1 }\n        run: node scripts/sync-props.test.js').some((p) => /all its sequences/.test(p)));

/* qa.yml: the sim runs once, in shards that cover every block; the required check names stay (issues 249, 250). */
const qaPath = path.join(dir, 'qa.yml');
const qaSrc = fs.existsSync(qaPath) ? fs.readFileSync(qaPath, 'utf8') : '';
const crSrcForQa = fs.existsSync(path.join(dir, 'claude-run.yml')) ? fs.readFileSync(path.join(dir, 'claude-run.yml'), 'utf8') : '';
const simElsewhere = files.filter((f) => f !== 'qa.yml').filter((f) => /^\s*run:.*(\bnode (app\/)?sim\.js|\bnpm run sim\b|simShard\.js)/m.test(fs.readFileSync(path.join(dir, f), 'utf8').split('\n').filter((l) => !/^\s*#/.test(l)).join('\n')));
const qaProblems = checkQa(qaSrc, crSrcForQa, simElsewhere);
const qaBreak = (from, to) => checkQa(qaSrc.replace(from, to), crSrcForQa, []);
t('qa.yml exists', qaSrc.length > 0);
t('qa.yml: the sim runs once in parallel shards that cover every block, and ritual and engines keep their names', qaSrc.length > 0 && qaProblems.length === 0);
qaProblems.forEach((p) => console.log('       - ' + p));
t('self-test: the sim run a second time in the browser job is caught',
  qaBreak('        run: node subfilter.js', '        run: node subfilter.js\n      - name: Sim again\n        run: node sim.js').some((p) => /exactly one step|not also run/.test(p)));
t('self-test: a sim job that goes back to a matrix of machines is caught',
  qaBreak(/    timeout-minutes: 30\n    steps:\n(      - uses: actions\/checkout@[^\n]*\n      - uses: actions\/setup-node@[^\n]*\n        with: \{ node-version: '22', cache: 'npm' \}\n\n      # The sim needs)/, '    timeout-minutes: 30\n    strategy:\n      matrix:\n        shard: [1, 2]\n    steps:\n$1').some((p) => /no matrix/.test(p)));
t('self-test: a gate that checks fewer parts than npm run sim runs is caught',
  qaBreak('simShardGate.js sim-labels 7', 'simShardGate.js sim-labels 4').some((p) => /gate must check the same N/.test(p)));
t('self-test: a gate that checks more parts than npm run sim runs is caught',
  qaBreak('simShardGate.js sim-labels 7', 'simShardGate.js sim-labels 8').some((p) => /gate must check the same N/.test(p)));
t('self-test: a ritual job that never runs the sim gate is caught',
  qaBreak('run: node scripts/simShardGate.js sim-labels 7', 'run: echo ok').some((p) => /gate must check the same N/.test(p)));
t('self-test: a sim job that does not keep the parts check lists is caught',
  qaBreak('SIM_KEEP: ${{ runner.temp }}/sim-labels', 'OTHER: x').some((p) => /keep the parts' check lists/.test(p)));
t('self-test: a sim job that does not upload the check lists is caught',
  qaBreak('          name: sim-labels\n          path: ${{ runner.temp }}/sim-labels/\n          if-no-files-found: error', '          name: other\n          path: ${{ runner.temp }}/sim-labels/').some((p) => /keep the parts' check lists/.test(p)));
t('self-test: a sim upload that keeps the first try\'s lists on a re-run is caught',
  qaBreak('          overwrite: true\n', '').some((p) => /newest attempt/.test(p)));
t('self-test: a ritual job that does not download the check lists is caught',
  qaBreak('          name: sim-labels\n          path: sim-labels', '          name: other\n          path: sim-labels').some((p) => /download the sim-labels artifact/.test(p)));
t('self-test: the sim run as the old shard command is caught',
  qaBreak('run: npm run sim', 'run: node scripts/simShard.js 1/7').some((p) => /exactly one step|sim step must be in the sim job/.test(p)));
t('self-test: the sim step dropped is caught',
  qaBreak('run: npm run sim', 'run: echo skipped').some((p) => /exactly one step/.test(p)));
t('self-test: the sim run a second time in the ritual job is caught',
  qaBreak('        run: node scripts/simShardGate.js sim-labels 7', '        run: npm run sim').some((p) => /exactly one step|not also run/.test(p)));

/* the browser job in two legs (issue 584) */
t('self-test: a browser job with a third leg is caught', qaBreak("          - { leg: b, only: 'crawl' }\n", "          - { leg: b, only: 'crawl' }\n          - { leg: c, only: 'crawl' }\n").some((p) => /exactly two legs|exactly once/.test(p)));
t('self-test: a browser job with one leg is caught', qaBreak("          - { leg: b, only: 'crawl' }\n", '').some((p) => /exactly two legs|exactly once/.test(p)));
t('self-test: a half of qa.js that no leg runs is caught', qaBreak("only: 'crawl'", "only: 'main'").some((p) => /every half of app\/qa\.js exactly once/.test(p)));
t('self-test: a new half in qa.js that no leg runs is caught', checkQa(qaSrc, crSrcForQa, [], QA_SMOKE, QA_SRC.replace("const KEYS=['main','crawl'];", "const KEYS=['main','crawl','extra'];")).some((p) => /exactly once/.test(p)));
t('self-test: a browser matrix without fail-fast: false is caught', qaBreak(/(\n  browser:[\s\S]*?)\n      fail-fast: false/, '$1').some((p) => /fail-fast: false, so one failed leg/.test(p)));
t('self-test: a leg that runs qa.js without QA_ONLY is caught', qaBreak('QA_ONLY: ${{ matrix.only }}\n          QA_COUNTS: qa-', 'OTHER: ${{ matrix.only }}\n          QA_COUNTS: qa-').some((p) => /QA_ONLY/.test(p)));
t('self-test: a leg that does not write its counts is caught', qaBreak('QA_COUNTS: qa-${{ matrix.only }}.json', 'OTHER: x').some((p) => /QA_COUNTS/.test(p)));
t('self-test: both legs uploading screenshots under one name is caught', qaBreak('name: qa-shots-${{ matrix.leg }}', 'name: qa-shots').some((p) => /own name/.test(p)));
t('self-test: break-it running in both legs is caught', qaBreak("      - name: Break-it (privacy by role, every door a crew or homeowner can reach)\n        if: matrix.leg == 'b'\n", '      - name: Break-it (privacy by role, every door a crew or homeowner can reach)\n').some((p) => /"node breakit\.js" must run once, in leg b only/.test(p)));
t('self-test: break-it moved to the wrong leg is caught', qaBreak("        if: matrix.leg == 'b'\n        run: node breakit.js", "        if: matrix.leg == 'a'\n        run: node breakit.js").some((p) => /"node breakit\.js" must run once/.test(p)));
t('self-test: the website scroll check running in both legs is caught', qaBreak("        if: matrix.leg == 'b'\n        working-directory: .\n        run: node scripts/siteScroll.js", "        working-directory: .\n        run: node scripts/siteScroll.js").some((p) => /siteScroll\.js" must run once/.test(p)));
t('self-test: subfilter running in both legs is caught', qaBreak("        if: matrix.leg == 'a'\n        run: node subfilter.js", '        run: node subfilter.js').some((p) => /subfilter\.js" must run once/.test(p)));
t('self-test: a ritual job with a lower qa.js floor is caught', qaBreak('engineGate.js qa-counts 172', 'engineGate.js qa-counts 100').some((p) => /fewer than 172 qa\.js checks/.test(p)));
t('self-test: a ritual job that stops counting the qa.js checks is caught', qaBreak('run: node scripts/engineGate.js qa-counts 172', 'run: echo ok').some((p) => /fewer than 172 qa\.js checks/.test(p)));
t('self-test: a ritual job that does not download the legs counts is caught', qaBreak('pattern: qa-counts-*', 'pattern: other-*').some((p) => /qa-counts-\* files/.test(p)));
t('self-test: the sim part count in the gate matches simShard.js (' + SIM_PARTS + ')', SIM_PARTS === 7 && /simShardGate\.js sim-labels 7\b/.test(qaSrc));
t('self-test: a ritual job that does not need the sim is caught',
  qaBreak('needs: [sim, browser]', 'needs: [browser]').some((p) => /need both sim and browser/.test(p)));
t('self-test: a ritual job that can be skipped (no always) is caught',
  qaBreak('if: ${{ always() }}', 'if: ${{ success() }}').some((p) => /always\(\)/.test(p)));
t('self-test: a ritual job that ignores the sim result is caught',
  qaBreak('SIM: ${{ needs.sim.result }}', 'SIM: success').some((p) => /both finished with success/.test(p)));
t('self-test: renaming the ritual check is caught',
  qaBreak('  ritual:\n', '  ritual:\n    name: QA gate\n').some((p) => /check name stays "ritual"/.test(p)));
t('self-test: dropping the browser QA step is caught',
  qaBreak('run: node qa.js', 'run: echo skipped').some((p) => /no longer runs "node qa.js"/.test(p)));
t('self-test: dropping break-it is caught',
  qaBreak('run: node breakit.js', 'run: echo skipped').some((p) => /no longer runs "node breakit.js"/.test(p)));
t('self-test: continue-on-error is caught',
  qaBreak('    timeout-minutes: 30\n    strategy:', '    timeout-minutes: 30\n    continue-on-error: true\n    strategy:').some((p) => /continue-on-error/.test(p)));
t('self-test: a second workflow running the sim is caught', checkQa(qaSrc, crSrcForQa, ['other.yml']).some((p) => /runs the sim too/.test(p)));
t('self-test: claude-run.yml no longer telling a run to skip the full sim is caught',
  checkQa(qaSrc, crSrcForQa.replace(/do not run it\s+yourself/, 'run it too'), []).some((p) => /not to run the full sim/.test(p)));
[['the old 9 minute time', 'about 3 minutes', 'about 9 minutes'], ['the old 4 shards', `as ${SIM_PARTS} parts side by side`, 'into 4 parallel shards'],
  ['the old one shard command', `simShard.js N/${SIM_PARTS}`, 'simShard.js N/4'], ['a stale line left beside the new one', 'npm run sim, about 3 minutes', 'npm run sim, about 3 minutes, once 4 shards']].forEach(([what, from, to]) => {
  t('self-test: claude-run.yml saying ' + what + ' is caught', checkQa(qaSrc, crSrcForQa.replace(from, to), []).some((p) => /must describe the sim as/.test(p)));
});
t('self-test: dropping the npm cache from the sim job is caught',
  qaBreak("with: { node-version: '22', cache: 'npm' }\n\n      # The sim needs", "with: { node-version: '22' }\n\n      # The sim needs").some((p) => /npm cache/.test(p)));

t('self-test: an engine lane left out of the matrix is caught', qaBreak("          - { lane: walk, only: 'walk' }\n", '').some((p) => /every lane of app\/qa-smoke\.js exactly once/.test(p)));
t('self-test: a lane run twice is caught', qaBreak("only: 'iphone,offline'", "only: 'iphone,offline,walk'").some((p) => /exactly once/.test(p)));
t('self-test: a new lane in qa-smoke.js that no job runs is caught', checkQa(qaSrc, crSrcForQa, [], QA_SMOKE.replace("  ['walk',", "  ['tablet',()=>0],\n  ['walk',")).some((p) => /exactly once/.test(p)));
t('self-test: an engines gate that does not need the lanes is caught', qaBreak('needs: [engine-lanes]', 'needs: [sim]').some((p) => /must need engine-lanes/.test(p)));
t('self-test: an engines gate that can be skipped (no always) is caught', qaBreak(/(\n  engines:[\s\S]*?if: )\$\{\{ always\(\) \}\}/, '$1${{ success() }}').some((p) => /engines job must use if: always/.test(p)));
t('self-test: an engines gate that ignores the lane result is caught', qaBreak('LANES: ${{ needs.engine-lanes.result }}', 'LANES: success').some((p) => /every engine lane finished with success/.test(p)));
t('self-test: a lower floor of engine checks is caught', qaBreak('engineGate.js engine-counts 457', 'engineGate.js engine-counts 1').some((p) => /floor of 457 or more/.test(p)));
t('self-test: an engines gate that stops counting is caught', qaBreak('run: node scripts/engineGate.js engine-counts 457', 'run: echo ok').some((p) => /floor of 457/.test(p)));
t('self-test: renaming the engines check is caught', qaBreak('  engines:\n', '  engines:\n    name: Engines gate\n').some((p) => /check name stays "engines"/.test(p)));
t('self-test: an engine matrix without fail-fast: false is caught', qaBreak(/(\n  engine-lanes:[\s\S]*?)\n      fail-fast: false/, '$1').some((p) => /fail-fast: false, so one failed lane/.test(p)));

/* qa.yml concurrency (issue 465): superseded branch runs are cancelled; a main run is never cancelled or dropped. */
const qaQueueOk = (src) => queueOk(src, 'qa');
t('qa.yml cancels superseded branch runs and never cancels or drops a main run', qaQueueOk(qaSrc));
t('self-test: a qa.yml that cancels main runs is caught', !qaQueueOk(qaSrc.replace("cancel-in-progress: ${{ github.ref != 'refs/heads/main' }}", 'cancel-in-progress: true')));
t('self-test: a qa.yml where main runs share one group is caught', !qaQueueOk(qaSrc.replace("github.ref == 'refs/heads/main' && github.run_id || ", '')));

/* claude-queue.yml: the long-run engine; the second of the only two workflows that start a Claude run. */
const cqPath = path.join(dir, 'claude-queue.yml');
const cqSrc = fs.existsSync(cqPath) ? fs.readFileSync(cqPath, 'utf8') : '';
const cqBreak = (from, to) => checkClaudeQueue(cqSrc.replace(from, to));
t('claude-queue.yml exists', cqSrc.length > 0);
t('claude-queue.yml: main only, narrow token, no secret, main\'s script, one at a time, hourly pass', cqSrc.length > 0 && checkClaudeQueue(cqSrc).length === 0);
if (cqSrc) checkClaudeQueue(cqSrc).forEach((p) => console.log('       - ' + p));
t('claude-queue.yml: passes the general main-only rule', cqSrc.length > 0 && checkWorkflow('claude-queue.yml', cqSrc).length === 0);
t('self-test: queue without the main gate is caught', cqBreak("github.ref == 'refs/heads/main'", "github.event_name != ''").some((p) => /does not require github\.ref/.test(p)));
t('self-test: queue with the main gate joined by || is caught', cqBreak("github.ref == 'refs/heads/main'", "github.ref == 'refs/heads/main' || true").some((p) => /\|\|/.test(p)));
t('self-test: queue starting on push is caught', cqBreak('workflow_dispatch:', 'push:\n  workflow_dispatch:').some((p) => /must start only on/.test(p)));
t('self-test: removing the hourly pass is caught', cqBreak(/\n  schedule:\n    - cron: '[^']+'/, '').some((p) => /backup pass|must start only on/.test(p)));
t('self-test: a second schedule is caught', cqBreak(/(- cron: '[^']+')/, "$1\n    - cron: '*/5 * * * *'").some((p) => /backup pass/.test(p)));
t('self-test: queue with a wider token is caught', cqBreak('contents: read', 'contents: write').some((p) => /permissions must be exactly/.test(p)));
t('self-test: queue without actions write is caught', cqBreak('actions: write', 'actions: read').some((p) => /permissions must be exactly/.test(p)));
t('self-test: queue with id-token is caught', cqBreak('contents: read', 'contents: read\n  id-token: write').some((p) => /permissions must be exactly/.test(p)));
t('self-test: queue holding a secret is caught', cqBreak('GH_TOKEN: ${{ github.token }}', 'GH_TOKEN: ${{ github.token }}\n          NTFY_TOPIC: ${{ secrets.NTFY_TOPIC }}').some((p) => /holds a secret/.test(p)));
t('self-test: queue holding the Claude login token is caught', cqBreak('GH_TOKEN: ${{ github.token }}', 'GH_TOKEN: ${{ github.token }}\n          X: ${{ secrets.CLAUDE_CODE_OAUTH_TOKEN }}').some((p) => /holds a secret other than/.test(p)));
t('self-test: queue holding the push token is caught', cqBreak('GH_TOKEN: ${{ github.token }}', 'GH_TOKEN: ${{ github.token }}\n          X: ${{ secrets.CLAUDE_PUSH_TOKEN }}').some((p) => /holds a secret other than/.test(p)));
t('self-test: queue holding a webhook or deploy secret is caught', ['SITEPLUMB_WORK_READY_URL', 'FIREBASE_SERVICE_ACCOUNT', 'NTFY_TOPIC'].every((n) => cqBreak('GH_TOKEN: ${{ github.token }}', 'GH_TOKEN: ${{ github.token }}\n          X: ${{ secrets.' + n + ' }}').some((p) => /holds a secret other than/.test(p))));
t('self-test: the dispatch token as GH_TOKEN (every read and write would use it) is caught', cqBreak('GH_TOKEN: ${{ github.token }}', 'GH_TOKEN: ${{ secrets.CLAUDE_QUEUE_DISPATCH_TOKEN }}').some((p) => /GH_TOKEN must stay the job token/.test(p)));
t('self-test: the dispatch token with no job-token fallback is caught', cqBreak(' || github.token }}', ' }}').some((p) => /must be passed only as DISPATCH_TOKEN/.test(p)));
t('self-test: queue checking out another ref is caught', cqBreak('persist-credentials: false', 'persist-credentials: false\n          ref: ${{ github.head_ref }}').some((p) => /named ref/.test(p)));
t('self-test: queue running a different command is caught', cqBreak('run: node scripts/claudeQueue.js', 'run: node scripts/other.js').some((p) => /must run exactly/.test(p)));
t('self-test: queue starting a workflow from the file is caught', cqBreak('run: node scripts/claudeQueue.js', 'run: gh workflow run claude-run.yml').some((p) => /starts, pushes/.test(p)));
t('self-test: queue cancelling in progress is caught', cqBreak('cancel-in-progress: false', 'cancel-in-progress: true').some((p) => /never cancel/.test(p)));
t('self-test: queue with no timeout is caught', cqBreak(/\n    timeout-minutes: \d+/, '').some((p) => /timeout-minutes/.test(p)));
t('self-test: queue with an unpinned action is caught', cqBreak(/actions\/checkout@[0-9a-f]{40}/, 'actions/checkout@v5').some((p) => /not pinned/.test(p)));
const cqCode = cqSrc.split('\n').filter((l) => !isBlankOrComment(l)).map(stripComment).join('\n');
t('claude-queue.yml: listens to Workflow guard, which runs on every pull request, so a pull request that changes no app file still wakes the queue', /workflows:\s*\[[^\]]*"Workflow guard"/.test(cqCode));
t('claude-queue.yml: listens to SitePlumb QA and Workflow guard, backs up at :17 and :47, offers tick, holds only the dispatch secret and keeps its narrow token', /workflows:\s*\[[^\]]*"SitePlumb QA"[^\]]*"Workflow guard"/.test(cqCode) && /cron:\s*'17,47 \* \* \* \*'/.test(cqCode) && /options:\s*\['start', 'plan only', 'tick'\]/.test(cqCode) && !/secrets\.(?!GITHUB_TOKEN\b|CLAUDE_QUEUE_DISPATCH_TOKEN\b)[A-Za-z_]/.test(cqCode) && /DISPATCH_TOKEN:\s*\$\{\{\s*secrets\.CLAUDE_QUEUE_DISPATCH_TOKEN \|\| github\.token/.test(cqCode) && /actions: write\s*\n\s*checks: read\s*\n\s*contents: read\s*\n\s*issues: write\s*\n\s*pull-requests: write/.test(cqCode));
t('self-test: queue not listening to SitePlumb QA is caught', cqBreak(/(\n\s*workflows: \[[^\]]*?), "SitePlumb QA"/, '$1').some((p) => /must list exactly/.test(p)));
t('self-test: queue not listening to Workflow guard is caught', cqBreak(/(\n\s*workflows: \[[^\]]*?), "Workflow guard"/, '$1').some((p) => /must list exactly/.test(p)));
t('self-test: queue backup pass on the top of the hour is caught', cqBreak("'17,47 * * * *'", "'0 * * * *'").some((p) => /off the top of the hour/.test(p)));
t('self-test: queue without the tick mode is caught', cqBreak(", 'tick']", ']').some((p) => /mode must offer/.test(p)));
t('self-test: queue with required items is caught', cqBreak(/(items:[\s\S]*?)required: false/, '$1required: true').some((p) => /must not be required/.test(p)));
t('self-test: queue listening to other workflows is caught', cqBreak('"Workflow guard"]', '"Workflow guard", "Secret scan"]').some((p) => /must list exactly/.test(p)));
t('self-test: an expression pasted into the queue run: line is caught', cqBreak('run: node scripts/claudeQueue.js', 'run: node scripts/claudeQueue.js ${{ inputs.items }}').some((p) => /expression inside a run/.test(p)));
t('self-test: queue running Claude is caught', cqBreak(/actions\/checkout@[0-9a-f]{40}/, 'anthropics/claude-code-action@bbf0250c9672175517039bce8e01e0ec1dfc7b23').some((p) => /plain Node/.test(p)));

/* Exactly two workflows start a Claude run. */
const allWorkflows = {}; files.forEach((f) => { allWorkflows[f] = fs.readFileSync(path.join(dir, f), 'utf8'); });
const scriptsDir = path.join(__dirname);
const allScripts = {}; fs.readdirSync(scriptsDir).filter((f) => /\.(js|mjs|cjs)$/.test(f)).forEach((f) => { allScripts['scripts/' + f] = fs.readFileSync(path.join(scriptsDir, f), 'utf8'); });
t('only claude-resume.yml and claude-queue.yml (through their two scripts) start a Claude run', checkRunStarters(allWorkflows, allScripts).length === 0, checkRunStarters(allWorkflows, allScripts).join(' | '));
t('self-test: a third workflow running the queue script is caught', checkRunStarters(Object.assign({}, allWorkflows, { 'other.yml': 'run: node scripts/claudeQueue.js' }), allScripts).some((p) => /only claude-resume\.yml and claude-queue\.yml may/.test(p)));
t('self-test: a third workflow starting claude-run.yml is caught', checkRunStarters(Object.assign({}, allWorkflows, { 'other.yml': 'run: gh workflow run claude-run.yml -f x=1' }), allScripts).length === 1);
t('self-test: a starter that sends a raw JSON.stringify body is caught', checkRunStarters(allWorkflows, Object.assign({}, allScripts, { 'scripts/claudeResume.js': allScripts['scripts/claudeResume.js'].replace('inputsBody(', 'JSON.stringify(') })).some((p) => /inputsBody/.test(p)));
t('self-test: a third script that dispatches claude-run.yml is caught', checkRunStarters(allWorkflows, Object.assign({}, allScripts, { 'scripts/other.js': "d.gh(['workflow', 'run', 'claude-run.yml'])" })).length === 1);


/* Every workflow file pins its actions. */
files.forEach((f) => {
  const loose = unpinnedUses(allWorkflows[f]);
  t(f + ': every action is pinned to a full commit SHA', loose.length === 0);
  loose.forEach((u) => console.log('       - action is not pinned to a full commit SHA: ' + u));
});
const stepOf = (line) => 'jobs:\n  a:\n    steps:\n      ' + line + '\n';
const fullSha = 'a1'.repeat(20);
[['a tag', '- uses: actions/checkout@v4'], ['a tag under name:', '- name: x\n        uses: actions/cache@v4'], ['a branch', '- uses: actions/checkout@main'],
  ['a short SHA', '- uses: actions/checkout@' + fullSha.slice(0, 7)], ['no version', '- uses: actions/checkout'], ['a quoted tag', "- uses: 'actions/checkout@v4'"],
  ['a tag in a one-line step', '- { uses: actions/checkout@v4 }'], ['a tag with the SHA only in the comment', '- uses: actions/checkout@v4 # ' + fullSha],
].forEach(([what, line]) => t('self-test: an action pinned to ' + what + ' is caught', unpinnedUses(stepOf(line)).length === 1));
t('self-test: a tag on a job that calls another repository workflow is caught', unpinnedUses('jobs:\n  a:\n    uses: o/r/.github/workflows/x.yml@v1\n').length === 1);
t('self-test: a full SHA, a local workflow and a commented-out tag all pass',
  unpinnedUses(stepOf('- uses: actions/checkout@' + fullSha + ' # v5\n      # - uses: actions/checkout@v4\n      - uses: ./.github/workflows/rules.yml')).length === 0);

/* The guard runs on every push and pull request, so a new workflow cannot skip it. */
const guardWf = files.includes('workflow-guard.yml') ? fs.readFileSync(path.join(dir, 'workflow-guard.yml'), 'utf8') : '';
const guardTrigs = triggers(guardWf.split('\n')).map((x) => x.key);
t('workflow-guard.yml runs this check on push and pull_request',
  /node scripts\/workflowGuard\.test\.js/.test(guardWf) && guardTrigs.includes('push') && guardTrigs.includes('pull_request'));

t('workflow-guard.yml also runs every scripts/harness-tests/*.test.js, so a new harness test needs no workflow edit',
  /scripts\/harness-tests\/\*\.test\.js/.test(guardWf) && fs.readdirSync(path.join(__dirname, 'harness-tests')).some((f) => /\.test\.js$/.test(f)));

console.log(fails ? `\nWorkflow guard: FAIL (${fails})` : '\nWorkflow guard: PASS');
process.exit(fails ? 1 : 0);
