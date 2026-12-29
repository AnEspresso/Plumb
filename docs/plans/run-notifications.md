# Plan: how Claude runs on GitHub tell Peter and the coordinator

Planned 2026-12-15 (PR #247). Long-run rows, the hold and the Monday routine test were added 2026-12-16 (docs/plans/long-runs.md, build step 4). Rows for items 2 and 5 to 11 of the notify-build-2 brief were added to the case table in PR #253. Updated the same day with Peter's changes, in the PR that builds steps 3 and 4 (item notify-build). Tier: hard (tooling).

**Goal.** Peter hears right away when work stops, whether it is done and needs his approval, something went wrong, or the queue is sitting idle. Peter, 12/15, 2:22 PM ET: "There should be zero stalls!" (from 1:47 to 2:20 PM ET no run did any work and nothing told him). The coordinator bot is woken only when it has something to do (chain the next item, launch a fix). Everything GitHub sends to Peter costs no Grok usage. Only a coordinator wake does.

## What is wrong today
- One `ping` job in `claude-run.yml` does both jobs. If the run is killed, the runner is lost, or the job never starts, nothing is sent.
- It waits up to 25 minutes for checks inside the ping job, so a slow check looks like a stall.
- Nothing reaches Peter's phone. The coordinator is the only listener, so a coordinator that does not wake means silence. Nothing at all says "Claude is idle".
- 20 of the 25 workflow files have no `timeout-minutes` at all (and one job in `claude-issue.yml` has none), so a stuck job can run for 6 hours before anyone sees it. `claude-run.yml` is bounded (75 / 90 / 40).
- A pull request opened with the job token never gets checks (a GitHub rule). The harness draft (PR #246) is opened that way and tells Peter to close and reopen it.

## The design
Two senders, one rule: **alerts come from a workflow that GitHub starts, never only from a step inside the run that might die.**

1. **Run end.** `claude-notify.yml` starts on `workflow_run` (completed) for "Claude run" and "Claude issue" (a reusable call counts as the caller). It fires even when the run failed, was cancelled, timed out or was lost. It reads the run and its jobs, finds the branch from the run id (`claude/*-<run id>`, and `claude/wip-*-<run id>`), reads the PR, and decides.
2. **Idle queue (Peter, 12/15).** On the same run-end path, for any outcome: if no other "Claude run" is queued or in progress (a "Claude issue" run counts only when its gate or Claude job is not skipped), push "Claude is idle" with what it waits on: each open `claude/` pull request and its state (waiting for your OK, checks running, failed checks, draft needs a look), or "Nothing is queued". **Changed 12/16 6:30 PM ET:** not at the run end any more. The hourly sweep sends it only after 20 continuous minutes with no Claude run running or queued, so the gap between two queued items sends nothing. A green draft no longer sends "Draft checks passed" to the phone; the coordinator wakes are unchanged.
3. **PR checks.** The same workflow also starts when any check workflow completes (same list as `claude-automerge.yml`, enforced by the workflow guard). `check_suite` is not used: GitHub does not start workflows from check suites that Actions itself created. It lists every check run on the head SHA, does nothing while any is pending, then sends once: green or red. A red check is sent at once, without waiting for the rest.
4. **Auto-merge.** The same workflow starts when "Claude auto-merge" completes and pushes "Merged" (low) for a `claude/` pull request merged by the workflow token in the last two hours.
5. **Catch-up.** An HOURLY schedule (Peter chose hourly on 12/15, 12:40 PM ET, not every 15 minutes) in the same file. It only catches missed alerts (see "Missed alerts"). The event paths above cover every normal stop with no delay.
6. **Delivery.** One script, `scripts/claudeNotify.js`, plain Node with no packages and no LLM, like `workReadyPing.js`. It reuses `checksVerdict`, `buildBody`, `itemName`, `json` and `realGh` from that file (no change to it was needed). It pushes to ntfy (one JSON POST to `https://ntfy.sh/`, the topic only inside the body). It computes the coordinator wake for the rows marked "wake". Built first without sending it (the old `ping` job woke the coordinator); **since 12/16 (step 5, done) it sends the wake and the `ping` job is deleted.** The wake body stays `{source,item,status,pr_url,checks,files,run_url}`, so the bot needs no change when step 5 moves the wake here. **Added 12/21 (usage audit Lever 10):** the wake body also carries an optional `summary`, a list of one short line per open `claude/` pull request (`#12 open pass clean: Fix the thing`: draft or open, checks pass, fail, pending or unknown, merge clean, conflict or unknown, title cut to 60 characters; `hold` pull requests left out; at most 15 lines, no logs or diffs). It is read once per pass, added after the old keys, and left out when the open list cannot be read, so it never stops a wake. Most `SitePlumb work ready` wakes then need zero extra GitHub reads. Levers 2 and 6 of the audit are active in that routine's saved prompt, and Lever 10 is shipped.

## Every way a run or PR ends or stalls
Priorities by day: 3 normal, 4 high, 2 low. From 10 PM to 6 AM Detroit every push is 2.

| Case | Peter (ntfy) | Coordinator wake |
|---|---|---|
| PR open, checks green | "Ready to approve: <title>" (3) | yes, `ready` (chain next item) |
| PR open, a check red | "Checks failed: <title>" (4) | yes, `failed` (launch a fix) |
| Run failed (error, 200 turns, runner lost) | "Run failed: <item>" + wip branch (4) | yes, `failed` |
| Run timed out (75 min step, 90 min job) | "Run timed out: <item>" + wip branch (4) | yes, `timeout` |
| Run ended, no push | "Stopped, no PR: <item>", open the run to read why (4) | yes, `no_pr` |
| Pushed, no PR, harness could not open one | "Stopped, no PR: <item>" (4) | yes, `no_pr` |
| Pushed, no PR, harness opened a held draft (only from 12/29 when the job did not finish; a finished run gets a real pull request) | "Stopped, draft PR needs a look: <title>" (4) | yes, `no_pr` |
| Cancelled by a person after it started | "Run cancelled: <item>" (2) | **no**, a person did it and the chain should not continue |
| Cancelled before it started (a person, or a newer queued run took its place) | "Run cancelled before it started" (4) | no |
| Label start stopped by the gate | "Claude run not started" (4) | no |
| Run ended, GitHub would not say how | "Claude run ended", open the run (4) | no |
| Run ended with a PR | none here: the checks row sends | yes, `pr_open`, once per run id, only when its checks are already pass or fail (12/16 4:11 PM: so the run is followed through). While the checks are still running: no wake (12/20: the checks row or the idle wake follows) |
| **Idle queue**: nothing queued or running for 20 minutes (hourly sweep, 12/16; was any run end) | "Claude is idle" + what it waits on (3) | `idle` when a pull request waits on the coordinator (a green draft, a conflict, failed checks), once per waiting set; also checked when checks finish and by the hourly sweep (no push then). Folded into another wake sent in the same pass. None at the end of a review, a queued retry or a usage-limit stop |
| Queued over 15 min, nothing running (sweep) | "Run has not started" (4) | no |
| In progress over 95 min, past the 90 min limit (sweep) | "Run is stuck", cancel it in Actions (4) | no |
| PR has no checks after 10 min (sweep) | "Checks never started: close and reopen" (4) | no |
| Checks pending over 45 min (sweep) | "Checks are stuck" (4) | no |
| An event alert the notifier missed (sweep) | the same alert, titled "Late: ...", unless the earlier pass already delivered it (a job annotation on that notify run says so) | as the original row, never a second wake for the same run id |
| Run stopped at the usage limit (notify-build-2) | "Claude hit its usage limit: <item>" with the reset time in Detroit (4); never retried; a "blocked until T" request is kept and claude-resume.yml starts it after T | no (the ping note says do not relaunch) |
| Run could not sign in (notify-build-2) | "Claude could not sign in: <item>", renew the login token (4); never retried | no |
| Run ended with a PR but tool calls were denied | "Claude was denied N tool calls: <item>" (4); the checks row still sends | yes, `pr_open`, only when its checks are already pass or fail (12/20) |
| A stop with denied tool calls | the same row as above, with "Claude was denied N tool calls" added to the message | as the row |
| Failed or no-PR run with the automatic retry queued | the same row, with "An automatic retry is queued" added | **no**, so the coordinator does not relaunch the retry |
| Queued over 10 minutes, even while another run is in progress (sweep) | "Run has not started": no runner, Actions minutes used up, or workflow disabled (4). A run GitHub holds behind another of its group ("pending") is normal | no |
| Ready PR still waits for Peter (sweep) | "Still waiting for your OK" at 2 hours after the checks turned green, then every 4 hours (3, low at night). Not for drafts, `hold`, conflicts or red checks | no |
| Open claude/ PR conflicts with main (sweep) | "Conflict with main" once per head commit (4) | yes, `conflict` with `pr_url`, once per head commit |
| Open claude/ PR is behind main (sweep) | "Behind main" once per head commit (3) | no |
| Nothing queued for an hour (sweep) | none (12/16): the 20 minute idle alert already went; an hourly repeat was a duplicate | no |
| No Claude run in 3 hours (sweep) | "No Claude run in 3 hours", again at 6, 9 (3, low at night) | no |
| ntfy refuses any push | the coordinator webhook gets the same words (status alert); if it fails too the step goes red and GitHub emails Peter | alert |
| **Long run** started (the form or PM ran claude-queue.yml) | "Long run started: 3 items, ends 6:00 AM, your digest comes at 6:00 AM" (3, once; a marker on the ledger page). If it does not arrive, the channels are not working: fix that before sleeping | no |
| **Long run** engine or form failed (a bad item list, a missing setting, GitHub refusing) | "Long run: the engine failed", open the run (4; the hourly pass tries again) | no |
| **Long run** open: an item's "Ready to approve", "Checks failed", "Run failed", "Stopped, no PR", "Behind main", "Conflict with main", "Claude is idle", a reminder | **held**: no push, no marker, no coordinator wake. It is in the digest. After the digest was sent the same rows push as before | no |
| **Long run** open: a `BLOCKER:` line in an item's pull request body or final message | "Blocker: <item>" with no text from the line (4 by day; low at night: silent but listed, never held to 6 AM). Once per commit | no |
| **Long run** open: a usage limit, a sign-in error, a run that never started, a stuck run or queue | the same rows as above, **not held** (emergencies: low at night, never held to 6 AM) | no |
| **Long run** digest, built by the engine | **one** ntfy push: the headline with counts and a link only ("Overnight run done: 3 ready to merge, 1 needs you, 1 not started. Tap to read.") at 3, and **one** webhook to the routine with the full text (source `long-run`, status `digest`). In quiet hours it is **held to 6 AM** and its priority comes from the time it is SENT. ntfy is always tried first; a digest is never sent on the webhook alone | the digest webhook |
| **Long run** digest more than 30 minutes past its time (sweep) | the same push, titled "Late: ..." | as above |
| **Long run** stalled (sweep): items wait, the window is open, nothing started or ran for 20 minutes | "Long run stalled" (4, low at night, once per stall) | no |
| **Long run** overdue (sweep): the window ended over an hour ago and no digest was built | "Long run is overdue" (4, once) | no |
| Monday 6 AM Detroit (sweep) | the daily line, and a heartbeat to the routine: source `heartbeat`, status `test`. The routine stays silent unless the webhook failed | heartbeat |
| The heartbeat webhook refused, or its secret or address missing | "The work-ready routine did not accept the weekly test" (4); red job | no |
| 6 AM Detroit sweep | "Claude notify is on", the daily test line (2); the same two channels | no |
| Auto-merged | "Merged: <title>" (2) | yes, `auto_merged` |
| Merged by Peter | none | none (decision 2) |

Wakes per item: one on the happy path, two when a check fails and the fix passes. Nothing else wakes the bot. A draft pull request gets the checks pushes but no wake.

The push never carries Claude's final message (the topic is public; see "Secrets"). "One line of why" for a run with no push is the run link: the run's step summary has the final message.

## Dedupe
- Run end: GitHub starts `workflow_run` once per completed run attempt, and the concurrency group is `claude-notify-run-<run id>-<attempt>`.
- PR checks: key is PR number + head SHA + verdict. A hidden marker comment on the PR (`<!-- siteplumb-notify sha=... checks=... -->`) is written only after ntfy accepted the push, so a failed send is retried. Concurrency group is the head SHA, so two workflows finishing together cannot both send (the newest waiting run always runs and sees every check). A new commit is a new key. Red then green on one SHA (a re-run) sends both, which is useful.
- Auto-merge: one marker comment per merged pull request.
- Sweep alerts are stateless: the schedule alerts only for things whose threshold was crossed since the previous sweep started. A late or skipped sweep cannot double-send, and a skipped sweep is caught by the next one.

## Quiet hours
The script computes the hour in `America/Detroit` with `Intl` (daylight saving safe, never a UTC cron). From 10 PM to 6 AM every ntfy message goes at priority 2 (low: delivered and listed, no sound). **From 12/16, quiet hours start at 11 PM when the newest long run (started in the last 16 hours) was started with "day off tomorrow: yes"; the end is 6 AM either way.** A long-run digest that is built in quiet hours is the one thing held: it goes out at 6 AM at normal priority. By day: ready and idle are 3, failures and stuck are 4, cancelled by a person and merged are 2. Nothing is held or dropped. The coordinator wake is unchanged at night, because a wake costs the same at any hour and chaining overnight is the point.

## Secrets and safety
- `NTFY_TOPIC` is read from `env:` only, never an argument, never logged, and sent only inside the JSON body (never in a URL, so it cannot show up in error text). On the public ntfy.sh the topic is the only password, so a push carries only the item name, PR title and number and a GitHub link, never the final message or code.
- The notify workflow runs only from main, holds only `NTFY_TOPIC` (and, since step 5 on 12/16, the coordinator secret that sends the wake; nothing else), never checks out a PR ref, and runs main's copy of the script. Event data reaches the script through `env:` only. Its token reads actions, checks and contents and writes only the marker comments. `workflowGuard.test.js` enforces all of this, and that its list of check workflows matches `claude-automerge.yml`.
- `CLAUDE_PUSH_TOKEN` (github.token as fallback) goes only on the step that opens the harness PR, so the PR gets checks and no close-and-reopen is needed. That step is now its own `openpr` job on a fresh runner that checks out main, not a step in the Claude job: Claude's step can write `GITHUB_ENV` and `GITHUB_PATH` or replace the `node` binary, and every later step on the same runner would run what it left, holding a token that can edit workflows. The guard fails if the token appears in any other job. The notifier does not use it.
- Every job in `claude-run.yml` and `claude-notify.yml` has `timeout-minutes`, enforced by a guard rule, so a stall becomes a failure and a failure becomes an alert. The other 20 workflows come in the next step.
- The sweep does not cancel stuck runs (Peter: the sweep only catches missed alerts), so the notifier needs no `actions: write`. The push says to cancel it in Actions, and the cancel sends its own alert.

## Missed alerts
- **Notifier did not run or failed:** the hourly sweep lists completed "Claude run" and "Claude issue" runs that ended since the previous sweep and checks for a successful notify run for each (the notify run name carries the run id). Any without one gets its alert again, titled "Late:", with the idle check. Open `claude/` PRs whose checks finished with no marker get the checks alert, titled "Late:".
- **ntfy refused:** the notify job exits 1 and turns red. GitHub then emails Peter about a failed workflow, which is the backup channel. The sweep retries because no marker was written (or the notify run did not succeed).
- **Sweep itself dead:** GitHub disables scheduled workflows after 60 days with no repo activity, which is unlikely here. The 6 AM Detroit sweep also pushes one low-priority "Claude notify is on" line, so a missing morning line tells Peter the sweep is down.

## Test plan (test-first, in `scripts/harness-tests/claudeNotify.test.js`)
1. Table test: every row above, given a fake `gh` and fake delivery, makes exactly the stated pushes, priorities and wakes, including the idle queue (nothing queued, and a PR waiting for Peter's OK).
2. Dedupe: same SHA and verdict twice sends once. Red then green sends two. Failed send writes no marker and retries. A new commit sends again. An auto-merge is sent once.
3. Quiet hours: 21:59, 22:00, 05:59, 06:00 Detroit on a winter and a summer date, and the two daylight-saving change days.
4. Topic and secret never appear in logs, gh argument lists or error text, even when the server echoes the body; the topic travels only inside the POST body.
5. Sweep window: a threshold crossed before the previous sweep does not alert; one crossed after does; a skipped sweep still catches it once; the sweep after that does not repeat it; a run waiting behind a run in progress is not "has not started".
6. Workflow guard: notify workflow is main-only, has no PR checkout, holds only the topic, lists the same check workflows as auto-merge, sweeps hourly, keeps event data out of shell lines, and every job in `claude-run.yml` and `claude-notify.yml` has `timeout-minutes`. The open-PR step is its own job with the push token and github.token fallback, and the token is on no other job.
7. Lever 10 (12/21): the wake body's `summary` lists each open `claude/` pull request on one line with its draft or open state, checks and clash state, leaves out non-`claude/` and `hold` pull requests, is bounded (15 lines, cut titles, no newlines), is left out when the open list cannot be read, and leaves every old key as it was.
8. A dry-run mode prints the push and the wake for every row without sending: `node scripts/claudeNotify.js --table`, or Run workflow with mode `table`. Mode `test` sends one real push.

## Files to change
- This PR: new `.github/workflows/claude-notify.yml`, `scripts/claudeNotify.js`, `scripts/harness-tests/claudeNotify.test.js`. Edit `.github/workflows/claude-run.yml` (the `openpr` job with the push token; the `ping` job stays and waits for it), `scripts/workflowGuard.test.js` (new rules), `scripts/harness-tests/claudeRunOpenPr.test.js` (the open step moved to its own job), `TOOLS.md` (one section and the rollback line), this plan.
- Long runs (build step 4): `scripts/claudeNotify.js` (the digest, started, stalled, the hold, the blocker, the Monday heartbeat), `scripts/lib/ntfy.js` (a quiet-hours start), `scripts/lib/detroitTime.js`, `.github/workflows/claude-notify.yml` (listens to "Claude queue", `issues: write` for the marker), `scripts/workflowGuard.test.js`, `scripts/harness-tests/claudeNotifyLongRun.test.js` and the new rows in `claudeNotify.test.js`.
- Order, one small PR each (the plan's numbers kept): (1) merge `claude/harness-always-pr` (done, PR #246); (3) and (4), combined by Peter into this PR: the script, its tests and the workflow sending ntfy, with the old `ping` job still waking the coordinator, plus the push token on the harness PR step and timeouts on the two Claude workflows; (2) timeouts on the other 20 workflows and the guard rule for every file, next; (5) **done 12/16:** the wake moved into the notifier, the `ping` job is deleted, and `scripts/sweepUnreported.js` stays one week as a backstop (the notifier writes the `siteplumb-ping` marker it reads, so it does not ping twice), then it is retired on the box. Rollback at any step: `gh workflow disable claude-notify.yml`.

## Decisions (Peter, 12/15, defaults taken)
1. Chain the next item when a PR is ready (today's behaviour, fast).
2. A merge by Peter does not wake the coordinator.
3. Public ntfy.sh with the secret topic.
4. A run cancelled by a person pushes, at low priority.
5. Quiet hours are 10 PM to 6 AM Detroit at low priority, and nothing is held.
6. The sweep runs hourly and only catches missed alerts.

## Is this how Lauren Tan would fix it?
Yes. The root cause is that the alert lives inside the run it reports on, so any way a run dies silently kills its own alert, and nothing at all watched for an idle queue. The fix moves alerts to GitHub-started workflows, adds the idle check to the run-end path, keeps an hourly sweep only as the catch for missed alerts, and turns "a job has no time limit" and "the notifier drifted from the check list" into automatic guard checks instead of notes. It is a lever (one decision table in one script, tested row by row) and not a workaround, and it spends Grok usage only where the bot has work to do.
