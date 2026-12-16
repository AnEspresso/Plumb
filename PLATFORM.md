# How the platform works: Grok Bot, Claude and GitHub

This file is app-neutral. A new app's repo copies it unchanged and keeps it current. It explains who does what, how a piece of work moves from Peter's idea to a merged pull request, and every way that movement can stall, with who gets told. Secrets are named here and never shown.

## The three parts

1. **The Grok Bot coordinator, called Projects Manager (PM).** Peter's single voice. It writes briefs, starts Claude runs, hears the done ping, chains the next item, relays Peter's merge OKs and decisions, and keeps the run log and the problem file. It writes no code. Details are in "The Grok Bot side" below.
2. **Claude Code runs.** The work. A run reads a brief, edits files on its own branch `claude/<slug>-<run id>`, runs the repo's checks, pushes that branch and opens one pull request. Runs are GitHub-only: they go through `.github/workflows/claude-run.yml` on a GitHub runner, which does not depend on the shared Grok Bot computer (the box). The box launcher and its keep-alive are retired (see "The box" below).
3. **GitHub.** Actions run the checks, the pull request carries the work, and auto-merge handles the one safe class of change. GitHub also sends the phone alerts, because it starts workflows itself even when a run dies.

Peter approves every merge. Bots never push to `main`, never merge their own work, never force-push, never publish rules and never deploy.

## How a run is started, and the done ping

- **By hand or by PM:** `gh workflow run claude-run.yml --ref main -f prompt="<the brief>" -f model=sonnet -f effort=high`. It only runs from `main`.
- **By label:** the repo owner puts the `claude` label on a brief-complete issue and `.github/workflows/claude-issue.yml` checks its gates, then calls the same run workflow.
- **By itself, twice:** `.github/workflows/claude-resume.yml` starts the one automatic retry, and starts a run that a usage limit blocked once the limit resets. It is the only workflow that starts a Claude run.

When a run ends, the last job sends ONE done ping to the coordinator: a JSON post to the work-ready webhook, signed with a bearer secret. The first app's is named `SitePlumb work ready`; a new app names its own the same way. The body has `source`, `item`, `status`, `pr_url`, `checks`, `files`, `run_url`, and `final_message` (what Claude ended with, masked; kept whole up to 4000 characters, and a longer one is cut at the end of a sentence with a last line that links to the run page, where the step summary holds all of it), plus a `note` when the harness is doing something about the stop (a retry queued, a usage limit that resumes by itself, a sign-in error).

- `status` is `ready`, `failed`, `no_pr` or `timeout`. After an auto-merge it is `auto_merged`. A message from the notifier that is only for PM to relay is `alert`; PM tells Peter and starts nothing.
- `checks` is `pass`, `fail` or `none`. The verdict comes from the required checks only. Report-only checks (the nightly mutation job) are never waited for or counted.
- If the ping to the coordinator is refused or lost, the same job tells Peter's phone through ntfy instead, and goes red.
- `scripts/workReadyPing.js` sends it, `scripts/sweepUnreported.js` finds a ready pull request whose ping was lost.

## Phone alerts (ntfy)

Every stop of a Claude run or pull request buzzes Peter's phone, from `.github/workflows/claude-notify.yml`, a workflow GitHub starts when a run or a check ends and once an hour. No Grok or Claude call is in the alert path, so alerts cost no Grok usage. `scripts/claudeNotify.js` is plain Node.

