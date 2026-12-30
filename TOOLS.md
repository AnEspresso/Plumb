# Tools that actually speed SitePlumb

No Figma-as-source. No Storybook. The live app is the canvas.

## Every change (blocking)

```bash
# Logic (jsdom) — run this first. A fresh worktree needs only these two lines (about 3 minutes, 4,600+ checks):
npm ci          # repo root: the same pinned jsdom, puppeteer and fonts CI uses
npm run sim     # the 7 parts of app/sim.js side by side on one machine, then the gate (one process: node app/sim.js)

# One black action, pills on one line, no overflow
node scripts/sheet-contract.mjs

# Four surfaces, one glance — overflow fails the run
node scripts/contact-sheet.mjs
# open screenshots/contact/index.html
```

CI runs sim, subfilter, qa.js, engines, contact sheet, and the sheet contract.

There is no `app/node_modules` and there must never be a tracked symlink (`node scripts/noSymlinks.js` fails CI on one). All test packages live in the root `package.json` and lockfile; `node app/breakit.js` and `node app/qa.js` find them by walking up to `../node_modules`.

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

Open `tokens.css` at the repo root — paper, oak, clay, type, corners, 48px tap size. It is the one palette for the website, the legal pages and the packet page, taken from the app. If a color is not in that file, it does not go on the site or in the app. (The old `app/tokens.html` page showed a retired palette and was removed.)

The app's own styles are in `app/plumb.css`, with one `:root` at the top and one shared screen palette under it. Never add a `<style>` block to `plumb.html`. A test that reads or boots the page uses `pageSource()` from `app/appfile.js`, which puts the styles and the code back in (jsdom does not load a linked file).

The app's code is in `app/plumb.js`, loaded once near the end of `plumb.html`. The page keeps only two tiny scripts in its head (the text size and the sign-in and sync scripts), which must run first. Never add app code to `plumb.html`. `plumb.js` runs as one plain script, so a top-level name can be declared only once in it.

**Find your place in it** with `npm run map -- <feature word or function name>` (`scripts/codeMap.js`, plain Node, no packages): the line ranges in `app/plumb.js` and the check sections in `app/sim.js`, worked out from the files each time, so there is no map file to refresh or merge. Add `--all` for the full list. If it cannot follow a file it prints an error and no ranges.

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
2. **Size labels first.** Add `small` (sonnet, medium effort) or `hard` (opus, high effort) BEFORE the `claude` label. No size label means sonnet, high effort. The issue body can say it instead, each on a line of its own: `Model: claude-sonnet-5-6` (any model `claude-run.yml` accepts), `Effort: low|medium|high`, or `Tier: hard|normal|small`. `Model` and `Effort` win over the labels. `Tier` counts only with no `hard` or `small` label and no `Model` or `Effort` line (hard is `claude-opus-5-6` high). Long runs read the same lines. `Standalone: yes` (or a short reason) keeps an item out of any stack.
3. **One a day.** At most one label-started run per day. The label `rush` allows a second one that day.
4. **Five hours apart.** No run starts within 5 hours of another label-started run, rush or not. If GitHub cannot say what ran before, nothing starts.
5. **One at a time.** Runs are queued and never cancelled (GitHub keeps one waiting).

The pull request body ends with "Closes #n". Labels `claude`, `small`, `hard` and `rush` must exist in the repo (create them once under Issues, Labels).

Roll back in one step: `gh workflow disable claude-issue.yml` (or Actions, Claude issue, the three dots, Disable workflow). Labeling then does nothing. Runs started by hand with `claude-run.yml` are unaffected.

## Long runs (`claude-queue.yml`)

Several items, one window, one digest, nobody watching (plan: `docs/plans/long-runs.md`). Peter tells PM what to run. PM writes the issues (the Claude item template, as above) and runs the queue once:

`gh workflow run claude-queue.yml --ref main -f items="212, 214, 215" -f window="overnight (until 6 AM)" -f mode="plan only"`

