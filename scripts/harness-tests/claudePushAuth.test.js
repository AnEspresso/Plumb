#!/usr/bin/env node
/* Tests that the Claude job pushes with CLAUDE_PUSH_TOKEN (so a change under .github/workflows can be pushed on GitHub),
 * and that the token stays out of Claude's reach.
 *
 * Why: run 49674107566 (#256) could not push its workflow edits. The Claude app credential cannot create or update a
 * workflow file ("refusing to allow a GitHub App to create or update workflow ... without workflows permission"). Peter
 * (12/15) added the repo secret CLAUDE_PUSH_TOKEN, a PAT that can, so every item runs on GitHub.
 *
 * Proves, by running the real "Arm the push credential" step of claude-run.yml with a fake sudo:
 *   (1) the push credential comes from CLAUDE_PUSH_TOKEN with a fallback: with the secret the step arms git (a credential
 *       helper that answers for this repository on github.com and nothing else, a secret-free push address); without it the
 *       step changes nothing, so the current credential is used;
 *   (2) the push restrictions are unchanged: the exact allowed and denied git rules (own branch only, no main, no force,
 *       no delete, no mirror, no rebase);
 *   (3) the token is never echoed, never written to the checkout, GITHUB_ENV or git config, and never named by the Claude
 *       step or any step after it.
 * Run: node scripts/harness-tests/claudePushAuth.test.js
 * To prove it fails on the old file: CLAUDE_RUN_YML=<path to an old claude-run.yml> node scripts/harness-tests/claudePushAuth.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');

let fails = 0;
const t = (label, ok) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) fails++; };

const ROOT = path.join(__dirname, '..', '..');
const YML = fs.readFileSync(process.env.CLAUDE_RUN_YML || path.join(ROOT, '.github', 'workflows', 'claude-run.yml'), 'utf8');
const lines = YML.split('\n');

/* The steps of the Claude job, as text blocks. */
const jobAt = lines.findIndex((l) => /^  claude:\s*$/.test(l));
const jobEnd = lines.findIndex((l, i) => i > jobAt && /^  [A-Za-z0-9_-]+:\s*$/.test(l));
const jobText = lines.slice(jobAt, jobEnd > 0 ? jobEnd : undefined).join('\n');
const steps = jobText.split(/^      - (?=name:|uses:|id:|run:)/m).slice(1);
const claudeAt = steps.findIndex((b) => /anthropics\/claude-code-action/.test(b));
const armAt = steps.findIndex((b) => /^\s+id:\s*pushauth\s*$/m.test(b));
const saveAt = steps.findIndex((b) => /^\s+id:\s*save\s*$/m.test(b));
const code = (b) => b.split('\n').filter((l) => !/^\s*#/.test(l)).join('\n');

t('the Claude job has an "Arm the push credential" step (id: pushauth) before the Claude step', armAt >= 0 && claudeAt > armAt);
t('(1) the credential comes from the secret CLAUDE_PUSH_TOKEN, through one env: line',
  armAt >= 0 && /^\s+PUSH_TOKEN:\s*\$\{\{\s*secrets\.CLAUDE_PUSH_TOKEN\s*\}\}\s*$/m.test(steps[armAt]));
t('(1) an empty secret falls back to the current credential (the step exits 0 and changes nothing)',
  armAt >= 0 && /\[ -z "\$PUSH_TOKEN" \]/.test(steps[armAt]));
t('(3) the Claude step and every step after it never name the token',
  armAt >= 0 && steps.every((b, i) => i === armAt || !/PUSH_TOKEN/.test(code(b))));
t('(3) the wip save step uses the same credential rule', saveAt > 0 && /CLAUDE_PUSH_ARMED/.test(steps[saveAt]));

/* (2) The push restrictions. The lists are written out in full here, so a change to them fails this test. */
const optArg = (name) => { const m = jobText.match(new RegExp('--' + name + ' "([^"]*)"')); return m ? m[1] : ''; };
const ALLOW = optArg('allowedTools').split(',');
const DENY = optArg('disallowedTools').split(',');
const BRANCH = '${{ steps.plan.outputs.name }}';
t('(2) Claude may push exactly its own branch: git push origin <branch> and git push -u origin <branch>',
  ALLOW.filter((r) => /git push/.test(r)).join('|') === `Bash(git push origin ${BRANCH})|Bash(git push -u origin ${BRANCH})`);
t('(2) the push deny list is exactly: main, HEAD:main, HEAD:refs/heads/main, :main, --force, -f, --delete, --mirror, --all, --tags',
  DENY.filter((r) => /git push/.test(r)).join('|') === ['git push origin main:*', 'git push origin HEAD:main:*', 'git push origin HEAD:refs/heads/main:*', 'git push origin :main:*', 'git push --force:*', 'git push -f:*', 'git push --delete:*', 'git push --mirror:*', 'git push --all:*', 'git push --tags:*'].map((r) => `Bash(${r})`).join('|'));
t('(2) rebase, merge, approve, workflow, run, api, secret, firebase and gcloud stay denied',
  ['git rebase:*', 'gh pr merge:*', 'gh pr review:*', 'gh workflow:*', 'gh run:*', 'gh api:*', 'gh secret:*', 'firebase:*', 'gcloud:*'].every((r) => DENY.includes(`Bash(${r})`)));
t('(2) no allow rule is wider than before (no git, gh, git config or sudo wildcard)',
  !ALLOW.some((r) => /^Bash\((git|gh|sudo|env|printenv|cat|sh|bash)(:\*|\s+config)/.test(r)) && !ALLOW.includes('Bash(git config:*)'));

/* Run the step for real. sudo is a shim: it runs the command as the current user (and drops the -o root -g root of install). */
function runArm(env) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pushauth-'));
  const bin = path.join(root, 'bin');
  fs.mkdirSync(bin);
  fs.writeFileSync(path.join(bin, 'sudo'), '#!/bin/bash\nif [ "$1" = -n ]; then shift; fi\nif [ "$1" = install ]; then shift; a=(); while [ $# -gt 0 ]; do case "$1" in -o|-g) shift 2;; *) a+=("$1"); shift;; esac; done; exec install "${a[@]}"; fi\nexec "$@"\n', { mode: 0o755 });
  const work = path.join(root, 'work');
  fs.mkdirSync(work);
  const ghEnv = path.join(root, 'github-env');
  fs.writeFileSync(ghEnv, '');
  const dir = path.join(root, 'secret-dir');
  const m = steps[armAt].match(/^\s+run:\s*\|\s*\n([\s\S]*)$/m);
  const body = m[1].split('\n');
  const indent = body.find((l) => l.trim()).match(/^ */)[0].length;
  const script = body.map((l) => l.slice(indent)).join('\n');
  const r = spawnSync('bash', ['-c', script], {
    cwd: work, encoding: 'utf8',
    env: { PATH: `${bin}:${process.env.PATH}`, HOME: root, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', REPO: 'acme/house-book', PUSH_DIR: dir, GITHUB_ENV: ghEnv, ...env },
  });
  const envFile = fs.readFileSync(ghEnv, 'utf8');
  const exported = Object.fromEntries(envFile.split('\n').filter(Boolean).map((l) => l.split(/=(.*)/s).slice(0, 2)));
  return { r, root, work, dir, envFile, exported, bin, log: (r.stdout || '') + (r.stderr || '') };
}
const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));

