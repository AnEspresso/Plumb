# Plan: how Claude runs on GitHub tell Peter and the coordinator

Plan only (2026-12-15). No workflow or script changes here. Tier: normal (tooling).

**Goal.** Peter hears right away when work stops, whether it is done and needs his approval or something went wrong. The coordinator bot is woken only when it has something to do (chain the next item, launch a fix). Everything GitHub sends to Peter costs no Grok usage. Only a coordinator wake does.

## What is wrong today
- One `ping` job in `claude-run.yml` does both jobs. If the run is killed, the runner is lost, or the job never starts, nothing is sent.
- It waits up to 25 minutes for checks inside the ping job, so a slow check looks like a stall.
- Nothing reaches Peter's phone. The coordinator is the only listener, so a coordinator that does not wake means silence.
- 20 of the 25 workflow files have no `timeout-minutes` at all (and one job in `claude-issue.yml` has none), so a stuck job can run for 6 hours before anyone sees it. `claude-run.yml` is bounded (75 / 90 / 40).
- A pull request opened with the job token never gets checks (a GitHub rule). The branch `claude/harness-always-pr` opens a draft this way and tells Peter to close and reopen it.

## The design
Two senders, one rule: **alerts come from a workflow that GitHub starts, never only from a step inside the run that might die.**

1. **Run end.** A new `claude-notify.yml` starts on `workflow_run` (completed) for "Claude run" and "Claude issue" (a reusable call counts as the caller). It fires even when the run failed, was cancelled, timed out or was lost, so it replaces the `if: always()` step in the first proposal. It finds the branch from the run id (`claude/*-<run id>`, and `claude/wip-*-<run id>`), reads the PR, and decides.
2. **PR checks.** The same workflow also starts when any check workflow completes (same list as `claude-automerge.yml`). `check_suite` is not used: GitHub does not start workflows from check suites that Actions itself created. It lists every check run on the head SHA, does nothing while any is pending, then sends once: green or red.
3. **Catch-up.** A 15-minute schedule in the same file (main only). It catches what the two paths above missed (see "Missed alerts").
4. **Delivery.** One script, `scripts/claudeNotify.js`, plain Node with no packages and no LLM, like `workReadyPing.js`. It reuses `post`, `buildBody` and `checksVerdict` from that file. It pushes to ntfy first, then wakes the coordinator only for the rows marked "wake". The coordinator body stays `{source,item,status,pr_url,checks,files,run_url,final_message}`, so the bot needs no change.

## Every way a run or PR ends or stalls
| Case | Peter (ntfy) | Coordinator wake |
|---|---|---|
| PR open, checks green | "Ready to approve: <title>" | yes, `ready` (chain next item) |
| PR open, a check red | "Checks failed: <title>" (high) | yes, `failed` (launch a fix) |
| Run failed (error, 200 turns) | "Run failed" + wip branch | yes, `failed` |
| Run timed out (75 min step, 90 min job) | "Run timed out" + wip branch | yes, `timeout` |
| Run ended, no push, blocker in final message | "Stopped, no PR" + one line of why | yes, `no_pr` with `final_message` |
| Pushed, no PR, harness opened a held draft | "Stopped, draft PR needs a look" | yes, `no_pr` |
| Cancelled by a person | "Run cancelled" | **no**, a person did it and the chain should not continue |
| Queued over 15 min, never started | "Run has not started" | no |
| In progress over 95 min (past the 90 min limit) | "Run is stuck", then the sweep cancels it, and the cancel sends its own alert | no |
| PR has no checks after 10 min | "Checks never started: close and reopen" | no |
| Checks pending over 45 min | "Checks are stuck" | no |
| Auto-merged (exists today) | "Merged: <title>" (low) | yes, `auto_merged` |
| Merged by Peter | none | decision 2 |

Wakes per item: one on the happy path, two when a check fails and the fix passes. Nothing else wakes the bot.

## Dedupe
- Run end: GitHub starts `workflow_run` once per completed run attempt, and the workflow concurrency group is `notify-run-<run id>-<attempt>`.
- PR checks: key is PR number + head SHA + verdict. A hidden marker comment on the PR (same pattern as `MARKER` in `workReadyPing.js`) is written only after a send succeeds, so a failed send is retried. Concurrency group is the head SHA, so two workflows finishing together cannot both send. A new commit is a new key. Red then green on one SHA (a re-run) sends both, which is useful.
- Stuck alerts are stateless: the schedule alerts only for things whose threshold was crossed since the previous sweep started. A late or skipped sweep cannot double-send.

