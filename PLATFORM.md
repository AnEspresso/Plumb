# How the platform works: Grok Bot, Claude and GitHub

This file is app-neutral. A new app's repo copies it unchanged and keeps it current. It explains who does what, how a piece of work moves from Peter's idea to a merged pull request, and every way that movement can stall, with who gets told. Secrets are named here and never shown.

## The three parts

1. **The Grok Bot coordinator, called Projects Manager (PM).** Peter's single voice. It writes briefs, starts Claude runs, hears the done ping, chains the next item, relays Peter's merge OKs and decisions, and keeps the run log and the problem file. It writes no code. Details are in "The Grok Bot side" below.
2. **Claude Code runs.** The work. A run reads a brief, edits files on its own branch `claude/<slug>-<run id>`, runs the repo's checks, pushes that branch and opens one pull request. Runs are GitHub-only: they go through `.github/workflows/claude-run.yml` on a GitHub runner, which does not depend on the shared Grok Bot computer (the box). The box launcher and its keep-alive are retired (see "The box" below).
3. **GitHub.** Actions run the checks, the pull request carries the work, and auto-merge handles the one safe class of change. GitHub also sends the phone alerts, because it starts workflows itself even when a run dies.

Peter approves every merge. Bots never push to `main`, never merge their own work, never force-push, never publish rules and never deploy.

## Who does what

Work goes to whoever does it best, inside Peter's two subscriptions: Grok Bot (a weekly usage allowance, spent by every wake of a bot) and Claude (a $20 plan with a 5-hour and a weekly limit, plus a $500 Claude Duet credit until Jan 8, 2027; whether the credit covers runs on GitHub is not confirmed, so nothing counts on it yet). Spend Claude on code and Grok Bot only on talking to Peter.

| Participant | Strengths | Weaknesses | Route to it |
|---|---|---|---|
| **Claude Code on GitHub** (`claude-run.yml`) | Writes and tests code, follows the repo rules, makes a plan or a recommendation in plain words, resolves a conflict by merging `main`, works unattended for up to 75 minutes | Cannot see a real phone, so layout and tap-target bugs need Peter. No memory between runs except what is in the repo. Stops at the usage limit it shares with Peter's own use. Cannot merge, deploy, publish rules or start another workflow. A weak brief gives weak work | All code, tests, docs, plans and the written recommendation for each pull request. Sonnet by default, Opus for hard work and for the one fix retry |
| **GitHub** (Actions, checks, `claude-notify.yml`, `claude-resume.yml`, `claude-queue.yml`) | Always on, free of Grok usage, starts workflows by itself, so it still alerts when a run dies. Runs the required checks and the queue | No judgment. Scheduled runs are often 10 to 30 minutes late and can be dropped. Events made with the job token start nothing. One waiting run per queue. A job lasts 6 hours at most. Uses Actions minutes. Scheduled workflows stop after 60 days without activity | Checks, the order of items, the window and budget rules, every phone alert, the end-of-window digest, retries |
| **Projects Manager (PM)** (Grok Bot) | Talks with Peter in one voice. Launches a run, relays a decision or a merge OK, keeps the run log | Every turn costs Grok usage. Can wake late or not at all, as on 12/15. Writes no code. Cannot see a run's inside | As little as possible: launch a run when Peter asks, relay a merge OK, take a decision Peter gives it. Not polling, not chaining a long run, not alerts |
| **dr eggbot v2** (Grok Bot) | Designs and reviews the bot side: roles, prompts, routines. Keeps the Grok Bot section below current with PM | Costs Grok usage. Works outside the repo, so its changes drift unless they ship as a small Claude PR. Writes no code | Any change to a routine, a ping, a bot role or a box job, then a small Claude PR that updates this file |
| **Peter** | Decides, approves every merge, tests on a real phone, knows what a builder will accept | Asleep, busy or on site. His Claude use takes from the same limit as the runs | The merge yes or no, any money, sync, security rule, auth or offline brief, real-phone checks, renewing a token |

Routing rules:

