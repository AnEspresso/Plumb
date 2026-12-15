# Tools that actually speed SitePlumb

No Figma-as-source. No Storybook. The live app is the canvas.

## Every change (blocking)

```bash
# Logic (jsdom) — run this first
cd app && node sim.js

# One black action, pills on one line, no overflow
node scripts/sheet-contract.mjs

# Four surfaces, one glance — overflow fails the run
node scripts/contact-sheet.mjs
# open screenshots/contact/index.html
```

CI runs sim, subfilter, qa.js, engines, contact sheet, and the sheet contract.

Workbench → **Run census** is the same contract on whatever sheet is open. Copy it into a bug.

## Visual regression (local, look first)

Tight set only: home, house briefing, People, Add a sub, Company.

```bash
node scripts/pixel-tight.mjs            # fail if >0.6% pixels moved
node scripts/pixel-tight.mjs --bless    # after you looked at the shots
```

Baselines live in `app/qa-baseline/tight/`. Do not auto-bless in CI.

`app/qa.js` is the deeper Chrome pass (fonts, hit-tests, axe). Same --bless rule.

## Ink the Book

```bash
node scripts/ink-the-book.mjs
# on fail, open screenshots/ink-the-book/trace.zip in Playwright trace viewer
```

First Hour is the human gate before a real builder sits down. It is not a commit gate.

## Materials (tokens)

Open `app/tokens.html` — paper, oak, clay, type, 8px rhythm. If a color is not on that page, it does not go in the app.

## Cloud without touching live

Firestore emulator must **not** use 8080 (that is the preview). It uses **8088**.

```bash
npx firebase-tools@latest emulators:start --only firestore,auth,storage
```

Needs the laptop Firebase CI token (already pinned). Do not run against production to wipe QA.

## Errors

Workbench → Copy Bug Report. `Sync.event` already ships real-user errors home. Do not add Sentry until there is a DSN you want.

## Restore a pinned app

Top bar → tap to compare → download that zip. Branches:

- `restore-2.239.0`
- `restore-2.248.0`
- `restore-2.255.0` — last version before the gold-master rewrite

## Safe auto-merge (`claude-automerge.yml`) and turning the harness off

A Claude pull request merges itself only when **both** are true:

1. **Safe.** `scripts/safeChange.js` (default deny) says so. Only docs (`*.md`), tests and tooling scripts can be safe. Never safe: anything under `app/` or `.github/`, `sw.js`, rules, `functions/`, anything with ledger, money, billing, stripe or payment in the path, a version bump, gitleaks, qa, engines, test, coverage or mutation config, `package.json` or a lock file, live-data tooling, deleted files, CLAUDE.md and HANDOFF.md, and the guards and harness scripts themselves (`workflowGuard`, `safeChange`, `weakenedTests`, `autoMerge`, `claudeIssue*`, `workReadyPing`, `sweepUnreported`). A change to a test file is also unsafe when `scripts/weakenedTests.js` finds it weaker: fewer assertion lines, fewer test cases, `.skip` `.only` `.todo` `xit` added, a check made always true, a minimum lowered, or a maximum, tolerance or timeout raised, or an expected number changed. It reads text only, so a check weakened in meaning (say `strictEqual` turned into `ok`) still needs a reviewer.
2. **Green.** Every check on the exact head commit is green (at least `gitleaks` and `guard`, and nothing else pending or failed). `scripts/autoMerge.js` looks twice, the second time right before it merges, and the squash merge is pinned to the commit it judged.

Only same-repository `claude/` branches into `main` qualify. Put the label `no-auto-merge` on a pull request to keep it for a human. It runs from `main`'s copy of the workflow and scripts after a check workflow finishes, so a pull request cannot change the rule that judges it. After a merge it sends one `auto_merged` ping. Merges made with the workflow token do not start other workflows (a GitHub rule); safe changes never touch the app, so nothing needs to.

Branch protection on `main` is not set today (checked 2026-12-14). The workflow does its own check, but protection is the second lock: Settings, Branches, Add branch protection rule for `main`, "Require status checks to pass before merging", add `gitleaks` and `guard`.

### Turn each piece off in one step

| Piece | One step |
| --- | --- |
| Auto-merge | `gh workflow disable claude-automerge.yml` (or label one PR `no-auto-merge`) |
| Label to start | `gh workflow disable claude-issue.yml` |
| GitHub done ping | `gh workflow disable claude-run.yml` stops GitHub runs; or delete the repo variable `SITEPLUMB_WORK_READY_URL` and the ping job stops sending |
| Box done ping | `export CLAUDE_LAUNCH_PING=off` before launching |
| Daily sweep | remove its schedule in the bot |

Re-enable with `gh workflow enable <file>`.

## Claude run on GitHub (`claude-run.yml`)

Starts a Claude Code run on GitHub's own runner, so it does not stop when the shared box pauses. Manual only, and only from `main`.

```bash
gh workflow run claude-run.yml --ref main -f prompt="<the brief>" -f model=sonnet -f effort=high
# optional: -f branch=<branch the work starts from> (default main)
```

The run works on its own branch `claude/<slug>-<run id>`, pushes only that branch and opens a pull request against `main`. It never pushes to `main`, merges, deploys, publishes rules or starts another workflow. The pull request still needs Peter's approval and Projects Manager's merge. `scripts/workflowGuard.test.js` fails if the workflow uses an unpinned action, starts any other way, gets wider permissions, or loses a no-push-to-main rule. Needs the repo secret `CLAUDE_CODE_OAUTH_TOKEN`. Runs one at a time per starting branch (GitHub keeps only one waiting).

Smoke-tested 2026-12-14: dispatch opens a PR on claude/<slug> branch.
