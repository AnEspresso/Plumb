# Plan: long runs over a set window, one digest back to Peter, and who does what

Planned 2026-12-16 from Peter's message of 12/15, 9:22 PM ET. Tier: tooling. Updated 12/16 with Peter's decisions (12/15, 9:50 to 9:56 PM ET) and dr eggbot v2's review (12/15). Steps 1 to 4 of the build order are built as stacked pull requests in that order; a script or workflow named below as "(new)" exists only once its step has merged. Step 5 is Peter's real-phone check.

**Goal.** Peter picks a set of items and a window (overnight, about 10 PM to 6 AM ET, or N work hours). GitHub works through the items one after another with no one watching. When the window ends (or at 6 AM if it ends overnight) Peter gets ONE short digest. For each item it says what changed, why, Claude's recommendation, and the one decision Peter needs to make, usually merge yes or no. Plain English, no jargon.

## What exists today, and what is missing

| Already there | Missing for a long run |
|---|---|
| `claude-run.yml` does one item: code, checks, a pull request, one done ping | Nothing starts the next item unless the coordinator (PM) wakes and launches it. Every item costs a Grok wake, and tonight the wake arrived late |
| `claude-notify.yml` buzzes Peter's phone for every stop, free of Grok usage | One buzz per item, not one digest. At night each buzz is silent but still a separate line to read |
| `claude-resume.yml` starts the one automatic retry on the same model | No retry on Opus, and no way to say "keep going until 6 AM" |
| `claude-issue.yml` starts a run from a labeled issue | At most one start a day and never within 5 hours of another. Built to stop runaway use, so it cannot drive a batch |
| The "SitePlumb work ready" routine | Until 9:15 PM on 12/15 it delivered to no one and only woke PM. It now messages Peter directly |

## 1. How Peter starts a long run

**Decided (Peter, 12/15, pick 1): Peter starts long runs by telling Projects Manager (PM) in chat.** PM proposes the items, the order, the window and a reason for each, Peter says yes, and PM writes the issues and starts `claude-queue.yml` once (`workflow_dispatch`). That costs one PM turn at the start and none after. **The form below stays as a backup Peter can use himself**, so its inputs must stay plain, and its "plan only" preview must always exist. PM uses `mode: plan only` first when Peter asks "what would run?".

How the three ways were compared (for the backup form):

| | A. A "Run workflow" form | B. A queue file in the repo | C. A label on each issue |
|---|---|---|---|
| Taps from the phone | Open Actions, pick the workflow, fill 4 fields, tap Run (about 6 taps) | Edit a file in the GitHub app, commit it, and because bots never push to `main`, open and merge a pull request first | Label each issue (2 taps each) |
| Says WHICH items and in WHAT order | Yes, a list of issue numbers in order | Yes, but every change needs a merge | No. The order is whatever order the labels went on |
| Says the WINDOW | Yes, a pick list | Only by adding more fields to the file | No. A label cannot carry an end time |
| Can be changed after starting | Cancel and start again, or edit the tracking issue | Needs another merge | Remove the label |
| Works with today's limits | New workflow, its own limits | New workflow | Fights the gate: one start a day, 5 hours apart |
| Risk of a wrong start | Low. A "plan only" mode shows what would run | Medium. A merged typo starts a run | Medium. A stray label starts a run |

**Recommendation (kept for the backup): A, with the briefs kept in issues.** The form is the one place that can say items, order, window and budget together, and it needs no merge. The briefs stay in issues written from the existing Claude item template (Goal and why, Files, Done check), because a brief is too long for a one-line form field and the template already has a gate that checks it is complete. Peter writes or labels nothing at 10 PM. He writes the issues during the day and taps one form when he goes to bed.

**The form (new workflow `claude-queue.yml`, Run workflow):**
1. `items`: issue numbers in the order to run, for example `212, 214, 215`. At most 10.
2. `window`: pick one of `overnight (until 6 AM)`, `4 hours`, `8 hours`, `until a time I type`.
3. `ends_at`: only used with "until a time I type", for example `05:30`. Detroit time.
4. `day_off_tomorrow`: yes or no. Yes moves the start of quiet hours from 10 PM to 11 PM (section 7).
5. `mode`: `start` or `plan only`. Plan only prints the order, the model for each item, which items share files, and whether the budget allows all of it, and starts nothing.