1. If it is code, it is a Claude run. If it is an alert, GitHub sends it. If it is a question for Peter, a bot asks it once.
2. A bot never does work that GitHub can do on its own. Anything that must reach Peter goes straight from GitHub to his phone.
3. Long work (an overnight set of items) is chained by GitHub (`claude-queue.yml`), with one digest at the end, not by PM waking once per item. Peter tells PM what to run; PM starts the queue once and does nothing more until the digest. The design is in `docs/plans/long-runs.md`. Until Peter has checked the first short run on his phone (plan step 5), PM still chains single items by hand as before.
4. While a long run is open, no bot starts another Claude run without telling Peter, because a second run would take the one waiting slot and delay the chain.
5. One decision per message to Peter, with the options and a recommendation marked "(recommended)".

## How a run is started, and the done ping

- **By hand or by PM:** `gh workflow run claude-run.yml --ref main -f prompt="<the brief>" -f model=sonnet -f effort=high`. It only runs from `main`.
- **By label:** the repo owner puts the `claude` label on a brief-complete issue and `.github/workflows/claude-issue.yml` checks its gates, then calls the same run workflow.
- **By itself, twice:** `.github/workflows/claude-resume.yml` starts the one automatic retry, and starts a run that a usage limit blocked once the limit resets.
- **By a long run:** `.github/workflows/claude-queue.yml` works through a list of issues one at a time inside a window (see "Long runs" below). It and `claude-resume.yml` are the only two workflows that start a Claude run, and a guard test fails if a third appears.
- **Who the Claude action sees as the starter (12/16).** The queue and `claude-resume.yml` start `claude-run.yml` with the job token, so the actor is the `github-actions` bot, and the Claude action refuses a bot actor unless it is named (run 49796976426 failed in 3 seconds: "non-human actor: github-actions"). The Claude step sets `allowed_bots` to that one bot and only when it is the actor (never `*`, never another bot), and `scripts/workflowGuard.test.js` fails if it is missing or wider. A run Peter or the `claude` label starts is still a person and keeps the action's stricter default.

When a run ends, `.github/workflows/claude-notify.yml` sends ONE done ping, the coordinator wake: a JSON post to the work-ready webhook, signed with a bearer secret. **Since 12/16 (rollout step 5 of `docs/plans/run-notifications.md`) the notifier is the only sender.** The old `ping` job in `claude-run.yml` is deleted, and a guard test fails if it comes back. The reason is the same as for the phone alerts: GitHub starts the notifier when a run ends, so a run that was killed, lost its runner or never started a last job still wakes the coordinator. The first app's routine is named `SitePlumb work ready`; a new app names its own the same way. Since 12/15 (9:15 PM ET) that routine messages Peter directly instead of only waking PM, because on 12/15 it delivered to no one and woke PM late, and three ready pull requests went unreported until Peter asked. The body has `source`, `item`, `status`, `pr_url`, `checks`, `files` and `run_url`, the same as before, so the coordinator needed no change. **It no longer carries `final_message` or `note`** (the retired job read them from the Claude job, and the notifier cannot): the run page, linked as `run_url`, holds what Claude ended with in its step summary. The notifier says "do not relaunch" by sending no wake at all for a stop that the harness retries or resumes, so no note is needed.