1. **Plan only first.** It prints the order, the model for each item, which items name the same files and whether the week has room, and starts nothing.
2. **Start.** The same line with `-f mode=start`. It needs the repo variable `CLAUDE_WEEKLY_RUN_MINUTES` (the Claude run minutes Peter will spend in a week) and the existing `SITEPLUMB_WORK_READY_URL`, or it refuses and says which.
3. **Window.** `overnight (until 6 AM)`, `4 hours`, `8 hours`, or `until a time I type` with `ends_at` like `05:30` (Detroit). A window under 60 minutes is refused. `day_off_tomorrow=yes` moves quiet hours to 11 PM.
4. **The page.** The engine opens one issue with the label `long-run`: a table of the items and where each stands. The digest is its last comment.
5. **The rules.** One at a time in your order. An item starts only with 60 minutes left. If the run opens with items it will skip, one phone alert names each one and why. The week is capped at 85 percent of your number (Opus counted 3 times). One retry on Opus. A Claude limit stops the chain and the digest says when it resumes. All of these numbers are in `scripts/lib/longRunLedger.js`.
6. **Tests.** `node scripts/harness-tests/claudeQueue.test.js` (the rules), `claudeQueueRun.test.js` (the whole engine against a fake GitHub), `longRunDigest.test.js` (the digest) and `longRunRules.test.js` (no alert may depend on WakeParent or an agent turn).

Roll back in one step: `gh workflow disable claude-queue.yml`. Single items by hand or by label are unaffected.

## Releasing an app change: `npm run bump`

Any change to a file the phone downloads (`app/plumb.html`, `plumb.css`, `plumb.js`, `sw.js`, `p.html`, `p.css`, `p-es.js`, `h.html`, `privacy.html`, `terms.html`, `manifest.json`, `tour-audio/`) needs the release edits. Do them with one command, not by hand:

`npm run bump -- 2.591.0 "Short subtitle" "One line for the changelog"`

It sets `PLUMB_VERSION`, puts a dated note first in the changelog comment (the third part is optional and defaults to the subtitle), raises `APP_VERSION`, sets the `sw.js` cache to `plumb-v2.591.0` and the two addresses in `plumb.html` to `plumb.css?v=2.591.0` and `plumb.js?v=2.591.0` (so a new page never opens with old styles or old code). The version lines themselves are at the top of `plumb.js`. It does not write `app/index.html`: that file is not in the repo, and `scripts/build-site.sh` builds it from `plumb.html` for the live site. It refuses, and changes nothing, if the version is not greater than the current one or the text has an apostrophe, semicolon, backslash or double quote. The sim line that pins the version ("11: version and cache" in `app/sim.js`) is still yours to update.

`node scripts/rebumpVersion.js` is `npm run rebump` (see `CLAUDE.md`) with the new number fixed at main's next patch.

`scripts/releaseCheck.js` is the check in `workflow-guard.yml` ("Release check") on every pull request: if a downloaded file changed, the version must be greater than the base's, and `sw.js` must match it. The served `index.html` equalling `plumb.html` is checked by the site build (`scripts/harness-tests/buildSite.test.js` and the qa.yml site build step). Test and tooling files under `app/` (`sim.js`, `qa*.js` and the like) never ship, so a change to only those skips the check. Try it locally with `npm run releasecheck -- --base origin/main`.

`scripts/build-site.sh` ships `app/plumb.js` and `app/plumb.css` without comments and spacing (`scripts/stripApp.js`, plain Node, no packages): about 150 KB less on a first open and on every release. Only the built copy changes. The source, the sim and the tests read the commented files. Names are kept. A line map for each file is written to `<site folder>.maps/app/` (for `_site`, that is `_site.maps/app/plumb.js.map`), beside the site and never in it, so a line number in an error report on the live app can be traced to the source line. The helper reads its own output back and stops the build if it does not match the source. Test: `scripts/harness-tests/stripApp.test.js`.

## Silent-failure ratchet

`scripts/suppressions.js` is the check in `workflow-guard.yml` ("Suppression ratchet") on every push and pull request. It counts empty catch blocks (including multi-line and comment-only ones), empty promise catches, every lint or type suppression comment (the list is at the top of the script) and the entries in `.gitleaksignore` and the `.gitleaks.toml` allowlist, and compares them with `scripts/suppressions.baseline.json`. A count that goes up fails. A count that goes down passes with a note: run `npm run suppressions -- --update` (it only ever lowers) and commit the baseline. On a pull request the baseline file is also compared with the base branch's, so raising a number by hand fails too. The script, its baseline and its test are never auto-merged (`safeChange.js`) and are not scanned themselves. Do not add a new empty catch: handle the error or log it. Try it with `npm run suppressions -- --base origin/main`, which also names the files that gained one.

## Fix needs a check

`scripts/strengtheningRequired.js` is the check in `workflow-guard.yml` ("Fix needs a check") on every pull request. It turns Peter's rule "a fix gets a check that fails before and passes after" into a gate.

