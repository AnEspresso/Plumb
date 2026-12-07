# Break-it run 3 of 5: security rules and server code

Date: 2026-12-07. Branch `claude/2.575.0-breakit-security`, based on main f6785dd (2.574.0).
Goal: an adversarial read of the real Firebase rules, the Cloud Functions, and the GitHub workflows that hold secrets.

- **Runs 4 and 5 have not started** (offline and bad signal; the customer-facing Ink-style sweep).
- **Run-1 items L2 to L7 and run-2 items R1 to R4 were not touched.** Where this run overlaps them, it says so and stops there.
- **No app code changed**, so there is no version bump (the app stays 2.574.0).
- This PR adds checks (`rulescheck.js`) and this report. It does not change `functions/**`, `firebase.json`, any rules file, or any workflow file.

**Is this how Lauren Tan would fix it?** Yes, as far as this PR goes. Every hole below is one kind of mistake: the rules trust a fact that a phone can write about someone else. Examples are who is on a house and as what, a note's author name, and which house proves who owns the company. The fix has to be in the rules and the server, so it is written as exact diffs for you. The diffs were run against the emulator: they close the holes and every existing app invariant still holds. Each hole is now a check that fails on purpose when it gets fixed, so it cannot be fixed or reopened without anyone noticing.

## Which rules go live
- `firebase.json` names `firestore.rules` and `storage.rules`.
- `deploy-rules.yml` (Publish rules, manual, Peter only) publishes exactly those two files.
- `firestore-next.rules` and `storage-next.rules` are the staging copies. Today they are byte-for-byte the same as the live files (`diff` is clean), so everything below holds for both. CI checks both (`npm run rules`, `npm run rules:next`).

## How the probes were run
- **Emulator-run.** This box has a JDK (`/workspace/jdk`), so the real Firestore and Storage emulators ran locally (project `demo-plumb-rules`; no login, no secrets, nothing live).
  - The baseline `npm run rules` passed: 957 invariants + 17 gaps.
  - Every case below was first probed with a scratch script, then written into `rulescheck.js`.
- **Server code.** `node functions/runtests.js` (11/11 files pass) and `npm run fncheck` (PASS: QuickBooks export against a mock Intuit plus the emulator) ran locally without changing `functions/`. The HTTP and callable auth checks were read from the code.
- **App consequence.** One case (S1) was checked in the real app code with jsdom, using a scratch script on the Example build harness. No Playwright was needed. No test houses were used and no production data was read or written.

## What I read
- `firestore.rules`, `storage.rules` and their `-next` copies.
- `functions/index.js` and all of `functions/lib/*`: claimStamp, deleteAccount, archiveSite, fileCleanup, telemetry, logError, paperTrail, exportCosts, qbo, push, receipts.
- `rulescheck.js`, `fncheck.js`, `scripts/rules.mjs`, `EMULATOR.md`.
- All 17 workflows in `.github/workflows/`.
- The app paths the rules serve: `SYNC_COLLS`, `ensureMembership`, `ensureTeam`, `applyLiveRole`, `liveRoleFromSites`, `Org.push`/`_ownerSite`, `redeemInvite`, `noteByName`, `addItem` ids, the packet writer, `CO.sentence`, the users-doc writes, and the push token.