- Priority by day: 3 normal, 4 high, 2 low. From 10 PM to 6 AM Detroit every push is low (listed, no sound). Nothing is held and nothing is dropped.
- A push carries only an item name, a pull request title and a GitHub link, never Claude's final message or code, because on the public ntfy server the topic is the only password.
- If ntfy refuses a push, the coordinator webhook gets the same words (status `alert`). If both fail, the notify job goes red and GitHub emails Peter.
- Once a day (6 AM Detroit) it sends a low "Claude notify is on" test line. A missing morning line means the hourly check is down.
- **Alert only when Peter has something to do (12/16).** One alert per thing. There is exactly one idle alert, "Claude is idle", sent when a run ends with nothing else queued or running, and it lists the open pull requests that wait for Peter. The hourly check never sends a second idle alert, and no other part of the platform (the box included) sends an idle or "no work running" alert. After 3, 6, 9 hours with no run it sends "No Claude run in N hours".
- **Blockers (12/16).** The problem log (`claude-problems.md`) holds notes, follow-ups and blockers. Only a blocker buzzes Peter, and a blocker is one dated line that starts with `BLOCKER:`, for example `2026-12-16 BLOCKER: the billing test key is missing. Peter: add the secret.` A follow-up or a note is written without that word and never buzzes. Claude is told this in the rules the run gives it (`claude-run.yml`) and in `CLAUDE.md`. Whatever watches the problem log asks `node scripts/problemBlockers.js <file> --after <last line seen>`, which prints only the new `BLOCKER:` lines, and buzzes only when it prints one. A "new blocker" alert for a line without the marker is a bug.
- One case table of every alert is in `docs/plans/run-notifications.md`; `node scripts/claudeNotify.js --table` prints it.

## Every way a run stalls

| Stall | Why | Who is told |
|---|---|---|
| The Claude job fails (error, 200 turns, runner lost) | a real error | ntfy "Run failed"; one automatic retry; then ntfy again if the retry fails; PM gets `failed` (with a note not to relaunch while the retry is queued) |
| Ends with no pull request and no `Blocked:` first line | Claude quit or ended its turn early | ntfy "Stopped, no PR"; one automatic retry; PM gets `no_pr` |
| Claude says `Blocked:` and stops | the brief or a missing file or key | ntfy; no retry; the blocker is in the final message; PM relays to Peter |
| A tool was denied | the allowed-tools list in `claude-run.yml` lacks it | ntfy names the count of denied calls; the final message lists them |
| Pushed, no pull request | Claude ended before opening it | the harness opens a held draft; ntfy "draft needs a look"; PM gets `no_pr` |
| Timeout (75 minutes the Claude step, 90 the job) | the work is too big | ntfy "Run timed out"; work saved on `claude/wip-<name>`; not retried (it would time out again); PM gets `timeout` |
| Cancelled by a person | someone chose to | ntfy low; not retried; PM is not woken |
| Usage limit reached | the Claude Pro 5-hour or weekly limit | ntfy with the reset time; never retried; a "blocked until T" request is kept and `claude-resume.yml` starts it after T; PM is told not to relaunch before then |
| Sign-in error | `CLAUDE_CODE_OAUTH_TOKEN` expired | ntfy "could not sign in"; never retried; Peter renews the token |
| Queued over 10 minutes | no free runner, Actions minutes used up, or the workflow is disabled | ntfy "Run has not started" from the hourly check |
| In progress over 95 minutes | stuck past its 90 minute limit | ntfy "Run is stuck"; cancel it in Actions |
| Pull request has no checks after 10 minutes | opened with the job token (see below); the `openpr` job already closed and reopened a draft it opened once | ntfy "Checks never started: close and reopen" |
| Checks pending over 45 minutes | a stuck check | ntfy "Checks are stuck" |
| Checks fail | the work is wrong | ntfy "Checks failed"; PM gets `failed` and starts a fix |
| A ready pull request waits for Peter | no OK yet | ntfy "Ready to approve", a reminder after 2 hours, then every 4 hours (low at night) |
| A pull request conflicts with `main` or is behind it | another merge landed | ntfy "Conflict with main" or "Behind main", once per commit; Claude resolves a conflict by merging `origin/main` into its own branch |
| Nothing queued | the queue is empty | ntfy "Claude is idle" once, at the moment the run ends, listing the pull requests that wait for Peter; then "No Claude run in 3 hours" at 3, 6, 9 hours |
| The done ping is lost | webhook refused, or secret or address missing | ntfy "Coordinator ping failed"; red job; the daily sweep finds the pull request |
| The notifier itself is down | disabled, or no schedule for 60 days | no 6 AM line; GitHub emails Peter for a red notify job |
| Grok usage is used up | PM cannot wake | alerts still reach Peter's phone directly |

## The Claude Pro 5-hour and weekly limits