- **What is a fix.** The title starts with Fix (any case; a version first is fine, as in `2.562.0: Fix Free crews search`) or the pull request has the label `fix`. A title like "K1, a credit reaches the server" is not a fix to the script, so put the word Fix first or add the label `fix` on a bug fix.
- **Which fixes are gated.** Only a fix that changes `app/plumb.html`, `app/plumb.css` or `app/plumb.js`. A tooling fix, a pull request that is not a fix, and a push (it has no title or label) are skipped.
- **What counts as a check.** At least one net new `t(` call in `app/sim.js` (new lines minus removed lines, so a moved or reworded line does not count, and neither does a comment or a check made always true such as `t('x', true)`), or at least one net new line of code (not blank, not a comment) in `app/breakit.js`, `app/moneyflows.js`, an `app/*test*` file, `functions/*.test.*` or any `scripts/**/*.test.*`.
- **Not weaker.** `scripts/weakenedTests.js` must also say the change did not weaken any test file it knows (fewer assertions or cases, a test switched off, a looser number).
- **Limit.** It proves a check exists, not that it fails on the old code. Keep the before and after proof in the pull request body (the `.github/pull_request_template.md` line asks for it). It also reads text only and cannot judge how good a check is.
- **Labels and titles.** The workflow also runs when a pull request is edited, labeled or unlabeled, so adding the `fix` label or renaming the title re-checks it.
- **Auto-merge.** The script and its test are never auto-merged (`safeChange.js`).

Try it with `git diff origin/main HEAD > /tmp/pr.diff; node scripts/strengtheningRequired.js --diff /tmp/pr.diff --event pull_request --title "Fix the thing" --labels ""`.

## Restore a pinned app

Top bar → tap to compare → download that zip. Branches:

- `restore-2.239.0`
- `restore-2.248.0`
- `restore-2.255.0` — last version before the gold-master rewrite

## Safe auto-merge (`claude-automerge.yml`) and turning the harness off

A Claude pull request merges itself only when **both** are true:

1. **Safe.** `scripts/safeChange.js` (default deny) says so. Only docs (`*.md`), tests and tooling scripts can be safe. Never safe: anything under `app/` or `.github/`, `sw.js`, rules, `functions/`, anything with ledger, money, billing, stripe or payment in the path, a version bump, gitleaks, qa, engines, test, coverage or mutation config, `package.json` or a lock file, live-data tooling, deleted files, CLAUDE.md and HANDOFF.md, and the guards and harness scripts themselves (`workflowGuard`, `safeChange`, `weakenedTests`, `strengtheningRequired`, `autoMerge`, `claudeIssue*`, `workReadyPing`, `sweepUnreported`). A change to a test file is also unsafe when `scripts/weakenedTests.js` finds it weaker: fewer assertion lines, fewer test cases, `.skip` `.only` `.todo` `xit` added, a check made always true, a minimum lowered, or a maximum, tolerance or timeout raised, or an expected number changed. It reads text only, so a check weakened in meaning (say `strictEqual` turned into `ok`) still needs a reviewer.
2. **Green.** Every check on the exact head commit is green (at least `gitleaks` and `guard`, and nothing else pending or failed). `scripts/autoMerge.js` looks twice, the second time right before it merges, and the squash merge is pinned to the commit it judged.

Only same-repository `claude/` branches into `main` qualify. Put the label `no-auto-merge` on a pull request to keep it for a human. It runs from `main`'s copy of the workflow and scripts after a check workflow finishes, so a pull request cannot change the rule that judges it. After a merge it sends one `auto_merged` ping. Merges made with the workflow token do not start other workflows (a GitHub rule); safe changes never touch the app, so nothing needs to.

Branch protection on `main` is not set today (checked 2026-12-14). The workflow does its own check, but protection is the second lock: Settings, Branches, Add branch protection rule for `main`, "Require status checks to pass before merging", add `gitleaks` and `guard`.

### Turn each piece off in one step

| Piece | One step |
| --- | --- |
| Auto-merge | `gh workflow disable claude-automerge.yml` (or label one PR `no-auto-merge`) |
| Label to start | `gh workflow disable claude-issue.yml` |
| Coordinator wake and phone alerts | `gh workflow disable claude-notify.yml` stops both (since 12/16 the notifier sends the wake and the `ping` job is gone); or delete the repo variable `SITEPLUMB_WORK_READY_URL` and the wake stops sending. `gh workflow disable claude-run.yml` stops GitHub runs |
| Daily sweep | remove its schedule in the bot |
| Phone alerts (ntfy) | `gh workflow disable claude-notify.yml` |

