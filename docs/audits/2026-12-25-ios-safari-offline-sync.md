# iPhone offline and sync audit, 2026-12-25

- **Commit audited:** `8ce1ff9` on `main`, app 2.711.0. It was still the newest `main` when this was written. Line numbers are for `8ce1ff9` and are in `app/plumb.js` unless another file is named.
- **Scope:** report only. No app, functions, rules, workflow or test changed. Nothing ran against the live project or live data.
- **Lane:** work lost or overwritten on an iPhone: closed tabs, cleared storage, two devices on one house, expired sign-ins, weak signal, app updates mid-use. Cost and speed are in #540, cleanup is in #539, tests and CI are in #538.
- **Planned fixes:** no written Wave 1 or Wave 2 plan was on GitHub. "The planned fixes" below means what the three Dec 25 reports recommend.
- **Written by** Claude Duet for Peter.

## 1. The short answer

**Notes and photos are mostly safe with no signal at all. They are not safe on weak signal.** With airplane mode on, two edits to one note are both kept. On one bar, the phone thinks it is online, and two of the app's protections stop working.

| # | Rank | Finding | Who loses what | Fix size | Risk of the fix |
|---|---|---|---|---|---|
| S1 | **P0** | A photo or document added while another is uploading is never sent, and the app says Saved | Anyone adding several photos. Nobody else ever sees them, and sign-out deletes them | A few lines | Low |
| S2 | P1 | A save stuck on one bar goes through later and replaces a teammate's newer edit | Two people on one house | Medium | Medium (sync) |
| S3 | P1 | A phone whose app storage is full puts old notes back over newer ones | The whole team on that house | A few lines | Low to medium |
| S4 | P1 | Money and house details changed on two devices keep one version, with no note | Builder and office | Medium | Medium (money) |
| S5 | P1 | Crew phone, contract total and other builder-only details lose their merge once the app is closed | Builder and office | A few lines | Low |
| S6 | P1 | A half-written Field Note and its photo are gone when iOS closes the app or an update reloads it | Anyone in the field | Small | Low |
| S7 | P2 | One failed opening of the photo store empties the upload list | Anyone with photos waiting | Small | Low |
| S8 | P2 | Losing the sign-in in the middle of a save forgets which edits were unsent | One person, narrow timing | One line or two | Low |

**How they were ranked.** P0: silent, permanent loss in ordinary use by one person. P1: silent loss that needs two devices, a rarer trigger or an unfinished entry. P2: rare or narrow.

**What to change in the planned fixes** (section 4 has all of them):
1. **F5 of #540** must keep the house list saved before the sync notes. If the order flips, F5 creates S3 on a healthy phone.
2. **F6 and F3 of #540** should wait for S6. Both make update reloads more frequent.
3. **F2 of #540** must still compare each crew link with the server's copy, and write it the S2 way.

**Suggested order:** S1. Then S3 together with F5. Then S2, S5, S6, S7, S8. S4 last, because it needs choices from Peter. Every one touches offline, sync or money, so each needs Peter's brief first (`CLAUDE.md`, Gate 11).

## 2. How it was checked

- **Real browser, real database code.** S1, S2, S3, S6 and S7 ran in Chrome with the app's own files, the same Firebase scripts the app loads (10.12.5) and this repo's `firestore.rules`, on local emulators with made-up houses. Weak signal was a connection that stays open and answers nothing.
- **The app with the repo's fake network** (`scripts/netfake.cjs`) for S4, S5 and S8, both with the app kept open and with it closed in between.
- **Trial fixes** for S1, S2, S3 and S5 were tried on a throwaway copy, to see that they stop the loss. None of that code is in this pull request.
- **The repo's own `app/sim.js`,** all four parts: 4,662 checks, all pass. The save fix from #531 holds.
- **Apple, WebKit and Firebase documentation,** listed at the end.

**Chrome is not an iPhone.** The bugs here are in the app's own logic, so the browser does not decide them. How often an iPhone triggers them is not measured. Section 7 says what only a real phone can show.

## 3. Findings

### S1. P0: photos added while another is uploading are never sent

**Where:** `CloudFiles.flush` `:8781` to `:8825`. It copies the list at `:8783` and writes that copy back at `:8819`. `queue` `:8714` adds to the same list in between. Sign-out deletes in `signOutDropFiles` `:3529`.