**Backup: tap by tap on the iPhone (to be checked on the real phone after the build, because the GitHub app's form is not something a test can see):**
1. Open the GitHub app, open the repo, tap Actions.
2. Tap "Claude queue", then "Run workflow".
3. Type the issue numbers, pick the window, tap Run workflow.
4. Within a minute a push says "Long run started: 3 items, ends 6:00 AM, your digest comes at 6:00 AM". If that push does not come, the channels are not working, so fix that before sleeping (see section 10).

**The main way (decided):** tell PM "run issues 212, 214, 215 overnight". PM answers with the items, order, window and the reason for each, then runs the same workflow once. PM never chains items after that.

## 2. How items chain without a Grok wake per item

A new workflow, `claude-queue.yml` (new), is the engine. It has the same narrow shape as `claude-resume.yml`: it runs only from `main`, runs `main`'s copy of its script, holds no secret, and is the second (and only other) workflow allowed to start a Claude run. The workflow guard is updated in the same PR so that exactly these two may start one.

**The ledger.** When the form is submitted the engine opens one issue titled "Long run 12/16 overnight" (label `long-run`). Its body is a small table: each item, its model, its state, its pull request, the window end, and the budget line. The engine is the only writer, and the issue is also the page Peter reads on his phone. State lives in GitHub, not in a Grok Bot's memory.

**The chain.**
1. The form starts the engine. It checks the gates (sections 3 and 4), writes the ledger and starts item 1 with `gh workflow run claude-run.yml` using the token the job already has. `workflow_dispatch` is the one event the job token is allowed to use to start a workflow.
2. When any "Claude run" ends, GitHub starts the engine (`workflow_run`, the same trigger `claude-resume.yml` uses). The engine reads the ledger, records how that item ended, then either starts the next item or, if there is none or the window is closed, builds the digest.
3. An hourly pass (a second trigger in the same file) catches a run whose end event was lost, so the chain cannot stop silently. It uses the same rule as `claude-resume.yml`: never start a run while another Claude run is waiting, because GitHub keeps only one waiting run per queue and a new one would replace it.
4. One item at a time, always. The engine never queues ahead.

PM is not in this path at all. A Grok wake happens once, at the end, through the routine (section 8).

**While a long run is open, PM launches no other Claude run without telling Peter.** A run PM or Peter starts by hand would take the one waiting slot and delay the chain. The ledger issue says "long run in progress until 6:00 AM" so anyone looking can see it.

## 3. Items and models

Each item is read from its issue. The existing gate (`scripts/claudeIssueGate.js`) already checks the template is filled in, and the same size labels pick the model: `hard` is Opus with high effort, `small` is Sonnet with medium effort, otherwise Sonnet with high effort. The long run skips only the "one start a day, 5 hours apart" limit, because a batch Peter started on purpose, capped at 10 items and a window, is the limit that matters here. A brief that fails the gate is skipped, written in the ledger as "not started: the brief is missing its Done check", and it is the first line of the digest. It does not stop the chain.

Items that touch money, sync, security rules, auth or offline need a brief from Peter (CLAUDE.md). The engine refuses to queue an issue carrying any of those labels unless the issue says "brief approved by Peter", so a long run never carries one in by accident.

## 4. The window and the budget

**Window.** The engine stores the window end as an exact time when the form is submitted.
- **Stop starting new items near the end.** An item starts only if at least 60 minutes remain (was 90 until 12/28/2026). That is the job limit (the Claude step is cut at 75 minutes, the job at 90). The rule is a number in one place, and later it can come from the median run time of the last 10 runs, which is usually far shorter, so the rule frees up more of the night.
- **A run still going at the end** gets until 30 minutes after the window end. The digest is built then and lists it as "still running" if it is not done. Its result arrives as a normal "Ready to approve" push afterwards. That is the one case with two messages, and it is better than waiting.
- The digest never waits for any bot to wake.

**Budget.** The plan has a 5-hour and a weekly limit shared with Peter's own use, and a script on GitHub cannot read how much is left (the sign-in token does not expose it). So the reserve is enforced two ways, and the doc is honest that the first is an estimate:
1. **An estimate before each start.** Peter sets one repo variable, the number of Claude run minutes he is happy to spend in a week (new variable `CLAUDE_WEEKLY_RUN_MINUTES`). The engine adds up the run minutes of every Claude run in the last 7 days, and it never starts an item that would take the total past **85 percent** of that number. That keeps a 15 percent reserve. A run minute is not the same as plan usage (an Opus minute costs more than a Sonnet minute), so the engine counts Opus minutes at 3 times. This is a stand-in, not a gauge. Peter's own use is not counted, which is why the reserve is 15 percent and not 5.
2. **The real limit is the backstop.** Items run in Peter's priority order. If the plan's 5-hour or weekly limit is hit anyway, the existing stop applies: the run ends, Peter's phone is told the reset time, nothing is retried or started before then, and the engine marks the rest "waiting for the limit to reset" in the ledger. The digest then says "stopped: Claude limit, resumes at X" (X in Detroit time) and goes out right away (held to 6 AM only in quiet hours). It does not hammer a limit.

**The $500 credit until 1/8/2027.** The repo cannot tell whether the credit covers runs that sign in with the plan token, or only API use. Until Peter confirms (decision 6), the plan treats the credit as extra room and not as part of the 85 percent.

## 5. One automatic fix retry, on Opus

Today's retry (`claudeRetry.js`) starts the same brief once on the same model. For a long run, a failing item gets one retry on Opus with high effort. It is the only retry, as today. What counts as failing:
- The Claude job failed, or ended with no pull request and no `Blocked:` line (today's rule, unchanged), or
- the pull request opened and a required check is red.

How the retry works:
1. It starts from the failed attempt's saved work, not from nothing: the run's `claude/wip-` branch, or the pull request's branch when checks failed. Today's `branch` input already starts work from any branch.
2. The brief gets one added paragraph: what failed, as the check names and the first lines of the failure. It says "this is the second and last try".
3. The model is always Opus, high effort, whatever the item's label said. It costs more, so the engine counts it at the Opus rate and skips it if the budget gate (section 4) says no.
4. The result replaces the first attempt in the ledger. If the first pull request is still open, the engine closes it with a comment that points to the fix and says why, so the digest lists one pull request for the item. The close can be undone.
5. If the retry also fails, the item is marked "needs you", the failure is quoted in the digest in one plain line, and the chain moves on. A third try never happens.
6. Never retried, as today: a usage limit, a sign-in error, a timeout, a run a person cancelled, and a run that already is the retry.

Build note: a fix that keeps its branch is better than a second pull request. One small change to `claude-run.yml` (a `continue_branch` input, so Claude pushes to the existing branch and the existing pull request) removes the "close the first one" step. It is a workflow edit, so it is its own PR.

## 6. Merge order and the file-overlap check

**The problem.** Each item starts from `main`. Every app change runs `npm run bump`, which edits the version, `app/sw.js` and the changelog. So any two app pull requests collide on those three files, and the second one also fails `npm run releasecheck` because it claims a version the first already took. If items also touch the same app files, the clash is real and not just the version.

**The rule (recommended): stack the app items, run the rest from `main`.**
- **App items** (anything under `app/`) run in a chain. Item 2 starts from item 1's branch, item 3 from item 2's, and so on. Versions then go 2.594.0, 2.595.0, 2.596.0 in order and never collide. The digest says "merge in this order: 212, then 214, then 215".
- **Everything else** (docs, tests, tooling) starts from `main` and merges in any order, so one failure never holds up the rest.
- **Overlap check.** After every pull request the engine lists its changed files (`gh pr diff --name-only`, which is what the done ping already carries as `files`) and compares them with the files of every other pull request in the same long run. It ignores the three version files, which are expected to overlap. It writes, per pair, "no shared files", "shares only the version files" or "shares app/x.js". A real shared file in two pull requests that are NOT stacked is shown as a warning at the top of the digest with a merge order.
- **After the first merge.** Peter merges in the listed order. With stacked branches, the later pull requests show "Behind main" once an earlier one is squashed in. Corrected 12/20/2026: the code merges cleanly, but the version lines do not, because each later pull request moved them past the squashed one (both sides changed the same lines to different versions), so each later one conflicts. Two levers since then: the digest recommends merging only the top of a stack (it carries every item under it), and when they merge one at a time the catch-up is `git merge origin/main` then `npm run rebump`, which clears the version lines and stops on any real conflict. The engine does not do this at night. The notifier's "Behind main" and "Conflict with main" pushes are not sent during an open long run (they are in the digest), and they resume after it.

**Stack guardrail (Peter, 12/20/2026, 8:40 AM ET).** Only well-scoped, already-decided items are stacked together. An item that touches payments or billing, auth, the Firestore or Storage rules, or copy Peter has not approved (no line "copy approved by Peter") is standalone: it starts from `main`, nothing is stacked on it, and the digest says to merge it on its own. `scripts/lib/stackRule.js` decides it from the labels and the Files part of the brief, the engine checks it when the form is read and again just before the item starts, and `scripts/harness-tests/stackRule.test.js` proves it.

**Honest limit.** A stack means one bad item blocks the ones after it. If item 2 is rejected, items 3 and 4 contain its commits. Two ways out, decision 3 below: ask Claude for a catch-up run that removes it (a normal run, cheap), or run the app items from `main` and accept one catch-up run per later item.

## 7. Quiet hours

Today (`claude-notify.yml`): from 10 PM to 6 AM every push is low priority, silent but listed. Nothing is held.

For a long run:
- **Item pushes are not sent at all while the long run is open, except a `BLOCKER:` line.** "Ready to approve", "Checks failed", "Behind main", "Claude is idle" and reminders for those pull requests go into the digest instead. This is the main fix for noise. Per-item buzzes are for `BLOCKER:` lines only (dr eggbot v2, item 5).
- **The digest is held until 6 AM** if it is ready in quiet hours, and sent at normal priority (3) at 6 AM. Its priority comes from the time it is SENT, so it is never silent because it was built at 4 AM.
- **Quiet hours start at 10 PM, or at 11 PM when `day_off_tomorrow` is yes.** The end is 6 AM either way. The engine does not look at a calendar. Peter says it in the form. (A calendar feed is a possible later addition, and nothing depends on it.)
- **Emergencies are not held (decided, pick 2).** Something that stops the whole run at 1 AM (the sign-in token expired, the plan limit reached with every item still waiting, the engine itself failing) is pushed at once at low priority, silent but listed, as today. Peter reads it when he wakes.
- A `BLOCKER:` line inside an item is a silent notice at night (low priority, listed, no buzz) and a normal push by day. It is also in the digest. It is not held to 6 AM.
- The floor: whatever else happens, the digest is sent by the hourly check at the first pass after 6 AM.

## 8. Building and delivering the digest

**Who writes what.** No Grok Bot call and no extra Claude call is needed to write it. Each item's Claude run already knows what it did, so the run prompt for long-run items adds one rule: end the pull request body with a short block under the heading `Digest note`, four plain lines:
- `What changed:` one or two sentences a builder would say.
- `Why:` the root cause or the benefit to the builder, crew or homeowner.
- `Recommendation:` merge, do not merge, or look first, with the reason.
- `Your decision:` one sentence, usually "Merge yes or no".

A plain-words check (new, a list of banned words such as rebase, SHA, regex, workflow, endpoint) runs over these four lines in the engine's tests and at digest time. A line that fails it is shown with the words replaced by the fallback, "open the pull request to read it".

**Build.** The engine's last step runs `scripts/longRunDigest.js` (new, plain Node, no LLM, main's copy). It reads the ledger and each pull request (title, body, checks, changed files, overlap result, the version it bumps to), and writes:
1. the digest text (below), saved as the last comment on the ledger issue (the page Peter can open any time), and
2. one JSON body for the webhook.

If an item has no Digest note, or no pull request, the digest still goes out with the title, state and link, and a line "no summary written, open it". A missing note must never stop the digest.

**Delivery. Two channels, so one failing cannot hide it.**
1. **One ntfy push (the headline).** Public ntfy has the topic as its only password, so the push carries only counts and a link, never Claude's words: "Overnight run done: 3 ready to merge, 1 needs you, 1 not started. Tap to read." The link opens the ledger issue.
2. **One webhook to the "SitePlumb work ready" routine.** The body is the full digest text, bearer-signed as today. The routine messages Peter directly (since 12/15, 9:15 PM ET) and does nothing else. It starts no run, and PM does not need to wake. That is one Grok turn per long run, not one per item.

Both are sent by `claude-notify.yml`, which already holds the topic and the webhook secret (the engine holds neither). The engine leaves "digest ready, send after 6 AM" in the ledger, and the notifier sends it, once (a marker comment on the ledger issue, written only after the push was accepted, as it does for pull requests today). If ntfy refuses a push or the webhook is refused, the existing fallback and red-job-then-email path applies. The notifier gains `issues: write` for that marker, and the workflow guard is updated to allow exactly that.

**After the digest** the per-pull-request reminders resume ("Ready to approve" again at 2 hours, then every 4), so a digest nobody answered keeps nagging by itself.

**Peter's reply.** He merges in the GitHub app in the listed order (zero Grok usage), or tells PM "merge 212 and 214", and PM merges those in order. Either way Peter approves each merge. Bots still never merge on their own.

### A filled-in example digest (what Peter reads at 6 AM)

> **Overnight run done at 5:41 AM.** 4 of 5 items finished. 3 are ready to merge, 1 needs your decision, 1 was not started.
>
> **Merge in this order: 1, then 2, then 4.** Items 1 and 2 are stacked, so item 2 sits on top of item 1.
>
> **1. Next inspection date on the house page (issue 212). Ready, all checks green.**
> What changed: the house page now shows the next inspection date under the address, for the homeowner and the builder.
> Why: homeowners kept asking when the framing inspection was. This saves the builder a call.
> Claude recommends: merge. Small and well tested.
> Your decision: merge yes or no. Version 2.594.0.
>
> **2. Stop booking one sub twice on the same day (issue 214). Ready after one fix, all checks green.**
> What changed: booking a sub who is already booked that day now shows a warning with a button to keep both or pick another day.
> Why: two bookings could silently land on one sub. This is what the builder gets blamed for.
> The first try failed one check. The second try, on the stronger model, fixed it.
> Claude recommends: merge, then try it once on your phone in airplane mode, because it touches booking.
> Your decision: merge yes or no, after the phone check. Version 2.595.0.
>
> **3. Daily log: weather line first (issue 215). Needs your decision.**
> What changed: nothing is merged. Claude stopped because the issue did not say whether the weather line should show to homeowners.
> Why: homeowners see the daily log, and the builder decides what they see.
> Claude recommends: keep it for the builder and crew only until you say otherwise.
> Your decision: should homeowners see the weather line? Reply yes or no and it runs tomorrow night.
>
> **4. Plain wording on the change-order screen (issue 216). Ready, all checks green.**
> What changed: three sentences on the change-order screen reworded. No numbers or totals touched.
> Why: the old words read like a contract. The new ones read like a builder talking.
> Claude recommends: merge. Docs and wording only.
> Your decision: merge yes or no. Version 2.596.0.
>
> **5. Not started: new-lead photo button (issue 218).** The window ended with 70 minutes left, and an item needs 90. It stays in the list for the next run.
>
> **Claude plan:** about 71 percent of your weekly allowance used, by our count. The 15 percent reserve is untouched.
> **Everything:** link to the full page.

The example is about 24 lines for 5 items. The target is five lines per item and one page.

## 9. Who does what (short)

The full table with strengths and weaknesses is in `PLATFORM.md`, section "Who does what". In short: Claude on GitHub writes the code, tests, plans and recommendations. GitHub runs the checks, the queue and the alerts, free of Grok usage. PM relays and launches, and does as little as possible. dr eggbot v2 designs and reviews the bot side. Peter decides, merges and tests on a real phone.

## 10. What could still make Peter miss a notification

Each has an automatic check that is part of the build, so that it is a test or a guard and not a note.

| What could go wrong | Why it is real | Automatic check |
|---|---|---|
| The routine delivers to no one again (tonight's failure) | A routine can run and message no one, and GitHub cannot see a Grok chat | The ntfy headline is the independent second channel, so the digest cannot vanish with the routine. A test fails if a digest is ever sent on the webhook alone. A weekly Monday 6 AM test line goes through both channels so a dead routine shows within a week |
| Grok usage is used up, so the routine cannot run | The weekly allowance is Peter's | Same two-channel rule. The headline and the ledger page need no Grok usage |
| The hourly digest check is late or skipped | GitHub's scheduled runs are often 10 to 30 minutes late and can be dropped | The check runs at two minutes past the hour and again at 32, a test proves a digest due at 6:00 goes at the first pass, and the existing hourly sweep sends "Late: digest not sent" if one is more than 30 minutes overdue |
| The phone is silent or in a Focus mode at 6 AM | Quiet hours and Focus modes belong to the phone | The digest priority comes from the send time (a test at 05:59 and 06:00 on both daylight-saving days). The 6 AM "Claude notify is on" line already shows whether the phone is receiving |
| The queue stops between items | A run end event is lost, or a start is refused | The engine's hourly pass restarts it. A check pushes "Long run stalled" when the window is open, items remain and nothing has started or run for 20 minutes |
| The digest builder crashes, or a note is missing | One bad pull request body | A missing note only produces a plain "no summary" line (tested). A crashed builder turns the job red, and GitHub emails Peter |
| ntfy or the webhook is refused | A public server can fail | Today's fallback: each carries the same words for the other, and both failing turns the job red so GitHub emails Peter |
| The channels were never set up before sleeping | A missing secret or address is found only at 6 AM | Before the first item starts the engine checks that the topic and the webhook address exist, and sends the "Long run started" push. If the check fails it starts nothing and says why, at once |
| The plan limit is reached at 2 AM | The limit is shared with Peter's own use | The existing stop applies and the digest goes at the window end saying "stopped at the limit, N items waiting until the reset". A budget estimate keeps a 15 percent reserve |
| An item pull request has no checks | A pull request opened with the job token never gets them | Already handled: the harness opens it with the push token, and the hourly sweep already pushes "Checks never started" after 10 minutes |
| The notify or queue workflow was disabled | GitHub disables scheduled workflows after 60 days without activity | The 6 AM "Claude notify is on" line stops. A guard fails if the engine's schedule is removed |

## 11. Decisions (Peter, 12/15, 9:50 to 9:56 PM ET)

1. **How to start:** by telling PM in chat. PM proposes items, order, window and reason, writes the issues and starts `claude-queue.yml`. The form stays as a backup, with plain inputs and a "plan only" preview.
2. **Night emergencies:** silent notice (low priority, listed, no buzz), not held to 6 AM.
3. **Stacking app items:** stack in order, merge in the digest's order.
4. **Retry:** one retry on Opus with high effort, from the saved work.
5. **Budget reserve:** 15 percent, estimated by Claude run minutes.
6. **The credit:** do not count on the $500 Duet credit.
7. **Window end:** no item starts with less than 60 minutes left in the window.

## 11a. dr eggbot v2's review (12/15), now part of the plan and the build

1. **GitHub to ntfy is the main alert channel.** The Grok Bot "SitePlumb work ready" routine is the backup that adds context (written into `PLATFORM.md`).
2. **No alert path may depend on WakeParent or an agent's next turn.** Every alert Peter needs is sent from GitHub, and the Grok routine only adds context. Enforced by `scripts/harness-tests/longRunRules.test.js`, which fails if the alert files (the notifier, the engine, the digest, the ntfy sender) mention WakeParent or wait on an agent's next turn, and if the digest could go out on the webhook alone.
3. **Items run in Peter's priority order.** When Claude hits its 5-hour or weekly limit the digest says "stopped: Claude limit, resumes at X" and nothing retries or starts before then.
4. **The weekly test line also tests the webhook into the routine, end to end.** It sends a body with `"source":"heartbeat"` and status `test`, so the routine knows to stay silent unless the webhook fails. The daily 6 AM ntfy line already exists. The routine heartbeat is new and goes on Mondays only (each one is a Grok turn).
5. **Per-item buzzes only for `BLOCKER:` lines.** Everything else goes in the digest.
6. **Re-ping a green pull request Peter has not merged after 2 hours, then every 4 hours, including after the digest.** Quiet hours are low priority from 10 PM (11 PM before a day off) until 6 AM ET.
7. **`PLATFORM.md`, Grok Bot section:** quiet hours; the work-ready routine now relays to Peter right away (PM's wake reaches him within about a minute, measured 12/15 9:29 PM); held messages go out at 6 AM; and Grok "code mode" (12/15) turns routines into scripts, so the first runs of any routine are watched.
8. **Step 5 (Peter's real-phone check) is smaller:** PM starts one 1-hour run with 2 small items, and Peter checks that the digest arrives on his phone and reads clearly. Only then an overnight run.

## 12. Build order (one small PR each)

Built 12/16 as four stacked steps (commits in this order): 1 the digest builder and docs, 2 the ledger and the engine, 3 the workflow, the guard and the `label` input, 4 the notifier. Two choices made while building: the engine finishes the run (and the digest is built) as soon as every item is done or stopped, not only at the window end, so a short run does not wait; and `claude-run.yml` got a `label` input (a title only) instead of `continue_branch`, which stays a later PR (the retry starts a new pull request from the saved branch and the engine closes the first one).

Three more choices, so nothing surprises Peter: (1) the engine holds no secret, so it cannot check the ntfy topic. It checks the repo variables it can see (`CLAUDE_WEEKLY_RUN_MINUTES` and `SITEPLUMB_WORK_READY_URL`) and the notifier's "Long run started" push is the real check that the phone channel works, as section 1 says. (2) The digest is sent at the first pass after 6 AM by three paths: the engine's own hourly pass at 2 minutes past (which ends a "Claude queue" run that the notifier hears), a "Claude queue" run ending, and the notifier's hourly sweep at 17 past, so a dropped schedule is covered twice. One 2-and-32 pair of engine passes was not used: it would be 48 runs a day for nothing. "Late: digest" is the ordinary digest push titled "Late:" when it goes more than 30 minutes after its time. (3) A held item push writes no marker and sends no coordinator wake, so after the digest the same alert can still go out, and PM is not woken per item. (4) A long-run item sends no per-run done ping (`claude-run.yml` skips that job when the run label starts with `lr`), so the Grok routine does not message Peter once per item. The engine instead writes the sweep's own "already reported" marker on each item's pull request, so the daily sweep does not ping for it later either.

1. Digest note rule and plain-words check, `scripts/longRunDigest.js` and its tests, plus these plan and `PLATFORM.md` updates. Docs and scripts only.
2. The ledger and the engine script (new), tested with a fake `gh`: order, window rule, budget rule, overlap check, one retry, stop on limits, digest built. Tests first, and each shown failing on the empty version.
3. `claude-queue.yml` (new), the guard update (two allowed starters, no secrets), and `claude-run.yml` model and branch inputs for the retry. A workflow change, so it needs the push token and Peter's eye.
4. `claude-notify.yml`: send the digest, hold to 6 AM, hold item pushes while a long run is open, the weekly test line, "Late: digest". Updates the case table in `docs/plans/run-notifications.md`.
5. Real-phone check (Peter): PM starts one 1-hour run with 2 small items (two small items that take about an hour; the window is set to 4 hours, because a window under 60 minutes is refused, since no item could start, and the digest comes as soon as the items are done, not at the window end). Peter checks that the "Long run started" push, the digest and the test line arrive on his phone and read clearly. Only then an overnight run. The first runs of the Grok routine are watched (Grok "code mode", 12/15, turns routines into scripts).

Every step keeps the rollback in one line: `gh workflow disable claude-queue.yml` puts everything back to one item at a time, started by hand.

## Is this how Lauren Tan would fix it?

Yes. The root cause is that the chain between items lives in a coordinator that costs usage and can be late, so a long run needs someone awake. This moves the chain, the window, the budget and the digest into GitHub itself, keeps the coordinator to one message at the end with a second independent channel behind it, and turns every way Peter could miss a message into a test or a guard instead of a note. It is one lever (a ledger and an engine that reuse the run, retry, resume and notify workflows) and not a pile of workarounds.