Re-enable with `gh workflow enable <file>`.

## Claude run on GitHub (`claude-run.yml`)

Starts a Claude Code run on GitHub's own runner, so it does not stop when the shared box pauses. Manual only, and only from `main`.

```bash
gh workflow run claude-run.yml --ref main -f prompt="<the brief>" -f model=sonnet -f effort=high
# optional: -f branch=<branch the work starts from> (default main)
```

The run works on its own branch `claude/<slug>-<run id>`, pushes only that branch and opens a pull request against `main`. It never pushes to `main`, merges, deploys, publishes rules or starts another workflow. The pull request still needs Peter's approval and Projects Manager's merge. `scripts/workflowGuard.test.js` fails if the workflow uses an unpinned action, starts any other way, gets wider permissions, or loses a no-push-to-main rule. Needs the repo secret `CLAUDE_CODE_OAUTH_TOKEN`. Runs one at a time per starting branch (GitHub keeps only one waiting).

Smoke-tested 2026-12-14: dispatch opens a PR on claude/<slug> branch.

### A pushed branch always gets a pull request

Claude is told to open the pull request, but a run once pushed and then ended its turn waiting on a background check, and nothing opened it (run 49582105825). So the workflow does not rely on that. After the Claude job, the `openpr` job runs `scripts/claudeRunOpenPr.js` from its own checkout of `main` and checks the run branch: if it was pushed and has no pull request, it opens one against `main`, labeled `hold` so auto-merge skips it, with Claude's final message in the body and a line saying the harness opened it because Claude did not. It is a real pull request when the Claude job ended with success, and a DRAFT when it did not (the pushed work may be half done). This also covers a refused `gh pr create`: the Claude App sign-in that `gh` uses stops working 60 minutes into a run, and this job has its own token. The done ping waits for it, so the pull request exists before the ping and the ping carries its URL. It opens the pull request with the repo secret `CLAUDE_PUSH_TOKEN`, so the pull request gets its checks (one opened with the job token never does, a GitHub rule), and falls back to the job token if that secret is missing. It is its own job on a fresh runner, never a step that runs after Claude on Claude's runner, because Claude's step can change `GITHUB_ENV`, `GITHUB_PATH` or the `node` binary for every later step on that runner, and this token can edit workflows. If nothing was pushed, it only warns and the save step keeps the work on `claude/wip-<name>`.

### Workflow edits run on GitHub (12/15)

The Claude app credential cannot push a change under `.github/workflows/` (GitHub refuses a GitHub App without the `workflows` permission, run 49674107566). So the Claude job pushes with the repo secret `CLAUDE_PUSH_TOKEN` (a personal access token that can push workflows) when it is set, and with the app credential when it is not. The step "Arm the push credential" runs before Claude starts and is the only step in that job that names the secret. It puts the token in a root-only file outside the checkout and installs a git credential helper that answers only for this repository on github.com, then points `git push` at it through git config in `GITHUB_ENV`: an emptied credential helper list, the helper, an emptied `http.extraheader`, and a push address for `origin` with no credential in it. The token is never an environment variable, never in git config or the checkout, and never printed. The save step uses the same helper, so the wip push carries a workflow edit too. The allowed and denied git rules are exactly as before: Claude pushes only its own branch, never main, never forced, never deleted.

Checks: `scripts/harness-tests/claudePushAuth.test.js` runs the real step with a fake `sudo` and proves the token comes from the secret with the fallback, the helper answers for one repository only, the token is in no file, git config, output or `GITHUB_ENV`, and the push allow and deny lists are word for word the same. `scripts/workflowGuard.test.js` (`checkClaudePushAuth`) fails if any other step of the Claude job names the token, the step moves after Claude, the fallback goes, or the token is written anywhere else. To use it: set the repo secret `CLAUDE_PUSH_TOKEN` (a fine-grained token with Contents, Pull requests and Workflows write on this repository).

Claude also cannot end a turn waiting on background work: `--disallowedTools` names `BashOutput`, `KillShell`, `KillBash`, `Monitor`, `TaskOutput` and `TaskStop`, `CLAUDE_CODE_DISABLE_BACKGROUND_TASKS=1` is set on the Claude step, and the prompt says every check runs in the foreground. `scripts/workflowGuard.test.js` fails if any of that is removed; `scripts/harness-tests/claudeRunOpenPr.test.js` proves the pull request, the ping and the denies.

