# SitePlumb rules for Claude

SitePlumb is a phone-first app for custom homebuilders: one live book per house for the builder, crew and homeowner. App in `app/`, marketing site at the repo root. `TOOLS.md` has the rest of the tooling; `HANDOFF.md` has the hard-won lessons.

**Read `docs/north-star.md` before any product decision, plan or recommendation:** the shared guardrails and the Pre-Recommendation Gate for every AI tool (Claude on GitHub, Claude Duet, Grok Bot).

**Read `docs/voice.md` whenever your task adds or edits customer-facing copy** (website, in-app text, emails, notifications, exported reports or PDFs): the voice, the glossary, the product facts, and what needs Counsel first.

**Read `PLATFORM.md` only when your task touches the harness, alerts, workflows or the Grok side:** how Grok Bot (PM), Claude runs and GitHub fit together, and every way a run stalls. A normal app feature or bug fix does not need it.

## Commands (repo root)
- `npm ci`: install the pinned test packages. A fresh worktree needs only this and the next line.
- `npm run sim`: the main logic check (jsdom, seven parts side by side, about 3 minutes).
- `npm run bump -- <version> "<subtitle>"`: the release edits (version, `app/sw.js` cache, the sim pin, changelog). Never by hand.
- `npm run rebump`: after `git merge origin/main` stops on the version lines, it takes main's and bumps again above main. It leaves any real conflict to you.
- `npm run releasecheck`: the pre-merge version check CI runs. Pass `-- --base main`.
- `npm run suppressions`: no new empty `catch` and no new lint or type suppression.
- `npm run harness`: the CI tooling tests.
- `npm run map -- <word>`: the lines to open in the app and sim code.
- `node scripts/workflowGuard.test.js`: run it after any change under `.github/workflows/`.

## Rules that need judgment
1. **Make the builder look good.** Crews and homeowners get clarity; the builder gets the credit and keeps control. Anything that could embarrass a builder (a "running behind" line, crew payment status) is off by default and the builder's choice. Credit for good work, never ratings or shaming.
2. **Privacy by role.** Crews never see money. Each person receives only what is shared with them, and the server rules enforce it, not just the screen.
3. **Money is integer cents.** Editing money never silently rewrites history; approvals and invoices only add lines.
4. **No estimating, takeoff, CRM, POs, time tracking or bill capture.** Every feature must serve the three places (the book, the house, the office) and pass the older-builder test, or it waits.
5. **Plain builder language** in the app and in every note to Peter: professional, never jargon or overly casual. Numbered, tap-by-tap steps. No apostrophes, semicolons or backslashes in changelog text.
6. **Bugs are fixed test-first.** Write the check, show it fails on the old code, then fix it. Fix the root cause, and turn any repeated mistake into an automatic check, not a note.
7. **Phones work with a bad signal.** Core jobsite tasks work offline and sync later without losing or overwriting edits.

## Who decides
- Peter approves every merge. Bots never push to `main`, never merge their own work, never force-push.
- Never publish Firestore or Storage rules. Peter does it himself, after the app PR, through the `Publish rules` workflow. A rules change is a separate PR.
- Never weaken, skip or remove a check (tests, gitleaks, coverage or mutation thresholds), and never loosen a workflow trigger.
- Never write a secret into any file, note or log.
- Money, sync, security rules, auth and offline changes need a brief from Peter. If your task touches them and has none, stop and say so.
- Blocked (a missing key or file, a tool failing silently, an unclear spec)? Write one dated line that starts with `BLOCKER:` in the problem log (`/workspace/claude-problems.md` on Peter's box, or the PR body on a cloud run) and stop. Do not guess. Only a `BLOCKER:` line buzzes Peter's phone; a follow-up or a note is written without it.

## Every PR
- One small PR against `main`. App PRs run `npm run bump` and pass `npm run sim`. No version number in the PR title: `rebump` can change it.
- The body answers "Is this how Lauren Tan would fix it?": root cause, the check that now catches it, proof it works, and a lever rather than a workaround.
- A Grok-side change (a new routine, ping, bot role or box job) ships as a small Claude PR that updates the Grok Bot section of `PLATFORM.md` in the same change.
- If you notice other work worth doing, list it at the end and leave it alone.
