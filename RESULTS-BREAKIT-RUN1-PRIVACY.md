# Break-it run 1 of 5: privacy by role (2.573.0)

Date: 2026-12-06. Branch `claude/2.573.0-breakit-privacy`, based on main 51d475f (2.572.0).
Scope: crews and homeowners must never see money, other houses or other people's data, and a builder sees only their own company.
Runs 2 to 5 (money edge cases; security rules and server code; offline and bad signal; the customer-facing Ink-style sweep) **have not started**.

**Is this how Lauren Tan would fix it?** Yes. The leak that could be fixed in the app (push notices staying with an account after it signs out) is fixed at the cause, where a phone's token is attached. The repeated kind of leak (private fields riding the house record every member reads) now has a check that fails on its own. A crawler taps every door a crew or homeowner can reach, so a new screen is covered the day it ships without anyone naming it.

## What I read first
`firestore.rules`, `storage.rules`, `app/plumb.html` (the role gates `canGate`, `isOrgOwner`, `qbEligible`, `devAllowed`, `moneyHidden`, `syncCollsFor`, `siteRoleFor`, `metaOf`/`SYNC_COLLS`, the house export, the crew and homeowner views, `openSheet`, the deep-link readers, `Notify`), `functions/index.js` and `functions/lib/*` (exports, QuickBooks, deleteAccount, telemetry, push, paperTrail, receipts, claimStamp), `app/p.html`, `rulescheck.js`, `fncheck.js`, and the existing sim sections `notify audience`, `client isolation`, `f2-money-off-crew` and `house-export`.

## Cases tried (taken from the code)
1. **Every door, by tapping.** `app/breakit.js` (new): for all 25 crews and all 10 homeowners on the Example build, it starts on each of their screens and taps every visible door, two taps deep (2,001 doors). After each tap it checks:
   - a crew screen shows no `$` figure and no `INV-` number;
   - a homeowner screen shows no builder-only line (Builder copy, Team only, Payment stages, Job cost, Budget, margin);
   - nobody sees the street of a house they are not on.
2. **The house record (`sites/{id}`), which every member reads.** Every example house was loaded with every money and private field a builder can set, run through the real sync split (`diffSiteOps` → meta), and scanned at every depth for money keys, dollar text, the gate code and the homeowner's phone.
3. **Rules reads by role.** Checked what a crew or homeowner can read directly through Firestore, separately from what the app shows them: house doc, `hist`, `selm`, `pmts`, `inv`, `docs`, `bk`/`bkho`, `items`/`logs` `see` tags, `invites`, `orgs`, and Storage `photos`, `costs` and `docs-*`.
4. **Notifications.** Server push audiences (money, flag, packet reply, change-order check) and the phone's push token across sign-out and account switch.
5. **Exports.** House record (builder copy and homeowner copy), money CSV, cost CSV, Workbench `devExport`, and QuickBooks export (needs builder + `moneyCo` on that house).
6. **QuickBooks.** `qbConnect`, `qbCallback`, `qbStatus`, `qbDisconnect`, `qbExportCosts`, and the OAuth `state` binding.
7. **Field Notes and Photos.** The crew's "Post an update" sheet (no house picker, no crew picker, no share row), and Storage photo names and access.
8. **Documents.** Audience folders plus the record cross-check, and the old `docs` folder.
9. **People and invites.** `openPeople` gate, invite create/claim rules, `onInviteClaim` re-check, and invite code strength (50 bits).
10. **Workbench and test doors.** `openDev` (owner/QA email hash or granted), `?emu=` (localhost only), `?tourHud=1` (tour trace only).
11. **Deep links.** `?demo=1`, `?packet=`, `?invite=&r=`, `?mode=&oobCode=`, `?emu=`, `?tourHud=`, `?install`. A notification tap only focuses or opens `./`.
12. **Invented doors.** Builder screens called directly from a crew or homeowner session: `openBudget`, `openInvoices`, `openPeople`, `openCompany`, `openDraws`, `houseExportMenu`/`houseExportPrint`, `openDev`, `openSwitcher`, and the cost, ledger, payment and mail openers.
13. **Mixed accounts.** One account that is a builder on one house and a crew or homeowner on another (`liveRoleFromSites`, `applyLiveRole`).