if (armAt >= 0 && /run:\s*\|/.test(steps[armAt])) {
  // Built at run time so the file holds no key-shaped string for gitleaks to flag.
  const TOKEN = ['fake', 'push', 'token', 'value', '0123456789'].join('-');
  const A = runArm({ PUSH_TOKEN: TOKEN });
  t('the armed step succeeds', A.r.status === 0);
  t('(3) the token is not in the step output', !A.log.includes(TOKEN));
  t('(3) the token is not in GITHUB_ENV (the file every later step and Claude reads)', !A.envFile.includes(TOKEN));
  t('(3) the token is in no file of the checkout or the home folder', walk(A.work).length === 0);
  const tokenFile = path.join(A.dir, 'token');
  t('(3) the token sits in one file outside the checkout, readable by its owner only', fs.existsSync(tokenFile) && (fs.statSync(tokenFile).mode & 0o777) === 0o600 && fs.readFileSync(tokenFile, 'utf8') === TOKEN);
  t('(3) no other file under the secret folder holds the token', walk(A.dir).filter((f) => f !== tokenFile).every((f) => !fs.readFileSync(f, 'utf8').includes(TOKEN)));

  // git with the config the step exported, in a repo whose origin address carries ANOTHER credential (the app's).
  const repo = path.join(A.root, 'repo');
  fs.mkdirSync(repo);
  const gitEnv = { PATH: `${A.bin}:${process.env.PATH}`, HOME: A.root, GIT_CONFIG_NOSYSTEM: '1', GIT_CONFIG_GLOBAL: '/dev/null', GIT_TERMINAL_PROMPT: '0', ...A.exported };
  const git = (...a) => spawnSync('git', a, { cwd: repo, encoding: 'utf8', env: gitEnv });
  git('init', '-q');
  git('remote', 'add', 'origin', ['https://x-access-token', 'app-credential@github.com/acme/house-book.git'].join(':'));
  t('(1) git push to origin goes to an address with no credential in it, even when origin carries the app credential',
    git('remote', 'get-url', '--push', 'origin').stdout.trim() === 'https://github.com/acme/house-book.git');
  const ask = (input) => spawnSync('git', ['credential', 'fill'], { cwd: repo, input, encoding: 'utf8', env: gitEnv });
  const got = ask('protocol=https\nhost=github.com\npath=acme/house-book.git\n\n');
  t('(1) the helper hands git the token for this repository on github.com', /^username=x-access-token$/m.test(got.stdout) && got.stdout.includes(`password=${TOKEN}`));
  const rest = (input) => { const x = ask(input); return x.status !== 0 || !x.stdout.includes(TOKEN); };
  t('(3) the helper hands it to no other repository, no other host and not over http',
    rest('protocol=https\nhost=github.com\npath=other/repo.git\n\n') && rest('protocol=https\nhost=example.com\npath=acme/house-book.git\n\n') && rest('protocol=http\nhost=github.com\npath=acme/house-book.git\n\n') && rest('protocol=https\nhost=github.com\n\n'));
  const cfg = git('config', '--list', '--show-origin');
  t('(3) the token is not in git config', !cfg.stdout.includes(TOKEN) && !fs.readFileSync(path.join(repo, '.git', 'config'), 'utf8').includes(TOKEN));
  t('(3) the token is not in the environment Claude inherits (the exported git config holds a helper path, not the token)', Object.values(A.exported).every((v) => !v.includes(TOKEN)));
  fs.rmSync(A.root, { recursive: true, force: true });

  const B = runArm({ PUSH_TOKEN: '' });
  t('(1) with no secret the step succeeds and changes nothing, so the current credential is used', B.r.status === 0 && B.envFile === '' && !fs.existsSync(B.dir) && walk(B.work).length === 0);
  fs.rmSync(B.root, { recursive: true, force: true });
} else {
  t('the push step has a run: block that can be run here', false);
}

console.log(fails ? `\nclaudePushAuth: FAIL (${fails})` : '\nclaudePushAuth: PASS');
process.exit(fails ? 1 : 0);
