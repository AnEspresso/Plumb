# F1: workflows that hold a live key run only from main

Break-it run 3, F1 (`RESULTS-BREAKIT-RUN3-SECURITY.md`, finding table and P-F1). Hard tier.

## The hole
"Run workflow" lets you pick any branch, and GitHub then runs that branch's copy of the workflow and its code. `deploy-functions.yml` had no branch gate, so an unreviewed branch could be deployed to plumb-467a0 as the live Cloud Functions. Ten more workflows that hold the live Firebase service account, the read-only key or the QA sign-ins could run branch code the same way: `check-live-rules`, `fetch-storage-rules`, `firestore-read` (the read job), `fix-member-row`, `heal-member`, `live-walk`, `restamp-crew-names`, `retire-deleted-packets`, `retire-dup-street` and `strip-member-emails`. The Pages deploy job (`pages.yml`) also had no gate of its own.

## The fix
- Every job that holds a secret or deploys now has `if: github.ref == 'refs/heads/main'`. Started from any other branch, the job is skipped. Runs from main, and the automatic deploys on merge, are unchanged.
- The service account is written with `env:` and `printf '%s'` instead of `echo '${{ secrets.… }}'`, which pasted the key into the shell script itself (9 workflows).
- Workflows that hold a secret and had no `permissions:` block now have `permissions: contents: read`. None of them push, comment or release, so they need nothing more.
- No app, rules or `functions/**` change. No version bump.

## The check
`scripts/workflowGuard.test.js` (pure Node, no packages; `npm run workflowguard`) runs in the new `workflow-guard.yml` on every push and pull request. It uses no secrets. It fails when any workflow:
1. has a job holding a secret or deploying that can start off main without an `if:` that requires `github.ref == 'refs/heads/main'` (joined with `&&` only);
2. writes a secret with `echo`/`printf` of `${{ secrets.* }}`;
3. holds a secret with no top-level `permissions:` block.

A workflow that can only start on main (push to `main`, `schedule`) needs no gate. Its self-test proves it catches the old F1 shape, an `||` gate, an event-only gate, a secret on `pull_request`, a push to every branch and an ungated Pages deploy before it reads the real files. It also fails if `workflow-guard.yml` stops running it on push and pull request.

Proof, test first: branch `f1-test-first-proof` has only the check, and it fails there on 14 workflows. This branch passes.

## What this does not stop
Someone with write access can still edit the gate out on their own branch and run that copy. Closing that needs a setting only Peter can change: put `FIREBASE_SERVICE_ACCOUNT_PLUMB` in a GitHub Environment whose deployment branches are limited to `main` (as `rules-publish` already is for `FIREBASE_RULES_DEPLOYER`), and reference it from these jobs. GitHub then refuses the key to any other branch, whatever the file says.

## On merge
`deploy-functions.yml` deploys on any change to itself, so merging this redeploys the Cloud Functions from main. Main's `functions/` is the code deployed on Dec 11 (425a447, the last `functions/` change), so nothing new goes live. `pages.yml` republishes the site, as every merge does.

## Follow-up, 12/17: the environment half
The gap above is now closed in the files, and needs one settings step from Peter to take effect.
- Every job that reads a live key names `environment: live-keys` (15 workflows: `billing-settings`, `check-live-rules`, `deploy-functions`, `fetch-storage-rules`, `firestore-read`, `fix-member-row`, `heal-member`, `invite-backfill`, `live-walk`, `login-report`, `restamp-crew-names`, `retire-deleted-packets`, `retire-dup-street`, `retire-old-doc-tokens`, `strip-member-emails`). `deploy-rules` keeps `rules-publish`.
- `scripts/workflowGuard.test.js` rule 4 fails when a job reads any secret other than the Claude and phone tooling ones (`CLAUDE_CODE_OAUTH_TOKEN`, `CLAUDE_PUSH_TOKEN`, `NTFY_TOPIC`, `SITEPLUMB_WORK_READY_SECRET`) without naming `live-keys` or `rules-publish`, on every trigger, push to main included. It also now sees a secret read as `secrets['X']` or `toJSON(secrets)`, which rules 1 and 4 missed before.
- Test first: with only the new rule, the guard failed on those 15 workflows (19 failures with the fixture). With the environment lines it passes.
- Until the keys move, the environment line changes nothing: GitHub creates `live-keys` on the first run, with no rules, and the jobs still read the repo secrets.
