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
- **Evidence.** `functions/lib/deleteAccount.js:114-120`: every house where the person is the only builder goes through `cascadeSite` unless `hooks.archive` returns true. `functions/lib/archiveSite.js:1-60`: the archive is dormant behind `settings/paperTrail {enabled:true, receipts:true}`, runs only for houses with sent money, and copies only `MONEY_COLLS` (`inv`, `selm`, `pmts`, `co`, `costs`, `hist`, `consent`, `flags`, `numbers`): not notes, photos, selections, sign-offs (`selok`) or documents. The warning the builder sees: `app/plumb.html:8668` "permanently removes it for all members". I could not see whether `settings/paperTrail` is set in live.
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