**Mechanism:**
1. The first photo joins the upload list and starts uploading. `flush` works from its own copy of the list.
2. More photos join the saved list while the first is on its way.
3. When the first finishes, `flush` saves its old copy over the list. The newer photos are no longer on it.
4. Nothing puts them back. The note still names them, so the phone that took them shows them as normal.

`rehome` (`:8760`) already waits for a running upload before it changes the list. `queue`, `forget`, `move` and `follow` do not.

**Repro:** Field Notes, Punch, add 3 photos about a second apart, send the note. Upload time is per photo.

| Time per upload | Photos on the server | Phone says | After closing and opening |
|---|---|---|---|
| 0.7 s | 3 of 3 | Saved · live | 3 of 3 |
| 1.5 s | **2 of 3** | Saved · live | 2 of 3 |
| 3 s | **1 of 3** | Saved · live | 1 of 3 |
| 6 s | **1 of 3** | Saved · live | 1 of 3 |

Signing out then asks nothing (`signOutUnsent()` is false) and removes the photos from the phone: 3 before, 0 after. In the last three rows that is the only copy.

**Impact:** the picture of a leak, a wall before drywall or a delivery note exists on one phone and nobody knows. The office sees a note with missing photos. It takes one person and slow signal, which is a normal day on a house.

**Safest fix:** when an upload pass ends, read the saved list again. Keep entries that were added since the pass began, drop entries that were taken off since, and update only the ones the pass handled. Apply the same rule to a changed folder for an entry. With the first two parts in place, 3 of 3 arrived at 6 seconds each. Then:
- **Bring back the lost ones.** Once per phone, list the photos and documents that are on the phone, named by a record this person made, and missing on the server, and put them back on the upload list. This must check the server first, so it never uploads a second copy.
- **Sign-out** should keep, and ask about, any file the server is not known to have.

**Check to add:** hold one upload open, add two more, remove one, let the first finish. The list must hold exactly the one left. **Risk:** low for the list. The recovery step needs a cap per open, so it does not flood a weak connection.

### S2. P1: a save stuck on one bar later replaces a newer edit

**Where:** `_pushOne`, the record save at `:7948`, the save for private details at `:7947`, the house save at `:7910`, and the crew link save in `pkPublishOne` `:20048`.