Claude runs on GitHub sign in with `CLAUDE_CODE_OAUTH_TOKEN`, so they draw from Peter's Claude Pro plan, not from API credits. The plan has a 5-hour limit and a weekly limit, and both are shared with Peter's own use. A long run while Peter is working in Claude can leave less room for both. When a run hits a limit, the harness reads the message, buzzes Peter with the reset time, does not retry before then, and starts the same brief again after the reset (the hourly `claude-resume.yml`). Every stop costs Peter's own usage too, so a stop that retries is limited to one automatic retry.

## Grok usage and box pauses

Grok usage is Peter's too. Every PM wake spends some. So wakes are driven by events (a done ping, a message from Peter), never by polling. Alerts to Peter's phone go straight from GitHub and spend no Grok usage. The box is a shared computer that sometimes pauses; runs live on GitHub, so a pause stops no run and no alert, and nothing watches the box for pauses any more (the box-pause alert is retired).

## CLAUDE_PUSH_TOKEN (a PAT) versus GITHUB_TOKEN

- **`GITHUB_TOKEN`** (`github.token`) is the job's own token. Events made with it do not start other workflows (a GitHub rule), except `workflow_dispatch` and `repository_dispatch`. A pull request opened with it never gets checks, and a merge made with it starts nothing.
- **`CLAUDE_PUSH_TOKEN`** is a personal access token that can push workflow files. Events made with it do start workflows, so a pull request opened with it gets its checks. It is read in two places and nowhere else: the `openpr` job (a fresh runner, never next to Claude's checkout), and one step of the Claude job, "Arm the push credential", that runs before Claude starts. Without the secret both fall back to the old credential: `openpr` to the job token (the pull request then needs a close and reopen to get checks), and the Claude job to the Claude app credential (a workflow edit is then refused).
- **Claude's own push (12/15).** The Claude app credential cannot create or update a file under `.github/workflows/` (GitHub refuses a GitHub App without the `workflows` permission; run 49674107566 hit it). So when `CLAUDE_PUSH_TOKEN` is set, `git push` in the Claude job, both Claude's push of its branch and the saved work-in-progress branch `claude/wip-<name>`, authenticates with it. The token goes into a root-only file outside the checkout and is handed out by a git credential helper that answers only for this repository on github.com. It is never an environment variable, never in a file Claude can read in the checkout, never in git config and never printed. The Claude step and every step after it never name the secret. The push rules are unchanged: its own branch only, never main, never forced, never deleted.
- `claude-resume.yml` starts a run with `GITHUB_TOKEN` through `workflow_dispatch`, which is one of the events that is allowed to start a workflow.
- A change under `.github/workflows/` needs the PAT's `workflow` permission, which the runner's job token and the Claude app credential lack. Since 12/15 a GitHub run pushes it with `CLAUDE_PUSH_TOKEN` (above), so workflow edits run on GitHub and no longer need the box. Without the secret the run stops at the push and says so.

## Actions minutes

Every job spends Actions minutes. On a private repo the plan has a monthly allowance, and when it is used up, jobs sit queued (the "queued over 10 minutes" alert is the signal). Public repos' standard runners do not use an allowance, but the speed still matters. The Claude job has a 90 minute cap, the others have `timeout-minutes` too. The report-only mutation job (the Stryker ledger step, about 37 minutes a run and two-thirds of all CI time) now runs nightly plus on request, not on every push (`.github/workflows/money.yml`). It stays report-only with the same thresholds.

## Checks and the merge flow

1. A Claude run opens a pull request against `main`. Required checks run: `gitleaks` and `guard`, the workflow guard, and whatever the repo's own checks add. Report-only checks do not decide anything.
2. When the checks finish, Peter hears "Ready to approve" and PM gets `ready` and chains the next item.
3. **Peter's OK is required to merge.** PM relays the OK and merges. Claude never merges its own pull request, and bots never push to `main`.
4. **The one exception:** `.github/workflows/claude-automerge.yml` merges a `claude/` pull request by itself when it is a safe change (nothing under the app, every required check green, the head commit pinned) and it is not labeled `hold` or `no-auto-merge`. It runs from `main`'s copy of its script, so a pull request cannot change the rule that judges it. It sends one low "Merged" alert.
5. No run ever deploys, publishes rules or touches production. A rules or deploy change is a separate pull request, and Peter publishes it himself through its own workflow.

## The hold label

A pull request labeled `hold` is not merged by auto-merge, gets no conflict or reminder alerts, and waits for a human. The harness puts it on the draft it opens when Claude pushed and opened nothing. Peter removes it, or marks the draft ready, when he has looked.

## Secrets, named only

Values live only in GitHub Secrets and variables and in the owner's untracked folder, never in a file, a note, a log or a ping. Names:

- `CLAUDE_CODE_OAUTH_TOKEN`: signs the Claude action in to Peter's Claude plan.
- `CLAUDE_PUSH_TOKEN`: the PAT above, read by the `openpr` job and by the "Arm the push credential" step of the Claude job only.
- `NTFY_TOPIC`: the ntfy topic for Peter's phone; the only password on the public server.
- `SITEPLUMB_WORK_READY_SECRET`: the bearer secret for the coordinator webhook, with the address kept in the repo variable `SITEPLUMB_WORK_READY_URL` (the address is not stored in the public repo). A new app uses its own pair of names.

Anything that writes a note masks key-shaped text first. gitleaks scans every commit, so a fake key must be built at runtime, never written as a literal.

## The Grok Bot side

This section is the one place the Grok side is written down. PM and dr eggbot keep it current. **Any change on the Grok side (a new routine, ping, bot role or box job) ships as a small Claude PR that updates this section in the same change.**

### Projects Manager (PM)

Peter's single voice and the coordinator. It writes briefs, launches runs, takes done pings, chains items, relays merge OKs and decisions, and writes the run log and the problem file. It writes no code; code is always a Claude run.

### dr eggbot v2

Designs and tunes the bots (their roles, prompts and routines). When Peter is in its chat it relays his requests to PM, so Peter still has one voice.

### The box (the Grok Bot computer)

Runs are GitHub-only (workflow edits too: since 12/15 a GitHub run pushes under `.github/workflows/` with `CLAUDE_PUSH_TOKEN`), so the box machinery for runs is retired as of 12/16. The repo no longer carries any of it. The box keeps only what is not a run (files, the problem log, PM's own routines).

**Retire these on the Grok side, outside this repo (the coordinator does it; nothing in the repo can):**

- the box launcher (`/workspace/claude-launch.sh`) and its box done ping (source `box`), with the box-only webhook secret variable it used;
- the box keep-alive routine;
- the watchdog's launch checks, its box-pause alert and its idle-on-box alert (the "no work running" alert). "Claude is idle" from GitHub is the only idle alert;
- the "new blocker" routine's rule of alerting on every new problem-log line: it now alerts only on a line that starts with `BLOCKER:` (see "Phone alerts"), using `scripts/problemBlockers.js`.

`scripts/sweepUnreported.js` (the daily sweep) is the one box job that stays for now: it only pings for a ready pull request whose done ping was lost.

### Pings and routines

- The done-ping webhook, `SitePlumb work ready` for the first app: the one way a finished run wakes PM. Named only; the address and secret are in the secrets list above.
- One-time backstop routines: a timed check PM sets so a missed ping is caught. Each is set once, for one item, and removed when the item is done.
- Quiet hours: ntfy is low priority from 10 PM to 6 AM Detroit. A done ping is not held at night, because chaining overnight is the point.
- What wakes PM: a done ping, a backstop routine firing, or a message from Peter (or from dr eggbot relaying Peter). Nothing else.

### Grok usage

Each wake costs Peter usage. So pings are event-driven, there is no polling and no babysitting a run, and a status check is a message from Peter, not a loop. A stall that Peter must see goes to his phone directly (see "Phone alerts"), not through PM.

## Keeping this file true

`scripts/harness-tests/platformDoc.test.js` fails if `CLAUDE.md` stops pointing here, if a section above goes missing, if a `claude-*.yml` workflow is not named here, if this file names the app or shows a secret value, or if a file it names is gone. An external dead-man's switch (a free service that emails if the hourly check stops pinging it) is a possible later addition; it needs a sign-up, so nothing here depends on one.