## Cases tried, by role
| Who | Cases |
|---|---|
| Signed out | Read a packet by token (fields returned); read and update a packet; read an invite or invite preview; call every `onRequest` function without a token (`requireUser` refuses everything except `qbCallback`); `qbCallback` with a made-up or expired state |
| Signed-in stranger | Create a house naming other people; add people to their own house; get or list other houses, invites, orgs, users, telemetry, `qb`, `qbStates`, settings; create an org; create a packet for someone else's house; take over an old packet; anonymous-session variants; Storage reads, lists and uploads on another house |
| Crew | Read money collections, `hist`, `co`, `numbers`, `invs`, `consent`, `selok`, costs files; list `photos/`; create, edit and sign notes and logs (including with someone else's name); write bookings; write the house doc (`packetWork` only); create invites; delete files |
| Homeowner | Sign up with a chosen name, then use it to edit or unlock notes; approve invoices, change orders and selections with forged fields (amount, name, sentence); read drafts; write `packetSignoff`, `packetSpecAt` and `buildBrief`; list `photos/`; upload SVG |
| Builder without Money | Read or write `inv`, `pmts`, `costs`, `draws`, `selm`, `co`, `hist`, `invs`; costs files in Storage; send invites; change `memberInfo` or members; tombstone a house; claim the company record |
| Builder owner | Add or flip roles on their own house; move or extend packets; mark invoices approved; edit sent money; delete payments, billed stages or sent invoices |
| QA / workbench | `OWNER_UIDS` gate on telemetry reads; `devGrants` on orgs (who may open the workbench) |
| Server and CI | Every trigger's input trust (claims, packets, deleted records, hist, co); QuickBooks token storage, refresh and disconnect; push token sources; every workflow's triggers, secrets, branch gates and how inputs reach the shell |

## Holes found

All emulator lines are in `rulescheck.js`, block `Break-it run 3`, run by `npm run rules` and `npm run rules:next`. Each is a GAP that passes today and flips when fixed.

| # | Hole | Who can do it | Severity | Evidence |
|---|---|---|---|---|
| **S1** | **Anyone can put anyone on a house, as crew or homeowner.** The house rules let the creator, or the owner on any update, write `members` and `memberUids` freely. Nothing ties a crew or homeowner entry to an invite the person redeemed. The app trusts it. A builder named as crew on any house is switched to the crew view and sees only that house: jsdom on the real code gave `{"before":"builder","after":"subs","visible":["atk1"]}`. They cannot leave, because a crew cannot change members. A homeowner named on a stranger's house reads its invoices: the probe sent a $5,000 "Deposit due" that showed in their invoice list. Money pushes for that house reach them too. | Any signed-in account that knows the target's uid. Uids leak: every crew link returns the builder's uid to anyone holding it, even signed out (`packets/{token}.createdBy`); every invite code returns `createdBy`; every member of a shared house reads `memberUids`. So any crew, homeowner, or anyone forwarded a crew link can do it. | **High** | GAP `BREAK-IT 3 (S1)` ×5; `firestore.rules:196-211` (create, and update via `isOwner()`); `app/plumb.html` `applyLiveRole` (crew wins), `liveRoleFromSites` |
| **S3** | **A homeowner who signs up with the builder's name can unlock and rewrite the builder's notes.** Notes are matched to their writer by name: crew and homeowner edits need `data.by` == the stamped name. For a homeowner, the server stamps the name they typed (`claimStamp.js:113-115`: `claim.name` first; the claim doc's fields are not checked). Builder notes carry `by` = the builder's display name, and note ids are sequential (`p.nextId++`). The homeowner adds their `ho` tag to a builder's team-only note and reads it, and rewrites the builder's words on notes shared with them. | Any invited homeowner. The builder's name is on the join screen. | **High** (privacy and "proof of what happened") | GAP `BREAK-IT 3 (S3)` ×3 plus INV baseline; `firestore.rules:593-598` (`crewItemOk`), `:703`; `functions/lib/claimStamp.js:112-118` |
| **S2** | **A teammate can take an owner-less company record.** The claim branch accepts "owner of one of its houses". Any account can create a house naming any company, and a house's creator counts as its owner, so a teammate creates one, claims the company, and drops the real owner. Owner powers are the company setup, workbench grants (`devGrants`) and the team list. House access is not affected. | A builder teammate, only on records from before 2.528.0 that still have no `owner` | Medium-low | GAP `BREAK-IT 3 (S2)`; `firestore.rules:874-900` |
| **S7** | **A builder without Money lists and opens receipts and paper signatures** (`costs/` in Storage). Storage lets any builder in; Firestore `costs` needs Money. | Builder teammate without the Money gate | Medium-low | GAP `BREAK-IT 3 (S7)`; `storage.rules:47,54` vs `firestore.rules:685` |
| **S6** | **What the homeowner "saw above the button" is whatever their phone sends.** Only the length is checked (≤300). The probe approved a $5,000.00 change order with "This adds $1.00 to your contract." That sentence goes into the history line and the emailed receipt as "What was agreed". The amount line stays right (`amountC`), but the record contradicts itself. The paper-signature path (builder) has the same gap. | Homeowner (and a builder recording paper) | Medium-low | GAP `BREAK-IT 3 (S6)`; `firestore.rules:438-442`, `:421`; `functions/lib/paperTrail.js:72` |
| **F1** | **Production Functions can be deployed from any branch.** `deploy-functions.yml` has a `workflow_dispatch` with no `github.ref` gate, no environment reviewer and no `permissions:` block. "Run workflow" on an unreviewed branch deploys that branch to plumb-467a0. The same pattern (dispatch from any branch with the write-capable `FIREBASE_SERVICE_ACCOUNT_PLUMB`) is in `fix-member-row`, `heal-member`, `restamp-crew-names`, `retire-deleted-packets`, `retire-dup-street`, `fetch-storage-rules` and `check-live-rules`. `firestore-read` (read-only key) and `live-walk` (QA sign-ins) also run branch code with their secrets. | Anyone with write access, or a leaked token with `contents`+`actions` write | Medium | `.github/workflows/deploy-functions.yml:5-13`; table in "Workflows" below |
| **S4** | **A crew can sign a new note with someone else's name.** A crew's create has no `by` check; a homeowner's has one. It shows in the team feed as the builder's note. | Crew | Low | GAP `BREAK-IT 3 (S4)`; `firestore.rules:695` |
| **S5** | **Old crew links (no `createdBy`) can be taken over** by any signed-in session holding the link, anonymous included, which can then rewrite them and push their expiry to 2100. New links have no cap on `expires` either. | Anyone holding an old link | Low | GAP `BREAK-IT 3 (S5)` ×2; `firestore.rules:971-979, 998-1008` |
| **S8** | **SVG passes as a photo** (`image/.*`). It is served from the Storage domain, not siteplumb.com, so script in it cannot reach the app. | Any member | Low | GAP `BREAK-IT 3 (S8)`; `storage.rules:8` |

Lower findings (read from code, not worth a GAP line):
- **Planted photo ids get deleted.** `onRecordDeleted` deletes every photo id named in a deleted note, including ids in `edits[].snap.photoId`, and a crew may write any `edits` on its own note. So a crew can plant another note's photo id, and when a builder deletes the crew's note, that photo goes too (same house only). (`functions/lib/fileCleanup.js:103-110`). Low.
- **`notifyTest` stores any token** a caller sends on their own user doc. A phone's own `users` write can do the same, so this only affects the caller. Not a hole.
- **`telemetryBeat` overwrites another device's telemetry doc** if the caller names its device id. Telemetry is server-read only and rate-limited. Low.
- **`qbo.qEsc` escapes `'` but not `\`.** A payee name can bend the QuickBooks query, but only against the exporting builder's own books, and only a money builder writes costs. Low.
- **Uncleaned leftovers.** `qbStates` docs that are never used are never cleaned up. Invite codes never expire (until claimed or revoked). Low.

### Overlap with earlier runs (noted, not coded)
- **Storage photos listing (run-1 "to verify") is now proven.** A crew and a homeowner each list every file name in a house's `photos/` folder and open them, team-only Field Notes photos included. GAP `BREAK-IT 3 (run-1 L, verified)` ×2. A crew is still refused on `costs/` (new INV). Run 1's recommendation stands: split `read` into `get` and `list`. Per your decision, it is not coded here.
- **L5 (QuickBooks connect state not bound to the browser)** is unchanged in `functions/index.js:48-89`. Not touched.
- **L3 (member emails on the house record)** is a neighbor of S3: both come from the claim doc's unchecked fields. The claim's `email` lands in `memberInfo` as typed.
- **L6 (crew links surviving deletes)** is a neighbor of S5. Not touched.

## Not holes (checked)
- **Every HTTP function except `qbCallback` requires a verified ID token** (`requireUser`).
  - `qbExportCosts` and `coRecheck` re-check builder plus Money on the house.
  - `moneyOpened` re-checks the homeowner role.
  - `telemetryUsage` and `telemetryClear` are `OWNER_UIDS` only.
  - `deleteAccount` acts on the caller's own uid only, and erases a house only when the caller is its sole builder.
  - `qbStatus` and `qbDisconnect` act on the caller's own uid.
- **No callable writes for someone else's uid.** QuickBooks tokens live in `qb/{uid}`, closed to every client (INV `QB: tokens unreadable by their own user`). They are never logged: `logError` writes ids and error text only, and `qbCallback` strips `<>&` from errors.
- **Invites.**
  - Only the owner, or a money builder for homeowner and crew codes, can create one. Money builders cannot hand out `rpRole` or `gates`.
  - One code, one person (`claimFlipOk` plus the server's `claimWins`).
  - `onInviteClaim` re-checks the inviter at claim time.
  - A claim never turns a homeowner or crew into a builder, never demotes a builder, and the claim doc's own `rpRole` is ignored.
- **Money.**
  - Crews and builders without Money are refused every money collection.
  - A sent invoice is locked: number, lines, due date and total only change with an appended credit or charge; payments are add-only; only the homeowner approves.
  - Change orders need a number claim, the server check and consent.
  - `hist` is server-only, and `pmts` are never deleted.
  - All covered by existing INV lines, which pass.
- **Collection-group queries** match no rule, so they are refused.
- **Organizations.**
  - Listing is off.
  - A teammate cannot add members, change the owner or change `devGrants` (existing INV lines).
- **`users/{uid}`** is own-only. `rpRole`/`hatRole` there are hints for the app's sign-in screen; the rules and the server never trust them.
- **The homeowner writing `packetSpecAt`/`packetStale`** is by design: any phone that changes a spec marks crew packets stale (`app/plumb.html:17738-17754`).
- **The `onRecordDeleted` path** uses `ID_OK` and literal Storage object names, so there is no path traversal. The receipts photo path is literal too.
- **Workflows.**
  - No `pull_request_target`, `workflow_run` or `issue_comment` triggers.
  - No secret reaches a `pull_request` job (`firestore-read` and `retire-old-doc-tokens` gate their secret jobs on `workflow_dispatch`).
  - Every `inputs.*` that reaches a shell goes through `env:`, except `live-walk`'s `inputs.walk`, which is a `choice` input (GitHub rejects other values).
  - Publish rules is main-only with a required reviewer.

## Safe fixes made
None in the app. Nothing found here is safe to fix from the app: every hole is a rule or server trust, and an app-side guard can be bypassed with a script. This PR adds:
- **`rulescheck.js`: a `Break-it run 3` block** with 17 GAP lines and 2 INV lines (production and staging profiles): 959 invariants + 34 gaps, PASS. The lines are grouped by the one kind of hole, "a fact a phone can write about someone else", so a new trusted fact gets a row next to them.
- **This report.**
- **No version bump** (no `app/` change). `qa.yml` (ritual and engines) only runs on `app/**` pushes, so it was dispatched by hand on this branch to get ritual and engines on the head commit (see the PR).

### Local suite (2.574.0 app, unchanged)
- `node subfilter.js`: PASS
- `TZ=UTC node sim.js`: PASS, 3068 checks
- `TZ=America/Detroit node sim.js`: PASS, 3068 checks
- `node app/breakit.js`: PASS, 25 crews and 10 homeowners, 2,001 doors, 41 s
- `npm run rules` and `npm run rules:next`: PASS, 959 invariants + 34 gaps (emulator, local)
- `node functions/runtests.js`: 11/11 files
- `npm run fncheck`: PASS
- Pure suites `moneyguard`, `fixmemberrow`, `liverules`, `firestore-read`: PASS

The 2.568–2.574 guards are untouched because no app file changed: `openChoice` `.own-panel`, the qa.js clipped-header check, the Field Notes i, no `backdrop-filter`, `#topInset`, `--top-soft`/`--top-edge`, the sign-out push token, the money-sheet role backstop, `breakit.js`, and the run-2 money checks. They are asserted by the sim and the ritual, which pass.

## Proposed for Peter
**Rules changes need you to Publish after merge** (Actions → Publish rules). **Any `functions/**` change deploys Cloud Functions as soon as it merges** (`deploy-functions.yml`). The proven diffs below were applied to scratch copies of the `-next` files and run with `npm run rules:next` on the emulator:
- All 957 earlier invariants still hold, except the one org-claim line the S2 fix retires on purpose.
- Exactly the S1, S2, S5, S7 and S8 GAP lines flip.
- In the same PR, move the flipped GAP lines to INV with the opposite expectation.

### P-S1 (High): only the server adds crews and homeowners to a house. Recommended.
Phones may add teammates (builders) and remove anyone. Nobody's role is changed in place. A uid joins `memberUids` only with a `members` entry. The server's claim stamp uses the Admin SDK and is unaffected. App paths checked: `ensureMembership`, `ensureTeam` and `Sync` (`set({members, memberUids: Object.keys(mem)}, {merge:true})`) only add builders; `removeTeamMember` and `removeHomeownerMember` only remove. Residual: a stranger can still plant a house that names someone as a *builder*. That shows up as an extra house in their book, which they own and can delete. It changes no one's role.
```diff
--- firestore.rules
+++ firestore.rules
@@ function metaChanged() … (after it)
+      /* Break-it 3 (S1): a phone may add people to a house only as builders (teammates). Crews and homeowners join
+         through an invite the server stamps (onInviteClaim, Admin SDK); no phone names anyone else crew or homeowner,
+         and nobody's role is changed in place. A uid joins memberUids only with a members entry. */
+      function membersAddOnlyBuilders() {
+        let nm = request.resource.data.get('members', {});
+        let om = resource.data.get('members', {});
+        let d = nm.diff(om);
+        return d.changedKeys().size() == 0
+          && (d.addedKeys().size() == 0
+              || (d.removedKeys().size() == 0
+                  && nm.values().removeAll(['builder']).size() == om.values().removeAll(['builder']).size()));
+      }
+      function memberUidsOk() {
+        return request.resource.data.get('memberUids', []).toSet()
+          .difference(resource.data.get('memberUids', []).toSet())
+          .hasOnly(request.resource.data.get('members', {}).keys());
+      }
@@ allow create (sites)
         && uid() in request.resource.data.memberUids
+        && request.resource.data.members.values().hasOnly(['builder'])
+        && request.resource.data.memberUids.toSet().hasOnly(request.resource.data.members.keys())
         && newListEmpty('docs') && newListEmpty('invites');
@@ allow update (sites)
         && legacyListsOk()
+        && membersAddOnlyBuilders() && memberUidsOk()
         && (
```
Test: GAP `BREAK-IT 3 (S1)` lines 1–4 become INV `… DENIED`. Line 5 (the uid on a crew link) stays a GAP: it is harmless once S1 is closed.

### P-S3 (High): match notes to their writer by uid, not by name. Recommended, in two steps.
- **Step 1 (app):** new crew and homeowner notes and logs carry `data.byUid = uid`.
- **Step 2 (rules, once phones are on step 1, like the A2 stamps):**
  - a crew or homeowner creates only with `recNew().byUid == uid()`;
  - they edit only a record with `rec().byUid == uid()`, keeping `by` and `byUid`;
  - an old record with no `byUid` stays editable by builders only.

  This also closes S4.
- **Do not use the rules-only shortcut.** I tried "you may only add your tag to a note already shared with you" on the emulator. It breaks two existing invariants (`#15 items: homeowner edits their own note`, `#15 items: crew still edits their own note`: older notes with no tags).
- **Optional server stopgap (`functions/**`, deploys on merge):** do not stamp a homeowner's typed name that is already used on the house by a builder (their `users/{uid}.name`) or by another member; add " (homeowner)" to it instead.
```diff
--- functions/lib/claimStamp.js
-function applyClaimToSite(site, invite, uid, claim) {
+function applyClaimToSite(site, invite, uid, claim, taken) {
@@
   const name = rosterFirst
     ? (invite.name || claim.name || prev.name)
     : (claim.name || invite.name || prev.name);
+  /* Break-it 3 (S3): notes are matched by name, so a typed name may not be someone else's on this house */
+  let nm = String(name || '').slice(0, 80);
+  const used = new Set((taken || []).concat(Object.keys(info).filter((u) => u !== uid).map((u) => (info[u] || {}).name))
+    .map((x) => String(x || '').trim().toLowerCase()).filter(Boolean));
+  if (!rosterFirst && nm && used.has(nm.trim().toLowerCase())) nm = (nm + (role === 'client' ? ' (homeowner)' : ' (team)')).slice(0, 80);
   info[uid] = Object.assign({}, prev, {
-    name: String(name || '').slice(0, 80),
+    name: nm,
--- functions/index.js (onInviteClaim, inside the for loop)
-    const patch = applyClaimToSite(doc.data() || {}, invite, uid, claim);
+    const taken = [];
+    for (const b of push.builderUids(doc.data() || {})) { try { const u = await db.collection('users').doc(b).get(); if (u.exists && (u.data() || {}).name) taken.push(String(u.data().name)); } catch (e) {} }
+    const patch = applyClaimToSite(doc.data() || {}, invite, uid, claim, taken);
```
Test: a `functions/claimStamp.test.js` case (a homeowner typing "Dean Walsh" on Dean's house is stamped "Dean Walsh (homeowner)"). The GAP `BREAK-IT 3 (S3): the server stamps the name…` then flips.

### P-S2 (Medium-low): close the "claim an owner-less company" door. Recommended.
First run Firestore read (read only) on `orgs` to count records with no `owner` field: it prints field names, not values. Either way, the result is that the claim branch can be removed:
- If the count is 0, remove the branch now.
- If it is not 0, first set the owner on each record (each one's owner is the builder whose houses name it), then remove the branch.
```diff
@@ match /orgs/{orgId} allow update
           (oOld().get('owner', '') == uid() && oNew().get('owner', '') == uid())
-          || (oOld().get('owner', '') == '' && oNew().get('owner', '') == uid()
-              && oNew().get('ownerSite', '') is string && oNew().get('ownerSite', '') != ''
-              && ownerOfOrgHouse(oNew().get('ownerSite', '')))
           || teammateOk()
```
Test:
- GAP `BREAK-IT 3 (S2)` flips;
- INV `orgs claim: the owner of one of its houses claims it, naming that house` becomes `… DENIED`;
- `ownerOfOrgHouse` can then go, as can the app's `_ownerSite` claim in `Org.push`.

### P-S7 (Medium-low): receipts and paper signatures need Money in Storage too. Recommended.
```diff
--- storage.rules
       function role() { return site().members[request.auth.uid]; }
+      /* Break-it 3 (S7): receipts and paper signatures follow Firestore costs: a builder with Money (firestore.rules moneyOk). */
+      function moneyOk() {
+        let mi = site().get('meta', {}).get('memberInfo', {});
+        let me = mi.get(request.auth.uid, {});
+        return role() == 'builder' && (
+          !mi.keys().hasAny([request.auth.uid])
+          || me.get('rpRole', '') == 'owner' || me.get('owner', false) == true
+          || me.get('gates', {}).get('moneyJob', false) in [true, 1]
+          || me.get('gates', {}).get('moneyCo', false) in [true, 1]);
+      }
@@ readOk
-          || (kind == 'costs' && role() == 'builder')
+          || (kind == 'costs' && moneyOk())
@@ writeKindOk
-          || (kind in ['costs', 'docs'] && role() == 'builder')
+          || (kind == 'costs' && moneyOk())
+          || (kind == 'docs' && role() == 'builder')
```
Test: GAP `BREAK-IT 3 (S7)` flips. The existing `storage: builder reads/uploads costs receipt` lines (owner) still pass.

### P-S5 (Low): old crew links and expiry. Recommended.
First check that no live packet lacks `createdBy` (Retire deleted crew links already walks packets; or use a Firestore read).
```diff
       function packetPublisher() {
         return signedIn()
-          && (
-            (resource.data.createdBy == uid()
-              && request.resource.data.createdBy == resource.data.createdBy)
-            || (!resource.data.keys().hasAny(['createdBy'])
-              && request.resource.data.createdBy == uid())
-          );
+          && resource.data.get('createdBy', '') == uid()
+          && request.resource.data.createdBy == resource.data.createdBy;
       }
@@ allow create (packets)
                  && request.resource.data.expires is int
+                 && request.resource.data.expires < request.time.toMillis() + 400 * 86400000
@@ allow update (publisher)
-                     && resource.data.expires > request.time.toMillis());
+                     && resource.data.expires > request.time.toMillis()
+                     && request.resource.data.expires is int
+                     && request.resource.data.expires < request.time.toMillis() + 400 * 86400000);
```
The app sets `expires` to `max(booking end + 3 days, now + 7 days)`. Change the two `rulescheck.js` packet fixtures from `4102444800000` (year 2100) to `Date.now() + 30 * 864e5` in the same PR; with that, all `#14 packets` lines pass. Test: both GAP `BREAK-IT 3 (S5)` lines flip.

### P-S8 (Low): photo types. Optional.
```diff
-             && request.resource.contentType.matches('image/.*|application/pdf');
+             && request.resource.contentType.matches('image/(jpeg|png|gif|webp|heic|heif)|application/pdf');
```
The app uploads `file.type || 'image/jpeg'` (`app/plumb.html:11891`), so a phone photo is jpeg, png or heic. Test: GAP `BREAK-IT 3 (S8)` flips.

### P-S6 (Medium-low): the signed sentence comes from the server. Recommended, three steps.
1. **`functions/**` (deploys on merge).** `paperTrail.checkCo` also writes the sentence it computed:
   ```diff
   -    if (v.ok && (d.verifiedRev !== d.rev || d.verifiedTotal !== d.amountC)) { tx.update(ref, { 'data.verifiedRev': d.rev, 'data.verifiedTotal': d.amountC }); out.wrote = true; }
   -    else if (!v.ok && (d.verifiedRev != null || d.verifiedTotal != null)) { tx.update(ref, { 'data.verifiedRev': null, 'data.verifiedTotal': null }); out.wrote = true; }
   +    if (v.ok && (d.verifiedRev !== d.rev || d.verifiedTotal !== d.amountC || d.verifiedSentence !== v.sentence)) { tx.update(ref, { 'data.verifiedRev': d.rev, 'data.verifiedTotal': d.amountC, 'data.verifiedSentence': v.sentence }); out.wrote = true; }
   +    else if (!v.ok && (d.verifiedRev != null || d.verifiedTotal != null)) { tx.update(ref, { 'data.verifiedRev': null, 'data.verifiedTotal': null, 'data.verifiedSentence': null }); out.wrote = true; }
   ```
   Test: a `paperTrail.test.js` case that the stamp includes `sentenceFor('co', amountC)`.
2. **App.** `CO.sentence` shows `r.verifiedSentence` when present. Today it builds the text itself (`app/plumb.html:11722`), in the same words as `paperTrail.sentenceFor`.
3. **Rules.**
   ```diff
   @@ clientCoOk, approved branch
                    && o.get('verifiedRev', -1) == o.rev && o.get('verifiedTotal', null) == o.amountC))
   +            && (n.status == 'declined' || o.get('verifiedSentence', null) == null || n.get('sentence', '') == o.verifiedSentence)
   @@ coBuilderUpdOk
               && n.get('verifiedTotal', null) == o.get('verifiedTotal', null)
   +           && n.get('verifiedSentence', null) == o.get('verifiedSentence', null)
   ```
   Apply the same sentence equality to the paper branch. Test: GAP `BREAK-IT 3 (S6)` flips.

### P-F1 (Medium): workflows that hold secrets run only from main. Recommended.
`deploy-functions.yml` keeps its automatic deploy on merge and gains a branch gate and least privilege:
```diff
 on:
   push:
     branches: [main]
     paths: ['functions/**', 'firebase.json', '.github/workflows/deploy-functions.yml']
   workflow_dispatch:
@@
+permissions:
+  contents: read
+
 jobs:
   deploy:
+    if: github.ref == 'refs/heads/main'
     runs-on: ubuntu-latest
@@
       - name: Auth with the Firebase service account
-        run: echo '${{ secrets.FIREBASE_SERVICE_ACCOUNT_PLUMB }}' > "$RUNNER_TEMP/sa.json"
+        env:
+          SA_JSON: ${{ secrets.FIREBASE_SERVICE_ACCOUNT_PLUMB }}
+        run: printf '%s' "$SA_JSON" > "$RUNNER_TEMP/sa.json"
```
Add the same `if: github.ref == 'refs/heads/main'` (and the `env:` + `printf` secret write) to the jobs that use secrets in:
- `fix-member-row.yml`, `heal-member.yml`, `restamp-crew-names.yml`;
- `retire-deleted-packets.yml`, `retire-dup-street.yml`;
- `fetch-storage-rules.yml`, `check-live-rules.yml`;
- the `read` job of `firestore-read.yml`, and `live-walk.yml`.

`invite-backfill`, `retire-old-doc-tokens` and Publish rules already gate on main.

Optional, stronger: move `FIREBASE_SERVICE_ACCOUNT_PLUMB` into a GitHub Environment limited to `main` (like `rules-publish`). The "read-only" checks (`check-live-rules`, `fetch-storage-rules`) would then get a read-only key, as `firestore-read` already does.

No test runs a workflow. Proof: `secret-scan` is unaffected, and a branch dispatch shows the deploy job skipped.

## Decisions taken
- **No app change**, so no version bump. An app-side guard against S1 or S3 would only stop the app: a script with the same account goes straight to Firestore. The fix belongs in the rules and the server, which are yours to publish and deploy.
- **One kind of hole, one block of checks.** S1, S2, S3, S4, S5 and S6 are all "the rules trust a fact a phone can write about someone else". They sit together in `rulescheck.js` as GAP lines that flip when fixed, the same pattern as runs 1 and 2. Proving was done on the real emulator, not by reading.
- **Every proposed rules diff was run**, not only written: the scratch `-next` copies were in `/tmp`, never in the worktree, so no launcher checkpoint could pick them up. The S3 rules-only shortcut was dropped because it broke two existing invariants.
- **The two `functions/**` diffs (P-S3 stopgap, P-S6) were not run.** They are written against the current code; the tests to add are named. A `functions/**` change deploys on merge.
- **Not touched:** run-1 L2–L7 and run-2 R1–R4, and void-payment-by-id (run 4). The photos listing was proven, not fixed.
- **Nothing live was touched.** No production reads or writes, no rules published, no Functions deployed, no `firebase deploy`, no firebase login, no secret-holding workflow run. The only workflow dispatched by hand is SitePlumb QA (`qa.yml`: no secrets; jsdom and browsers on the Example build) on this branch, to get ritual and engines on the head commit.
- **No pixel baselines were blessed.**

## iPhone / manual steps
None needed for this PR: no app code changed, and the app on the phone is the same 2.574.0.

After you publish P-S1, check on a test house:
1. As the QA builder, open the house → **People**.
2. Invite the QA crew with the crew invite code and redeem it on the crew phone. It still joins: the server stamps it.
3. Sign in on the crew phone. The house shows under the crew's houses as before.

## Evidence files
`/workspace/home-redesign/consistency/breakit-run3/` holds:
- `bk3probe.local.js` (the first emulator probe) and its output `probe-output.txt`;
- `flip.cjs` (the S1 app consequence in jsdom);
- `proposed-firestore.diff` and `proposed-storage.diff` (the exact diffs that were run);
- `rules.log` (production profile with the new block), `rules-next.log`, `rules-fixed2.log` (staging with the proposed rules) and `fncheck.log`.

Runs 4–5 have not started. Run-1 L2–L7 and run-2 R1–R4 were not touched.