## Leaks found

| # | What | Who | Evidence | Class |
|---|------|-----|----------|-------|
| L1 | A phone's push token stayed on `users/{uid}.fcm` after sign-out, and was added to the next account that signed in on the same phone. That phone kept getting the first account's notices: house streets, crew questions, and invoice and payment amounts for homeowners and money builders. | Anyone using a shared phone after another account | `liveSignOut` never removed it; `Notify.captureToken` only adds. Sim: `push token: …` (fails on 2.572.0). | **SAFE FIX, done** |
| L2 | The house record carries `meta.contractC` (the contract total, since 2.529.0). Every member reads the house record, so a crew's phone receives the contract total. The app never shows it to them. | Crew (data on the phone, not on screen) | Sim: `house doc: …` (known item `contractC`); rulescheck GAP `BREAK-IT 1: a crew reads the house doc…` | **RISKY**, for Peter |
| L3 | The house record carries `meta.memberInfo[uid].email` for every member. A crew can read the homeowner's email and teammates' emails; a homeowner can read every crew's email. This is the same kind of leak 2.526.0 fixed for the homeowner's phone. | Crew and homeowner (data, not screen) | `functions/lib/claimStamp.js:118`; rulescheck GAP `BREAK-IT 1: …memberInfo` | **RISKY**, for Peter |
| L4 | With the paper-trail switch on, deleting a never-sent draft invoice writes a `draft_deleted` history line with the draft's title. The rules let the homeowner read every `hist` line. | Homeowner (title only, no amount) | `functions/lib/paperTrail.js` `draftDeletedLine`; rulescheck GAP `BREAK-IT 1: a homeowner reads a draft_deleted…` | **RISKY**, for Peter |
| L5 | QuickBooks connect: the OAuth `state` is tied only to the uid that asked for the link, not to the browser that finishes it. If a builder approves a link someone else generated, the builder's QuickBooks tokens are stored under that other account, which can then read the company name and push costs into the builder's books. | A builder who taps someone else's connect link | `functions/index.js` `qbConnect`/`qbCallback` | **RISKY**, for Peter |
| L6 | Deleting a house closes crew links (packets) only when the person deleting made them; a teammate's links stay open until they expire. `deleteAccount` never closes packets. | Anyone holding an old crew link | `app/plumb.html` house delete loop; rules `packetPublisher` | **RISKY**, for Peter |
| L7 | The "A change order needs a check" push goes to every builder on the house, not only builders with Money. It has no amount. | Builder without Money | `functions/index.js` `paperTrailReceipt` `notify` → `push.builderUids` | **RISKY (low)**, for Peter |

