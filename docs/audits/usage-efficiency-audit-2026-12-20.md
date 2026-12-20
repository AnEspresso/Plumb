# Usage audit: Grok Bot and Claude Code, 12/20/2026

Asked by Peter on 12/20/2026: a large cut in Grok Bot and Claude Code usage, with the same or better results, before the Grok weekly reset (Monday 12/21, 5:27 AM EST). Judged by the Lauren Tan test (fix the root cause, build the lever, turn the lesson into a check), the SpaceX rule "the best part is no part" (delete a step before you speed it up), and Anthropic's guidance for Claude Code (a short, specific CLAUDE.md, deterministic tools over model judgment, clear briefs, and checks instead of reminders).

## 1. The answer in five lines

1. **Most of the waste is quadratic, not per item.** Eight app pull requests started from the same `main` all rewrite the same five version lines. Each merge makes every other one clash, and the routine starts a rebuild run (and later a wake) for each clash. With N open app pull requests that is up to N x (N-1) / 2 rebuild runs and as many extra wakes: 28 for eight. Six were spent overnight.
2. **The lever is to make version clashes free.** This pull request ships `npm run rebump` (one deterministic command clears a version-only clash and stops on any real conflict), makes `npm run bump` move the sim pin too (a whole fix run, #337 to #338, went to that pin), and makes the long-run digest recommend one merge per stack.
3. **Grok usage drops when a wake reads once and starts nothing it does not need to.** The `PLATFORM.md` Grok Bot section now says: one GitHub read per wake, a version clash waits for Peter's merge OK and then gets one short Sonnet run, two or more app items go to the queue, and audits stay on GitHub.
4. **#352 (pending) already covers the rest of the wake side:** no `pr_open` wake while checks still run, a pre-push check, and a scoped `npm run test:rules`. This pull request does not repeat or touch those edits.
5. **One decision for Peter (section 6):** let runs read `PLATFORM.md` only when the task is about the harness. About 10,000 tokens per run.

## 2. What happened (the evidence)

- **Grok:** Projects Manager was 79 percent of the weekly Grok usage: 49 percent chat and multi-step reads, 21 percent `SitePlumb work ready` wakes. On 12/20 one hourly check sent 17 wakes in two minutes (fixed by #349).
- **Claude, conflicts:** #336 to #348 were mostly app items started one by one from `main`. Each ran `npm run bump`, so all of them edit `PLUMB_VERSION` and its changelog line, `APP_VERSION`, `SW_CACHE_EXPECTED`, `app/sw.js` `CACHE` and the sim pin. Rebuild runs followed every merge: #339 became #353, #338 became #351. Six full rebuild runs overnight. Today five open app pull requests (#343, #345, #346, #348, #353) plus #352 still share those lines.
- **Claude, avoidable retries (five):** #334 to #335 (guard), #336 to #337 to #338 (a stale sim pin moved by hand), #340 to #341 (rules check), #344 to #346 (a 47 by 48 pixel button), #350 to #352 (a timing flake in `app/p.html`).
- **Stacked pull requests clash too.** `docs/plans/long-runs.md` said a stack "usually merges cleanly" after a squash. It does not: the later pull request moved the version lines past the squashed one, so both sides changed the same lines to different values. `scripts/harness-tests/rebump.test.js` builds that case and shows the clash.
- **Context per run:** every run reads `CLAUDE.md` (4 KB, loaded anyway), `HANDOFF.md` (5.6 KB), `PLATFORM.md` (42 KB, "read first") and, for any plan, `docs/north-star.md` (7.7 KB). That is about 60 KB, roughly 15,000 tokens, before any work, and a rebuild or fix run pays it again.

## 3. Root causes

| # | Root cause | Symptom | Where |
|---|---|---|---|
| R1 | Every app pull request rewrites the same five lines, and a clash on them needs a model to resolve | Quadratic rebuild runs after merges | `scripts/bump.js`, the run prompt's conflict rule |
| R2 | Several app items were started by hand from `main` instead of stacking through the queue | Every merge breaks the rest | Grok routine sweep step 3, PM habit |
| R3 | The routine rebuilds every conflicting pull request at every wake | One run (and one later wake) per open pull request per merge | Grok routine sweep step 1 |
| R4 | A wake makes many GitHub reads (per pull request, per check, logs) | 49 percent chat and multi-step reads | Grok routine, PM chat |
| R5 | A step that a script could do was left to the model (the sim pin, the version pick in a clash) | Fix runs (#338) and Opus time on bookkeeping | `scripts/bump.js`, `app/sim.js` pin |
| R6 | Local checks were not run before a push | Five retry runs | #352 adds `npm run prepush` |
| R7 | Docs that most runs do not need are read first by every run | About 15,000 tokens a run | `CLAUDE.md` pointer to `PLATFORM.md` |

## 4. Ranked levers

Impact is per week at the overnight pace of 12/19 to 12/20. Risk is the chance of a worse result, not effort.

| Rank | Lever | Impact | Risk | Files | Status | What stays untouched |
|---|---|---|---|---|---|---|
| 1 | `npm run rebump`: a version-only clash is one command, a real conflict stops it | Turns each conflict rebuild run (often Opus, 20 to 40 minutes) into a short Sonnet run, and the queue's stacks into zero extra work | Low: it only takes main's side of blocks that differ on release lines alone, refuses everything else, and the release check, sim and guard still judge the result | `scripts/rebump.js`, `scripts/harness-tests/rebump.test.js`, `package.json`, `CLAUDE.md` | **This PR** | Release check, sim pins, every CI check |
| 2 | Routine sweep: a version clash waits for Peter's merge OK, then ONE rebump run | Removes the quadratic: N x (N-1) / 2 runs become one per merge, and their wakes go with them | Low: a clash is not broken work, and nothing merges without Peter | `PLATFORM.md` (Grok Bot section) | **This PR** (doc); PM and dr eggbot apply it | Failed checks still get their fix run |
| 3 | Two or more app items go to `claude-queue.yml`, which stacks them | No clashes inside a batch, one digest instead of N wakes | Low: the queue is built and tested; rollback is one line | `PLATFORM.md` (Long runs, Grok Bot) | **This PR** (doc); #352 records Peter's 12/20 decision too | The queue's window, budget and one-retry rules |
| 4 | Digest: merge the top of a stack once | One merge, one version, no catch-ups | Low: one-at-a-time still works and is named | `scripts/longRunDigest.js`, its test | **This PR** | The merge order line stays |
| 5 | `npm run bump` moves the sim pin | Removes the class of fix run seen in #337 to #338 | Very low: the sim still checks the pin against the app | `scripts/bump.js`, `scripts/lib/release.js` | **This PR** | The sim's pin check |
| 6 | One GitHub read per wake, no logs in chat, audits as runs | Most of the 49 percent chat and read share | Low | `PLATFORM.md` (Grok Bot section) | **This PR** (doc) | The routine's four sweep steps and its told file |
| 7 | No `pr_open` wake while checks run; pre-push check; scoped `npm run test:rules` | About one wake per run, and most avoidable retries | Low | `scripts/claudeNotify.js`, `claude-run.yml`, `scripts/prePush.js` | **#352** (pending; not repeated here) | Firebase command stays denied |
| 8 | A cap on `CLAUDE.md` and `HANDOFF.md` size | Keeps the per-run read from growing back | Very low | `scripts/harness-tests/contextBudget.test.js` | **This PR** | Their content |
| 9 | Runs read `PLATFORM.md` only for harness work | About 10,000 tokens a run | Low, but it changes a rule a check enforces | `CLAUDE.md`, `scripts/harness-tests/platformDoc.test.js` | **Peter decides** (section 6) | `PLATFORM.md` itself |
| 10 | A compact `summary` in the wake body (every open `claude/` pull request with state, checks and clash, in one line each) | Most wakes need zero GitHub reads | Low | `scripts/claudeNotify.js`, `docs/plans/run-notifications.md` | **Next PR, after #352** (same files) | The body's existing fields |
| 11 | A GitHub job that runs `npm run rebump` on a clashing app pull request itself | Catch-ups cost no Claude run at all | Medium: it adds a job that pushes to `claude/` branches with the push token | a new workflow, `scripts/workflowGuard.test.js` | **Later, Peter decides** | No push to `main`, ever |
| 12 | Cancel a superseded QA run on the same `claude/` branch | Fewer duplicate sim runs | Medium: the notifier would read a cancelled check as a stop | `.github/workflows/qa.yml`, `scripts/claudeNotify.js` | **Later**, only with the notifier change | Every check on the newest commit |

Not recommended: dropping the `push` trigger of `secret-scan.yml` or `workflow-guard.yml` on branches (each pull request push runs them twice). That loosens a trigger, which the rules forbid, and they are cheap.

## 5. What this pull request ships, and the proof

1. **`npm run rebump`** (`scripts/rebump.js`). After `git merge origin/main` stops, it takes main's side of every conflict block that differs only on release lines (and, in `app/sim.js`, the old one-release pin lines of branches cut before 2.622.0), then bumps again above main with the branch's own subtitle and notes, and stages the three files. Any other conflict stops it with exit 1, nothing bumped, and a list. It never commits, pushes or aborts.
   - Proof on the real open pull requests (each branch merged with today's `main` in a scratch copy, nothing pushed): #343, #345, #346, #348 and #352 each conflict in `app/plumb.html`, `app/sw.js` and `app/sim.js`. One `npm run rebump` cleared all five blocks in each, kept each branch's own number where it was still above main (2.624.0, 2.626.0, 2.625.0, 2.627.0; #352's 2.621.1 became 2.623.0), and `npm run releasecheck -- --base origin/main` passed for all five. #353 merges cleanly and rebump says there is nothing to do. For #348, `node scripts/simShard.js 1/4` (the shard with both version checks) passed 2,976 checks on the result. Without the script that is five rebuild runs.
   - `scripts/harness-tests/rebump.test.js`: two branches off one `main`, a stack after a squash, a real conflict left alone and finished by a second rebump, another file's conflict, a branch that has not merged `main`, a branch that never bumped, and the pure parts. It fails on the old code (no script, and a bump that leaves the sim pin).
2. **`npm run bump` moves `SIM_VERSION`** in `app/sim.js` when the line is there.
3. **Digest:** "One merge takes the whole stack (recommended)" names the top item and the ones to close (`scripts/harness-tests/longRunDigest.test.js`).
4. **`CLAUDE.md`:** the two commands, nothing else added. **`scripts/harness-tests/contextBudget.test.js`** caps `CLAUDE.md` at 4,600 bytes and `HANDOFF.md` at 6,500.
5. **`PLATFORM.md`:** the Long runs section (one merge per stack, rebump, batches through the queue) and a "Lean wakes" block in the Grok Bot section. **`docs/plans/long-runs.md`:** the wrong "usually merges cleanly" line corrected.

Nothing under `app/`, `functions/`, the rules files or `.github/workflows/` changes, so this merges beside the open app pull requests and #352. Its `PLATFORM.md` and `package.json` edits sit away from #352's lines.

## 6. One decision for Peter

**Should every run still read `PLATFORM.md` first?**
- (a) Keep as is: every run reads 42 KB of platform notes, about 10,000 tokens, before work.
- (b) **(recommended)** `CLAUDE.md` says to read `PLATFORM.md` only when the task touches the harness, alerts, workflows or the Grok side, and `scripts/harness-tests/platformDoc.test.js` checks that wording instead. Reason: app runs never use it, and a harness run still reads it because its brief names it.

This changes what a check enforces, so it waits for your yes and ships as its own small pull request.

## 7. Pre-Recommendation Gate

Lines 1 to 8 and 10 are about the app and do not apply: nothing a builder, crew or homeowner sees changes. Line 9: the levers delete steps (rebuild runs, extra reads) rather than add tools, and cost nothing to run. Line 11: built test-first at the root cause (the shared version lines and the sweep that rebuilt every clash), with checks that fail on the old code. No money, sync, rules, auth or offline change.

## 8. Is this how Lauren Tan would fix it?

Yes. The root cause is that the version lines every app pull request shares needed a model to resolve and the sweep rebuilt every clash; the lever is one deterministic command plus a sweep that waits for Peter's merge OK, and the lesson is now a check (`scripts/harness-tests/rebump.test.js`) instead of a note. No check, threshold or trigger was weakened.
