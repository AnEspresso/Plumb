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

## Start a Claude run by labeling an issue (`claude-issue.yml`)

Put the `claude` label on an issue and a Claude run starts, with the same limits as `claude-run.yml` (see "Claude run on GitHub" below). Only the repo owner (AnEspresso) labeling starts anything, and the workflow itself checks these gates (`scripts/claudeIssueGate.js`), so a mislabeled issue cannot burn the week:

1. **A real brief.** Open the issue with New issue, "Claude item". It must be the owner's own issue, with Goal and why, Files and Done check each filled in. If a part is missing, a comment names it, the `claude` label comes off, and no run starts. Fix the issue and label it again.
2. **Size labels first.** Add `small` (sonnet, medium effort) or `hard` (opus, high effort) BEFORE the `claude` label. No size label means sonnet, high effort.
3. **One a day.** At most one label-started run per day. The label `rush` allows a second one that day.
4. **Five hours apart.** No run starts within 5 hours of another label-started run, rush or not. If GitHub cannot say what ran before, nothing starts.
5. **One at a time.** Runs are queued and never cancelled (GitHub keeps one waiting).

The pull request body ends with "Closes #n". Labels `claude`, `small`, `hard` and `rush` must exist in the repo (create them once under Issues, Labels).

Roll back in one step: `gh workflow disable claude-issue.yml` (or Actions, Claude issue, the three dots, Disable workflow). Labeling then does nothing. Runs started by hand with `claude-run.yml` are unaffected.

## Restore a pinned app

Top bar → tap to compare → download that zip. Branches:

- `restore-2.239.0`
- `restore-2.248.0`
- `restore-2.255.0` — last version before the gold-master rewrite

## Claude run on GitHub (`claude-run.yml`)

Starts a Claude Code run on GitHub's own runner, so it does not stop when the shared box pauses. Manual only, and only from `main`.

```bash
gh workflow run claude-run.yml --ref main -f prompt="<the brief>" -f model=sonnet -f effort=high
# optional: -f branch=<branch the work starts from> (default main)
```

The run works on its own branch `claude/<slug>-<run id>`, pushes only that branch and opens a pull request against `main`. It never pushes to `main`, merges, deploys, publishes rules or starts another workflow. The pull request still needs Peter's approval and Projects Manager's merge. `scripts/workflowGuard.test.js` fails if the workflow uses an unpinned action, starts any other way, gets wider permissions, or loses a no-push-to-main rule. Needs the repo secret `CLAUDE_CODE_OAUTH_TOKEN`. Runs one at a time per starting branch (GitHub keeps only one waiting).

Smoke-tested 2026-12-14: dispatch opens a PR on claude/<slug> branch.
