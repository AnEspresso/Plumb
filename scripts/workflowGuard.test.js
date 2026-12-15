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
  if (/--permission-mode\s+(bypassPermissions|dontAsk)|--dangerously-skip-permissions/.test(text)) problems.push('turns permission checks off');
  code.forEach((l) => {
    if (/^\s*--disallowedTools/.test(l)) return; // the deny list names these on purpose
    if (/\bgit\s+push\b.*\b(main|refs\/heads\/main)\b/.test(l)) problems.push(`pushes to main: ${l.trim()}`);
    if (/\b(firebase deploy|gcloud\s+\S*\s*deploy|gh workflow run)\b/.test(l)) problems.push(`deploys or starts a workflow: ${l.trim()}`);
  });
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

/* ---------------- the real workflows ---------------- */
const dir = path.join(__dirname, '..', '.github', 'workflows');
const files = fs.readdirSync(dir).filter((f) => /\.ya?ml$/.test(f)).sort();
t('workflows found', files.length > 0);
for (const f of files) {
  const problems = checkWorkflow(f, fs.readFileSync(path.join(dir, f), 'utf8'));
  t(`${f}: secrets and deploys run only on main`, problems.length === 0);
  problems.forEach((p) => console.log('       - ' + p));
}

/* The guard runs on every push and pull request, so a new workflow cannot skip it. */
const guardWf = files.includes('workflow-guard.yml') ? fs.readFileSync(path.join(dir, 'workflow-guard.yml'), 'utf8') : '';
const guardTrigs = triggers(guardWf.split('\n')).map((x) => x.key);
t('workflow-guard.yml runs this check on push and pull_request',
  /node scripts\/workflowGuard\.test\.js/.test(guardWf) && guardTrigs.includes('push') && guardTrigs.includes('pull_request'));

t('workflow-guard.yml also runs every scripts/harness-tests/*.test.js, so a new harness test needs no workflow edit',
  /scripts\/harness-tests\/\*\.test\.js/.test(guardWf) && fs.readdirSync(path.join(__dirname, 'harness-tests')).some((f) => /\.test\.js$/.test(f)));

console.log(fails ? `\nWorkflow guard: FAIL (${fails})` : '\nWorkflow guard: PASS');
process.exit(fails ? 1 : 0);
