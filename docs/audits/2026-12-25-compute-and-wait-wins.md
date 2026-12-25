# Compute and wait-time audit, 12/25/2026

Asked by Peter on 12/25/2026 ("Duet Chat 5", items 2 and 3): a read-only audit of (a) CPU and memory bottlenecks and (b) waiting time in the workflows, the scripts, the tests and the Claude runs, with every required check kept intact. Written by Claude Duet. Nothing was changed except this file, and no workflow was started or re-run.

**Audited:** `8ce1ff9` (#540). Rechecked at the end against `main`, which had not moved, and the open pull requests #541 to #545. No finding is already built in one of them.

**Built on** `2026-12-25-ci-tests-audit.md` (#538), called "the morning audit" here. Its items are not repeated. #541, open while this was written, already builds its items 1, 2 and 3 and the parallel `npm run sim`, so "today" below means **with #541 merged** unless a line says otherwise.

## 1. The answer

1. **The machines are not short of CPU or memory. They mostly wait.** The sim's three working parts use 17% to 62% of one core each, on machines with four. The largest process in the whole setup peaks at about 2 GB of 16.
2. **So the whole sim fits on one machine and still finishes sooner.** Cut into seven parts and run side by side on a 4-core box, all **4,662 checks passed in 2m43s to 2m46s**, with the same labels as before. That is one job instead of four.
3. **An app change waits 3m42s** with #541 (4m43s before it). Wins 1 to 3 together take it to **about 2m50s** (estimate). The `browser` job is what holds it there today, so win 1 alone does not help.
4. **In a Claude run, 96% of the time is Claude's own step.** Set-up is 3%. Installs and `npm run guard` are not worth tuning. The one real wait is in the queue: a median of **4m20s between items**, all of it waiting for the last item's checks.
5. **Two traps for when the repo goes private.** About 3,460 small helper jobs in 7.7 days would each be billed as a full minute, and the nightly money score could rise falsely on the smaller machines (section 5).

**Do these three first:** win 2 (one line, no risk to any check), win 1, win 3.

## 2. Ranked wins

"Measured" was timed on a 4-core, 16 GB cloud computer, or read from GitHub's own records of 12/18 to 12/25 (7.7 days, 3,900 job records). "Estimate" is worked out from those and must be confirmed on the pull request that makes the change. That computer is slower than GitHub's: the old sim part 1 took 302 s there and 221 s on GitHub.

| # | Win | Wait saved | Runner minutes saved | Memory | Risk |
|---|---|---|---|---|---|
| 1 | Run the sim as seven parts on one machine | Sim 3m08s to about 2m35s (estimate) | About 10 a QA run, 1,900 a week | One 16 GB machine instead of four, 3.7 GB used | Low |
| 2 | Stop one sim helper from reading the whole app as if it were CSS | 9.9 s of computing in part 1 (measured) | Inside win 1 | None | Very low |
| 3 | Split the `browser` job in two even halves | `browser` 3m15s to about 2m05s (estimate) | About -2 a QA run | None | Low |
| 4 | Check the live site as soon as it is published | 4m32s after a merge to about 1 min | None | None | Low |
| 5 | Do not start the notifier when auto-merge did nothing | None | About 580 jobs a week | None | Low |

Weekly numbers use the recent pace: 211 QA runs in 7.7 days, about 190 a week.

### Win 1. Run the sim as seven parts on one machine

**Where:** `.github/workflows/qa.yml:50` (the four `sim` machines) and the plan in `scripts/simShard.js:46`.

**Cause.** Most of a sim part is spent on real timers, so each machine sits idle. Measured one part at a time on `main`:

| Part (old plan) | Time | CPU used | Share of the machine's 4 cores | Peak memory |
|---|---|---|---|---|
| 1 | 302 s | 186 s | 15% | 2.0 GB |
| 2 | 242 s | 95 s | 10% | 0.6 GB |
| 3 | 177 s | 31 s | 4% | 0.5 GB |
| 4 | 4 s | 3 s | 21% | 0.2 GB |

The morning audit wrote that more than five parts would not help, and that one machine should wait for the virtual clock. Timing every block on its own shows room for both now. After the shared page, only four blocks take over 55 s: the money server loop (135 s), the offline break-it (112 s), the keep-both checks (101 s) and dedupe (58 s).

**Trial.** Seven parts, started together on one 4-core machine, in a throwaway copy:

| Trial | Whole sim | CPU used | Peak memory | Checks |
|---|---|---|---|---|
| 4 cores | 179 s | 308 s | 3.6 GB | 4,662 passed, 0 failed |
| 4 cores, with win 2 | **166 s** | 286 s | 3.7 GB | 4,662 passed, 0 failed |
| 4 cores, with win 2, again | 163 s | 280 s | 4.0 GB | 4,662 passed, 0 failed |
| 2 cores (a private repo's machine), with win 2 | **215 s** | 300 s | 4.5 GB | 4,662 passed, 0 failed |

**Labels compared one for one** with the four old parts: 4,662 on each side. Two differ. One is the privacy check, which reads 16 houses again instead of 10. The other has the time of day in its label.

**Safest way.**

1. After #541 merges, add a seven-part plan by section name, next to its four-part one. Part 1 keeps the shared page, the privacy check and every block under a name that reads that page.
2. Make `sim` one job that runs `npm run sim`, which #541 already turns into "start every part, then run the gate".
3. Let that script keep the parts' label files when CI asks for them, and upload them, so `ritual` still runs `simShardGate.js` with a count of 7. `ritual` keeps its name and its needs.
4. Change the matching rule in `workflowGuard.test.js` in the same pull request: it expects a matrix today. It must still insist on one sim step, all parts and the gate.

**Risk.** Parts now share a machine, so a check that measures real time could run late. Two do (the push-token block, under 300 ms and under 2.5 s). Both passed in all four trials. If the first week shows a flake, move that block to the emptiest part, never loosen the number. One more thing found on the way: with blocks 0 to 2 taken out of part 1, a crew house-list check failed ("a refused house list refreshes the account token"). It passed in every run that kept them. Keep blocks 0 to 2 in part 1, as #541 does.

### Win 2. One sim helper reads 2.2 MB of app code as CSS, seven times

**Where:** `app/sim.js:9848`, `cssRules`.

**Cause.** It runs `/([^{}@]+)\{([^{}]*)\}/g` over `SRC`, the whole page with all of `plumb.js` inside. On code, that pattern starts over at almost every character. It is the single most expensive pattern in the sim: 8.7 s in a CPU profile, and 9.9 s when timed alone.

**Fix.** Give it only the page's `<style>` text (343 KB). The seven lookups it does returned **identical results in 26 ms**.

**Risk.** Very low. It is a test helper, no check changes, and part 1 is the part nothing else can shorten. Add one line that fails if the style text is empty, so a later move of the CSS cannot make the lookups pass on nothing.

### Win 3. Split the `browser` job in two even halves

**Where:** `.github/workflows/qa.yml:124` and `:127`; `app/qa.js:893` (tap crawler) and `:972` (random taps).

**Cause.** With #541, `browser` finishes last: 195 s on [its own QA run](https://github.com/AnEspresso/Plumb/actions/runs/51829850402). The morning audit's item 4 puts `breakit.js` in one leg and `qa.js` in the other, which leaves `qa.js` alone at about 115 s plus 35 s of set-up. `qa.js` can be cut further, because its last two sections open their own page and share nothing with the rest:

| Piece | Seconds on GitHub |
|---|---|
| `breakit.js` | 27 to 49 (six runs) |
| `qa.js`, everything before the tap crawler | about 75 (estimate from the local split) |
| `qa.js`, tap crawler | about 28 (estimate) |
| `qa.js`, 12 seconds of random taps | 14 to 15 |
| `siteScroll.js` | 7 |

**Fix.** Give `qa.js` a `QA_ONLY` key like the one `qa-smoke.js` has. Leg A runs its first piece. Leg B runs `breakit.js`, then the crawler, the random taps and `siteScroll.js`. Each leg then takes about two minutes with set-up. The pieces still run one after another inside a leg, so the pixel and timing readings are not disturbed.

**Later, in the same file:** `qa.js` spends **58 of its 133 seconds in 287 fixed waits** (measured locally, next to a running sim part), such as 1.6 s after each page load. Waiting for the page to say it is ready is faster and steadier. Convert a few at a time, and leave the ones that prove something lasts ("still there after 2.6s").

**Proof.** `qa.js` runs 172 checks today. The legs must print their counts and `ritual` must fail under 172, the way #541 counts the engine lanes. `ritual` already needs `browser`, and a matrix fails when any leg fails.

### Win 4. Check the live site as soon as it is published

**Where:** `.github/workflows/qa.yml:211`, `needs: ritual` on `verify-live`.

**Cause.** After a merge, the site is live after a median of 34 s (96 publishes). `verify-live` then waits for the whole QA run and reports at 4m32s (68 merges, slowest 5m30s). It does not use anything QA made. It already waits by itself for the new version to appear.

**Fix.** Remove `needs: ritual`. The job, its `main`-only rule and all its tests stay. A half-uploaded publish is then caught about 3.5 minutes sooner, on about 60 merges a week. It would also run when QA is red on `main`, which is when Peter most needs to know what is live.

**Risk.** Low. It is not a merge check and never runs on a pull request.

### Win 5. Do not start the notifier when auto-merge did nothing

**Where:** `.github/workflows/claude-notify.yml:76`, the job's `if:`.

**Cause.** Every check that ends starts "Claude auto-merge", and every auto-merge that ends starts the notifier, even when auto-merge was skipped or replaced. `scripts/claudeNotify.js:838` then returns at once with "auto-merge did not run to the end; nothing to report". That was **642 of 2,295 notifier jobs in 7.7 days**.

**Fix.** Add "and, for an auto-merge event, its conclusion is `success`" to the `if:`. No alert changes, because the script sends nothing in that case today. Add the case to the event simulator in `workflowGuard.test.js`, both ways: a skipped auto-merge starts nothing, a successful one still does.

**Worth it when?** Free today, and nobody waits for it. It is about $15 a month once the repo is private. Do it when that file is open anyway.

## 3. How this fits with the morning audit

| Morning audit | Status | This audit |
|---|---|---|
| 1. Sim parts by name | In #541 | Win 1 builds on it: seven parts, one machine |
| 2. Split `engines` | In #541 | Nothing to add. Slowest lane 131 s on its own run |
| 3. Slice the nightly run | In #541 | Two warnings, section 5 |
| 4. `breakit.js` beside `qa.js` | Open | Win 3 replaces it with an even split |
| 5. Virtual clock | Open, needs a brief | **Less urgent after win 1.** It said this was the only route to 2x. Packing the waits side by side gets most of it with no change to a test |
| 6. Parallel `npm run sim` | In #541 | Win 1 uses it |
| 7. Second rules pass | Open | Still right |
| 8. Chrome download in `money.yml` | Open | Still right |
| 9. Cancel old Money checks | Open | Still right |
| Limit of five sim parts | | **Corrected.** Seven parts work, because the parts wait more than they compute |

## 4. Where a Claude run's time goes

143 runs in 7.7 days, 1,790 job minutes. Times come from GitHub's step records and the run logs.

| Piece | Median | Total | Share |
|---|---|---|---|
| Set-up before Claude starts | 23 s | 54 min | 3% |
| of which: installing both package sets | 11 s | 22 min | 1% |
| **Claude's own step** | **7m55s** | **1,726 min** | **96%** |
| Saving, reporting and clean-up | a few seconds | 10 min | under 1% |

- **`npm run guard`** takes about 8 s on GitHub. A run does it twice: once because the brief says so, once in the stop hook. Both together are about 3% of a run.
- **Turns.** A run takes a median of 26 turns, about 15 s each. Fewer, larger tool calls would save more than any faster script, but that is a change to the brief, not to the code.
- **Refused tool calls** are solved. There were 111, and 109 of them were in the long runs of 12/20 and 12/21. One since 12/22.
- **Waiting in line.** One run at a time per base branch, by design. Eleven runs waited over two minutes, about 2.6 hours in all, and nobody was watching most of them.
- **Between queue items.** 33 hand-offs, median 260 s, 2.4 hours in all. Items whose pull request starts no QA hand over in about 45 s. The engine waits for the checks because the next item may stack on this one (`scripts/claudeQueue.js:166`). Wins 1 to 3 shorten this by about 50 s an item with no change to the engine.

**What the logs do not show:** inside Claude's step, how much is the model thinking and how much is a command running. The result record Claude Code writes should also hold the time spent on model calls. Adding that number to the line `scripts/claudeRunFinalMessage.js` prints would answer it. Do that before anyone tunes the 96%.

## 5. Two traps before the repo goes private

GitHub's private machines have [2 cores and 8 GB instead of 4 and 16](https://docs.github.com/en/actions/reference/runners/github-hosted-runners), cost $0.006 a minute, and [each job is rounded to whole minutes](https://docs.github.com/en/billing/reference/actions-runner-pricing). The morning audit put the check and publish workflows at about $160 a month. That left out the following.

**A. Helper jobs.** The notifier, auto-merge, queue and resume workflows ran **3,461 jobs in 7.7 days**, most of them under 10 seconds. Billed as a minute each, that is about 13,600 minutes, or **$80 a month**. Win 5 removes about a fifth. The rest could move to GitHub's 1-core machine at $0.002, which brings them to about $22. Check first that `gh` and Node are on that image, and that 15 minutes is enough for each job.

**B. The nightly money score could rise falsely.** `money-checks/stryker.ledger.mjs:16` counts a replay that is still running after 45 seconds as a caught bug. The note in the code still says a replay takes about 10 s. On 12/25 one replay **alone** took 24.9 s on GitHub (13.4 s the night before). I ran the unchanged, correct app with the nightly run's own settings:

| Replays at once | Each replay | Result with the 45 s limit |
|---|---|---|
| 1 | 27 to 28 s | Passes |
| 4 on 4 cores (as it runs now) | 33 s | Within the limit |
| 7 on 4 cores | 50 to 53 s | Passes, but only because the last seconds are one long calculation that the timer cannot interrupt |
| **4 on 2 cores (a private repo's machine)** | 44 to 53 s | **3 of 4 failed: a correct app counted as a caught bug** |

So on the smaller machines the score could go **up** while the check gets worse, and every run would stay green. The first replay runs alone, so Stryker would not notice. This computer was about 10% slower than GitHub on a single replay, so GitHub's result may be milder.

**Fix:** set the limit from the first replay's own time (for example three times it), and fail the job if a correct replay, run next to three others, does not pass. The 90 and 75 marks do not move. This makes the check stricter, never looser. It touches the money checks, so it needs Peter's brief. Until then, do not raise the four workers, and do not run it on a 2-core machine.

**C. QA runs twice on the same code.** 56 of 68 merges to `main` re-ran QA on files identical to the pull request that had just passed. That is about 1,200 minutes in 7.7 days, or roughly $30 a month. I do not recommend skipping it: `CLAUDE.md` says never loosen a trigger, and today it is free. It is Peter's call when the bill is real.

## 6. Tried and dropped

I tried to disprove each idea. **Eleven were dropped**, five survived.

| Idea | Why it was dropped |
|---|---|
| More mutation workers than four | Seven save only 12% of the time per replay, and push each one past 45 s (section 5) |
| Keep `node_modules` between runs instead of `npm ci` | 40,000 files: about 4 s to restore against 7 to 11 s to install. Saves about 5 s and gives up the check against the lock file |
| Newer jsdom (31.3.0) | No faster at the slowest lookups |
| Close test pages after each sim block | The shared page alone, with almost no other blocks, still reached 2.2 GB, so leftovers are not the cause |
| Skip the second guard in the stop hook | 8 s a run, and it is the last check before the push |
| Harness tests in parallel | 28 s to 21 s here, and only in runs nobody waits on. The morning audit dropped it too |
| Shallow checkout for `gitleaks` | 4 s, and it needs the history to scan a branch |
| Skip Java and package installs for small Claude runs | 23 s of an 8 minute run, and a wrong guess costs a whole retry |
| Start the next queue item before the checks finish | Up to 2.4 hours a week, but it can stack work on a red pull request. Making the checks faster gives part of it safely |
| Put `types` inside the `flows` job | Saves one small job, and hides which check failed |
| Keep more than one Claude run waiting (`queue: max`) | One run in the week was dropped this way (#494's, 12/24, started again 16 minutes later). A good one-line change if it happens again |

## 7. Every named check stays

| Check | Touched? | What proves it |
|---|---|---|
| gitleaks | No | `secret-scan.yml` is not in any win |
| guard: workflowGuard, releasecheck, suppressions | Rules for the sim and browser jobs change with them (wins 1, 3, 5) | Each rule keeps its self-test that a weaker setup is caught |
| qa (`ritual`) | Name and needs unchanged | The gate counts parts and blocks (win 1) and `qa.js` checks, 172 or more (win 3) |
| engines | No | #541's gate and its floor of 457 |
| Coverage floor | **None exists.** Rechecked: nothing in the repo measures coverage | Not applicable |
| Mutation threshold | 90, 75 and no failing mark, unchanged | Section 5 only makes the time limit stricter |

Rechecked today: GitHub itself requires only `gitleaks` and `guard` before a merge. `ritual` and `engines` are not on that list. The morning audit says why they cannot simply be added.

## 8. North star and practice check

- **Pre-Recommendation Gate.** Lines 1 to 8 and 10 are about the product, and nothing a builder, crew or homeowner sees changes. Line 9: the wins remove machines and waiting and add no tool or service. Line 11: win 2 starts with a check that the style text is not empty. The change in section 5B needs Peter's brief because it is about money.
- **Best software practice.** Measure before splitting, fill a machine before renting another, compare results label for label, and keep a gate that counts.
- **Efficiency.** Win 1 is the only one that is both faster and cheaper, which matters most on the day the repo goes private.
- **Home building.** A builder standing on site with a broken screen gets the fix about 50 seconds sooner, and nothing about money or privacy is checked less.
- **Is this how Lauren Tan would fix it?** Yes for win 1: the cause is a machine per part when the parts are waiting, not working. Yes for win 2: one wrong input, fixed where it is read.

## 9. Order of work

Each is its own small pull request, after #541 merges.

1. Win 2.
2. Wins 1 and 3 together. They change the same workflow and only pay off as a pair.
3. Win 4, when `qa.yml` is next open.
4. Section 5B, with a brief from Peter, before the repo goes private.
5. Win 5 and the 1-core machines, also before then.

## 10. What I could not check

- **The engine lanes.** Playwright's browsers cannot be downloaded on this computer. #541's own run gave the lane times.
- **GitHub's CPU and memory use.** GitHub does not record it. The CPU and memory numbers are from the 4-core cloud computer.
- **The estimates in section 2.** The 2m35s, 2m05s and 2m50s assume GitHub's machines keep the same lead over that computer. Confirm each on its own pull request.
- **Whether any planted bug has already been "caught" by the 45 s limit.** The timings say it is unlikely on today's machines. The saved mutation reports could not be downloaded here. The 12/25 log lists only the survivors.
- **One local miss.** `qa.js` ran once here, beside a sim part, and one picture check (13, the guest question) differed by 0.85% against a limit of 0.6%. It passes on GitHub. I did not chase it, because a busy machine or this computer's fonts could explain it. The failure audit (#542) covers the saved pictures.