## Quiet hours
The script computes the hour in `America/Detroit` with `Intl` (daylight saving safe, never a UTC cron). From 10 PM to 6 AM every ntfy message goes at priority 2 (low: delivered and listed, no sound). By day: ready is 3, failures and stuck are 4. Nothing is held or dropped. The coordinator wake is unchanged at night, because a wake costs the same at any hour and chaining overnight is the point.

## Secrets and safety
- `NTFY_TOPIC` is read from `env:` only, never an argument, never logged. On the public ntfy.sh the topic is the only password, so a push carries only the item name, PR title and URL, never the final message or code. A self-hosted ntfy is better if Peter prefers (decision 3).
- The notify workflow runs only from main, holds only `NTFY_TOPIC` and the existing coordinator secret, never checks out a PR ref, and runs main's copy of the script. `workflowGuard.test.js` gets rules for this like it has for auto-merge.
- `CLAUDE_PUSH_TOKEN` goes only on the step that opens the harness PR (script from main), so the PR gets checks and no close-and-reopen is needed. It is not put in Claude's own step or environment, because a token that can edit workflows next to Claude's checkout is the one real risk here. The notifier does not use it.
- Every job gets `timeout-minutes`, enforced by a new workflow guard rule, so a stall becomes a failure and a failure becomes an alert.

## Missed alerts
- **Notifier did not run or failed:** the sweep lists completed "Claude run" runs from the last 24 hours and open `claude/*` PRs. Any with no matching notify run or no marker gets the alert, labelled "late".
- **ntfy or the webhook refused:** the notify job exits 1 and turns red. GitHub then emails Peter about a failed workflow, which is the backup channel. The sweep retries because no marker was written.
- **Sweep itself dead:** GitHub disables scheduled workflows after 60 days with no repo activity, which is unlikely here. Each sweep also pushes one low-priority "all quiet" line at 6 AM Detroit, so a missing morning line tells Peter the sweep is down.

## Test plan (test-first, in `scripts/harness-tests/claudeNotify.test.js`)
1. Table test: every row above, given a fake `gh` and fake delivery, makes exactly the stated pushes and wakes.
2. Dedupe: same SHA and verdict twice sends once. Red then green sends two. Failed send writes no marker and retries.
3. Quiet hours: 21:59, 22:00, 05:59, 06:00 Detroit on a winter and a summer date, and the two daylight-saving change days.
4. Topic and secret never appear in logs, argument lists or error text (same style as the `Bearer ***` test).
5. Sweep window: a threshold crossed before the previous sweep does not alert; one crossed after does; a skipped sweep still catches it once.
6. Workflow guard: notify workflow is main-only, has no PR checkout, lists the same check workflows as auto-merge, and every job in every workflow has `timeout-minutes` (this fails today for 20 files plus one job, so it lands after the timeouts are added).
7. A dry-run mode prints the push and the wake without sending, for Peter to try with `workflow_dispatch`.

## Files to change
- New: `.github/workflows/claude-notify.yml`, `scripts/claudeNotify.js`, `scripts/harness-tests/claudeNotify.test.js`.
- Edit: `.github/workflows/claude-run.yml` (harness open-PR step uses the push token; the `ping` job is removed in the last step below), `scripts/workReadyPing.js` (export pieces only), `scripts/workflowGuard.test.js` (new rules), `scripts/sweepUnreported.js` (marked superseded, then removed), `TOOLS.md` (one section, and the rollback line), and the 20 workflows with no `timeout-minutes` (plus one job in `claude-issue.yml`).
- Order, one small PR each: (1) merge `claude/harness-always-pr`; (2) timeouts plus the guard rule; (3) script and tests, build only; (4) the workflow, ntfy only, the old `ping` job still waking the coordinator; (5) move the wake into the notifier and delete the `ping` job. Rollback at any step: `gh workflow disable claude-notify.yml`.

## Decisions for Peter
1. Chain the next item when a PR is ready (today's behaviour, fast) or only after it is merged (safer if items touch the same files)?
2. Should a merge by Peter wake the coordinator? Needed only if decision 1 is "after merge". It costs one more wake per item.
3. Public ntfy.sh with a secret topic, or a self-hosted ntfy? The plan works with either.
4. Should a run cancelled by a person push to the phone at all, or stay silent?

## Is this how Lauren Tan would fix it?
Yes. The root cause is that the alert lives inside the run it reports on, so any way a run dies silently kills its own alert. The fix moves alerts to GitHub-started workflows, adds a sweep as the catch for those, and turns "a job has no time limit" into an automatic guard check instead of a note. It is a lever (one decision table in one script, tested row by row) and not a workaround, and it spends Grok usage only where the bot has work to do.
