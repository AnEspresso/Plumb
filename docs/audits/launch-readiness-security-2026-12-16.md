# Launch readiness audit: security, what each role can see, and data loss

Date: 2026-12-16. Branch `duet/launch-readiness-security-2026-12-16`, from main `3970771` (app 2.593.0). Audit only: this file is the only change. Nothing live was read or written, no rules were published, nothing was deployed.

## What the earlier audits already cover, and how this one differs

Break-it runs 1 and 3 (`RESULTS-BREAKIT-RUN1-PRIVACY.md`, `RESULTS-BREAKIT-RUN3-SECURITY.md`) did an adversarial read of the rules, Cloud Functions and workflows, and their fixes are on main: S1 and S3 (2.575.0, crews and homeowners join only by invite, notes are theirs by sign-in), S2, S5 to S8 (PRs #210, #213 to #216), F1 (main-only workflows, #207), L1 (push token on sign-out), and the site-private move (2.581.0 and 2.582.0, #197 and #198: gate code, homeowner phone, crew contacts and new member emails off the house record). Run 4 covers offline and keep-both, run 5 and `docs/customer-check.md` the customer-facing sweep, `BOOK-WALK.md`, `GOLD-RC.md` and `RESULTS-IPHONE-LAYOUT-CHECK.md` the screens. None of them looked at what the app does with text and ids that another person wrote (script injection), at what a builder teammate can permanently delete, or at backups and restore. This file starts there, then rechecks the run 1 and run 3 items that were left open (L2 to L7, the photos listing), because those are still open on main today.

## How the evidence was gathered

- `npm ci` (with `PUPPETEER_SKIP_DOWNLOAD=1`, no browser needed): ok.
- `npm run suppressions`: ok (no new empty catch; 1,898 empty catches in the baseline).
- `npm run harness`: ok, exit 0.
- `node scripts/workflowGuard.test.js`: PASS.
- `npm run rules` (Firestore and Storage emulators, project `demo-plumb-rules`, no login): all 1,228 Firestore invariants and 22 gap lines pass. 46 Storage lines fail on this box only, every one with the same emulator error (`storage.rules line [25] ... Null value error`): the local Storage emulator could not read Firestore from inside the rules. CI's Rules workflow is the place to trust for Storage.
- Two scratch probes outside the repo (`/tmp/probe`): one against the Firestore emulator with the repo's `firestore.rules`, one that boots the real `app/plumb.html` in jsdom (the same boot `sim.js` uses). Their output is quoted where used. `npm run sim` was not run, as asked.

Labels: **Confirmed** means a command, probe or exact line shows it. **Suspected** means read from code or docs only.

## Findings

### F1. A crew or homeowner can run their own code inside the builder's app (stored script injection)

- **What a real user would hit.** Nothing they can see, until it is used. A crew (or a homeowner) who writes a note straight to the server, not through the app, can put code in the note's id or its photo address. Then:
  1. The builder opens the house and taps **Issues** (or **Photos**, the feed, or a crew packet list).
  2. The app draws that note. Its photo address closes the `<img>` tag early and adds an `onerror` script, which runs at once. Its id runs when the builder taps the row.
  3. The script runs as the builder: it can read every invoice, payment and cost on every house the builder runs, send invites, delete records, export to QuickBooks, and copy the builder's sign-in from the phone.
- **Role affected.** Builder (and any teammate). Written by a crew or homeowner.
- **Place.** House (Field Notes, Issues, Photos), office (feeds that draw notes).
- **Launch blocker.** Yes. **Severity:** High. **Confirmed.**
- **Evidence.**
  - Rules let it in (emulator probe on the repo's `firestore.rules`): `crew creates a note whose id and photo address carry script -> allowed`, `homeowner creates the same kind of note -> allowed`. Nothing in the rules checks `data.id` against the record id or the type of `photoUrl` (`firestore.rules:961-981`, `ownNewOk`, `clientItemNewOk`; no `recordId` match for `items` or `logs`).
  - The pull stores the record exactly as written: `app/plumb.html:13602` (`const rec=d.data`) then `:13633` (`p[c.f].push(nr)`). The row is keyed by `String(r.id)`, so a `data.id` unlike the document id is simply added.
  - The app draws them raw: `app/plumb.html:6658` `thumbHTML` writes `<img src="${u}">` with `it.photoUrl` (`:6655`); `:6731-6732` `id="issue-${it.id}"` and `onclick="openRecord(${it.id})"`; `:6726` `onclick='openLightbox(${it.id})'`; the same `openRecord(${it.id})` at `:20147`, `:22686-22690`, `:24516`.
  - jsdom on the real app (builder session, the record as the pull stores it, Issues drawn): `issue row onclick: openRecord(1);window.__pwnId=1;//)`, `img attributes: src=x | onerror=window.__pwnImg=1`, `script ran from the id: true  script ran from photoUrl: true`.
  - Also worth knowing: `esc()` (`:6659`) is safe in HTML text but not inside a JavaScript string in an `onclick` attribute, because the browser turns `&#39;` back into `'` before the script runs. Many `onclick="f('${esc(x)}')"` calls rely on it. Today those carry ids builders write, so they are not reachable by a crew, but the next one may be.
- **Files.** `firestore.rules` (records match), `app/plumb.html` (`thumbHTML`, `photoSrc`, every `openRecord(${it.id})` / `openLightbox(${it.id})`, the pull at `Sync` records listener).
- **Suggested fix (brief for Peter: rules and sync).** Two layers, both needed, because the app copy alone can be skipped by a script and the rules alone do not cover old records already on the server.
  1. App (one PR, bump): on every pull, keep a record only if `String(rec.id) === doc.id`, and drop `photoUrl`, `fileUrl` unless they start with `https://firebasestorage.googleapis.com/` (or are `blob:` made on this phone). Draw ids through one helper that quotes them as JSON (`JSON.stringify(String(id))` then `esc`), never bare. Make `thumbHTML` set `src` with `esc(u)`.
  2. Rules (separate PR, Peter publishes): for `items` and `logs`, a crew or homeowner create needs `recNew().id == recordId` (or its number form, matching how the app keys records) and, if present, `photoUrl is string && photoUrl.matches('^https://firebasestorage[.]googleapis[.]com/.*')`.
- **Acceptance test that fails first.** A sim section that pushes a pulled record `{id:"1);window.__x=1;//", photoUrl:'x" onerror="window.__y=1'}` into a builder's house, draws Issues, Photos and the feed, fires `error` on every `img` and clicks every row, and asserts `window.__x` and `window.__y` stay unset (both are set on 2.593.0, per the probe). Plus a `rulescheck.js` INV: a crew note with `data.id != recordId` is DENIED, and one with a non-Storage `photoUrl` is DENIED.
- **Tier.** Hard (sync, rules, auth impact).

### F2. Every crew and homeowner can list and open every photo on the house, team-only ones too

- **What a real user would hit.**
  1. The builder snaps a photo of a cracked footing and saves it as a team-only Field Note ("don't show the homeowner yet").
  2. The homeowner (or any crew on the house) never sees that note in the app. But anyone with a little know-how can ask Storage for the house's `photos` folder.
  3. Storage hands back every file name in the folder, and each one opens. The team-only photo is there.
- **Role affected.** Builder's private photos, seen by crew and homeowner.
- **Place.** House (Field Notes, Photos).
- **Launch blocker.** Yes, it breaks the promise "team-only means team-only". **Severity:** Medium-high. **Confirmed.**
- **Evidence.** `storage.rules:61-62` `readOk()` returns true for `kind == 'photos'` for any member, and Storage read covers list. `rulescheck.js:2262-2265` pins it as a GAP: "a crew lists every file name in a house's photos folder (team-only Field Notes photos too) and opens one" and "a homeowner lists the photos folder too". The GAP still asserts the hole on main today (it was "run-1 L, verified", and no later run closed it). Local Storage lines could not run on this box (emulator cross-service error, see above), so the proof is the GAP line as it runs in CI's Rules workflow.
- **Files.** `storage.rules`, `app/plumb.html` (upload path for photos), `rulescheck.js` (flip the GAP).
- **Suggested fix (brief for Peter: rules and Storage paths).** Two choices:
  1. **Recommended: split the folder by audience.** Upload team-only photos to `photos-team/`, crew-visible to `photos-subs/`, homeowner-visible to `photos-homeowner/`, shared to `photos-all/`, the same pattern `docs-*` already uses (`storage.rules:60`, `audLets`). Rules: `photos-team` readable by builders only, the rest by `audLets`. Old photos stay in `photos/`, readable by builders only after a one-time move. Why: no extra Firestore read per photo, same shape as docs, easy to test.
  2. Keep one folder and look up the note's audience with `firestore.get` per read (as `recAud()` does for docs). Fewer app changes, but a photo has no record id in its path today, every read costs a Firestore read, and changing a note's audience means the photo follows without a move. Harder to get right.
  Either way, also stop `get` on the bare folder: list stays builder-only.
- **Acceptance test that fails first.** Flip `rulescheck.js:2262` and `:2265` from GAP to INV: crew list of `live/sites/X/photos` is DENIED, crew get of a team-only photo is DENIED, homeowner the same; crew still opens a crew-visible photo.
- **Tier.** Hard.

### F3. Crews can read the contract total on old houses

- **What a real user would hit.**
  1. A builder set up a house before the site-private split (2.581.0) and typed the contract price.
  2. A framing crew joins that house. Their phone downloads the house record to show the address and schedule.
  3. That record still carries `contractC`, the contract total, and on old houses the homeowner's email. Anyone reading the raw download sees what the house sold for.
- **Role affected.** Builder (money leaks to crew); homeowner (email leaks to crew, and homeowner sees crews' emails).
- **Place.** House (record), book (money).
- **Launch blocker.** Yes, for houses carried over from before 2.581.0, and for new ones because `contractC` is still written to the shared record. **Severity:** Medium. **Confirmed.**
- **Evidence.** `rulescheck.js:1224-1225` GAP lines still pass on main ("a crew reads the house doc, and with it meta.contractC ... and the homeowner's email", "a homeowner reads the house doc, and with it every crew's email"). `app/plumb.html:14399-14403` `sitePrivKeys` strips `avail`, `inboxToken`, `billers`, `jurisdiction`, crew private fields and member emails, but not `contractC`; `:15778` and `:15847` write `contractC` on the house. Emails are stripped from new writes (2.581.0, `claimStamp.js:95-140`), but old docs keep them until `strip-member-emails` runs (see F7).
- **Files.** `app/plumb.html` (`sitePrivKeys`, `housePublic`, contract total read and write), `firestore.rules` (where the new private record lives), `rulescheck.js`.
- **Suggested fix (brief for Peter: sync and rules).** Move `contractC` off the house record into the builder-only private record that 2.581.0 made (the same place `billers` went), read it from there, and have the app strip it on its next save of the house. Then Peter runs `strip-member-emails` (dry run, then write) so old docs lose the emails. Recommended over a new money-only record because the private record already exists, is already builder-only in rules and already syncs.
- **Acceptance test that fails first.** Flip `rulescheck.js:1224-1225` GAP to INV (crew and homeowner reading a house doc written by 2.594 see no `contractC` and no `memberInfo.*.email`), plus a harness line that `housePublic()` of a house with `contractC` drops it.
- **Tier.** Hard.

### F4. Any builder teammate can permanently delete a homeowner's or crew's note, and the server deletes its photos

- **What a real user would hit.**
  1. A homeowner posts a note with photos of water in the basement. A crew posts a daily log.
  2. A builder's teammate (an office helper or a second PM, not the owner) opens the note and taps **Delete entry**, then **Delete**.
  3. The note is gone for everyone. Within seconds the server deletes its photos from Storage too. There is no trash and no undo. The homeowner's evidence is gone.
- **Role affected.** Homeowner and crew lose their records; done by any builder on the house.
- **Place.** House (Field Notes, daily logs).
- **Launch blocker.** Yes, with F6 (no backups). Alone it is a strong polish item. **Severity:** High for disputes and warranty. **Confirmed.**
- **Evidence.** Emulator probe on the repo's rules: `builder teammate (not owner) deletes homeowner note -> allowed`, `builder teammate deletes crew daily log -> allowed`. `firestore.rules:1093-1121`: records delete is open to any builder for `items`, `logs` and most collections (only `pmts`, billed draws and sent invoices are held). The app's own prompt says so: `app/plumb.html:25359` "Permanently removes the note, its photo, and any open-item flag. This can't be undone." The server then removes files: `functions/index.js:333-346` `onRecordDeleted` calls `fileCleanup.photoIdsOf` (photo ids, including `edits[].snap.photoId`) and deletes each from Storage.
- **Files.** `firestore.rules` (records delete), `functions/index.js` and `functions/lib/fileCleanup.js` (photo delete), `app/plumb.html` (`deleteRecord`, `Data.removeItem`).
- **Suggested fix (brief for Peter: rules, sync, functions).** Two choices:
  1. **Recommended: soft delete.** The app sets `data.deleted = true` with who and when (an update, not a delete), hides it everywhere, and shows it in a **Recently deleted** list the owner can restore for 30 days. Rules: crew and homeowner records can only be soft-deleted by builders; a hard delete is owner-only. `onRecordDeleted` waits until the hard delete. A scheduled function purges after 30 days. Why: it fixes mistakes and bad actors, and keeps the homeowner's evidence through a dispute.
  2. Smaller: only the author or the house owner can delete a crew or homeowner record, and `onRecordDeleted` keeps photos for 30 days in an `orphans/` path. Less work, but no restore screen.
- **Acceptance test that fails first.** `rulescheck.js` INV: a non-owner builder hard-deleting a homeowner `items` record is DENIED (allowed today, per the probe); a soft delete by the same builder is ALLOWED; the photo still exists after the soft delete.
- **Tier.** Hard.

### F5. When a builder deletes their account, every house they own is erased for the homeowner and crews too

- **What a real user would hit.**
  1. A builder stops using SitePlumb and taps **Settings > Delete my account**, types DELETE, taps **Delete my account forever**.
  2. The builder is warned that houses are removed "for all members". The homeowner is not asked and is not told.
  3. The homeowner opens the app the next day. The house is gone: their selections, sign-offs, approvals, photos and the warranty list. Nothing can be brought back.
- **Role affected.** Homeowner and crews (lose everything); builder (no export first).
- **Place.** All three: house, book, office.
- **Launch blocker.** Yes. Homeowner sign-offs and approved change orders are the paper trail a builder may need years later. **Severity:** High. **Confirmed** by code; whether the archive switch is on in live is **Suspected** unknown.
- **Evidence.** `functions/lib/deleteAccount.js:114-120`: every house where the person is the only builder goes through `cascadeSite` unless `hooks.archive` returns true. `functions/lib/archiveSite.js:1-60`: the archive is dormant behind `settings/paperTrail {enabled:true, receipts:true}`, runs only for houses with sent money, and copies only `MONEY_COLLS` (`inv`, `selm`, `pmts`, `co`, `costs`, `hist`, `consent`, `flags`, `numbers`): not notes, photos, selections, sign-offs (`selok`) or documents. The warning the builder sees: `app/plumb.html:8670` "permanently removes it for all members". I could not see whether `settings/paperTrail` is set in live.
- **Files.** `functions/lib/deleteAccount.js`, `functions/lib/archiveSite.js`, `functions/index.js:148-156`, `app/plumb.html` (`renderDelAcct`).
- **Suggested fix (brief for Peter: auth, data, functions).** Choices:
  1. **Recommended: hand off, don't erase.** If a house has a homeowner or crew, account delete removes the builder but leaves the house read-only for them for 90 days, with an **Export** button (PDF of selections, sign-offs, change orders, photos zip), then erases. The builder's sheet says so. Why: nobody loses records they were promised, and the builder still gets a clean delete of their own data.
  2. Turn on the paper-trail archive for every house (not just sent money) and add `selok`, `items`, `docs` and photos to what it keeps, for 7 years. Simpler, but the homeowner still loses the app view the same day.
  3. Leave it, and add a line to the homeowner's terms. Not recommended: it is the first thing a lawyer would ask about.
- **Acceptance test that fails first.** A functions unit test: `deleteAccount(confirm)` for a sole builder on a house with a homeowner leaves the site doc and its `items`, `selok` and photos in place (today `cascadeSite` deletes them).
- **Tier.** Hard.

### F6. No backup or restore is set up for the live data

- **What a real user would hit.**
  1. Any of F4, F5, a bad sync bug, or a mistaken script run erases or overwrites a house.
  2. The builder asks Peter to get it back.
  3. There is nothing to restore from: the repo documents no Firestore point-in-time recovery, no scheduled backups and no Storage soft-delete window.
- **Role affected.** Everyone.
- **Place.** All.
- **Launch blocker.** Yes, until Peter has checked it. **Severity:** High. **Suspected** (from reading; I could not see the Google Cloud settings).
- **Evidence.** No backup or export in `functions/`, `firebase.json`, `.github/workflows/`, `docs/`, `PLATFORM.md` or `TOOLS.md` (grep for `backup`, `export`, `pitr`, `point-in-time`, `onSchedule` found none aimed at data). The only archive is the dormant money archive (F5).
- **Files.** None in the repo; settings in Google Cloud for project `plumb-467a0`. Afterwards a short `docs/restore.md`.
- **Suggested fix (Peter's console steps, no code).** Recommended, in this order:
  1. Firestore > Disaster recovery: turn on **point-in-time recovery** (7 days of minute-by-minute copies).
  2. Firestore > Disaster recovery: add a **daily backup schedule** kept 14 weeks (or weekly kept a year).
  3. Cloud Storage > the app's bucket > Protection: check **soft delete** is on (Google turns it on for 7 days by default; 30 days is safer for photos).
  4. Write down in `docs/restore.md` how to restore one house, and try it once on a test house.
  Why: these cost a few dollars a month at today's size and turn every data-loss finding here from "gone" into "an hour's work".
- **Acceptance test that fails first.** A restore drill: delete a test house, restore it from the backup to a scratch database, and check its notes and photos are there. Today it fails at step one.
- **Tier.** Small (console only).

### F7. Old member emails stay on house records until the strip run is done

- **What a real user would hit.**
  1. A homeowner and three crews joined a house before 2.581.0.
  2. Each of them can read the others' email addresses in the house record's member list, even though the app no longer shows them.
- **Role affected.** Crew and homeowner (each other's emails).
- **Place.** House.
- **Launch blocker.** No, if the run is done before launch. **Severity:** Medium-low. **Suspected** (I cannot see whether Peter has run it).
- **Evidence.** New writes stop stamping email (`functions/lib/claimStamp.js:95-140`, 2.581.0). The cleanup is `.github/workflows/strip-member-emails.yml`, main-only, dry run by default. `scripts/heal-member.mjs` (Admin SDK) can still write `email` into `memberInfo` when used to repair a member.
- **Files.** `.github/workflows/strip-member-emails.yml`, `scripts/heal-member.mjs`.
- **Suggested fix.** Peter runs **strip-member-emails** with dry run on, reads the count, then runs it with write. Change `heal-member.mjs` so it never writes `email` (small, not money, sync or rules).
- **Acceptance test that fails first.** The workflow's dry run reports 0 houses with emails left. A unit test that `heal-member`'s patch has no `email` key.
- **Tier.** Small.

### F8. A QuickBooks connect link made by someone else can tie your QuickBooks to their account

- **What a real user would hit.**
  1. Someone with any SitePlumb builder login taps **Connect QuickBooks** and copies the Intuit sign-in link instead of opening it.
  2. Within 10 minutes they send it to a real builder: "Can you reconnect QuickBooks for the job?"
  3. The builder signs in to Intuit and taps **Connect**. The tokens are saved to the sender's account, not the builder's, so the sender can now read and write the builder's QuickBooks company.
- **Role affected.** Builder (their books).
- **Place.** Office.
- **Launch blocker.** No, it needs a phishing message and a 10-minute window. **Severity:** Medium-low. **Confirmed** by code. Overlaps the money and QuickBooks audit; only the sign-in side is here.
- **Evidence.** `functions/index.js:53-55` makes the state and stores only `{uid, ts}`; `:94-98` the callback (no Firebase sign-in, by design) trusts the state doc alone. Nothing ties the callback to the browser that started it (L5 in RESULTS-BREAKIT-RUN3, still open).
- **Files.** `functions/index.js` (`qbConnect`, `qbCallback`), `app/plumb.html` (the connect button).
- **Suggested fix (brief for Peter: auth and money).** Recommended: `qbConnect` also sets a short-lived, `HttpOnly`, `SameSite=Lax` cookie holding a second random value whose hash is saved in the state doc; `qbCallback` refuses unless the cookie matches. Choice 2: after the callback, the app asks the signed-in builder to tap **Yes, connect this company** before the tokens are kept. The cookie is invisible to users; the tap is simpler to build and also catches a mistaken company.
- **Acceptance test that fails first.** A functions test: a callback with a valid state and no (or a wrong) cookie returns the "not valid" page and saves no tokens.
- **Tier.** Hard.

### F9. Crew links a teammate made stay open after the house is deleted

- **What a real user would hit.**
  1. A builder's teammate texts a crew a job link for a house.
  2. The owner deletes the house. The app says "deleted. The texted link may still open".
  3. The crew still opens the link and sees the house address, the job and its notes until the link expires (up to 400 days).
- **Role affected.** Builder (house details); crew (sees a dead job).
- **Place.** Book (crew links).
- **Launch blocker.** No. **Severity:** Low-medium. **Confirmed** by code.
- **Evidence.** `app/plumb.html:9321-9363` `deleteSite` closes packet tokens with `update({expires:now, revoked:true, siteDeleted:true})`, but rules let only the link's maker change it (`firestore.rules:1371-1466`, `createdBy == uid`), so links made by a teammate fail and the toast at `:9345` fires. Links can last 400 days (`expiresCapOk`). L6 in RESULTS-BREAKIT-RUN3, still open.
- **Files.** `functions/index.js` (new trigger), `app/plumb.html` (`deleteSite`).
- **Suggested fix.** Recommended: a server trigger on the house's `deleted` flag (or on the site delete) that closes every `packets` doc with that `siteId`, whoever made it. The app's own close stays as a fast path. Not money, sync or rules (functions use the Admin SDK), so no brief needed beyond the deploy.
- **Acceptance test that fails first.** A functions test: delete a house that has a link made by a second builder, then the link reads `revoked: true`.
- **Tier.** Normal.

### F10. A homeowner can change a builder's custom spec line through the API, and the crew installs from it

- **What a real user would hit.**
  1. The builder adds custom spec lines to a selection, for example "Grout: Mapei 09 Avalanche".
  2. A homeowner who writes to the server directly (not through the app) changes that line to anything they like while they approve the selection.
  3. The crew's install sheet shows the changed line as if the builder wrote it.
- **Role affected.** Builder and crew (trust the spec); written by a homeowner.
- **Place.** House (selections), book (install sheet).
- **Launch blocker.** No. **Severity:** Low-medium (no money in a slot, but a wrong install is costly). **Confirmed** (`rulescheck.js:575-579` GAP "PR 0: homeowner can rewrite a builder custom slot through the API").
- **Files.** `firestore.rules` (selection approve path), `rulescheck.js`.
- **Suggested fix (brief for Peter: rules).** The GAP note says slot-by-slot checks were left out for the rules size budget. Recommended: keep builder slots and homeowner answers in two arrays (`specCustom` builder-only, `specAnswers` homeowner), so the rule is one `affectedKeys` check, not a loop. Choice 2: cap `specCustom` at a fixed size and compare each index, which costs rules budget.
- **Acceptance test that fails first.** Flip the GAP at `rulescheck.js:578` to an INV: homeowner approve that changes a builder slot's `value` is DENIED.
- **Tier.** Hard (rules and a data shape change).

### F11. A homeowner can read the title of a draft invoice they were never sent

- **What a real user would hit.**
  1. The builder drafts an invoice titled "Extra for redoing homeowner's tile mess" and then deletes the draft.
  2. The house history keeps a `draft_deleted` line with that title. The homeowner can read history lines, so the title is visible to them through the API.
- **Role affected.** Builder (private wording), seen by homeowner.
- **Place.** Book (history).
- **Launch blocker.** No. **Severity:** Low. **Confirmed** (`rulescheck.js:1226` GAP; `functions/lib/paperTrail.js:178-181` writes `note: b.title`). L4 in RESULTS-BREAKIT-RUN3, still open.
- **Files.** `functions/lib/paperTrail.js`, `firestore.rules` (`hist` read), `rulescheck.js`.
- **Suggested fix.** Recommended: write `note: ''` (keep the kind and number) in `draftDeletedLine`. Smallest change, no rules publish. Choice 2: hide `draft_deleted` lines from homeowners in rules (needs a publish).
- **Acceptance test that fails first.** Unit test: `draftDeletedLine('inv', {data:{status:'draft', title:'X'}}, '7').note === ''`. Then flip the GAP after old lines are cleared.
- **Tier.** Normal.

### F12. The change-order check ping goes to builders who cannot see money

- **What a real user would hit.** A teammate with no money access gets a phone notice "A change order needs a check" when the server finds a change order's numbers don't add up. Opening the app shows nothing more, but the notice already said it.
- **Role affected.** Builder teammates without the money gate.
- **Place.** Book.
- **Launch blocker.** No, polish. **Severity:** Low. **Confirmed** by code: the change-order check notice at `functions/index.js:437` sends to `push.builderUids`, which does not check the money gate, though `push.moneyBuilderUids` already exists (`functions/lib/push.js:153`, used at `:364`). The crew-reply ping at `:301` also uses `builderUids`; that one carries no money, so it is fine. L7, still open.
- **Files.** `functions/lib/push.js`, `functions/index.js`.
- **Suggested fix.** At `functions/index.js:437`, call `push.moneyBuilderUids` instead of `push.builderUids`. One line, functions only.
- **Acceptance test that fails first.** Functions test: the receipts `notify` for a house with a builder lacking the money gate does not deliver to them.
- **Tier.** Small.

### F13. No content security policy, and many raw onclick strings

- **What a real user would hit.** Nothing today, beyond F1. It is why F1 can take over the whole account in one step.
- **Role affected.** Everyone.
- **Place.** All.
- **Launch blocker.** No, defense in depth. **Severity:** Low-medium. **Confirmed** (`app/plumb.html` has no `Content-Security-Policy` meta; 778 inline `onclick=` and 261 `innerHTML` writes; `esc()` at `:6659` is HTML-only, see F1).
- **Files.** `app/plumb.html`, hosting headers in `firebase.json` or `scripts/build-site.sh`.
- **Suggested fix.** Not before launch: a strict CSP needs the inline handlers moved first. Before launch: add a CSP that only limits where scripts, images and connections may come from (`script-src 'self' 'unsafe-inline'` plus the Firebase hosts, `img-src 'self' blob: data: https://firebasestorage.googleapis.com`, `connect-src` the Firebase and Stripe hosts). That alone would have stopped the F1 `<img>` from loading a script elsewhere. Then, after launch, move handlers to `data-` attributes with one listener.
- **Acceptance test that fails first.** A harness line that the built `index.html` has a CSP with an `img-src` that lacks `*`.
- **Tier.** Normal (needs a careful real-phone check that sign-in, Stripe and photos still work).

## Top 10, in fix order

Why this order: F6 first because it is a console change that makes every other data-loss finding recoverable while the code fixes are built. Then the one way for an outsider to act as the builder (F1), then the three ways real records disappear or leak (F4, F5, F2), then the cleanups that ride on work already done (F3, F7), then the smaller holes. F10, F11 and F12 are just outside the top 10; F12 is a one-line fix any time.

Each item below can be pasted as a long-run item.

1. **F6: Turn on Firestore point-in-time recovery, a daily backup schedule, and check Storage soft delete.** Tier: small. Files: none in the repo (Google Cloud console for `plumb-467a0`), then a new `docs/restore.md`. Done when: a test house deleted on purpose is restored from backup with its notes and photos. Needs Peter in the console.
2. **F1: Stop crew and homeowner records from carrying script into the builder's app.** Tier: hard. Files: `app/plumb.html` (records pull in `Sync`, `thumbHTML`, `photoSrc`, every `openRecord(${it.id})` and `openLightbox(${it.id})`), `firestore.rules` (`items`, `logs` create for crew and homeowner), `rulescheck.js`, `app/sim.js`. Done when: a sim section with a record id `1);window.__x=1;//` and photo address `x" onerror="window.__y=1` leaves both unset after drawing Issues, Photos and the feed, and rulescheck DENIES a crew note whose `data.id` differs from its doc id or whose photo address is not Firebase Storage. Brief for Peter (rules and sync).
3. **F4: Make deletes of crew and homeowner notes and logs undoable.** Tier: hard. Files: `firestore.rules` (records delete and a `deleted` update), `app/plumb.html` (`deleteRecord`, `Data.removeItem`, filters, a Recently deleted list), `functions/index.js` (`onRecordDeleted`, a scheduled purge), `functions/lib/fileCleanup.js`, `rulescheck.js`. Done when: a non-owner builder's hard delete of a homeowner note is DENIED, a soft delete is ALLOWED, the photo still exists, and the owner can restore it. Brief for Peter (rules, sync, functions).
4. **F5: Don't erase homeowners' and crews' records when a builder deletes their account.** Tier: hard. Files: `functions/lib/deleteAccount.js`, `functions/lib/archiveSite.js`, `functions/index.js`, `app/plumb.html` (`renderDelAcct`, a homeowner read-only state and Export). Done when: a functions test of account delete for a sole builder on a house with a homeowner leaves the site, its notes, sign-offs and photos in place, marked read-only. Brief for Peter (auth, data, functions).
5. **F2: Keep team-only photos away from crews and homeowners in Storage.** Tier: hard. Files: `storage.rules`, `app/plumb.html` (photo upload paths), a one-time move script, `rulescheck.js`. Done when: `rulescheck.js:2262` and `:2265` flip from GAP to INV and pass in CI's Rules workflow. Brief for Peter (rules).
6. **F3: Move the contract total off the house record crews can read.** Tier: hard. Files: `app/plumb.html` (`sitePrivKeys`, `housePublic`, contract total read and write), `firestore.rules`, `rulescheck.js`. Done when: `rulescheck.js:1224-1225` flip from GAP to INV for houses saved by the new version. Brief for Peter (sync and rules).
7. **F7: Run strip-member-emails and stop heal-member writing emails.** Tier: small. Files: `.github/workflows/strip-member-emails.yml` (run only), `scripts/heal-member.mjs`. Done when: the dry run reports 0 houses with emails left. Needs Peter to run the workflow.
8. **F9: Close every crew link on a deleted house, whoever made it.** Tier: normal. Files: `functions/index.js` (new trigger), `app/plumb.html` (`deleteSite` toast). Done when: a functions test shows a link made by a second builder reads `revoked: true` after the house is deleted.
9. **F8: Tie the QuickBooks connect back to the browser that started it.** Tier: hard. Files: `functions/index.js` (`qbConnect`, `qbCallback`), `app/plumb.html` (connect button). Done when: a callback with a valid state and no matching cookie saves no tokens. Brief for Peter (auth and money). Check with the money and QuickBooks audit first so the two don't collide.
10. **F13: Add a basic content security policy.** Tier: normal. Files: `scripts/build-site.sh` or `firebase.json` hosting headers, `app/plumb.html`. Done when: the built site sends a CSP whose `img-src` and `script-src` list only the app's own and Firebase and Stripe hosts, and sign-in, Stripe checkout and photos still work on a real iPhone.

## Not covered

- **Storage rules on this box.** The local Storage emulator could not read Firestore inside the rules, so all 46 Storage lines failed here with the same error. F2 rests on the GAP line as CI runs it, not on a local run.
- **Live settings and data.** I did not read live Firestore or Google Cloud: whether `settings/paperTrail` is on (F5), whether backups or PITR exist (F6), whether strip-member-emails has been run (F7), whether App Check is enforced.
- **`npm run sim`**, as asked. The F1 probe used the same jsdom boot outside the repo.
- **A full sweep of every `innerHTML` and `onclick` sink.** I traced the crew- and homeowner-written fields that reach the builder (notes, logs, photos, packet replies, selections). Fields only builders write were not traced one by one.
- **Real phones.** No device tests; the CSP item in particular needs one.
- **Money, billing and QuickBooks beyond the sign-in link (F8), and phones and offline**: the other two audits.
- **Skipped as asked:** the false "Not saved" pill, note-number clashes, non-main deploys, qbCallback 400s, in-app problem reports, estimating, takeoff, CRM, POs, time tracking, bill capture.
- **Removed members.** I did not check what a crew removed from a house still holds offline on their phone, or how long crew time-off rows stay after removal.

## Looks solid

- **Rules suite.** All 1,228 Firestore invariants pass on main today, so the run 1 and run 3 fixes (S1, S3, S5-S8, F1 deploy job, site-private 2.581.0/2.582.0) have not regressed.
- **House doc writes.** Clients can't create, change or delete a house doc directly (`firestore.rules:549-573`); membership goes through the server.
- **Money records.** Payments can never be deleted, sent invoices and billed draws are locked (`firestore.rules:1093-1121`).
- **Invites.** One code, one person: a code can't be claimed twice or after it is revoked, and only the owner (or a money-gated builder) can make one (`firestore.rules:1168-1200`).
- **Crew links.** A signed-out guest can write only `resp`, `q` and `work` on a link (`guestFieldsOk`), and the builder's app draws packet replies through `esc()` (`app/plumb.html:22839-22848`).
- **Server endpoints.** Every HTTP function except the QuickBooks callback (which uses its one-time state) checks the Firebase sign-in (`requireUser`, 14 uses in `functions/index.js`); QuickBooks tokens are server-only.
- **User profiles.** A user doc is readable and writable only by its owner, with a fixed set of fields (`firestore.rules:1351`).
- **Workflows.** Deploy and secret jobs run only on main with the checks in place (`node scripts/workflowGuard.test.js` PASS).
- **Site build.** `scripts/build-site.sh` serves an allowlist, so old restore copies under `app/` are not published.
- **Account delete for crews and homeowners.** It strips their identity from houses they joined and leaves the house and their posts in place (`functions/lib/deleteAccount.js:122-125`).
- **Photo cleanup.** When a note really is deleted, its photos and edit snapshots go too (`functions/lib/fileCleanup.js`), so nothing is left orphaned in Storage. (F4 is about who may delete, not about the cleanup.)

## Fix plans for the top 3

### Plan 1: F6, backups (Peter, in the console, about 20 minutes)

1. Open the Google Cloud console for project `plumb-467a0`, then **Firestore > Disaster recovery**.
2. Turn on **Point-in-time recovery**. This keeps a minute-by-minute copy for 7 days. Recommended over backups alone because a bad sync bug is usually noticed within hours, and PITR can bring back the state from just before it.
3. On the same page, tap **Create schedule**: daily, keep 14 weeks. (Choice: weekly kept 52 weeks is cheaper and covers a dispute months later; daily covers the "it was there yesterday" case. Recommended: daily for the pilot, add a weekly one later.)
4. Open **Cloud Storage > Buckets**, the app's bucket (and `plumb-467a0-money-archive`), **Protection** tab. Check **Soft delete** is on and set it to 30 days.
5. Make a test house in a QA account, add a note with a photo, delete the house, and restore it to a scratch database (`gcloud firestore databases restore`) to see it work. Write the steps in `docs/restore.md` (a normal docs PR).
6. Cost check: at today's size these cost well under a few dollars a month. Nothing in the app changes.

### Plan 2: F1, script in crew and homeowner records (two PRs)

PR A, app only (Tier hard, bump version, no rules publish):
1. Add one helper near `esc()` (`app/plumb.html:6659`): `jsArg(v)` returns `esc(JSON.stringify(String(v)))`, for any value placed inside an `onclick`.
2. Replace every `openRecord(${it.id})`, `openLightbox(${it.id})` and `id="issue-${it.id}"` (`:6726`, `:6731-6732`, `:20147`, `:22686-22690`, `:24516`, and any others `grep -n 'openRecord(\${' app/plumb.html` finds) with `openRecord(${jsArg(it.id)})`, and make `openRecord` and `openLightbox` accept a string and match with `String(x.id) === String(id)`.
3. Log dates in onclick (`:7078`, `:22699-22700`): same helper.
4. `thumbHTML` (`:6658`): `src="${esc(u)}"`.
5. In the records pull (`:13602-13633`): drop a record if `String(rec.id) !== d.id`; drop `photoUrl` and `fileUrl` unless they start with `https://firebasestorage.googleapis.com/` or `blob:`.
6. Add a sim section `F1 script in records`: push the poisoned record, draw Issues, Photos and the feed, fire `error` on every `img`, click every row, and assert `window.__x` and `window.__y` stay unset. Run it before step 1 to see it fail, then after.
7. Run `npm run harness`, `npm run suppressions`, `node scripts/workflowGuard.test.js`, and a phone check of tapping a note in Issues, Photos and the feed.

PR B, rules (brief for Peter, he publishes):
1. In `firestore.rules` under `match /{recordColl}/{recordId}` (`:575`), for `items` and `logs` creates by crew or homeowner, add `String(recNew().get('id', '')) == recordId` (check against how the app keys records first) and `!('photoUrl' in recNew()) || recNew().photoUrl.matches('^https://firebasestorage[.]googleapis[.]com/.*')`.
2. Add two `rulescheck.js` INV lines (crew note with a mismatched id, crew note with a non-Storage photo address, both DENIED) and keep every existing line green.
3. Peter publishes with the Rules workflow on main and checks MATCH.
4. Afterwards, a one-off read-only scan of live `items` and `logs` for records whose `data.id` differs from the doc id or whose photo address is not Storage, to see whether anything is already there. Report only; no writes without Peter.

### Plan 3: F4, undoable deletes (one brief, two PRs)

Brief for Peter to approve first: "Deleting a crew or homeowner note or log hides it and keeps it 30 days. The house owner can restore it from Recently deleted. Only the owner can delete it for good. Photos are kept until then."

PR A, rules and app:
1. Rules (`firestore.rules`, records match): allow a builder to update a crew- or homeowner-authored `items` or `logs` record only to add `data.deleted`, `data.deletedBy` (= their uid) and `data.deletedAt`. Make a hard delete of a record not authored by a builder owner-only. Add INV lines: non-owner hard delete DENIED, soft delete ALLOWED, homeowner can't soft-delete a crew log.
2. App: `deleteRecord` (`app/plumb.html:25358`) writes the soft delete instead of `Data.removeItem`; change the prompt to "Moves the note to Recently deleted for 30 days."
3. Every list that draws notes and logs skips `deleted` records (Issues, Photos, feed, Today, packets).
4. Owner's Settings gets **Recently deleted** with **Restore** and **Delete for good**.
5. Harness line for the filter, sim line for delete then restore.

PR B, functions:
1. `onRecordDeleted` (`functions/index.js:333`) is unchanged (it only runs on a real delete, now owner-only or after 30 days).
2. New scheduled function: once a day, hard-delete records with `deletedAt` older than 30 days. The existing `onRecordDeleted` then removes their photos.
3. Functions test: a record soft-deleted 31 days ago is removed and its photo goes; one deleted 29 days ago stays.
4. Deploy needs Peter's go (a new scheduled function may need the deploy with force).
