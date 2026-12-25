# Repeat build failures and the checks that would catch them, 12/25/2026

Asked by Peter on 12/25/2026 ("Duet Chat 4", item 5): a read-only audit of failed and retried pull requests and git history against seven recorded failure patterns, saying which are guarded on `main` and giving an exact check for every repeat miss that is not. Written by Claude Duet. Nothing was changed except this file, and no workflow was started or re-run.

**Audited:** `8ce1ff9` (#540). Rechecked at the end: `main` had not moved. #541 is open and is counted below where it overlaps.

**Read:** all 220 Claude runs and all 116 failed workflow runs from 12/14 to 12/25, 215 run briefs, and the pull requests behind them.

**Tried out:** the original failures were replayed in throwaway copies. Section 6 says what was not run.

## 1. The answer

| # | Recorded pattern | On `main` today |
|---|---|---|
| 1 | Harness tests that need packages | **Partly.** Guarded for harness tests. The same miss in `functions/` tests (#459) is open. |
| 2 | Version clashes and first-try misses | **Partly.** `npm run rebump` works. Three gaps remain. |
| 3 | 75-minute timeouts | **Partly.** Work is saved and Peter is told. Nothing warns the run itself. |
| 4 | gitleaks fails on the branch's history | **Open.** GitHub catches it, but only after the push, when a new commit cannot clear it. |
| 5 | A harness test pushing toward `main` | **Guarded** |
| 6 | `git merge` denied | **Guarded.** A wider cause behind it is still open for runs started by `claude-resume.yml`. |
| 7 | Queue rejects headings | **Guarded.** Two sibling scripts still read headings the old way. |

Three are guarded, three partly, one is open.

**Where first tries still fail.** Since the pre-push guard landed (#356, 12/20), 107 Claude pull requests were opened and 20 went red on the first try:

| Cause | Pull requests | Count |
|---|---|---|
| A saved reference picture no longer matched | #394 #415 #427 #431 #433 #470 | **6** |
| The brief said not to bump the version | #496 #497 #499 #500 | 4 |
| A test needed a package its CI job does not have | #459 #498 #535 | 3 |
| Another sim check the run had not run | #411 #413 #502 | 3 |
| Website check | #398 #443 | 2 |
| Other browser check | #391 #408 | 2 |

The first row is the biggest, and it is not one of the seven patterns. #496, #497 and #500 also failed the website walk, for the silent reason in section 3, item 2.

**Add these three first:**

1. **E1.** Run the harness and functions tests the way CI does, with no packages. Seconds, and it caught 3 of 3.
2. **E2.** Compare the saved pictures before the push. About 2 minutes, and it caught 3 of 3 replayed.
3. **E3.** Decide whether QA runs from the whole pull request and from what QA really reads. This one is silent today: 18 merged pull requests had no QA run on the code that merged.

E1 to E4 together cover 13 of the 20 red first tries. E4 is the brief check.

## 2. The seven patterns, with the evidence

### 1. Tests that need a package: partly guarded

- **What failed.** `guard` runs every harness test with plain Node and no `npm ci`. #498 ([run](https://github.com/AnEspresso/Plumb/actions/runs/51582544628), 12/24) and #535 ([run](https://github.com/AnEspresso/Plumb/actions/runs/51721231908), 12/25) both required `jsdom`. Both passed `npm run guard` on the runner first, because `node_modules` was there.
- **The guard.** `scripts/harness-tests/harnessBuiltinsOnly.test.js` (#536). Replayed: put on the heads of #498 and #535, it fails on both and names `jsdom`.
- **What it misses.** It reads `scripts/harness-tests/` only. **#459 ([run](https://github.com/AnEspresso/Plumb/actions/runs/51161300907), 12/22) was the same failure in `functions/`:** `punchPush.test.js` loaded `functions/index.js`, which needs `firebase-functions`, and the `flows` job does not install that. It also follows quoted paths only, so it cannot see through `require(path.join(ROOT, 'app', 'qa-walk.js'))` at `qaWalkSite.test.js:106`.
- **Check:** E1.

### 2. Version clashes and first-try misses: partly guarded

The recorded pull requests do not all fit the label:

- **#408** was not a version problem. `engines` failed on a timing flake that had been on `main` since #392. #409 fixed the cause and made the check open the tip on purpose.
- **#459** was pattern 1.
- **#493 to #495** are issues. Their pull requests (#496, #497, #500) were red because **each brief said "Do not bump app version"**, and the release check fails any app change without a bump. The follow-up briefs repeated it, so #499 was red too.

**What works.** `npm run rebump` was replayed on ten catch-ups since 12/21, each against the `main` of that moment. It cleared the clash alone on #399, #445, #451, #502, #503, #505 and #520. #442 and #472 had real conflicts, and it stopped on them as it should. #395 needed nothing.

**What is left.**

- **A Claude run is still used for a one-command job.** Six of those catch-ups cost a run and a new pull request each: #401, #447, #452, #504, #506, #521, about 20 run minutes in all.
- **`rebump` reports success when it should not.** On #497, #499 and #500 it says "nothing to bump: this branch never bumped" and exits 0, though app files changed and the release check then fails (`scripts/rebump.js:120`).
- **No check can prevent the clash itself.** Every app pull request edits the same six lines. The levers are the queue's stacking and `rebump`.

**Checks:** E4, E6.

### 3. 75-minute timeouts: partly guarded

- **What failed.** Exactly two runs: issue #455 ([run](https://github.com/AnEspresso/Plumb/actions/runs/51118599039)) and issue #461 ([run](https://github.com/AnEspresso/Plumb/actions/runs/51165230446)), both 12/22.
- **What works.** The save step kept #461's finished work, and #462 shipped from it 18 minutes into the next run. The notifier reports the timeout.
- **What does not.** #455 ended with "Nothing to save": a report-only run that had written no file, so all 75 minutes were lost. #461 had finished and committed its work and ran out of time before opening the pull request.
- **"Oversized brief" does not hold up as a rule.** Those two briefs had 32 and 38 list lines. Five other briefs with 32 or more finished in 1 to 18 minutes. See the dropped ideas.
- **Check:** E7.

### 4. gitleaks on `base..HEAD`: open

- **What failed.** Four branches, always a made-up key in a test: #225 (12/14), #232 (12/15), #243 (12/15) and #245 (12/15).
- **Why it cost a rebuild.** The scan reads every commit on the branch. On #243 the second commit removed the text and the scan [failed again](https://github.com/AnEspresso/Plumb/actions/runs/49569404044) on the first. It was closed for #244, "clean history for gitleaks". #225 failed on three pushes and ended with an entry in `.gitleaksignore`.
- **Today.** `PLATFORM.md` tells runs to build fake keys at run time, and there has been no repeat since 12/15. That is a note. `npm run guard` has no secret step, so nothing would stop the next one before the push.
- **Check:** E8.

### 5. A test pushing toward `main`: guarded

- **What happened.** In [run 49681598533](https://github.com/AnEspresso/Plumb/actions/runs/49681598533) (12/16 UTC), `claudeRunSave.test.js` inherited the runner's push address and pushed a throwaway history at GitHub. GitHub refused it. Nothing landed.
- **The guard.** `scripts/lib/cleanGitEnv.js` and `scripts/harness-tests/harnessNoRealPush.test.js` (#261).
- **Replayed both ways, with a local stand-in for GitHub.** On the commit before #261, the stand-in receives a `main` branch. On today's `main`, all harness and functions tests ran with that push address armed and it stayed empty. Taking the clean environment out of `claudeRunSave.test.js` makes the guard fail.
- **Small gap.** Part 3 of the guard finds git by its spelling, so a test that calls it through a shell script could slip past. E1 closes that at no extra run time.

### 6. `git merge` denied: guarded, wider cause open

- **What failed.** [Run 49619367563](https://github.com/AnEspresso/Plumb/actions/runs/49619367563) (12/15) had to clear #248's conflict and stopped: "`git merge` is on the auto-mode deny list."
- **The guard.** #253 allowed exactly four git commands. `scripts/workflowGuard.test.js:262` requires them. Taking the merge rule out of a copy of `claude-run.yml` turns three guard checks red.
- **The wider cause.** Runs started by the `github-actions` bot get only the fixed allow list. **All 18 such runs that got going had commands refused, 137 in total.** Of 189 runs a person's account started, 5 had any, 6 in total. The refused commands were ordinary ones, such as `sed`, `python3`, `gh pr diff` and `gh issue comment`.
- **Half fixed.** #407 made the queue start runs with its own token, and its 33 runs since had none refused. **`claude-resume.yml:51` still uses the job token**, so an automatic retry or a run resumed after a usage limit starts with the short list. The queue also falls back to the job token without saying so if the secret is missing.
- **Check:** E9.

### 7. Queue rejects headings: guarded

- **What failed.** Ledger #362 (12/20): "0 of 3 items finished" for #359, #360 and #361, because they were written as `Files to touch:` and not `## Files`. The queue job itself was green.
- **The guard.** #366 taught `scripts/claudeIssueGate.js` both forms, with 12 test cases. Of 73 issues since 12/14, 68 pass it. The other five were review notes and CI ideas that never went through the queue.
- **What it missed.** `scripts/claudeQueue.js:392` and `scripts/lib/stackRule.js:36` still look for `#` headings only. The same brief in both forms, on today's code:

| Brief naming `firestore.rules` and `app/plumb.js` | Gate | Counted as | Kept out of a stack |
|---|---|---|---|
| `## Files` | passes | app item | yes |
| `Files to touch:` | passes | **other** | **no** |

So a rules item written the plain way loses the stack guardrail Peter set on 12/20. It has not happened yet: every queued brief since used headings.

- **Check:** E5.

## 3. Repeat misses that were not on the list

1. **Saved pictures out of date: 6 pull requests.** `node app/qa.js` compares six screens with saved pictures. Each time the difference showed only after the push. Four were wanted changes with an old picture, #394 was a real layout mistake, and #427 was a message caught mid-fade. The Opus retries took about 93 minutes. Two things led runs astray:
   - Several believed there was no Chrome on the runner. #471 records that Chrome was there. The run skips Puppeteer's own download (`PUPPETEER_SKIP_DOWNLOAD` in `claude-run.yml`), so `qa.js` does not find one by itself.
   - `qa.yml:22` says the runner has no saved pictures and makes its own. That is out of date: six are committed. #470 told Peter CI was unaffected for that reason, then failed on one.
2. **QA does not run when it should: silent.** Two causes, both in the `paths` list of `qa.yml`:
   - *It looks only at `app/`.* The sim and the browser checks also open 20 files outside it, such as `index.html`, `firestore.rules`, `tokens.css` and `functions/index.js`. **#491 replaced the home page on 12/23, QA never ran, and the website walk in `engines` was broken on `main` for the next three app pull requests** (#496, #497, #500). `qaWalkSite.test.js` now guards those selectors, but not the other files.
   - *It looks at the newest push, not the whole pull request.* If the last push changes only a test or a document, the merged head has no QA run. That happened on #287, #312, #335, #524 and #536. #337 and #462 hit it as well, and `claude-run.yml` carries a note about #337.
   - In all, 18 of 105 merged pull requests that QA covers had no QA run on their final commit. No bug is known to have shipped this way.
3. **The suppression ratchet: 8 pull requests, now guarded.** #256, #304, #316, #319, #329, #334, #336 and the `claude/night-3` branch pushed a new empty catch. None has since #356 put the ratchet in `npm run guard`. A check before the push works.
4. **A function deploy refused on `main`, twice (12/14 and 12/20), now guarded.** `scripts/functionsForce.js` (#365).
5. **A check that quietly covers less.** The [CI audit](2026-12-25-ci-tests-audit.md) found the privacy check looking at 10 houses instead of 16. **#541 closes it** by naming sections and requiring all 16. Comparing the number of checks would not have caught it, because the number stayed the same. The rule to keep: a check that loops over things asserts the exact count, never "at least".

## 4. The checks

Each extends a guard that exists. None weakens one.

### E1. Test the way CI tests

| | |
|---|---|
| **Where** | `scripts/prePush.js`, on the harness step, plus a new step `node functions/runtests.js` when `functions/**` changed. One small new file, `scripts/lib/noPackages.cjs`. Extend `prePush.test.js`. |
| **Reads** | Nothing. It is loaded into each test with `NODE_OPTIONS=--require`, so programs a test starts get it too. |
| **Rule** | Refuse any module that resolves inside a `node_modules` folder. Also point `remote.origin.pushurl` at an empty local repository, and fail if anything is in it at the end. |
| **Message** | `Cannot find module 'jsdom' (this test runs in a CI job with no installed packages)` and `A test pushed to the real repository address: <branch>` |
| **Must fail** | The heads of #498, #535 and #459; the commit before #261 |
| **Must pass** | All 61 harness and 27 functions tests on `main` |
| **Run time** | 9 to 10 seconds in total, about what the harness takes now |
| **False positives** | None on `main`. A future functions test that needs a root package would be refused, though `flows` does install those. None does today. |

**Tried:** 3 of 3 refused with packages installed, where each passed without the hook, and all 88 tests on `main` pass. Do not point it at `scripts/*props.test.js`, which need `fast-check` and run in a job that has it. The core:

```js
const { registerHooks } = require('module');
registerHooks({ resolve(spec, ctx, next) {
  const r = next(spec, ctx);
  if (/[\\/]node_modules[\\/]/.test(r.url)) {
    const e = new Error(`Cannot find module '${spec}' (this test runs in a CI job with no installed packages)`);
    e.code = 'MODULE_NOT_FOUND'; throw e;
  }
  return r;
} });
```

### E2. Compare the saved pictures before the push

| | |
|---|---|
| **Where** | A step in `scripts/prePush.js`. `claude-run.yml` must also keep Puppeteer's own Chrome, cached with the key `qa.yml` uses. |
| **Reads** | The branch's changed files, then the screens through `app/qa.js` |
| **Rule** | On a GitHub runner, when `app/plumb.html`, `plumb.css`, `plumb.js`, `p.html`, `p.css`, `p-es.js`, `tokens.css` or `app/qa.js` changed, `node app/qa.js` must pass. No Chrome there is a failure, not a skip. Elsewhere it prints `skip` and why. |
| **Message** | `Picture 08-job-cost-report changed 3.24% (limit 0.6%). Look at qa-shots/08-job-cost-report.DIFF.png. If you meant it, update that one picture and say so in the pull request. If not, fix the page.` |
| **Must fail** | The heads of #415, #433, #470 |
| **Must pass** | `main` on a GitHub runner |
| **Run time** | 113 seconds in CI today. Remember a pass by commit, so the Stop hook does not pay twice. |
| **False positives** | **Real on any other computer.** On my cloud computer, clean `main` failed picture 13 (0.85% against 0.6%). That is why the rule is runner only. |

**Tried:** it reproduced all three: 3.24%, 0.95% and 12.38%, against 3.19%, 0.95% and 12.46% in CI. Cost against gain: about 80 app pull requests since 12/20 would wait 2 minutes each, and that wait uses no Claude time. The six retries used about 93 minutes of Opus. In the same change, correct the comment at `qa.yml:22`.

### E3. QA decides from the whole pull request

| | |
|---|---|
| **Where** | `scripts/qaScope.js` with a test beside it, called by a short first job in `qa.yml` in place of the `paths` list |
| **Reads** | `git diff --name-only origin/main...HEAD`, and the text of the QA scripts |
| **Rule** | (a) QA runs when any file in the whole branch is one QA covers. (b) The test lists every file outside `app/` that a QA script opens and fails if the scope does not cover it. |
| **Message** | `app/sim.js opens firestore.rules, but qaScope.js does not cover it, so a change to it would skip QA.` |
| **Must fail** | (a) returns "run" for #491, #536 and #524. (b) fails if `index.html` is taken off the list. |
| **Must pass** | Docs-only pull requests such as #538 to #540 still skip QA |
| **Run time** | Under a second, plus a few seconds of job start |
| **False positives** | About 13 more QA runs in 12 days, for rules, functions and website changes. That is the point of it. |

**Tried:** the scope rule was run over every pull request merged since 12/14, which gave the 18 in section 3. The list for (b) came from a scan of the scripts. A path built from a variable needs naming by hand (`qa-walk.js` serves the whole site folder), so the test should also keep a short fixed list.

This also opens the way to making `ritual` and `engines` block a merge, which they do not today (CI audit, section 3). GitHub leaves a workflow skipped by `paths` [waiting forever](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks), but counts a job skipped by a condition as passed. That setting is Peter's. #541 edits `qa.yml`, so do this after it.

### E4. Refuse a brief that contradicts the release check

| | |
|---|---|
| **Where** | One function in `scripts/claudeIssueGate.js`, used by the label gate, the queue, and a step in `claude-run.yml` before Claude starts |
| **Reads** | The brief, and the text of an issue it says to implement |
| **Rule** | Refuse when it says "Do not bump" and its Files section names a file phones download, unless the brief itself asks for a bump |
| **Message** | `This brief says not to bump the version, but it changes app/plumb.js. The release check fails every app change without a bump. Take that line out: npm run bump picks the number, and Peter still approves the merge.` |
| **Must fail** | The briefs behind #496, #497, #498, #499 and #500 |
| **Must pass** | The other 210, among them #501 to #504 and #506, whose issues still carried the old line, and #537 ("no version bump needed", docs only) |
| **Run time** | Under a second |
| **False positives** | None in 215 briefs |

**Tried** on all 215.

### E5. One reader for the parts of a brief

| | |
|---|---|
| **Where** | Export the section reader from `claudeIssueGate.js`. Use it in `claudeQueue.js:392` and `lib/stackRule.js:36`. |
| **Rule** | A section starts at a heading or a plain label and ends at the next one of either |
| **Message** | The stack guardrail's own text, which is right once it can see the file |
| **Must fail** | A plain-label brief naming `firestore.rules` must stand alone and count as an app item when it names `app/` |
| **Must pass** | Every existing issue keeps its kind |
| **Run time** | None |
| **False positives** | None if it ends at **any** label line. My first version did not, and read "Do NOT touch app/" in #359 and #361 as app work. |

**Tried** on 69 issues: nothing changed.

Also let `mode=start` end red when no item could start. #362 was green with nothing done.

### E6. `rebump` stops claiming success

| | |
|---|---|
| **Where** | `scripts/rebump.js`, on the "nothing to bump" path. Extend `rebump.test.js`. |
| **Rule** | If a file phones download still differs from `main`, exit 1 |
| **Message** | `This branch changes app/plumb.js but never bumped. Run: npm run bump -- <new version> "<short subtitle>"` |
| **Must fail** | #497, #499, #500, each merged with the `main` of that day |
| **Must pass** | #395, #399, #445, #451, #502, #503, #505, #520 |
| **Run time** | Under a second |
| **False positives** | None in those 11 |

### E7. Tell a run its time is nearly up

| | |
|---|---|
| **Where** | A `PostToolUse` hook in `.claude/settings.json`, beside the Stop hook, active only on a GitHub runner |
| **Reads** | The clock, and a start time it saves on its first call |
| **Rule** | Once, at 55 minutes, tell Claude to commit, push and open the pull request with what is done |
| **Message** | `55 of 75 minutes used. Commit now, push, and open the pull request. List anything unfinished in the body. For a report, write the file with what you have.` |
| **Must fire** | A saved start time 55 minutes old |
| **Must stay quiet** | Under 55 minutes, a second call, and any computer that is not a runner |
| **Run time** | A few hundredths of a second per tool call |
| **False positives** | It blocks nothing. Three runs that were not timeouts passed 55 minutes and would have seen it (#472, #514, and a 12/15 run on K1 and K4). |

**Not proven.** The check is deterministic. Whether Claude acts on it is not. Send the text as `additionalContext`: an [open bug report](https://github.com/anthropics/claude-code/issues/113090) says exit code 2 from this hook does not reach Claude in unattended mode.

### E8. The same gitleaks scan, before the push

| | |
|---|---|
| **Where** | A step in `scripts/prePush.js`. `claude-run.yml` installs the version `secret-scan.yml` uses. |
| **Reads** | Every commit in `origin/main..HEAD`, with `.gitleaks.toml` |
| **Rule** | The same command CI runs. A missing scanner on a runner is a failure. |
| **Message** | `gitleaks found a key-shaped text in commit <sha>, <file>:<line>. Removing it in a new commit does not clear it. Build the fake key at run time, then join your unpushed commits into one before you push.` |
| **Must fail** | The first commits of #225, #232, #243, #245 |
| **Must pass** | Every branch CI has passed |
| **Run time** | The scan took 0.1 seconds in CI, plus about a second to install |
| **False positives** | The same as CI: 13 of 731 scans failed, all on those four branches |

**Not tried here:** I did not install the scanner. The run also needs a permitted way to join its unpushed commits. Check the download against a fixed checksum in both places, which `secret-scan.yml` does not do today.

### E9. Every starter uses the starting token

| | |
|---|---|
| **Where** | `scripts/workflowGuard.test.js`, beside the queue's token rule |
| **Rule** | A workflow that starts `claude-run.yml` passes `CLAUDE_QUEUE_DISPATCH_TOKEN`. When the secret is missing, the script prints a warning before it falls back. |
| **Message** | `claude-resume.yml starts a Claude run with the job token, so the run is treated as a bot and ordinary commands are refused.` |
| **Must fail** | `claude-resume.yml` as it is today |
| **Must pass** | `claude-queue.yml` |
| **Run time** | None |
| **False positives** | None: only two workflows may start a run, and a guard already holds that |

This gives one more workflow the narrow token, so it needs Peter's yes.

## 5. Second pass: ideas dropped

| Idea | Why it was dropped |
|---|---|
| Refuse a long brief | At 32 list lines it stops both timeouts and also #332, #333, #370, #462 and #518, which all finished. Two cases are too few to set a limit. |
| Refuse a brief that names a missing command | `node scripts/guard.js` has never existed, and many briefs ask for `npm test`, which the root does not have. The rule would have refused about a third of all briefs, and the runs coped. Tell the brief writer instead. |
| Read functions tests for packages, as the harness guard does | It wrongly flags five good tests that put a stand-in where `firebase-admin` would load. E1 runs them, so it does not guess. |
| Refuse a second app run while an app pull request is open | It predicts well: 7 of 8 later needed a catch-up. But #442 and #472 were kept apart on purpose by the stack guardrail, and an overnight run would stall. |
| Skip a queue item that already shipped | Four of six items on 12/23 were already in #434. The same rule would have skipped #420, whose second run shipped as #485. The better fix is to close the stack's issues when its top merges. |
| Run the whole sim in every run | It would have caught #411, #413 and #502. The run rules leave it to QA, for time. Worth another look after #541, which reports 170 seconds. |

## 6. What I could not check

- **What Claude did inside the two timed-out runs.** The action hides its output and no execution file was left.
- **E8** was not run, and **E7** was not tried in a live run.
- **E2 on a GitHub runner.** I ran it on my cloud computer only.
- **Any failure that happened only on Peter's own computer.** I read GitHub's records and the repo.
- **Why bot-started runs are refused more.** The numbers are measured. The reason (the action turns its auto mode off for them) is what the run behind #277 read in the action's source.

## 7. Against the North Star and good practice

| Test | Answer |
|---|---|
| Changes a screen, a word or a price rule? | No. Nothing here reaches a phone, so a jobsite, a crew or a homeowner sees no difference. |
| Helps the builder? | E3 does most. It keeps the privacy, money and weak-signal checks running on changes to the rules and functions behind them. |
| Best software practice? | Test in the conditions CI uses, fail before the push, and decide by what a check reads. |
| Lean? | One new preload file, one hook, one scope script. The rest are lines in guards that exist. |
| Solo-runnable? | Fewer second pull requests for Peter to compare and approve. |
| Needs Peter's brief? | E2, E3, E4, E8 and E9 edit workflows. E9 also widens who holds a token. |

**Order:** E1, E5 and E6 in one small tooling pull request. Then E4. Then E3 after #541 merges. Then E2. E7, E8 and E9 when convenient.

## 8. Questions for the Grok and Claude Code harness

1. Can the brief writer stop adding "Do not bump app version" to app items? It made `guard` red on four pull requests.
2. Can briefs ask for `npm run guard` in place of `node scripts/guard.js` and `npm test`?
3. When a pull request conflicts on version lines only, can the catch-up be `npm run rebump` on that branch, with no new Claude run?

**Is this how Lauren Tan would fix it?** Yes. Each repeat miss becomes a check that fails on the real pull request that caused it, placed where the run can still fix it, and the ideas that would have stopped good work are listed as dropped.