**Mechanism:** the app reads the server before it writes, so it can keep both versions. On one bar that check has already passed, so the write is handed to Firestore. Firestore stores it on the phone and sends it when it can, even after the app is closed and opened. It no longer looks at what is on the server. [Firebase says](https://firebase.google.com/docs/firestore/manage-data/enable-offline) the last write wins.

**Repro:** Dean and Pat both have one note open. Dean's connection hangs.

| Step | Server |
|---|---|
| Dean types "needs 3 new outlets". The pill says Saving… | old text |
| Pat, online, types "electrician booked Tuesday" | Pat's text |
| Dean's signal returns | **Dean's text only** |

Pat's words are gone from the server and from both phones. No "Your version" note, no message, and both say Saved. It is the same if Dean's app was closed in between. A daily log did the same: "inspector failed the footing, recheck Friday" was replaced.

**Control:** the same steps in airplane mode keep both. So the keep-both code is right, and the stuck write goes around it.

**Impact:** the newer, truer note disappears. The daily log is a record builders rely on in a dispute. The other record types use the same save, so this covers bookings, selections, costs and house details too (by code; notes and logs were run).

**Safest fix:** save a record in a Firestore transaction that reads the server's copy first. If another device changed it since this phone last saw it, stop, pull, and let the existing keep-both code decide. A transaction [fails with no connection](https://firebase.google.com/docs/firestore/manage-data/transactions), so nothing waits in Firestore's own list, and the app's saved copy stays the one outbox. In the trial, Pat's note stayed and Dean's was kept as "Your version". Give the transaction a time limit, and treat a timeout as unsent.

**Cost:** one extra read for each saved record, about $0.06 per 100,000. **Risk:** medium. Writes stuck on phones from an older version will still go out once. Roll it out for notes and logs first. **Check to add:** `scripts/netfake.cjs` already has `F.silent` for one bar. Add another phone's newer write while the first is held, for every record type.

### S3. P1: a full phone puts old notes back over newer ones

**Where:** `persistLocalOnly` `:9836` hides a failed save. `_saveBase` `:8257` still saves. `_loadBase` `:8255` trusts it at the next open.

**Mechanism:** the phone keeps two things: the house list, and small sync notes that say what the server last had. When storage is full, the large house list fails to save and the small sync notes still fit. At the next open the sync notes say "the server has Pat's version" and the house list holds the old one. The app reads that as an edit made on this phone and sends it.

**Repro:** storage filled to the limit. Pat rewrote 8 notes while Dean's phone was open. Dean closed the app, opened it and touched nothing. **5 of 8 notes went back to the old text for everyone.** No message, and the pill said Saved · live.

**Impact:** one phone silently undoes the team's work across a house. It is rare today. Safari allows about 5 MB for this kind of storage, and #540 measured about 1 million characters for 10 finished houses. It grows with every house, because finished houses stay on the phone (F7 of #540).

**Safest fix:** never save the sync notes unless the house list they describe was saved first. When the house list cannot be saved, show the same "out of space" message `persist` already shows (`:1160`). With the first part in place, all 8 of Pat's notes stayed.

**One caution:** in the lab, opening the app with storage 100% full also stopped Firebase itself from starting. So the message matters as much as the order. **Risk:** low to medium. After a failed save the phone pulls again, which is safe. **Check to add:** make the house list save fail once, change a record elsewhere, reopen, and require zero writes.

### S4. P1: money and details changed on two devices keep one version

**Where:** the keep-both test at `:8575` to `:8585` and `_keepBoth` `:8477`. They cover notes, daily logs, selections, and bookings only when the dates differ. Every other record is replaced by the server's copy. Gate code and parking are one record in `_siteRecSnap` `:8028`.

**Repro:** phone A changes a record with no signal, B changes the same record online, A reconnects. The result was the same with A kept open or closed.

| Record | A, offline | B, online | After | Told? |
|---|---|---|---|---|
| Draft invoice | adds a "field extra" line | adds an "office extra" line | A's line gone | no |
| Payment stage | amount to $2,500 | adds a bank note | A's amount gone | no |
| Budget line | $5,000 | changes another part | A's amount gone | no |
| Selection price | $900 | changes another part | A's price gone | no |
| Getting in | new gate code | changes parking | A's gate code gone | no |
| Permits | building approved | electrical approved | A's approval gone | no |
| Booking | adds a note | crew confirms | A's note gone | no |
| Cost | changes the amount | deletes it | A's edit gone | no |
| Cost | changes the amount | adds a note | A's amount gone | **yes** |

Stages done on two phones merged correctly.

**Impact:** a billed extra or a gate code vanishes, and the person who typed it saw Saved. In most rows the two people changed different parts, so there was no real conflict.

**Safest fix:** compare part by part, as the builder-only details already do (`_sitePrivSnap` `:8052`). If only one side changed a part, keep that change. If both changed the same part, keep the server's and write the builders-only "Your version" note. For invoices, compare line by line. Sent invoices and payments must keep their current rules.

**Known part:** when two people change the same house field, the code comments leave it as "a choice for Peter". This finding is mostly the other case, different parts of one record. **Risk:** medium, because it is money. **Check to add:** the table above, in `scripts/sync-props.test.js`.

### S5. P1: builder-only details stop merging once the app is closed

**Where:** `_loadBase` `:8255` brings back six of the sync notes and leaves out three: `pp`, `mkp` and `gone`. `_sitePrivSnap` `:8052` needs `pp` to merge.

**Repro:** A changes a crew phone number with no signal. B changes the contract total.

| | Crew phone | Contract total |
|---|---|---|
| A kept open | A's new number | B's new total |
| **A closed, then opened** | **old number** | B's new total |

No message either time. iPhones close background apps without asking, so the second row is common.

**Impact:** the crew gets called on an old number, or a contract change made in the field is dropped.

**Safest fix:** load all the fields that are saved. With `pp`, `mkp` and `gone` loaded, both changes survived. **Risk:** low. **Check to add:** `F.phone` in `scripts/netfake.cjs` puts the sync notes back whole, so the test never goes through `_loadBase`. It should, and then this fails on `main`.

### S6. P1: a half-written Field Note is lost when the app closes or updates

**Where:** the draft is in memory only (`_fnDraft` `:21153`) and holds words, not photos. The update reload (`:22107`) waits only for typed words.

**Repro 1, app closed by iOS:** a photo and "Beam over the stairs is cut 2 inches short", not sent yet. The app is closed in the background and opened. The sheet is empty, with no draft and no note.

**Repro 2, update:** a photo picked and no words typed yet. A new version arrives and the page reloads at once. The sheet and photo are gone. The app looks for an update each time it comes back on screen (`:22159`), and coming back from the camera is one of those times.

In both cases the photo file uploads, but no note names it, so nobody can find it.

**Impact:** the person has to notice, walk back and do it again. A photo taken from inside a web page is normally not in the iPhone's own Photos either (check on a real phone, section 7).

**Safest fix:** save the draft on the phone as it is typed: words, kind, house, room and photo names. Offer it back when Field Notes opens. Clear it on send and on sign-out, as `fnDraftClear` does now. Also hold the update reload while any sheet has a photo in it. **Risk:** low. The draft must belong to the login that typed it. **Check to add:** both repros.

### S7. P2: one failed opening of the photo store empties the upload list

**Where:** at start-up a failed open is ignored (`:22041`). `idbGet` (`:1128`) then answers "no photo", and `flush` takes that as gone and drops the entry (`:8796`).

**Repro:** one photo waiting, and the store fails to open once. Waiting goes from 1 to 0. At the next normal open the photo is on the phone, waiting is 0 and the pill says Saved · live.

**Impact:** same end as S1, by a rarer path. The failure is real on iPhones: WebKit has reports of the store failing to open or closing after time in the background, on iOS 17.4 and later and on 17.6 to 18.4 ([273827](https://bugs.webkit.org/show_bug.cgi?id=273827), [277615](https://bugs.webkit.org/show_bug.cgi?id=277615)). A fix landed in March 2026 ([309386](https://bugs.webkit.org/show_bug.cgi?id=309386)), and the reports do not name the iOS version that carries it.

If the store closes during use, every new photo says "Could not read that photo" until the app is closed. That one is at least visible.

**Safest fix:** treat "store not open" as "try later", and drop an entry only after a successful read finds nothing. Open the store again when it fails or closes. **Risk:** low. **Check to add:** make one open fail and require the list to be unchanged.

### S8. P2: losing the sign-in during a save forgets unsent edits

**Where:** `_saveBase` waits 400 ms (`:8257`). `disconnect` (`:8672`) clears the sync notes in memory and does not stop that wait.

**Repro:** a street and a finished stage were unsent. The sign-in dropped while an answer was on its way. The saved sync notes went from 727 characters to `{}`. After signing in again the server's older copy won: "9 New St" went back to "7 Lab Ln" and the stage was undone.

**Impact:** small, because the timing is narrow. All ordinary sign-in losses kept everything (section 5).

**Safest fix:** stop the wait in `disconnect`, and never save empty sync notes for a house still on the phone. **Risk:** low. **Check to add:** the repro.

## 4. Changes to the planned fixes

| Planned fix | Change | Why |
|---|---|---|
| **#540 F5** save the book fewer times | **Yes. Save the house list first and the sync notes last, together, and also when the app is hidden** | If the sync notes are saved first and iOS closes the app, the next open sends old notes over new ones, as in S3 |
| **#540 F6** open from the saved app first | **Yes. Do S6 first** | The newest version then arrives after the page is already in use, so a reload lands in the middle of work after each release |
| **#540 F3** offline crew page | **Yes. Its new worker must not reload while a form or photo is open, and must still read the answers and photos already saved on crew phones** (`plumb.pans.*`, `plumb.pdone.*`) | Same loss as S6, for crews |
| **#540 F2** stop rewriting links | **Yes. Compare with the server's copy, not only with what this phone remembers, and write links the S2 way** | A stuck link write can go out late with old dates. Today the rewrite at every open is what repairs it (by code, not run) |
| **#540 F7** finished houses | **Yes. Never skip a house with unsent edits or photos waiting. Do S3 before it** | A skipped house would hold unsent work nobody sees |
| **#540 F8** remember the Saved answer | **Small. Forget it when a save on the phone fails** | Otherwise it can say Saved after a failed save |
| #540 F1, F9, F10 | No change | No saved data is involved |
| #540 F4 | No change | Keep the reread when the app comes back on screen |
| #539 cleanup, #538 tests and CI | No change | Running `scripts/sync-props.test.js` in CI is more useful once the checks here are in it |

## 5. Second pass: what was dropped

Each finding was argued against from the code, the documentation and a second lab run. 17 candidates went in. 8 survived and 9 were dropped.

| Dropped | Why |
|---|---|
| An expired sign-in loses unsent work | **False.** A note edit, a new note, a cost, a contract total and a stage all survived signing in again, with no duplicates. S8 is the one narrow exception. Firebase sign-ins also [do not expire on a timer](https://firebase.google.com/docs/auth/admin/manage-sessions) |
| Two Safari tabs overwrite each other | The app listens for the other tab's saves (`:20910`) |
| A crew's answer is lost if the crew page closes while sending | The answer stays on the phone and sending it twice is harmless (`app/p.html:447`) |
| Safari clears a crew link's saved answers after 7 unused days | Needs a week unused with an unsent answer. Already known as C11 |
| An update mixes a new page with old code | The fallback is deliberate, and it needs signal to drop between two files |
| A change order on one bar looks stuck | It arrives, and the list shows it. The feature is not in use yet |
| A save is skipped when nothing seems changed (`:1155`) | Only when the text is identical |
| The pill says Saving… when there is no signal | Wording only. Nothing is lost |
| A save waits when no house is open | The app's own recovery sends it in about 8 seconds |

**Narrowed by the second pass:**
- **S1** does not happen when uploads finish before the next photo is added (0.7 s in the lab).
- **S2** does not happen in airplane mode, only when the connection hangs.
- **S3** first looked like it needed heavy use on the full phone. It needs only an open and a close.

**Already known and fixed,** so not repeated: false "Not saved" and lost questions (#531), photos that looked saved (C1), the first offline open (C5), Safari's 7-day clearing (C11).

## 6. Checked against the North Star

"Offline-first outbox; never last-write-wins; two phones editing the same record keep both versions."

| | S1 | S2 | S3 | S4 | S5 | S6 | S7 | S8 |
|---|---|---|---|---|---|---|---|---|
| Never overwrites or loses offline edits | yes | yes | yes | yes | yes | yes | yes | yes |
| Role privacy, money, history | same | better | same | better, needs care | same | draft tied to its login | same | same |
| Adds a screen, setting or words | no | no | reuses one message | reuses "Your version" | no | offers the draft back | no | no |
| Speed and cost | same | one read per save | same | same | same | same | same | same |
| Best practice: one outbox, read before write | yes | yes | yes | yes | yes | yes | yes | yes |
| Needs Peter's brief | yes | yes | yes | yes, with choices | yes | yes | yes | yes |

For home building, S1 and S2 matter most. Photos before drywall and the daily log cannot be made again later, and they settle disputes.

## 7. Not checked

- **A real iPhone.** Safari's engine could not be installed in the lab. How often iOS closes the app, and Safari's exact storage limit, are not measured.
- **The real photo storage service and its rules.** S1 used a stand-in that accepts uploads after a set time.
- **App Check,** and **the live project and its data.** So it is not known how many photos S1 has already stranded.

**Five steps on an iPhone,** with a made-up house and a second device signed in:

1. **S1:** on weak signal, open Field Notes, Punch, add 3 photos quickly and send. Wait for Saved, then count the photos on the second device.
2. **S6:** add a photo and some words, do not send, open several large apps, and come back.
3. **S6:** take a photo from inside the app, then look for it in the iPhone's Photos.
4. **S2:** on one bar, change a note. Change the same note on the second device. Walk back to good signal and look for "Your version".
5. **Past loss:** on a phone that has taken many jobsite photos, compare a few multi-photo notes with a second device **before signing out**.

A developer Mac can make weak signal repeatable with Apple's Network Link Conditioner.

## 8. Questions for the Grok and Claude Code harness

1. S1 is small. Can it go first, alone, with the recovery step as a second pull request?
2. Is F5 already being built? If so, does it save the house list before the sync notes?
3. S2: is there a record type where a write must go out with no read first? If so, name it, and keep that one as it is.
4. S4: which records come first? The suggestion is draft invoices, budget lines, gate code and permits.
5. Can `F.phone` in `scripts/netfake.cjs` go through `_loadBase`, so every test covers a closed app?

## Sources

- [WebKit: storage policy](https://webkit.org/?p=14403) (Safari 17, iOS 17)
- WebKit reports [273827](https://bugs.webkit.org/show_bug.cgi?id=273827), [277615](https://bugs.webkit.org/show_bug.cgi?id=277615), [309386](https://bugs.webkit.org/show_bug.cgi?id=309386)
- Firebase: [offline data](https://firebase.google.com/docs/firestore/manage-data/enable-offline), [transactions](https://firebase.google.com/docs/firestore/manage-data/transactions), [sign-in sessions](https://firebase.google.com/docs/auth/admin/manage-sessions)