L2 and L3 are the same kind of leak as several earlier fixes (invoices F-2, documents and invite codes #5, gate code and homeowner phone 2.526.0): private data on the record every member reads. Because it keeps coming back, it now has a check (see Decisions).

## Safe fixes made (2.573.0, one PR)
1. **Signing out stops that account's notices on this phone (L1).** `Notify.forgetToken(uid)` removes this phone's token from `users/{uid}.fcm` (a single field delete through `FieldPath('fcm', token)`).
   - It runs in `liveSignOut` before Firebase signs out, and in `liveAuthSubmit` before a new account signs in over one still signed in.
   - The token itself is kept, so no new push subscription is needed; the next account's connect adds it to theirs.
   - It never waits more than 1.5 s, and does not wait at all with no signal (the write waits on the phone and goes the next time that account is online).
   - `captureToken` now keeps the token on the phone (`plumb.fcm.tok`) so sign-out can find it.
2. **Builder money sheets refuse crew and homeowner sessions** (`crewOrHomeSession()`), on 10 openers: `openBudget`, `openJobCost`, `openLedger`, `openLedgerDetail`, `openBilling`, `openPayments`, `openMailReview`, `openBudgetCopy`, `openCostLine`, `openCostActual`.
   - No crew or homeowner door leads to them; `breakit.js` proves that.
   - Before, a direct call as crew painted the builder's Money sheet. Shot: `before-crew-p1-forced-budget.png` vs `after-crew-p1-forced-budget.png`.
   - This is defense in depth, not a reachable leak.
3. **Deterministic checks:**
   - `app/breakit.js`, a new CI step in the SitePlumb QA ritual. It fails on any planted crew money figure, homeowner builder-only line, or other house; I checked this with a scratch mutation that planted all three, and all three were caught.
   - Sim section `break-it run 1: privacy by role (2.573.0)`, 16 checks: push token, house-record scan with the `KNOWN_FOR_PETER` list, and the opener guard. The push-token and guard checks fail on the old code.
   - `rulescheck.js` gets three GAP lines (L2/L3 and L4) that assert today's rule behavior, so a fix flips them on purpose.

Version 2.573.0 everywhere it is checked:
- `PLUMB_VERSION`: `2.573.0 - Signing out stops the notices for that account on this phone`
- `APP_VERSION` 1798900000000
- `SW_CACHE_EXPECTED` and `sw.js` `CACHE` = `plumb-v2.573.0`
- the 4 sim version and cache asserts
- `index.html` is a copy of `plumb.html` (`cmp` clean)

No CSS changed. The 2.568–2.572 guards (`openChoice`, the qa.js clipped-text check, the Field Notes i, no `backdrop-filter`, `#topInset`, `--top-edge`) are asserted in the sim's 2.572.0 section, and it passes.

PR, CI and test results: see the PR for this branch (the PR body has the CI status on its final head). Local results are below.

### Local suite (final code)
- `node subfilter.js`: PASS
- `TZ=UTC node sim.js`: PASS, 3025 checks (3009 before + 16 new)
- `TZ=America/Detroit node sim.js`: PASS, 3025 checks
- `node breakit.js`: PASS, 25 crews and 10 homeowners, 2,001 doors, 47 s
- `rulescheck.js`: not run locally (no Java for the emulator on this box). It runs in the Rules workflow, because the file changed.

## Risky items for Peter (not coded)
- **L2, contract total on the house record.** Recommended: move it to a record only money builders read. The simplest is one record in the existing `draws` collection, which needs a small `drawShapeOk` exception, or a new `money/house` record under the same `moneyOk()` read. Then remove `contractC` from `KNOWN_FOR_PETER` in the sim and flip the rulescheck GAP. Until then, crews' phones receive the number (it is never shown).
- **L3, member emails on the house record.** Recommended: stop stamping `email` in `memberInfo` (`claimStamp.js`) and keep emails in `invs` or a builder-only `team` record (the same idea as 2.526.0 `siteTeam`). Then add a one-time cleanup script like `restamp-crew-names`. Check first what reads `memberInfo[uid].email` today (crew name healing uses `name` and `subId`).
- **L4, draft titles in history.** Recommended: in `paperTrail.handle`, skip the `draft_deleted` line, or write it with `aud: 'builder'` and have the rules refuse `hist` lines with `aud == 'builder'` for the homeowner. The app's history list query would then filter on `aud`. This is a Functions change plus a rules change.
- **L5, QuickBooks link binding.** Recommended: in `qbCallback`, do not store the tokens. Post the `code` back to the opener (app origin only), and have the app call a new `qbFinish(code, state, realmId)` with the user's ID token. Bind only when `state.uid` equals the caller.
- **L6, crew links after a house delete or account delete.** Recommended: let the server close them. An `onDocumentUpdated` on the house tombstone (or `deleteAccount`) sets `revoked/siteDeleted` on every packet whose `siteId` matches. The Admin SDK skips the creator-only rule, so the rules can stay strict.
- **L7, change-order check push.** Recommended: use `push.moneyBuilderUids` instead of `builderUids`.
- **To verify (unknown, not a confirmed leak): Storage folder listing.** Storage `allow read` covers both get and list. If listing `live/sites/{id}/photos/` is allowed for crews and homeowners, they could fetch team-only Field Notes photos without knowing the names. Names are `ph` + ms time + 4 random characters, so they cannot practically be guessed. Recommended: add a Storage rulescheck case "crew lists photos/". If it succeeds, split `read` into `get` (members) and `list` (builders).
- **Not a leak, but worth knowing (mixed accounts).** A builder who is also stamped as crew on another builder's house is switched to the crew view by `applyLiveRole` (crew wins), and their own houses go out of view. That is under-showing, not a leak; it is run 2/3 material.

## Not leaks (checked)
- **Crew and homeowner screens:** no money figure, no builder-only line, no other house across 2,001 doors (`breakit.js`) and the WebKit walk. The crew's "Post an update" sheet hides the house, crew and share controls.
- **Builder header behind crew and homeowner screens:** `backBtn` is `display:none`, the header is `visibility:hidden` and covered (WebKit hit test), so its "Houses" door cannot be tapped. jsdom first reported it as reachable; that was a false positive, and `breakit.js` now skips the header under those screens.
- **House switcher called directly as a homeowner** (Example build) lists every example house. No door leads there, and on a live phone a homeowner only holds their own houses (the membership query).
- **Draft invoice voided → history line with amount:** the rules refuse voiding a draft without a number claim (`invUpdateOk`), so the line is never written.
- **Push audiences:** money pushes go to the homeowner or money builders only, never crew, and skip drafts. The flag push goes to homeowners plus money builders. The packet reply goes to that house's builders.
- **Exports:**
  - House record: homeowner only on their own house, or a builder with `moneyCo`. The homeowner copy drops drafts, voids, team notes and payment stages.
  - Money CSV: builder only.
  - `qbExportCosts`: builder + `moneyCo` on that house.
- **Other server functions:**
  - `deleteAccount` lists only houses where the caller is the sole builder.
  - Telemetry reads are owner-only.
  - `onInviteClaim` re-checks the inviter, and gates ride only from the owner.
- **Workbench:** `openDev` refuses anyone who is not the owner, QA or a granted email (walk: `devAllowed false`, nothing opened). The test doors `?emu=` (localhost only) and `?tourHud` (tour trace) expose nothing.
- **Guest packet `p.html`:** escapes every value, and a revoked or deleted-house packet shows "no longer on the book". Packets carry no money fields.
- **Documents:** audience folders plus the record cross-check; the old folder defaults to team.

## Decisions taken
- Fixed only what is app-side and safe. Rules, Functions, data-shape, payments and QuickBooks items are listed above and not coded. No rules published, no Functions deployed, no `firebase deploy`.
- Repeated kind of leak → a check, not a note:
  - the sim scans the house record for money and private keys at any depth, with an explicit `KNOWN_FOR_PETER` list (`contractC`). The test also fails when a listed key leaves the house record, so the list cannot go stale;
  - `breakit.js` crawls every door instead of listing screens.
- `breakit.js` is its own CI step, not part of the sim, so the sim stays at its current run time (about 45 s extra in CI).
- No test houses were walked: this box has no `/workspace/.secrets`, so there were no QA sign-ins. The walk is the Example build only. No production data was read or written.
- No pixel baselines were blessed.

## iPhone / manual check (2.573.0)
1. On an iPhone with SitePlumb installed and notices on, sign in as the QA builder. In Settings, notices should show on. Have the QA homeowner send an OK on a test house; the builder phone gets the notice.
2. Settings → **Sign out** (label checked in code: `renderSettings` button `Sign out`).
3. From another phone, act on that test house again (for example, the QA homeowner approves a selection). The signed-out phone **gets no notice**.
4. On the same phone, sign in as the QA crew. Repeat step 3 on the builder's test house. The phone still gets **no builder or money notice**; only the crew's own notices arrive.
5. Sign back in as the builder. Notices come back for the builder (the token is added again on connect).

## Files
- Code: `app/plumb.html` (= `app/index.html`), `app/sw.js`, `app/sim.js`, `app/breakit.js` (new), `.github/workflows/qa.yml`, `rulescheck.js`.
- Walk: `/workspace/home-redesign/consistency/breakit-run1/walk/` (before and after shots, `*-notes.json`, `walk.cjs`), copied to `/workspace/home-redesign/consistency/2.573.0/walk/`.

Runs 2–5 have not started.