### The done ping, now the coordinator wake (one per item)

Since 12/16 (rollout step 5) `claude-notify.yml` sends this, not a job in `claude-run.yml`: the `ping` job is deleted and a guard test fails if it returns. When a Claude run ends (or the checks on its pull request end), the notifier posts ONE message to the coordinator bot's webhook (source `github`; status `ready`, `failed`, `no_pr`, `timeout` or `auto_merged`; checks `pass`, `fail` or `none`; the body keys are `source,item,status,pr_url,checks,files,run_url`, unchanged). It runs `scripts/claudeNotify.js` on `main` with the repo secret `SITEPLUMB_WORK_READY_SECRET`, even when the run failed, opened no pull request or timed out. After a wake for a ready or failed pull request, the marker comment it leaves also carries the old `siteplumb-ping` marker, so the sweep below does not repeat it. A refused wake pushes "Coordinator wake failed" to the phone and turns the notify job red.

The Claude job still records `final_message`, what Claude ended with (the wake no longer carries it; the run page holds it), so a run that ends "success" with no push and no pull request can be explained in one step (the Claude action hides its own output). The Claude job reads the last `result` entry of `claude-execution-output.json` with the copy of `scripts/claudeRunFinalMessage.js` that is on `main`, adds turns, cost, denied tools (name and command only) and the last 20 lines of `claude-problems.md` if the run made one, masks anything that looks like a key, cuts it to 1500 characters, and shows it in the run's step summary. If the step summary says `(no final message was captured from this run)`, the execution file was missing or had no result entry.

