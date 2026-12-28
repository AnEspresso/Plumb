# SitePlumb handoff

**Read `CLAUDE.md` first.** It has the commands and the rules. This file keeps only what `CLAUDE.md` does not: how two things ship, and lessons no automatic check enforces yet. Version history lives in `git log`; the old build log, "Current state", "Open queue" and "Deploy ritual" were cut because they were out of date (the process is now pull requests, `npm run bump` and `/workspace/plumb-merge.sh`). When a lesson below gets a check, delete it here.

**Finding code:** run `npm run map -- <feature word or function name>` before you search `app/plumb.js` or `app/sim.js`, then read only the line ranges it prints. It reads the files as they are now. It finds names best, so look up a function name next.

## How things ship (still true)

- **Rules.** `firestore.rules` and `storage.rules` go live only through the `Publish rules (Firestore + Storage)` workflow (`.github/workflows/deploy-rules.yml`): run by hand from `main`, the Rules suite runs first, then it waits for Peter's approval in the `rules-publish` environment, publishes both files together, and checks that live matches the repo. Nobody pastes rules into the Firebase console. `FIREBASE-rules-packets.txt` is history. The deploy key (`FIREBASE_RULES_DEPLOYER`, a service account) needs these roles: Firebase Rules Admin, Service Usage Consumer, Cloud Storage for Firebase Viewer, and Firebase Viewer (without the last, the first publish failed with "Firebase Storage has not been set up").
- **The website.** The `Publish site` workflow (`.github/workflows/pages.yml`) builds the site from an allowlist in `scripts/build-site.sh` and deploys it to GitHub Pages (repo Settings, Pages, Source must be GitHub Actions). Only the marketing pages, `site.css`, images, icons, `CNAME`, the root retirement `sw.js` and the app files a phone needs are public. Notes, scripts and tests are not served.
- **Secrets** live only in GitHub Secrets and the untracked secrets folder, never in a file in this repo, notes and walk scripts included. The App Check debug token is a secret too. gitleaks (`.gitleaks.toml`) enforces it on every push and pull request.
- **Live keys stay on main (F1, 12/17).** Every job that reads a live key (the Firebase service account, the read-only key, Stripe, QuickBooks, Resend, the QA sign-ins) runs only on `main` (`if: github.ref == 'refs/heads/main'`) and names the `live-keys` environment. The `if:` alone is not enough: a branch can edit its own copy of a workflow, and the Claude push token may write workflows. GitHub hands an environment secret only to a branch the environment allows, so the keys belong in `live-keys` (deployment branches: `main` only, no reviewers, or the automatic Functions deploy would wait), not in repo secrets. `scripts/workflowGuard.test.js` rule 4 fails if a job reads a live key without it. A new live key goes in `live-keys`; only the Claude and phone tooling secrets stay repo secrets.

## Hard-won lessons (no automatic check yet)

- **Bookings must stay in `SYNC_COLLS`.** They ride as records (`sub:'bk'`), not in the site meta blob. Meta is whole-object last-writer-wins and silently ate bookings across devices.
- **`openConfirm` takes `onConfirm`; `openPrompt` takes `onOk`.** Mixing them makes buttons silently do nothing.
- **Fraunces has an intrinsically hooked J and descending f** at every axis setting. All serif body text is Source Serif 4; Fraunces survives only on wordmark selectors.
- **A house-doc field is never deleted to turn something off.** `metaDelta` sends only the keys present, so a deleted key stays on the server. Write `{show:false}` instead (see `p.hoSched`).
- **Gate codes and the homeowner phone never ride the house doc (2.526.0).** Every member reads `sites/{id}`, homeowners included. Getting in rides `docs/site-access` (aud `subs`: builders and crews) and the homeowner card rides `docs/site-team` (aud `team`: builders only), because `docs` is the one collection the rules filter by audience. The docs listener hands them to `p.siteAccess` / `p.siteTeam` (`Sync._siteRecSnap`), `metaOf` strips them, and a cleared field is deleted by name on push (the docs write merges). A texted packet carries the gate code only when the builder turns on "Include the code in texted crew links".
- **Demo entry must run as the very last step of boot**, or plumbSuspend recovery stomps it back to real mode.
- **UI-layer bugs are invisible to jsdom.** Real-device screenshots and `app/qa.js` hit-tests are the only way to catch z-index, layout and tap-target issues.
- **`data:` URIs for .ics silently fail on iOS.** Use a Blob URL.
- **The `verify-live` CI job must not byte-compare against the tested commit.** Re-runs and later pushes make that fail forever. It compares versions instead.
- **Per-account workspace isolation:** `storeKey()` gives `plumb.state.real.<uid>.v1`.
- **Never map a permission-denied packet read to "this link has expired."** iMessage's in-app browser often fails App Check on the first try. Retry quietly for the whole wait; say "needs a connection" if it still cannot open. The rules refuse a dead link the same way, so p.html calls a link "no longer available" only when App Check has handed out a token and the read is still refused (C6, 2.606.0).
- **Do not skip waiting packet sweeps for 30 minutes.** After a send, the first stamp is "no reply," and a 30-minute skip hides the sub's reply. Waiting packets refresh after 12 seconds.
- **Confirm-these-dates must write the open booking fields.** A toast that does not refresh `#bkStart` and `#bkEnd` lets Save write the old dates back over the accept.

## Working notes

- Bug reports arrive through Workbench "Copy Bug Report" (version, mode, role, sync state, user agent, errors, last 30 events).
- Peter is a homeowner building his own house, not a trade professional; bring independent construction-domain judgment.