- `status` is `ready`, `failed`, `no_pr`, `timeout` or `pr_open` (a run ended with a pull request whose checks are still running). After an auto-merge it is `auto_merged`. Work that stopped is `idle` and a pull request that conflicts with main is `conflict` (both below). A message from the notifier that is only for PM to relay is `alert`; PM tells Peter and starts nothing.
- `checks` is `pass`, `fail` or `none`. The verdict comes from the required checks only. Report-only checks (the nightly mutation job) are never waited for or counted.
- **Which rows wake the coordinator:** a pull request with green checks (`ready`), red checks (`failed`), a failed run, a timeout, a stop with no pull request (`no_pr`), a run that ended with a pull request (`pr_open`) and an auto-merge (`auto_merged`). A run cancelled by a person, a usage limit, a sign-in error, a run whose automatic retry is queued, a merge by Peter and every long-run item send none. The full list is the case table in `docs/plans/run-notifications.md`.
- **The marker.** After a wake for a `ready` or `failed` pull request, the notifier's marker comment on the pull request also carries the old ping marker (an HTML comment with the head commit). `scripts/sweepUnreported.js` (a box job, kept as a backstop for one week after 12/16) reads that marker, so it does not ping again for a pull request the notifier already woke. If the wake is refused, the old marker is left out, so that sweep still reports the pull request.
- If the wake is refused or the secret or address is missing, the notifier pushes "Coordinator wake failed" to Peter's phone and the notify job goes red, so GitHub emails Peter. For a stop at a run end, the hourly check then sends the whole alert again (titled "Late:") because the notify run was not green, and that sends the wake again. For a pull request whose checks ended, the box sweep above is the backstop.
- **Every run end wakes once, and so does work that stopped (12/16, Peter, 4:11 PM ET: "Runs need to be followed through and I need to be updated when work stops").** Two runs that ended with a draft pull request (#284, #285) logged `pr_open`, buzzed only the phone and woke nobody, and #285 then conflicted with main for three hours. Now:
  - A run that ends with a pull request sends `pr_open`. Each run end wakes the coordinator at most once per run id: after an accepted wake the notify step writes a job annotation (titled `<app>-notified`, with the run id and what was sent), and a later pass for the same run (the hourly late path, a re-run of the notify run) reads it and sends no second wake. The late path also skips a phone push it already delivered.
  - **The idle wake** (status `idle`): no Claude run is running or queued, and an open `claude/` pull request waits on the coordinator (a green draft, a conflict with main or failed checks; one labeled `hold` does not count). The note lists those pull requests. It is sent once per waiting set (the pull request numbers and head commits, kept as a marker comment), and checked at a run end, when a pull request's checks finish, and by the hourly sweep. If the same pass already woke the coordinator it is folded into that wake, because the routine sweeps everything on every wake. The phone still gets exactly one "Claude is idle" push, at the run end.
  - **The conflict wake** (status `conflict`, with `pr_url`): the hourly sweep finds an open `claude/` pull request that conflicts with main. Once per head commit, with the "Conflict with main" phone push.
  - Unchanged from #281: a review, a run whose automatic retry is queued, a cancelled duplicate and a usage-limit stop send no wake, and no idle wake at their run end. While a long run is open none of these is sent.
- `scripts/workReadyPing.js` is now a library (the body, the post, the checks verdict); nothing runs it as a job.

## Phone alerts (ntfy)

Every stop of a Claude run or pull request buzzes Peter's phone, from `.github/workflows/claude-notify.yml`, a workflow GitHub starts when a run or a check ends and once an hour. No Grok or Claude call is in the alert path, so alerts cost no Grok usage. `scripts/claudeNotify.js` is plain Node. **The notifier matches a run by the start of its run name (12/16):** a label makes it "Claude run <label>" and the long-run engine is "Claude queue <event>", and an exact-name match skipped every labeled run. `scripts/workflowGuard.test.js` starts the event against the job condition for each name.

**GitHub to ntfy is the main alert channel (dr eggbot v2, 12/15).** The Grok Bot "SitePlumb work ready" routine is the backup: it adds context and reaches Peter if ntfy does not. **No alert path may depend on WakeParent or on an agent's next turn.** Every alert Peter needs is sent from GitHub, and the Grok routine only adds context. `scripts/harness-tests/longRunRules.test.js` enforces it for the files in the alert path.

- Priority by day: 3 normal, 4 high, 2 low. **Quiet hours** are 10 PM to 6 AM Detroit, or 11 PM to 6 AM before a day off (the long-run form carries that choice): every push is low in them (listed, no sound). An ordinary push is never held. The one thing that waits is a long-run digest that finishes in quiet hours: it goes out at 6 AM at normal priority.
- A push carries only an item name, a pull request title and a GitHub link, never Claude's final message or code, because on the public ntfy server the topic is the only password.
- If ntfy refuses a push, the coordinator webhook gets the same words (status `alert`). If both fail, the notify job goes red and GitHub emails Peter. **If the coordinator wake is refused but the phone push went through, no marker is written** (12/16), so the hourly check sends the wake again (the phone push repeats, titled "Late:").
- Once a day (6 AM Detroit) it sends a low "Claude notify is on" test line. A missing morning line means the hourly check is down. **On Mondays the same pass also posts a heartbeat to the routine (source `heartbeat`, status `test`).** The routine stays silent unless the webhook failed, and then ntfy says so, so a dead routine shows within a week.
- **While a long run is open (12/16),** pushes about single items are held for the digest, because the digest carries them. A `BLOCKER:` line and every emergency (a usage limit, a sign-in error, a stuck run) still go at once, low priority at night (a silent notice, never held to 6 AM). The digest is **one ntfy push** (counts and a link only) plus **one webhook** with the full text; in quiet hours it waits for 6 AM. A green pull request Peter has not merged is re-pinged after 2 hours, then every 4 hours, also after the digest. **A digest that was built and never marked sent holds item pushes only until it is due plus 90 minutes (12/16).** After that the hourly sweep still sends it, titled "Late:", but it no longer holds every ordinary alert and coordinator wake (two closed ledgers with an unsent digest once held a ready pull request for hours).
- **Alert only when Peter has something to do (12/16).** One alert per thing. There is exactly one idle alert, "Claude is idle". Since 12/16 6:30 PM ET it is sent only by the hourly check, and only after 20 continuous minutes with no Claude run running or queued (so it arrives 20 to 80 minutes after the last run ended). If a run starts inside those 20 minutes, nothing is sent, so the gap between two queued items no longer says Claude is idle. It lists the open pull requests that wait for Peter, it is sent once per quiet spell, and no other part of the platform (the box included) sends an idle or "no work running" alert. After 3, 6, 9 hours with no run it sends "No Claude run in N hours".
- **Blockers (12/16).** The problem log (`claude-problems.md`) holds notes, follow-ups and blockers. Only a blocker buzzes Peter, and a blocker is one dated line that starts with `BLOCKER:`, for example `2026-12-16 BLOCKER: the billing test key is missing. Peter: add the secret.` A follow-up or a note is written without that word and never buzzes. Claude is told this in the rules the run gives it (`claude-run.yml`) and in `CLAUDE.md`. Whatever watches the problem log asks `node scripts/problemBlockers.js <file> --after <last line seen>`, which prints only the new `BLOCKER:` lines, and buzzes only when it prints one. A "new blocker" alert for a line without the marker is a bug.
- One case table of every alert is in `docs/plans/run-notifications.md`; `node scripts/claudeNotify.js --table` prints it.

## Long runs

Peter starts a long run by telling PM in chat (decided 12/15). PM proposes the items, the order, the window and a reason for each, and after Peter says yes PM writes the issues (the Claude item template) and runs `gh workflow run claude-queue.yml -f items="212, 214" -f window="overnight (until 6 AM)" -f mode=start`. Using `-f mode="plan only"` first prints what would run and starts nothing. The same form is in the Actions tab for Peter as a backup, so its inputs stay plain.

- **The ledger.** One issue with the label `long-run`: a table of the items and a hidden state block. Only the engine (`scripts/claudeQueue.js`) writes it. It is also the page Peter can open to see where a run is.
- **The chain.** The engine starts item 1, and each time a Claude run ends GitHub starts the engine again, which records how that item ended and starts the next. An hourly pass catches a lost end event. One item at a time, in Peter's order.
- **The rules, one place:** `scripts/lib/longRunLedger.js`. An item starts only with at least 90 minutes left in the window. Items are never started past 85 percent of the weekly Claude run minutes Peter set (`CLAUDE_WEEKLY_RUN_MINUTES`), with Opus minutes counted three times, which keeps a 15 percent reserve. The $500 credit is not counted on. A failed item gets ONE retry, on Opus with high effort, from the saved work. A usage limit stops the chain and the digest says "stopped: Claude limit, resumes at X". Nothing is retried or started before then.
- **Order of merges.** App items stack: item 2 starts from item 1's branch, so the versions never collide, and the digest lists the merge order. Other items start from `main`.
- **One merge per stack, and a one-command catch-up (12/20/2026).** A stacked pull request still clashes with `main` on the version lines once the one under it is squashed in, because both sides changed the same lines to different versions. So the digest now recommends merging only the top of a stack, which already carries every item under it (one merge, one version, no catch-up), and closing the rest (`scripts/longRunDigest.js`, proved by `scripts/harness-tests/longRunDigest.test.js`). When pull requests do merge one at a time, the catch-up is `git merge origin/main` then `npm run rebump` (`scripts/rebump.js`): it takes main's version lines, bumps again above main with the branch's own words, and stops on any real conflict without guessing (`scripts/harness-tests/rebump.test.js`). `npm run bump` now also moves the sim's one version pin, which runs used to move by hand.
- **Two or more app items always go through the queue (12/20/2026).** Started by hand, each from `main`, every app pull request edits the same version lines, so each merge makes all the others clash. On 12/19 to 12/20 eight app items started that way cost six full rebuild runs. Through the queue they stack instead.
- **The digest.** When the work is done or the window closes the engine builds ONE digest (`scripts/longRunDigest.js`, no LLM): what changed, why, Claude's recommendation and the decision, per item. Claude writes those four lines in a `Digest note` at the end of each pull request body.
- **A refused start.** The engine and `claude-resume.yml` both start a run with `gh workflow run claude-run.yml --json`, and every input in that body is sent as text (`scripts/lib/dispatchInputs.js`; a JSON true for `retry` is a type the dispatch API does not take). When GitHub still refuses a start, the log shows a warning with the first line GitHub gave, and the job stays green because the next pass tries again: `claude-resume.yml` keeps the request for the next hour, and the engine puts the item back to waiting. The same three strikes apply to both (`maxStartRefusals` in `scripts/lib/longRunLedger.js`). In the engine, the third refusal in a row writes the item off ("needs you" in the digest) and turns the engine job red. In the resume job, the count of refusals for the same request rides in a small artifact (`claude-resume-refusals`, uploaded after each pass); the third refusal in a row turns the job red, the request is kept, and every later refusal is red too, so a request stuck since last night is never a quiet green. If the count cannot be read or saved, the job goes red as well. The hourly notify sweep reads red `claude-resume.yml` runs and sends one alert, "Claude resume could not start a Claude run", that names the real problem. A red job here used to fire a false "main CI failed" alarm, and after a green-on-refusal change a stuck request would have been silent.
- **Rollback in one line:** `gh workflow disable claude-queue.yml` puts everything back to one item at a time, started by hand.

## Every way a run stalls

| Stall | Why | Who is told |
|---|---|---|
| The Claude job fails (error, 200 turns, runner lost) | a real error | ntfy "Run failed"; one automatic retry; then ntfy again if the retry fails; PM gets `failed` only when no retry is queued; while the retry is queued PM is not woken, so it cannot relaunch (since 12/16 this replaces the old note) |
| Ends with no pull request and no `Blocked:` first line | Claude quit or ended its turn early | ntfy "Stopped, no PR"; one automatic retry; PM gets `no_pr` |
| Claude says `Blocked:` and stops | the brief or a missing file or key | ntfy; no retry; the blocker is in the final message; PM relays to Peter |
| A tool was denied | the allowed-tools list in `claude-run.yml` lacks it | ntfy names the count of denied calls; the final message lists them |
| A long run stops moving | the engine's end event was lost, or a start was refused, or the engine itself failed | ntfy "Long run stalled" after 20 minutes (the hourly engine pass restarts it), "Long run: the engine failed" when a pass fails, "Long run is overdue" an hour past the window end |
| The digest is not sent | quiet hours (held to 6 AM on purpose), or a late pass | the hourly sweep is the floor and sends it at the first pass after 6 AM, titled "Late:" if over 30 minutes past due; ntfy is always tried first, the routine gets the full text as well |
| Pushed, no pull request | Claude ended before opening it | the harness opens a held draft; ntfy "draft needs a look"; PM gets `no_pr` |
| Timeout (75 minutes the Claude step, 90 the job) | the work is too big | ntfy "Run timed out"; work saved on `claude/wip-<name>`; not retried (it would time out again); PM gets `timeout` |
| Cancelled by a person | someone chose to | ntfy low; not retried; PM is not woken |
| Usage limit reached | the Claude Pro 5-hour or weekly limit | ntfy with the reset time; never retried; a "blocked until T" request is kept and `claude-resume.yml` starts it after T; PM is not woken, so it cannot relaunch before then (since 12/16 this replaces the old note) |
| Sign-in error | `CLAUDE_CODE_OAUTH_TOKEN` expired | ntfy "could not sign in"; never retried; Peter renews the token |
| Queued over 10 minutes | no free runner, Actions minutes used up, or the workflow is disabled | ntfy "Run has not started" from the hourly check |
| In progress over 95 minutes | stuck past its 90 minute limit | ntfy "Run is stuck"; cancel it in Actions |
| Pull request has no checks after 10 minutes | opened with the job token (see below); the `openpr` job already closed and reopened a draft it opened once | ntfy "Checks never started: close and reopen" |
| Checks pending over 45 minutes | a stuck check | ntfy "Checks are stuck" |
| Checks fail | the work is wrong | ntfy "Checks failed"; PM gets `failed` and starts a fix |
| A ready pull request waits for Peter | no OK yet | ntfy "Ready to approve", a reminder after 2 hours, then every 4 hours, also after a long-run digest (low in quiet hours, never silent by day) |
| A pull request conflicts with `main` or is behind it | another merge landed | ntfy "Conflict with main" or "Behind main", once per commit; Claude resolves a conflict by merging `origin/main` into its own branch |
| Nothing queued | the queue is empty | ntfy "Claude is idle" once, from the hourly check, only after 20 continuous minutes with no run running or queued (never at the moment a run ends, and not at all if a run starts first), listing the pull requests that wait for Peter; then "No Claude run in 3 hours" at 3, 6, 9 hours |
| The coordinator wake is lost | webhook refused, or secret or address missing | ntfy "Coordinator wake failed"; red notify job; the box sweep (`scripts/sweepUnreported.js`) finds a ready pull request because the old marker is left out |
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
- `CLAUDE_WEEKLY_RUN_MINUTES`: a repo variable (not a secret), the Claude run minutes Peter is happy to spend in a week. Without it the long-run engine refuses a real start.

Anything that writes a note masks key-shaped text first. gitleaks scans every commit, so a fake key must be built at runtime, never written as a literal.

## The Grok Bot side

This section is the one place the Grok side is written down. PM and dr eggbot keep it current. **Any change on the Grok side (a new routine, ping, bot role or box job) ships as a small Claude PR that updates this section in the same change.**

### Projects Manager (PM)

Peter's single voice and the coordinator. It writes briefs, launches runs, takes done pings, chains single items, relays merge OKs and decisions, and writes the run log and the problem file. **For a long run (12/16)** it proposes the items, order, window and reason for each, writes the issues, runs `claude-queue.yml` (plan only first when Peter wants to see it), and then does nothing until the digest. While a long run is open it launches no other Claude run without telling Peter. It writes no code; code is always a Claude run. Its turns cost Grok usage, so it does as little as possible (see "Who does what"). It is no longer the only listener for a done ping: the routine below reaches Peter on its own. A long run is chained by GitHub and not by PM.

### dr eggbot v2

Designs and tunes the bots (their roles, prompts and routines). When Peter is in its chat it relays his requests to PM, so Peter still has one voice.

### The box (the Grok Bot computer)

Runs are GitHub-only (workflow edits too: since 12/15 a GitHub run pushes under `.github/workflows/` with `CLAUDE_PUSH_TOKEN`), so the box machinery for runs is retired as of 12/16. The repo no longer carries any of it. The box keeps only what is not a run (files, the problem log, PM's own routines).

**Retire these on the Grok side, outside this repo (the coordinator does it; nothing in the repo can):**

- the box launcher (`/workspace/claude-launch.sh`) and its box done ping (source `box`), with the box-only webhook secret variable it used;
- the box keep-alive routine;
- the watchdog's launch checks, its box-pause alert and its idle-on-box alert (the "no work running" alert). "Claude is idle" from GitHub is the only idle alert;
- the "new blocker" routine's rule of alerting on every new problem-log line: it now alerts only on a line that starts with `BLOCKER:` (see "Phone alerts"), using `scripts/problemBlockers.js`.

`scripts/sweepUnreported.js` (the daily sweep) is the one box job that stays for now. **Changed 12/16 (rollout step 5):** it only pings for a ready pull request whose wake the notifier did not send, because the notifier now writes the marker it reads (see "How a run is started, and the done ping"). Keep it for one week after 12/16 as a backstop, then retire it on the box, outside this repo. `claude-run.yml` has no ping job any more.

### Pings and routines

- The done-ping webhook, `SitePlumb work ready` for the first app: the one way a finished run reaches the Grok side. **Changed 12/15 (9:15 PM ET): the routine now messages Peter directly** with what the ping says (ready, failed, no PR, timeout), so a coordinator that is slow to wake no longer hides a ready pull request. Whether PM also receives each ping, to chain the next item, is for PM and dr eggbot to confirm in the next change to this section. Named only; the address and secret are in the secrets list above.
- **What the routine relays now (12/15, 9:15 PM ET).** It messages Peter right away, and PM's own wake reaches him within about a minute (measured 12/15, 9:29 PM ET). It is the backup channel and adds context; GitHub's ntfy push is the main one.
- **Held messages go out at 6 AM.** A message the routine holds for quiet hours is released at 6 AM Detroit. A `BLOCKER:` line or an emergency is a silent notice, not held (Peter, 12/15).
- **Grok "code mode" (12/15) turns routines into scripts**, so the first runs of any routine are watched: dr eggbot v2 or PM reads the first runs, and a changed routine is watched again.
- **The heartbeat.** The weekly test line (Mondays, 6 AM Detroit) also posts to this webhook with `"source":"heartbeat"` and status `test`. The routine stays silent for it unless the webhook itself failed, so a routine that stopped delivering is found within a week.
- The planned digest for a long run (`docs/plans/long-runs.md`) uses this same routine once at the end of the window, with the full text (source `long-run`, status `digest`). The routine only relays it to Peter and starts nothing. The ntfy headline goes first and is independent of it.
- One-time backstop routines: a timed check PM sets so a missed ping is caught. Each is set once, for one item, and removed when the item is done.
- Quiet hours: ntfy is low priority from 10 PM (11 PM before a day off) to 6 AM Detroit. A done ping is not held at night, because chaining overnight is the point.
- What wakes PM: a backstop routine firing, a message from Peter (or from dr eggbot relaying Peter), and a done ping when PM is still set to receive it. Nothing else. The routine messaging Peter does not wake PM by itself.

- **Fewer wakes (Peter, 12/16/2026, 8:33 AM ET).** Each wake of the `SitePlumb work ready` routine spends Grok usage even when nothing is new, so:
  - The done ping for a real pull request stays.
  - The coordinator is not woken for a review retry, a duplicate ping or a cancelled duplicate. A comment-only review (run title `Claude run pm-plan-review...`) opens no pull request on purpose, so it is never retried for "no pull request" (`scripts/claudeRetry.js` reads the run label, and `claude-run.yml` passes it). A review whose Claude job fails is not retried either: a retry cannot be told apart from a finished review afterwards. A review also sends no "no pull request", cancelled or timeout wake (`scripts/claudeNotify.js`); the phone push still goes, and a review whose Claude job truly fails still wakes once. A review stopped by the usage limit starts again once after the reset and is never retried.
  - A failed run that is not a review still gets its one automatic retry, and a long-run item (`Claude run lr...`) still sends no per-item wake.
  - No backstop is added that only rechecks a run whose done ping already arrived.
  - dr eggbot v2 is left out of this unless Peter asks for it.

- **Fewer phone pushes, the wakes unchanged (Peter, 12/16/2026, 6:30 PM ET).** Projects Manager now reports finished work in chat, so two pushes were mostly duplicates and told Peter things needed him when they did not. (1) "Draft checks passed" is no longer pushed to the phone. The webhook to Grok Bot is unchanged: a run that ends with a pull request still sends `pr_open`, a ready pull request still sends `ready`, failed checks still send `failed`, and a green draft is still named by the `idle` wake once nothing runs. (2) "Claude is idle" is a phone push only after 20 continuous minutes with no Claude run running or queued; a run that starts inside the 20 minutes cancels it. The `idle` wake to PM (work waiting on the coordinator) is not delayed and is not a phone push. `scripts/harness-tests/claudeNotify.test.js` proves all four: no ntfy call for a green draft, the webhook still called for it, no idle push under 20 minutes, one idle push at 20 minutes or more.
- **One wake per sweep, and no wake for a run end already delivered (Peter, 12/20/2026).** On 12/20 the hourly check (run 50601127653, 3:19 to 3:22 AM ET) sent 17 `SitePlumb work ready` wakes in two minutes, one for every open draft (#332 to #348), though each run end had already woken the coordinator. That burned about 4% of the weekly Grok usage for nothing. The causes and the rules that now hold (`scripts/claudeNotify.js`, proved by `scripts/harness-tests/claudeNotifyStorm.test.js`):
  - **A delivered run end is never sent again.** The hourly check used to look for a run end's notify run in the newest 100 notify runs only. Every check workflow that ends on a `claude/` branch starts a notify run too, so an overnight batch pushed the run-end ones off that page. It now reads the notify runs page by page back to the start of its window, and it recognizes a run by its run id, so a labeled run (`Claude run <label>`) is found whatever its list name says.
  - **At most ONE coordinator wake per hourly check.** Wakes found during a check are queued and sent together at the end: the item's own wake when there is one, else a single wake that says how many items were missed and names them, led by the most urgent status (failed, timeout, no_pr, conflict, pr_open, ready, auto_merged, idle). The routine already sweeps every pull request on any wake, so one is enough. Markers and the notified annotation are written only after that one wake is accepted, so a refused wake is tried again by the next check, and a refused wake still tells the phone and turns the step red.
  - **An `idle` wake needs 20 continuous quiet minutes.** It is sent only when no Claude run is running or queued and the last run ended at least 20 minutes ago, never at the moment a run ends or a pull request's checks finish, and once per unchanged waiting set (a marker comment). An `idle` that rides on a wake the same pass already sends costs nothing extra.
  - Real alerts are unchanged: failed and timed-out runs, a missed run end that nobody was told about, a conflict, a refused wake and every phone alert still go.
- **The routine sweeps on every wake (Peter, 12/16/2026, 4:11 PM ET: "Runs need to be followed through and I need to be updated when work stops").** Every finished Claude run now wakes the `SitePlumb work ready` routine once (`pr_open` included), and so do work that stopped (`idle`) and a conflict (`conflict`); see "How a run is started, and the done ping". Whatever the status, each wake runs the same sweep, in this order:
  1. **Fix what is broken.** For each open `claude/` pull request that conflicts with main or has failed checks, start one rebuild run on its branch (merge origin/main into it, or fix the failing check). Never more than one run for the same pull request and head commit.
  2. **Report green pull requests once.** A pull request whose checks are all green is told to Peter once per head commit. The routine keeps what it has told in `/workspace/<app>-told.txt` (one line per pull request number and head commit; `<app>` is the app's short name in lower case, as in the routine's name), and checks that file before telling.
  3. **Start the next approved item.** If no Claude run is running or queued, start the first item in `/workspace/<app>-next-items.md` (the list of items Peter approved, in order) and remove it from the list.
  4. **Tell Peter when all work has stopped.** If nothing runs, nothing is queued, the next-items list is empty and only pull requests that wait for Peter are left, tell Peter once, with those pull requests.
  The wake is the trigger and the repo is the truth: the routine reads the pull requests and runs from GitHub, not only from the wake body.

### Grok usage

Each wake costs Peter usage. So pings are event-driven, there is no polling and no babysitting a run, and a status check is a message from Peter, not a loop. A stall that Peter must see goes to his phone directly (see "Phone alerts"), not through PM.

**Lean wakes (usage audit, 12/20/2026, `docs/audits/usage-efficiency-audit-2026-12-20.md`).** On 12/20 Projects Manager was 79 percent of the weekly Grok usage: 49 percent chat and multi-step reads, 21 percent `SitePlumb work ready` wakes. These rules change the routine's sweep and PM's habits; PM and dr eggbot apply them on the Grok side once this change merges:

1. **One read per wake.** The wake body already says what happened (`status`, `pr_url`, `checks`, `files`, `run_url`). The sweep then reads GitHub once, with one pull request list call for every open `claude/` pull request (number, branch, head commit, draft, labels, mergeable, check rollup) in a single JSON answer. Never one call per pull request, per check or per run, and never a check log in chat.
2. **A version-line conflict is not broken work.** Sweep step 1 no longer starts a rebuild run for every app pull request that conflicts with main: after each merge the others clash again, so rebuilding them all costs a run per open pull request per merge. An app pull request that conflicts waits until Peter says to merge it. Then PM starts ONE short run on its branch with the fixed brief "Merge origin/main into this branch, run npm run rebump, then npm run releasecheck -- --base origin/main, commit and push. If rebump lists a real conflict, fix only that." on Sonnet with medium effort, and merges once it is green. Failed checks still get their one fix run as before.
3. **Batches go to the queue.** Sweep step 3 starts the next approved item by hand only when it is the one item left, or not an app item. Two or more app items in the next-items list start as one `claude-queue.yml` run, in Peter's order, so they stack and end in one digest.
4. **Audits stay on GitHub.** A look across several pull requests or check runs is a Claude run (a doc pull request or a comment-only review), never a chain of chat reads.
5. **Short chat.** One line per pull request to Peter (number, title, green or not, what he needs to do), one decision per message.

## Keeping this file true

`scripts/harness-tests/platformDoc.test.js` fails if `CLAUDE.md` stops pointing here, if a section above goes missing, if a `claude-*.yml` workflow is not named here, if this file names the app or shows a secret value, or if a file it names is gone. An external dead-man's switch (a free service that emails if the hourly check stops pinging it) is a possible later addition; it needs a sign-up, so nothing here depends on one.