- **Limits.** The Claude step stops after 75 minutes or 200 turns, the whole job after 90 minutes (GitHub's own cap is 6 hours). On a timeout or failure, unfinished work is pushed to `claude/wip-<name>` and the wake says `timeout` and the phone alert names that branch. Pick it up with `git fetch origin claude/wip-<name>`.
- **Box launcher: retired (12/16).** Runs are GitHub-only. The box launcher and its done ping (source `box`) are retired, and so is the box keep-alive; see "The box" in `PLATFORM.md` for what the coordinator retires outside the repo.
- **Daily sweep (no LLM).** `node scripts/sweepUnreported.js` lists open pull requests whose checks have finished and pings for any not yet reported (deduped by PR number + head SHA in `/workspace/siteplumb-pinged.txt`, outside the repo). `--dry-run` lists without pinging and needs no secret. The bot runs it on a schedule; a refused ping exits 1 and the next sweep tries again. Since 12/16 it finds only a pull request the notifier did not wake, because the notifier writes the marker it reads. Keep it for one week after 12/16 as a backstop, then retire it.
- **Roll back in one step:** `gh workflow disable claude-run.yml` stops GitHub runs. To stop the sweep, remove its schedule.

### Phone alerts for every stop (`claude-notify.yml`)

Every stop of a Claude run or pull request buzzes Peter's phone through ntfy, right away, from a workflow GitHub starts itself. No Grok or Claude call is in the alert path. Why: on 12/15 from 1:47 to 2:20 PM ET no run did any work and nothing said so. Plan and case table: `docs/plans/run-notifications.md`.

- **When it sends.** A Claude run ends (failed, timed out, cancelled, never started, gate refused, no push, no pull request, held draft). Then, if no other Claude run is queued or running, ONE "Claude is idle" alert that lists the open pull requests waiting for Peter (the hourly sweep never sends a second one). Checks finish on a `claude/` pull request: "Ready to approve" or "Checks failed", once per commit and result (a hidden marker comment). Auto-merge merges one: "Merged" (low).
- **Hourly sweep.** Catches only what the paths above missed (sent with "Late:"), runs queued over 15 minutes with nothing running, runs in progress over 95 minutes, pull requests with no checks after 10 minutes and checks pending over 45 minutes. It alerts only for limits crossed since the previous sweep started, so it never repeats itself. Open `fix/*` pull requests (box runs, `hold` or not) get the same ready, failed, stuck and conflict alerts, without the branch name. In the 6 AM Detroit hour it sends one low "Claude notify is on" line; if that line is missing some morning, the sweep is down.
- **Quiet hours.** 10 PM to 6 AM Detroit every push is low priority (listed, no sound). Nothing is held.
- **Secrets.** Repo secret `NTFY_TOPIC` only, read through `env:` and never printed. On public ntfy.sh the topic is the only password, so a push carries only the item name, the pull request title and a GitHub link, never Claude's final message or code. Subscribe to the topic in the ntfy app on the phone.
- **Coordinator.** Since 12/16 (rollout step 5) the notifier sends the coordinator wake itself, from the same step, with `SITEPLUMB_WORK_READY_SECRET` and the address in `vars.SITEPLUMB_WORK_READY_URL`. Dry runs and `--table` print the body and send nothing.
- **Try it (tap by tap).**
  1. Open the repo on GitHub, tap Actions, then Claude notify.
  2. Tap Run workflow, keep the branch `main`.
  3. Pick the mode `table` to see the push and the wake for every case, with nothing sent. Or pick `test` to get one real push on the phone.
  4. Tap Run workflow, then open the run and read the step Tell Peter's phone.
- **From the box:** `node scripts/claudeNotify.js --table` prints the same table. `scripts/harness-tests/claudeNotify.test.js` proves every row, the dedupe, quiet hours, the sweep window and that the topic never leaks. `scripts/workflowGuard.test.js` fails if the workflow leaves `main`, checks out a pull request, gets another secret, drifts from auto-merge's list of checks, or stops being hourly.
- **Added 12/15 (notify-build-2).** Denied tool calls and usage-limit and sign-in stops are named in the push (read from fixed-format job annotations). The sweep also alerts on a run queued over 10 minutes, a ready pull request waiting on Peter (2 hours, then every 4), an open `claude/` pull request that conflicts with or is behind `main`, and no Claude run in 3 hours (the one idle alert is the run-end one). If ntfy refuses a push, the coordinator webhook gets the same words, and both failing turns the step red. The verdict ignores report-only checks (`scripts/lib/reportOnly.js`).
- **Roll back in one step:** `gh workflow disable claude-notify.yml`

### One automatic retry, usage limits and merging main (`claude-resume.yml`)

- **Merging main.** Claude may run `git fetch origin main` and `git merge origin/main` (and `git merge --abort`, `git switch`) to clear a conflict. Rebase and force push stay denied.
- **One retry.** When the Claude job fails, or ends with no pull request and no first line starting `Blocked:`, the `retry` job in `claude-run.yml` (read-only, no secret) leaves a request, and `claude-resume.yml` starts the same brief once with `retry=true`. A run with `retry=true`, a timeout and a run a person cancelled are never retried.
- **Usage limit or sign-in error.** Never retried. A usage limit leaves a "blocked until T" request (kept 10 days); `claude-resume.yml` runs hourly and starts it after T. Peter hears the reset time.
- **Nightly mutation.** The report-only Money mutation job runs at 2:23 AM Detroit and by Run workflow, not on every push. The ledger part runs as four slices side by side (`money-checks/ledger.cjs`), then the `mutation` job joins them.
- **Try it.** Actions, Claude resume, Run workflow, mode `dry` lists what would start and starts nothing. Roll back: `gh workflow disable claude-resume.yml`.
- **Read when it applies:** `PLATFORM.md` explains the whole Grok Bot, Claude and GitHub flow. Read it only when the task touches the harness, alerts, workflows or the Grok side.

### Check the billing of a GitHub run (plan, not API credits)

`claude-run.yml` signs in with `claude_code_oauth_token` (the repo secret `CLAUDE_CODE_OAUTH_TOKEN`), so a run draws from Peter's Claude subscription and not from API credits. It has no API key. To check it, open any run, then the step "Claude works on the run branch", and look at the list of environment variables:

- `ANTHROPIC_API_KEY:` must be empty (and `"anthropic_api_key": ""` in the action inputs);
- `CLAUDE_CODE_OAUTH_TOKEN: ***` must be set.

What the run log showed on 2026-12-14 (smoke test, run 49418363796, sonnet): `ANTHROPIC_API_KEY:` empty, `CLAUDE_CODE_OAUTH_TOKEN: ***`, `"anthropic_api_key": ""`, "Using GITHUB_TOKEN from OIDC" and a final result with `num_turns: 6` and `total_cost_usd: 0.0605`. That `total_cost_usd` is the model's list price for the run, shown by the CLI even on a subscription; it is not a charge. The log cannot show which account is billed, so the second check is on claude.ai: Settings, Usage, before and after one run; the meter moves by that run and no API charge appears in the Anthropic console.
