# CI speed and tests audit, 12/25/2026

Asked by Peter on 12/25/2026 ("Duet Chat 2", items 10 and 9): a read-only audit of the test files and CI workflows, with concrete 2x to 4x speedups that keep every guard, coverage floor and mutation threshold intact. Written by Claude Duet. Nothing was changed except this file, and no workflow was started or re-run.

**Audited:** `090027f` (#536). Rechecked on `6c3507e` (#537), which changes only `CLAUDE.md`, `PLATFORM.md` and `docs/voice.md`, so every finding still holds.

## 1. The answer

1. **The 56 minutes is the nightly money mutation run. No pull request waits for it.** It took 36 to 42 minutes on nine nights, then 55m56s today, because the money tests it repeats got about twice as long on 12/24. Four slices side by side take it to **about 16 minutes (3.5x)**.
2. **An app change waits 4m43s** (median of 56 green QA runs since 12/23; one in ten takes 4m53s or more). Low-risk changes take that to **about 3m40s**, then **about 3 minutes (1.6x)**. A full 2x on this path needs the sim's real-time waits replaced, which is item 5 and is not a quick win.
3. **`npm run sim` on a computer takes about 10 minutes** in one process. Running its four existing parts side by side takes it to **about 3 minutes (about 3x)**. #256 measured 8m19s down to 2m41s on a 4-core box.
4. **One check has been quietly smaller since 12/19.** A new block in `app/sim.js` pushed the privacy check of the house record into the wrong part. By the plan's own numbers it now looks at 10 houses instead of 16, and every check stayed green. Fix this first. The same fix is also the cheapest speedup.
5. **No test file is worth deleting.** All 27 functions tests together take 1.5 seconds and all 61 harness tests take 8.4. The slow part is waiting, not the number of tests.

**Do these three first:** item 1 (put the sim's parts back), item 2 (split the browser-engine checks), item 3 (slice the nightly run).

## 2. Where the time goes now

Times come from GitHub's own job and step records: 986 runs since 12/18, about 210 each of QA and the Money checks.

### The nightly Money checks run

[Today's run](https://github.com/AnEspresso/Plumb/actions/runs/51802992988), job `mutation`:

| Step | Seconds | Share |
|---|---|---|
| Install | 18 | 1% |
| Plant bugs in the server paper trail (925 bugs) | 59 | 2% |
| Plant bugs in the app ledger (832 bugs) | 3,262 | 97% |
| Everything else | under 15 | under 1% |

| Night | Whole run | Ledger score |
|---|---|---|
| 12/16 to 12/24 (nine nights) | 36m15s to 42m12s | 54.28% each night |
| 12/25 | 55m56s | 73.20% |

- Each planted bug replays `app/moneyflows.js`. One replay went from about 13 seconds to 25 after #510, #512, #514 and #516 added checks. That bought a real gain: 609 bugs caught instead of 482.
- The job stops at 90 minutes. One more round of growth like this one could hit that limit.
- It is set for 2:23 AM Detroit. All ten runs started between 8:24 AM and 1:08 PM.
- On a push, the same workflow runs only `flows` (median 55 s) and `types` (26 s).

### What an app pull request waits for

| Check | Median | Slowest | Main cost |
|---|---|---|---|
| `engines` | 4m32s | 4m45s | 235 s of lanes, one after another, plus 37 s of set-up |
| Sim, part 2 of 4 | 3m53s | 4m08s | Two sync-heavy blocks that wait on real timers |
| Sim, part 1 of 4 | 3m52s | 4m37s | The shared page, the money flows, and every block added since 12/19 |
| `browser` | 3m19s | 3m49s | `qa.js` about 117 s, `breakit.js` about 41 s |
| Sim, part 3 of 4 | 3m11s | 3m21s | Real timers |
| **Sim, part 4 of 4** | **23 s** | 30 s | **3 seconds of checks. It is almost idle.** |
| `rules` (rules or functions changes) | 1m30s | 1m58s | The rules suite, run twice |
| `flows` | 55 s | 72 s | `moneyflows.js` |
| `guard` | 17 s | 23 s | Harness tests, 8 s |

`engines` finished last in 55 of the 56 runs. Part 1 was last once.

## 3. The guards Peter named, and where each one lives

| Guard | Where it runs | Blocks a merge on GitHub today? |
|---|---|---|
| gitleaks | `secret-scan.yml`, job `gitleaks` | Yes |
| workflowGuard | a step in `guard` | Yes, through `guard` |
| releasecheck | a step in `guard`, pull requests only | Yes, through `guard` |
| suppressions | a step in `guard` | Yes, through `guard` |
| qa | `qa.yml`: `ritual`, which joins the sim and `browser` | **No** |
| engines | `qa.yml`: `engines` | **No** |
| Coverage floor | **None exists.** No workflow or script measures coverage. | Not applicable |
| Mutation threshold | `high: 90, low: 75, break: null` in both `money-checks/stryker.*.mjs` | No. It reports and never fails. |

Three facts to know before anyone changes CI:

- Branch protection on `main` lists only `gitleaks` and `guard`. The comments in `qa.yml` and `workflowGuard.test.js` call `ritual` and `engines` required, but GitHub does not enforce that. `scripts/autoMerge.js` does refuse on any red check, so the gap is a merge by hand.
- `ritual` and `engines` cannot simply be added to the list. QA does not start on a docs-only pull request, so a required check would wait forever there.
- The ledger score is 73.20%, under its "low" mark of 75. Nothing fails, by design (Peter, 12/9).

No recommendation below touches any of these settings.

## 4. Ranked speedups

Ranked by time saved against risk. "Measured" comes from run records. "Estimate" is worked out from them and must be confirmed on the pull request that makes the change.

| # | Change | Before | After | Runner minutes | Risk |
|---|---|---|---|---|---|
| 1 | Name the sim's blocks in the plan and refill the idle part | `ritual` reports at 4m24s | About 3m55s (estimate), held there by `browser` | None added | Low |
| 2 | Split `engines` into lanes, keep a gate with the same name | 4m32s | About 2m35s (estimate) | About +2 a run | Low |
| 3 | Slice the nightly ledger run in four | 55m56s | About 16 min (estimate) | About +5 a night | Low |
| 4 | Run `breakit.js` beside `qa.js` | `browser` 3m19s | About 2m40s (estimate) | About +0.5 a run | Low |
| 5 | Virtual clock for the sim's waiting blocks | See below | The only route to 2x or better on an app change | Falls | Medium |
| 6 | `npm run sim` runs its parts side by side | About 10 min | About 3 min (measured in #256: 8m19s to 2m41s) | None | Low |
| 7 | Skip the second rules pass when the two rules files are identical | `rules` 1m30s | About 1 min (measured step: 30 s) | -0.5 a run | Low |
| 8 | Skip the Chrome download in `money.yml` | Install 14 to 16 s | About 10 s (measured in the sim jobs) | Small drop | Very low |
| 9 | Cancel a superseded Money checks run on the same branch | Old runs finish | They stop | Small drop | Low |

**Items 1, 2 and 4 together: 4m43s to about 3m40s.** They only pay off together, because today the checks finish close to each other. Adding a fifth part and moving out the newer blocks that boot their own page brings it to about 3 minutes.

### Item 1. Put the sim's parts back, by name

**What is wrong.** `scripts/simShard.js` decides which part runs a block from the block's position in the file. #313 (merged 12/19, 9:50 AM ET) added a block near the top. Every later block moved down one place, so each took its neighbor's part:

| Block | Meant for | Runs in now |
|---|---|---|
| Break-it run 1, privacy by role | Part 1, always | **Part 3** |
| Break-it run 4, offline | Part 4 | Part 2 |
| Dedupe and clear | Part 4 | Part 3 |
| Money flows | Part 2 | Part 1 |

**Two results, both visible in the records.**

- *Speed.* Part 4 took 126 seconds in [a run earlier that morning](https://github.com/AnEspresso/Plumb/actions/runs/50496487891) and 3 seconds in [the first run with it](https://github.com/AnEspresso/Plumb/actions/runs/50501116220). It has been idle since. The 18 blocks added after the plan all default to part 1.
- *Coverage.* The privacy block reads houses that earlier sections add. The plan's own comment says it must stay in part 1, because it finds 16 houses there and only 10 on a fresh page. #256 saw exactly that change while it was being built. Part 3 is a fresh page, and the check only asks for 10 or more, so it still passes.

**How serious is it?** The block still sets every money and private field on the 10 houses it sees, and the server rules are tested separately. This is a smaller net, not a known leak. It matters because nothing noticed.

**Why the safety checks missed it.** `simShard.test.js` checks that positions 5 and 6 are in part 1. The gate counts blocks. Both are still true.

**The change.** Key the plan by each block's first `S('...')` name. Fail when a pinned block is not in part 1, or when a planned name is missing. Move money flows (about 37 s) to part 4. Then move the newer blocks that boot their own page, starting with "Punch list 3 (#461)". "Punch list 1 (#456)" uses the shared page and must stay.

**Proof every check still runs.** Compare the pass labels of all parts with one full `npm run sim`, label for label, as #256 did. The privacy label must read "16 houses" again. `ritual` keeps its name, its needs and its gate.

### Item 2. Split `engines` into lanes

`app/qa-smoke.js` runs 11 lanes one after another. It already takes `QA_ONLY`, so a matrix can run them side by side in the same image. The website walk needs its own key. It runs inside `webkit` today and takes about 55 seconds: the three runs where it crashed at the start finished in 181 to 189 seconds, against 232 to 252 for others that day.

**The change.** Rename the work to a matrix job, for example `engine-lanes`: Firefox, WebKit screens, iPhone and offline, and the walk. Keep a small job named `engines` that needs all of them, runs with `always()`, and passes only when every lane reported success.

**Proof.** The check name `engines` does not change. The gate must also count the checks: 457 today, so a lane that runs nothing fails. Add the same shape rules to `workflowGuard.test.js` that it already has for `ritual`.

**Not known:** the split between the other lanes. The log prints only a total. The 2m35s assumes no lane is more than half of the work. Print each lane's time first.

### Item 3. Slice the nightly ledger run

**The change.** Four matrix jobs, each with its own list of ledger functions. `stryker.ledger.mjs` already accepts a subset through `MONEY_LEDGER_ONLY`. Let it take function names, because line ranges move. The paper-trail run (59 s) rides with the lightest slice. A last job merges the four reports and prints one score.

**Why four and not eight.** The payment merge (`invMergeServer`) alone takes about 14 of the 54 minutes. Until that function is split, more slices finish no sooner.

**Proof the threshold is intact.**

1. Every slice uses the same config, so 90, 75 and `null` do not move, and no slice has a score of its own.
2. The merge job fails unless each function in `money-checks/ledger.cjs` is in exactly one slice.
3. It also fails unless the merged count equals the planted count (832 scored today).
4. Run it both ways for one night. The score (73.20%) and the 223 survivors must match.

**Watch for.** `scripts/lib/reportOnly.js` knows only the name `mutation`. The slice names must be added, or the phone alerts will treat them as blocking. `workflowGuard.test.js` also expects both Stryker commands and the report in one job, so that test changes in the same pull request.

**Do not use Stryker's incremental mode here.** With the command runner it cannot see that a test file changed, so it could print an old score as if it were new.

### Item 4. Run `breakit.js` beside `qa.js`

Make `browser` a two-leg matrix, one leg for each. `ritual` already needs `browser`, and GitHub reports a matrix as failed when any leg fails, so the gate line stays as it is. Do not run both in one job: `qa.js` takes pixel and timing readings, and a busy machine makes those less steady.

### Item 5. A virtual clock for the sim's waiting blocks

#256 measured the whole sim at 8m19s, of which only 2m33s was computing. The rest is waiting: 650 ms for a push, 8 s for the stuck guard, and "quiet" loops. `scripts/lib/appclock.cjs` already replaces that waiting with a clock the test moves. The sync property test and two sim blocks use it.

- **Start with** the money break-it, offline, dedupe, keep-both and site-private blocks. Parts 2 and 3 are mostly these.
- **It also removes the only kind of flake this repo has had** (section 5).
- **Risk:** a virtual clock can hide a real timing bug. Convert one block at a time. For each, show the same labels pass, and that the bug it was written for still fails it. Keep the few checks that measure real time on real time.
- This touches tests for money, sync and offline, so it needs a brief from Peter.

The other limit is the shared page in part 1, roughly two minutes that cannot be split. Part 1 fell by about a minute when #416 merged, most likely because it removed an old tour that waited on timers. Profile part 1 before planning past 1.6x.

### Items 6 to 9

- **6.** Add one small script that starts the four parts, then runs `simShardGate.js`. Same checks, same gate. Keep the one-process run for comparing labels. Do item 1 first.
- **7.** `firestore.rules` and `firestore-next.rules` are byte-identical today, and so are the two storage files. `rulescheck.js` uses the profile only to pick the file. When both pairs match, the second pass repeats the first. Compare the files, print "identical, proved by the production pass", and run it whenever they differ. A staged rules change is then tested exactly as now.
- **8.** `qa.yml` and `rules.yml` already set `PUPPETEER_SKIP_DOWNLOAD`. `money.yml` does not, in three jobs, and none of them opens Chrome.
- **9.** Use the `concurrency` block from `qa.yml`, with `main` never cancelled. The notifier must treat a cancelled run as replaced, the same condition the 12/20 usage audit set for QA.

## 5. Flaky tests

I looked for the same commit failing and then passing, over the last 300 runs of each workflow (QA back to 12/10), and read the failing lines of every red QA run since the sim was split on 12/15.

**One real flake, now fixed twice.** The offline crew packet page raced its own clock:

| Run | Commit | What happened |
|---|---|---|
| [50509836223](https://github.com/AnEspresso/Plumb/actions/runs/50509836223) | `a8872ce` | Failed, passed on a re-run |
| [50515649858](https://github.com/AnEspresso/Plumb/actions/runs/50515649858) | `8e53dec` | Failed, the sim passed on a re-run |
| [50573009372](https://github.com/AnEspresso/Plumb/actions/runs/50573009372) | `4c337ff` | Failed, passed on a re-run |
| [50625166905](https://github.com/AnEspresso/Plumb/actions/runs/50625166905) | `15bf27e` | Failed on #350, same line. Root cause fixed in #352, merged as #356. |
| [51594070396](https://github.com/AnEspresso/Plumb/actions/runs/51594070396) | `2720845` | Same kind of race, another line. Fixed in #505, merged as #506. |

No QA run has been re-run on the same commit since #356 merged. Two fixes for one kind of race is the "repeated mistake" that `CLAUDE.md` wants turned into a check. Item 5 is that check.

**One flaky gate, still open.** On run 50515649858 every job passed on the re-run and `ritual` still failed, because it read part 1's file from the first try. The other two re-runs were fine. Put the attempt number in the file and let the gate keep the newest one for each part. It must still fail when one attempt reports a part twice.

**Checked and not flaky:**

- *The website walk (three red runs on 12/24)* was a real stale selector. `qaWalkSite.test.js` now catches it in `guard`.
- *The swipe probe (#408)* found a real bug, but only when a timer happened to line up. #409 made it probe on purpose.
- *"Header fits at 320px"*, listed as a known flake in `RESULTS-2.563.0.md`, was fixed in 2.568.0. That note is out of date.
- *Pixel baseline failures* were all on branches that changed screens, and none was re-run.
- *Rules suite failures* since 12/16 were rules or functions work in progress, or the Node mismatch fixed in #287.

**Worth watching:** two checks in the push-token block measure real time ("does not wait" under 300 ms, "1.5 s at most" under 2.5 s). Neither has failed in these runs.

## 6. Redundant tests

I tried to disprove each one before listing it.

| Candidate | Verdict | Why |
|---|---|---|
| Seven functions tests run alone in `rules.yml`, then again in `runtests.js` in the same job | **Truly repeated** | Same files, same install. Saves about 1 second. Tidy it only when that file is open anyway. |
| `moneyTrail.test.js` alone in `flows`, then again in `runtests.js` | **Truly repeated** | Saves under 0.1 second. |
| The staging rules pass | **Repeated only while the files match** | Item 7. |
| Money flows in both the sim and `flows` | **Keep both** | A change to `plumb.css` or `appfile.js` starts only QA. A change under `functions/lib` starts only Money checks. Dropping either opens a gap. Move it instead (item 1). |
| Functions tests in `flows`, `rules` and the deploy | **Keep all** | In `flows`, one billing check is skipped because its package is not installed there. |
| The glossary check in the sim, WebKit and Firefox | **Keep** | One bad word failed all three on run 50964621913, but they cost under a second. |
| `gitleaks` and `guard` on both push and pull request | **Keep** | The 12/20 audit settled this: dropping a trigger loosens a guard. |

**The opposite problem matters more: two test files never run in CI.** `scripts/ledger-props.test.js` and `scripts/sync-props.test.js` are the random-case tests for money and offline work. Audits run them by hand. Their headers say a workflow step was left for later. I suggest the ledger one in `flows` and the sync one nightly, as a separate pull request after item 3.

## 7. What it costs

- **Today:** nothing. Standard runners are free for public repositories ([GitHub's billing page](https://docs.github.com/en/billing/concepts/product-billing/github-actions)).
- **When the repo goes private** (the north star says at the first paying customer), GitHub charges $0.006 a minute and rounds each job up to a full minute ([rates](https://docs.github.com/en/billing/reference/actions-runner-pricing)). From 12/21 to 12/24 the check and publish workflows used about 890 rounded minutes a day, not counting the Claude runs themselves. At that pace it is **about $160 a month**, against $12 included on the free plan. QA is two thirds of it, about 23 minutes a run.
- Private runners also have [2 cores instead of 4](https://docs.github.com/en/actions/reference/runners/github-hosted-runners), so the CPU-heavy parts will slow down.

So items 2, 3 and 4 fit a public repo. Before going private, do item 5, then run the sim's parts side by side inside one job. #256 already did that on one 4-core machine.

## 8. Looked at and not recommended

- **Skip QA for some app files.** Nearly every file under `app/` ships or tests something that ships, and it would loosen a trigger.
- **Trim the money checks to speed up the nightly run.** They are what raised the score from 54% to 73%.
- **Skip the nightly run when nothing changed.** Three nights ran on the same commit (`9df44c1`), but a public repo pays nothing for that. Look again when it goes private.
- **Run harness tests in parallel.** Saves about 6 seconds in a job nobody waits for, and many start local servers or throwaway git repos.
- **More than five sim parts.** By my estimate the money break-it block alone runs close to two minutes, and so does the shared page.
- **Fewer browsers in `engines`.** WebKit and Firefox have each caught failures the other did not.

## 9. North star and practice check

- **Pre-Recommendation Gate:** lines 1 to 8 and 10 are about the product. Nothing a builder, crew or homeowner sees changes. Line 9: these reuse tools already in the repo (`QA_ONLY`, `MONEY_LEDGER_ONLY`, `appclock.cjs`, the shard gate) and add no service or package. Line 11: item 1 starts with a failing check, "the privacy block is in part 1". Item 5 needs Peter's brief.
- **Best software practice:** keep required names stable behind a gate job, prove a split by comparing labels, and keep a report-only run off the path people wait on. The repo already does this for `ritual`.
- **Efficiency:** items 1 and 5 to 9 add no runner time. Items 2 to 4 buy time with minutes that are free today.
- **Home building:** a builder on site needs a fix quickly, and a wrong dollar or a leaked price costs far more than a minute of waiting. So the privacy check comes first, and no money check is traded for speed.
- **Is this how Lauren Tan would fix it?** Yes for item 1: the root cause is a plan tied to position, and the lever is a check that fails when a pinned block moves.

## 10. Order of work

Each is its own small pull request.

1. Item 1. Privacy check back to 16 houses, part 4 refilled.
2. The re-run fix for the gate (section 5).
3. Items 2 and 4 together. Both change `qa.yml` and its guard test.
4. Item 3, then the two property tests in CI.
5. Items 6 to 9 when those files are open.
6. Item 5, one block at a time, with a brief from Peter.

## 11. What I could not check

- **Each sim block's own time, and each engine lane's.** Logs print only totals, and I did not install the repo's packages. The estimates come from how the part times moved when blocks moved.
- **The house count in today's label.** The saved label files could not be downloaded here. The 16 to 10 finding rests on the plan's comment, #256's measurement, and which part runs the block now.
- **The estimates in section 4.** Confirm each one on its own pull request.
- **`ledger-props.test.js`.** I did not time it.

## Appendix: every test file

There are **98** files named `*.test.*`, two more than the 96 Peter gave: 27 in `functions/`, 61 in `scripts/harness-tests/` and 10 in `scripts/`. Seconds are medians from CI logs (four Rules runs, six guard runs). "local" means timed on Duet's computer.

| Test file | What it protects | Where it runs | Seconds |
|---|---|---|---|
| `functions/archiveSite.test.js` | Money is kept when a house is deleted | `flows`, `rules`, deploy | 0.06 |
| `functions/billing.test.js` | Which houses are open | `flows`, `rules`, deploy | 0.03 |
| `functions/billingAccounts.test.js` | Limits on extra free accounts | `flows`, `rules`, deploy | 0.03 |
| `functions/billingNext.test.js` | Asks before a second house starts | `flows`, `rules`, deploy | 0.03 |
| `functions/billingPay.test.js` | Checkout, card page, plan end | `flows`, `rules`, deploy | 0.04 |
| `functions/billingReopen.test.js` | Paying reopens houses, lapsing closes them | `flows`, `rules`, deploy | 0.03 |
| `functions/billingWebhook.test.js` | Stripe signature and notices | `flows`, `rules`, deploy | 0.04 |
| `functions/binPurge.test.js` | The 90-day Recently deleted bin | `flows`, `rules`, deploy | 0.03 |
| `functions/claimStamp.test.js` | The stamp when someone joins a house | `flows`, `rules`, deploy | 0.03 |
| `functions/deleteAccount.test.js` | A shared house survives an account delete | `flows`, `rules`, deploy | 0.04 |
| `functions/exportCosts.test.js` | QuickBooks export lock and money gate | `flows`, `rules`, deploy | 0.11 |
| `functions/fileCleanup.test.js` | Photos leave storage with their entry | `flows`, `rules`, deploy | 0.03 |
| `functions/homeownerItems.test.js` | The homeowner copy carries no builder notes | `flows`, `rules`, deploy | 0.03 |
| `functions/houseRetire.test.js` | 90 days read-only, PDF and JSON backup | `flows`, `rules`, deploy | 0.06 |
| `functions/logError.test.js` | Server errors log an alertable line | `flows`, `rules`, deploy | 0.03 |
| `functions/moneyTrail.test.js` | The money history as people see it | `flows`, `rules`, deploy | 0.08 |
| `functions/packetRetire.test.js` | Crew links close when the house goes | `flows`, `rules`, deploy | 0.03 |
| `functions/paperTrail.test.js` | The history writer and server math | `flows`, `rules`, deploy | 0.05 |
| `functions/punchPush.test.js` | The "Trade says finished" notice | `flows`, `rules`, deploy | 0.03 |
| `functions/push.test.js` | Who gets money and flag notices | `flows`, `rules`, deploy | 0.03 |
| `functions/qbCallback.test.js` | Bad QuickBooks callbacks are refused | `flows`, `rules`, deploy | 0.05 |
| `functions/qbCompany.test.js` | One QuickBooks connection per company | `flows`, `rules`, deploy | 0.06 |
| `functions/qbEnv.test.js` | Sandbox or live is one setting | `flows`, `rules`, deploy | 0.04 |
| `functions/qbFinish.test.js` | Only the login that started it can finish | `flows`, `rules`, deploy | 0.04 |
| `functions/qbTokens.test.js` | Expired QuickBooks connections | `flows`, `rules`, deploy | 0.04 |
| `functions/receipts.test.js` | Receipt PDF, fingerprint, archive | `flows`, `rules`, deploy | 0.37 |
| `functions/telemetry.test.js` | Telemetry needs an account, with a rate limit | `flows`, `rules`, deploy | 0.03 |
| `scripts/workflowGuard.test.js` | Live keys and deploys run only on main, plus the shape of every workflow | `guard`, every push and PR | 0.37 |
| `scripts/liveRules.test.js` | The live-rules check compares and cannot publish | `rules` | 0.12 |
| `scripts/moneyGuard.test.mjs` | Repair scripts cannot write money | `rules` | 0.13 |
| `scripts/fixMemberRow.test.mjs` | A one-off roster fix refuses on a mismatch | `rules` | 0.15 |
| `scripts/billingSettings.test.mjs` | Billing settings write only known values | by hand only, before its script | 0.06 local |
| `scripts/firestore-read.test.js` | The read tool prints no field values | by hand only, before its script | 0.09 local |
| `scripts/login-report.test.js` | The login report prints counts only | by hand only, before its script | 0.22 local |
| `scripts/retire-old-doc-tokens.test.js` | The link clean-up touches only old docs | by hand only, before its script | 0.03 local |
| `scripts/ledger-props.test.js` | 1,000 random cases for each ledger promise | **never in CI** | not timed |
| `scripts/sync-props.test.js` | 1,000 random offline sequences, no edit lost | **never in CI** | about 12 min (its header), 22 min (Dec 24 audit) |
| `scripts/harness-tests/appCss.test.js` | The app styles stay in one stylesheet with one set of tokens | `guard` | 0.11 |
| `scripts/harness-tests/appJs.test.js` | The page and its code file stay in step after the split | `guard` | 0.15 |
| `scripts/harness-tests/autoMerge.test.js` | Auto-merge refuses unless every check is green twice | `guard` | 0.04 |
| `scripts/harness-tests/autoMergePing.test.js` | The "it merged" ping: body, header, no secret printed | `guard` | 0.07 |
| `scripts/harness-tests/buildSite.test.js` | The public site build and the served app page | `guard` | 0.10 |
| `scripts/harness-tests/claudeIssueGate.test.js` | Who and what may start a Claude run from an issue | `guard` | 0.03 |
| `scripts/harness-tests/claudeIssuePlan.test.js` | Issue label to model, effort and brief | `guard` | 0.08 |
| `scripts/harness-tests/claudeNotify.test.js` | Every way a run stops reaches the phone | `guard` | 0.32 |
| `scripts/harness-tests/claudeNotifyLongRun.test.js` | Long-run digest and overnight hold | `guard` | 0.10 |
| `scripts/harness-tests/claudeNotifyPrOpen.test.js` | No early wake while checks still run | `guard` | 0.06 |
| `scripts/harness-tests/claudeNotifyStorm.test.js` | The Dec 20 storm of 17 wakes cannot return | `guard` | 0.08 |
| `scripts/harness-tests/claudePushAuth.test.js` | The push token works and stays out of reach | `guard` | 0.11 |
| `scripts/harness-tests/claudeQueue.test.js` | Queue decisions: order, window, budget, one retry | `guard` | 0.06 |
| `scripts/harness-tests/claudeQueueRun.test.js` | The queue end to end on a fake GitHub | `guard` | 0.10 |
| `scripts/harness-tests/claudeResume.test.js` | Retry and restart after a usage limit | `guard` | 0.04 |
| `scripts/harness-tests/claudeRetry.test.js` | One automatic retry, and the blocked-until marker | `guard` | 0.04 |
| `scripts/harness-tests/claudeRunFinalMessage.test.js` | What a run says it ended with, masked | `guard` | 0.08 |
| `scripts/harness-tests/claudeRunOpenPr.test.js` | A pushed run always ends with a PR | `guard` | 0.12 |
| `scripts/harness-tests/claudeRunSave.test.js` | Unfinished work is saved on a timeout | `guard` | 0.62 |
| `scripts/harness-tests/claudeStopHook.test.js` | The stop hook runs the fast guard | `guard` | 0.36 |
| `scripts/harness-tests/clayUsage.test.js` | Clay is only for blocked or overdue | `guard` | 0.06 |
| `scripts/harness-tests/contextBudget.test.js` | Size cap on the two notes every run reads | `guard` | 0.02 |
| `scripts/harness-tests/csp.test.js` | Content Security Policy on the app and packet pages | `guard` | 0.11 |
| `scripts/harness-tests/csvImport.test.js` | Crews and budget lines from a spreadsheet | `guard` | 0.05 |
| `scripts/harness-tests/customerCheck.test.js` | The nightly customer check and its ledger canary | `guard` | 0.25 |
| `scripts/harness-tests/dispatchInputs.test.js` | What run starters send to GitHub | `guard` | 0.02 |
| `scripts/harness-tests/docsPaths.test.js` | Rules docs stay short and true | `guard` | 0.03 |
| `scripts/harness-tests/exitDemoToSite.test.js` | Leaving the example lands on the website | `guard` | 0.03 |
| `scripts/harness-tests/functionsForce.test.js` | The force switch on the functions deploy | `guard` | 0.10 |
| `scripts/harness-tests/harnessBuiltinsOnly.test.js` | Harness tests need no packages | `guard` | 0.05 |
| `scripts/harness-tests/harnessNoRealPush.test.js` | A test can never push to the real remote | `guard` | 0.59 |
| `scripts/harness-tests/homePage.test.js` | The home page claims only what the app does | `guard` | 0.09 |
| `scripts/harness-tests/installSteps.test.js` | Add to Home Screen steps match the phone | `guard` | 0.05 |
| `scripts/harness-tests/liveWalkSecrets.test.js` | A live walk asks for exactly the secrets it reads | `guard` | 0.05 |
| `scripts/harness-tests/longRunDigest.test.js` | The one digest after a long run | `guard` | 0.05 |
| `scripts/harness-tests/longRunRules.test.js` | Long-run rules that must not drift | `guard` | 0.03 |
| `scripts/harness-tests/noSymlinks.test.js` | No tracked symlinks | `guard` | 0.14 |
| `scripts/harness-tests/platformDoc.test.js` | The platform doc and its pointer | `guard` | 0.11 |
| `scripts/harness-tests/prTemplate.test.js` | The PR template keeps its Brief line | `guard` | 0.02 |
| `scripts/harness-tests/prTitleCheck.test.js` | No version number in a PR title | `guard` | 0.02 |
| `scripts/harness-tests/prePush.test.js` | The pre-push check matches the guard job | `guard` | 0.03 |
| `scripts/harness-tests/problemBlockers.test.js` | Only a real blocker buzzes the phone | `guard` | 0.03 |
| `scripts/harness-tests/qaWalkSite.test.js` | The engines walk still finds the website parts | `guard` | 0.04 |
| `scripts/harness-tests/rebump.test.js` | A version-only clash clears by itself | `guard` | 1.45 |
| `scripts/harness-tests/rebumpVersion.test.js` | Which version a rebump lands on | `guard` | 0.27 |
| `scripts/harness-tests/releaseCheck.test.js` | The version check and the bump command | `guard` | 0.34 |
| `scripts/harness-tests/safeChange.test.js` | What counts as safe to merge alone | `guard` | 0.18 |
| `scripts/harness-tests/sheetFoot.test.js` | Every sheet ends with its own button | `guard` | 0.04 |
| `scripts/harness-tests/simShard.test.js` | Shards run every check and seed once | `guard` | 0.18 |
| `scripts/harness-tests/siteFacts.test.js` | Public pages state provable facts | `guard` | 0.09 |
| `scripts/harness-tests/siteLimitsPhone.test.js` | No sideways scroll, text-only version | `guard` | 0.02 |
| `scripts/harness-tests/siteStructure.test.js` | One h1 and one main per page | `guard` | 0.03 |
| `scripts/harness-tests/siteTokens.test.js` | Website, legal and packet pages share tokens | `guard` | 0.13 |
| `scripts/harness-tests/stackRule.test.js` | Risky items are never stacked | `guard` | 0.06 |
| `scripts/harness-tests/strengtheningRequired.test.js` | A fix must add a check | `guard` | 0.22 |
| `scripts/harness-tests/suppressions.test.js` | The ratchet on empty catches and suppressions | `guard` | 0.45 |
| `scripts/harness-tests/sweepUnreported.test.js` | Daily sweep for unreported PRs | `guard` | 0.05 |
| `scripts/harness-tests/weakenedTests.test.js` | Spots a diff that weakens tests | `guard` | 0.03 |
| `scripts/harness-tests/workReadyPing.test.js` | The one done ping | `guard` | 0.09 |
| `scripts/harness-tests/workflowNodeEngines.test.js` | Each job runs a Node its packages support | `guard` | 0.07 |
| `scripts/harness-tests/workflowTimeouts.test.js` | Every job has a timeout | `guard` | 0.04 |

The slow suites are not named `*.test.*`, so they are not in the 98:

| Suite | What it protects | Where it runs | Median seconds |
|---|---|---|---|
| `app/sim.js` | About 4,660 logic checks on the full app | QA, four parts | 205, 212, 171 and 3 |
| `app/moneyflows.js` | 343 money checks, screen to server | `flows`, sim part 1, and each planted bug | 29, now 35 to 41 |
| `app/breakit.js` | No door shows a crew money or another house | `browser` | 41 |
| `app/qa.js` | 172 checks in real Chrome, with pixel baselines | `browser` | 91, now about 117 |
| `app/subfilter.js` | One crew never sees another's work | `browser` | under 1 |
| `app/qa-smoke.js` and its six helpers | 457 checks in WebKit and Firefox, with the iPhone layout | `engines` | 170, now about 235 |
| `scripts/siteScroll.js` | Website pages do not scroll sideways | `browser` | 7 |
| `scripts/site-contrast.mjs` | Website text contrast | Site contrast | 7 |
| `rulescheck.js` | Database and storage rules, by role | `rules`, twice | 30 each |
| `fncheck.js` | QuickBooks server flow on the emulator | `rules` | 9 |
| `money-checks/types.cjs` | Types on the money code | `types` | 2 |
| Stryker, paper trail | 925 planted bugs, 90.16% caught | nightly | 53 |
| Stryker, ledger | 832 planted bugs, 73.20% caught | nightly | 3,262 today |
