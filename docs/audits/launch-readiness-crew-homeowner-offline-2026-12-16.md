# Launch readiness: crew and homeowner, phones and offline (2026-12-16)

Area: what a crew and a homeowner hit on their own phones, on a bad signal and with none. Read against `main` at 3970771 (app 2.593.0). Two other audits run beside this one (builder, money, billing and QuickBooks among them), so builder-only and money screens are left to them except where a crew or homeowner phone touches them.

**What the earlier audits already cover for this Area.** Break-it run 4 (`RESULTS-BREAKIT-RUN4-OFFLINE.md`) proved notes, day logs, payments and voids made with no signal sync once, without loss, on the real SDK and emulator, and fixed note numbering, the full-phone save, the update that reloaded over typing, and the per-account photo queue. Its three open proposals have since landed: bookings keep both copies (`app/plumb.html:13551`), sign-out asks first while houses are unsent (`:8550`), and the K1 to K4 sync property failures are fixed (2.591.0 to 2.593.0, `docs/sync-statechart.md`). Run 1 and the 2.581.0 privacy fix took member emails off the house record. Run 5 (`RESULTS-BREAKIT-RUN5-CUSTOMER.md`) walked every crew and homeowner screen at 390 and 375 wide and fixed dates, trades, apostrophes and small taps. The iPhone layout check (`RESULTS-IPHONE-LAYOUT-CHECK.md`) now guards scroll, sheet and notch layout in CI. `BOOK-WALK.md`, `GOLD-RC.md` and `docs/customer-check.md` are walk scripts and a builder money check, with nothing open for this Area. **So this file does not repeat any of that.** It looks at what those runs did not reach: photos that have not left the phone, the very first open with no signal, what the server still hands a crew or homeowner phone that the screen hides, the homeowner's approval on one bar, and how the app behaves as a phone app (zoom, back button, notifications, storage).

## How this was checked

| Command | Result |
|---|---|
| `npm ci` (with `PUPPETEER_SKIP_DOWNLOAD=1`, no browser download) | installed, exit 0 |
| `npm run suppressions` | `suppressions: ok`, exit 0 |
| `npm run harness` | 1522 `ok` lines, 0 failures, exit 0 |
| `node scripts/workflowGuard.test.js` | `Workflow guard: PASS` |
| `npm run rules` (emulators, no secrets) | 1228 invariants and 22 documented gaps. Every Firestore line passed. 46 Storage "still allowed" lines failed here only: storage.rules line 25 (`firestore.get` from Storage) returned null in this sandbox. The same suite is green in CI on main (`Rules suite`, 4f5343e, 2026-12-16). Not a finding. The GAP lines it prints are used as evidence below. |
| `npm run props:sync` | started, no result before this file was finished (see Not covered) |
| `npm run sim` | not run, as asked |

Every finding says **Confirmed** (a file and line, or command output) or **Suspected** (from reading only). Nothing live was read or written, and no secret was opened.

## Findings

### C1. Photos still on the phone, but the pill says "Saved · live" and sign-out does not warn

- **What a crew hits:**
  1. In a basement with no signal, open the house and tap **Field Notes**.
  2. Take three photos, pick **Damage**, tap **Send to builder**. The pill reads **Offline · saved here**.
  3. Walk to the truck. One bar comes back. The note text goes up in a second and the pill turns **Saved · live**.
  4. The photos are larger and still waiting. The crew sees green, closes the app and drives off. Nothing on the phone says photos are still to send.
  5. The builder opens the note: the words, no photos. If the crew signs out at the end of the day (a shared truck phone), sign-out does not ask, and the photos wait for that login on that phone only.
- **Roles:** crew (Field Notes), homeowner (a concern or idea with a photo), builder (same pill).
- **Place:** the house.
- **Launch blocker.** Severity **high**: the photo is the evidence, and a green pill tells the person it is safe to stop.
- **Confirmed** from code:
  - `setSync` builds the pill from `Sync.unsentHouses()` only (`app/plumb.html:14925` to `14932`).
  - `unsentHouses` diffs the house records against the sync base and never looks at the upload list (`:12892` to `12899`).
  - `signOutUnsent` asks only `Sync.unsentHouses()` (`:8551`).
  - The upload list (`CloudFiles`, `plumb.uploadQueue`, `:13715` onward) has a badge only for a failed upload (`UPLOAD_FAILED`, `:24708`, `upFailHTML` `:6653`). There is no "waiting to send" state anywhere.
- **Files:** `app/plumb.html` (`setSync`, `signOutUnsent`, `CloudFiles`, the photo tile), `app/sim.js`.
- **Suggested fix (brief for Peter, offline):** add `CloudFiles.pendingMine()` (entries not done, not failed, this account's or no owner). While it is above 0: the pill reads "Sending 3 photos…" in place of **Saved · live**, the sign-out question also counts it, and the photo tile shows a small "Waiting to send" line. Flush the queue on `visibilitychange` to visible and on `online` (already done for `online`).
- **Acceptance test that fails first:** sim on `scripts/netfake.cjs`: offline, save a Field Note with a photo, let the record sync while Storage stays unreachable. Expect the pill not to be **Saved · live**, `signOutUnsent()` to be true and the tile to show the waiting line. On 2.593.0 all three fail.
- **Tier:** hard (offline).

### C2. A team-only Field Notes photo can be listed and opened by any crew and the homeowner

- **What a homeowner hits:** the builder posts a team-only note "Framer cut the beam short" with a photo. The homeowner app never shows it. But Storage lets the homeowner's login list the whole `photos` folder for the house and open any file in it, so anyone who opens the network tools, or a future screen that lists photos, sees the builder's private photo.
- **Roles:** homeowner and crew (data, not screen).
- **Place:** the house.
- **Launch blocker** by rule 2 in `CLAUDE.md` ("the server rules enforce it, not just the screen"). Severity **medium** (needs a technical person to see it).
- **Confirmed:** `npm run rules` prints these as documented gaps: `BREAK-IT 3 (run-1 L, verified): a crew lists every file name in a house's photos folder (team-only Field Notes photos too) and opens one` and `... a homeowner lists the photos folder too`. `storage.rules` treats `photos` as member-wide (comment above `match /live/sites/{siteId}/{kind}/{fileId}`).
- **Files:** `storage.rules`, `storage-next.rules`, `app/plumb.html` (`CloudFiles.path`, the Field Notes save), `rulescheck.js`.
- **Suggested fix (brief for Peter, rules):** do for photos what #5 did for documents: an audience folder (`photos-team` for share:false, `photos` for shared). New team-only photos go to `photos-team`, which only builders read. The note's share switch moves the file the way `CloudFiles.move` already moves a document. Separately, deny `list` on `photos` for crews and homeowners (they never need to list it; the app opens files by name).
- **Acceptance test:** turn the two GAP lines into INV lines: a homeowner `list` of `photos` DENIED, a crew `get` of a `photos-team` file DENIED, a builder `get` allowed. They fail on today's rules.
- **Tier:** hard (rules and Storage).

### C3. The house contract total rides on the record every crew phone downloads

- **What happens:** a crew opens the house. Its phone stores the house record, and the record holds `contractC`, the contract total. The crew screen never shows it, but it is on the crew's phone and readable through the API.
- **Roles:** crew (data, not screen). The homeowner may know the number already.
- **Place:** the house.
- **Launch blocker** by rule 2 ("crews never see money", enforced by the server). Severity **medium**.
- **Confirmed:** rules gap line `BREAK-IT 1: a crew reads the house doc, and with it meta.contractC (the contract total) ...` (run 1's L2, still open). `contractC` is a house field kept in the house record (`app/plumb.html:14304`, `:14314`, `drawContractC` `:15778`).
- **Files:** `app/plumb.html` (`metaOf`, `drawContract`, the docs listener `Sync._siteRecSnap`), `firestore.rules`, `firestore-next.rules`, `rulescheck.js`, `app/sim.js`.
- **Suggested fix (brief for Peter, sync and rules):** move it the way 2.526.0 moved the gate code: `contractC` rides `docs/site-money` with a builders-with-Money audience, `metaOf` strips it, a one-time workflow deletes it from existing house records. Coordinate with the money audit, which may own this field.
- **Acceptance test:** sim: `metaOf(p)` never contains `contractC`; rulescheck: a crew reading the house doc of a seeded house finds no `contractC` (GAP becomes INV).
- **Tier:** hard (sync, rules, money).

### C4. A homeowner's OK on one bar can hang, then land hours later or be refused out of sight

- **What a homeowner hits:**
  1. At the lot with one bar, open **Money**, open change order 3, tap **Approve**.
  2. The phone thinks it is online, so the app writes and waits for the server. Nothing on screen changes: no "Sending", no toast.
  3. The homeowner taps again (ignored, the button is busy) or closes the app.
  4. The approval sits in the phone's Firestore queue and goes up the next time the app opens with signal. If the builder changed the change order in between, the server refuses it, and the error lands on a page that no longer exists. The homeowner believes they approved. The builder sees no OK, or sees one arrive much later than it was given.
- **Role:** homeowner (also decline).
- **Place:** the house (Money).
- **Launch blocker.** Severity **medium to high**: it is a money OK.
- **Suspected** (read only): `CO.approve` checks only `navigator.onLine` (`CO.online`, `app/plumb.html:12323`), then `await`s a plain `set(...)` with no timeout and no visible pending state (`:12669` to `12677`; `_decline` the same at `:12681` to `12686`). With persistence on (`:12710`), an unacknowledged write stays queued across a reload.
- **Files:** `app/plumb.html` (`CO.approve`, `CO._decline`, `CO.fail`, the detail sheet), `app/sim.js`, `scripts/netfake.cjs`.
- **Suggested fix (brief for Peter, money and offline):** make an approval "now or not at all". Write it in a `runTransaction` (Firestore refuses a transaction with no server, so it never queues), show **Sending your OK…** on the button at once, and after about 10 seconds with no answer say "Your OK didn't go through. Get a bar of signal and tap Approve again." Same for decline and for the selection OK if it writes the same way.
- **Acceptance test:** netfake "connected but the server never answers": tap Approve. Expect a pending label within 1 second, the no-signal line by 12 seconds, and after a reload no approval in the outbox. On 2.593.0 the outbox still holds it.
- **Tier:** hard (money and offline).

### C5. The first open with no signal can start without sync, and stays that way after the signal returns

- **What a crew hits:**
  1. Day 1: the crew taps the builder's invite, signs in with signal, looks at the house once.
  2. Day 3: in a basement with no signal, the crew opens SitePlumb from the Home Screen.
  3. The app opens from the phone, but the sign-in and sync code (the Firebase scripts from gstatic.com) was never saved by SitePlumb's own offline copy. If the phone's ordinary web cache has dropped it, the app starts without it. The pill reads **On this device**, which sounds fine.
  4. The crew saves a note. Signal comes back. Nothing goes up: the app tries to connect, the scripts are still missing, and it gives up quietly until the app is closed fully and opened again.
  5. If the crew had signed out, the sign-in screen offers **Create account** and makes a device-only account that never syncs ("An account with this email already exists on this device" on the next try).
- **Roles:** crew and homeowner (anyone who opened the app only once with signal). Builders too.
- **Place:** the book and the house.
- **Polish to launch blocker,** depending on how often iOS drops the web cache. Severity **medium**.
- **Confirmed** (code), **Suspected** (how often it happens on a real phone):
  - The service worker saves only the app files and icons (`app/sw.js:4` to `13`, `SHELL`), not the six Firebase scripts.
  - The worker is registered on `load` (`app/plumb.html:25699` to `25700`), after the deferred Firebase scripts have loaded (`:1995` to `1997`), so the first visit's copies never pass through it. They are saved by the worker only on a second online open.
  - With no Firebase, `Sync._init` sets the pill to "local" (shown as **On this device**) (`:12705`, `:14933`). The `online` handler calls `Sync.init()` again, which fails the same way because the scripts were written into the page once at start (`:14976`).
  - The sign-in form falls back to device-only accounts when Firebase is missing (`:7889` to `7899`).
- **Files:** `app/sw.js`, `app/plumb.html` (boot, `Sync._init`, the `online` handler, `liveAuth`), `app/qa-smoke.js` or a new WebKit lane.
- **Suggested fix (brief for Peter, offline):** add the six `https://www.gstatic.com/firebasejs/10.12.5/...` scripts (and the Google Fonts stylesheet) to the worker's install list, so they are saved on the first visit. In a signed-in real account, when Firebase is missing say **Offline · saved here**, not **On this device**, and when the signal returns reload once (waiting for typing with the existing `swTypingOpen`). Never offer device-only sign-up in real mode.
- **Acceptance test:** Playwright WebKit: open the app once with network, clear the HTTP cache (not the worker cache), go offline, reload. Expect `typeof firebase !== 'undefined'`. Fails today.
- **Tier:** hard (offline, auth).

### C6. A crew link that is slow to clear the security check says "no longer available"

- **What a crew hits:** the crew taps a packet link in iMessage. Its in-app browser often fails the app security check on the first tries (HANDOFF.md, "Never map a permission-denied packet read to this link has expired"). After about 4 seconds of retries the page reads **This link is no longer available. Ask your builder if you still need it.** with no way to try again. The crew texts the builder that the link is broken; it was fine.
- **Role:** crew (guest link, no account).
- **Place:** the crew packet (`p.html`).
- **Polish, close to blocker** for first impressions. Severity **medium**.
- **Confirmed** (code): on an error the page retries 10 times 400 ms apart (`app/p.html:580`), then for `permission-denied` shows the "no longer available" line with no retry (`:582`, the second argument is `null`). A missing packet is a different branch (`:577` to `578`), so a refused read is never proof the link is gone.
- **Files:** `app/p.html`, its sim checks.
- **Suggested fix:** on `permission-denied` keep retrying quietly for the whole wait (20 s), then show "This link needs a connection to open. Get a bar of signal and tap Try again." with Try again, the same as the no-signal branch. Keep "no longer available" only for a packet that does not exist.
- **Acceptance test:** packet fixture whose first 12 reads throw `permission-denied` and the 13th succeeds: the packet paints. Today it shows "no longer available".
- **Tier:** normal (no rules change; guest page only).

### C7. Pinch zoom is turned off in the whole app

- **What an older builder, crew or homeowner hits:** small print on a spec line or a note cannot be pinched bigger. Photos can be zoomed in their own viewer, the rest cannot.
- **Roles:** everyone (the older-builder test).
- **Place:** the book, the house, the office.
- **Polish.** Severity **medium** for accessibility.
- **Confirmed:** `app/plumb.html:5` sets `maximum-scale=1.0, user-scalable=no`. Android honors it; iPhone Safari ignores it in the browser. Inputs use `--t-md` 15.5px (`:178`, `:517`, `:885`, `:1428`), which is why it was probably turned off: iPhone zooms into any box under 16px when tapped.
- **Files:** `app/plumb.html` (viewport line, input font size), `app/qa-iphone.js`.
- **Suggested fix:** drop `maximum-scale` and `user-scalable`, and give inputs, selects and textareas 16px. Check the pixel baselines on purpose.
- **Acceptance test:** qa-iphone: the viewport meta has no `user-scalable=no`, and every visible `input`, `select` and `textarea` has a computed font size of 16px or more.
- **Tier:** normal.

### C8. Android's back button leaves the app while a sheet is open

- **What a crew on Android hits:** opens a house, opens **Field Notes**, types half a note, taps the phone's Back button to close the sheet. The app closes (Home Screen app) or goes to the previous web page (browser). The typed words stay only if the app saved them.
- **Roles:** crew and homeowner on Android; anyone using the browser back swipe on iPhone in Safari.
- **Place:** every sheet.
- **Polish.** Severity **medium** (Android crews are common).
- **Confirmed:** there is no `popstate` or `pushState` in `app/plumb.html` (a search finds only `replaceState`, at `:8016`, `:8362`, `:8500`, `:20734`, which only clean the address bar).
- **Files:** `app/plumb.html` (the sheet open and close helpers, `SheetLock`), `app/qa-iphone.js` or `qa-smoke.js`.
- **Suggested fix:** when a sheet opens, add one history entry; `popstate` closes the top sheet (using the same close path as Done, so draft text is kept); a page change inside the house adds one entry too. Never more than one entry per sheet.
- **Acceptance test:** Playwright: open a house, open Field Notes, `page.goBack()`: the sheet is closed and the house page is still showing. Fails today (the page leaves).
- **Tier:** normal (real-phone check needed).

### C9. Notifications always open the home screen, not the thing they are about

- **What a homeowner hits:** a notice "Change order 3 needs your OK" arrives. Tapping it opens SitePlumb at home. The homeowner has to find the house, Money and the change order.
- **Roles:** homeowner and crew (a booking, a question).
- **Place:** all.
- **Polish.** Severity **low to medium**.
- **Confirmed:** every push carries one fixed link, `https://siteplumb.com/app/` (`functions/lib/push.js:82`), and the worker opens `./` on a tap (`app/sw.js:176` to `181`). The notice's `key` is sent but never used to open anything.
- **Files:** `functions/lib/push.js` (deploys Functions on merge), `app/sw.js`, `app/plumb.html` (a deep-link route on boot).
- **Suggested fix:** send `site` and a target (`co:<id>`, `bk:<id>`, `note:<id>`) in `data`, put them in the link as `?go=`, and route on boot after sign-in. A target the person cannot see opens the house only.
- **Acceptance test:** `functions/push.test.js`: the message carries the house and target; sim: boot with `?go=co:abc` as the homeowner opens the change order sheet.
- **Tier:** normal.

### C10. Every open house's photos are copied onto every member's phone and kept

- **What a crew hits:** a crew on 12 open houses gets every shared photo of every house downloaded to the phone in the background, 40 at a time, and kept until the house is finished. On cell data and an older phone that is a lot of storage. On a shared truck phone, the last login's photos stay on the phone after sign-out (the app does not show them, but they are in its storage).
- **Roles:** crew (most houses), homeowner, builder.
- **Place:** the house.
- **Polish.** Severity **low to medium**.
- **Confirmed:** `backfillPhotos` takes every photo of every house that is not finished (`app/plumb.html:6623` to `6645`, `todo.slice(0,40)` per pass, scheduled again). The photo store is one per phone (`indexedDB.open('plumb-photos',2)`, `:6419`), and `liveSignOut` does not clear it (`:8552` to `8577`).
- **Files:** `app/plumb.html` (`backfillPhotos`, `scheduleBackfill`, `liveSignOut`, `idb`).
- **Suggested fix (brief, offline):** back-fill only houses opened in the last 14 days and the house on screen, skip it on a metered or slow connection (`navigator.connection.saveData` or `effectiveType` 2g/3g), and on sign-out delete photos that are already up (keep only ones still waiting to send, per C1).
- **Acceptance test:** sim: a crew with 12 houses, 2 opened this week: back-fill asks only for those 2. Sign out: the photo store holds only waiting photos.
- **Tier:** hard (offline storage).

### C11. The app never asks the phone to keep its saved data

- **What a homeowner hits:** a homeowner who uses SitePlumb in Safari (not added to the Home Screen) and does not open it for a week or two can find themselves signed out, and anything still waiting on the phone is gone. iPhone Safari clears a site's saved data after about 7 days without a visit unless the site is on the Home Screen.
- **Roles:** homeowner mostly (opens rarely), crew in a browser.
- **Place:** all.
- **Polish.** Severity **low to medium**.
- **Confirmed** that the app never asks: `navigator.storage.persist()` appears only in the owner's developer panel (`app/plumb.html:25551`). **Suspected** how often it bites: it depends on Safari's rules for that phone.
- **Files:** `app/plumb.html` (after sign-in), the Home Screen helper.
- **Suggested fix:** after a real sign-in, call `navigator.storage.persist()` once (no prompt on most phones). For a homeowner in Safari who has not added the app, show the existing Home Screen helper once after their first approval or reply, not at sign-in.
- **Acceptance test:** sim: a real sign-in calls `persist()` once; the demo does not.
- **Tier:** small.

### C12. Words a crew or homeowner still sees that run 5's checks missed

- **Confirmed:**
  - The crew tour opens with "This is your contractor view" (`app/plumb.html:9450`). Run 5 listed it; it is still there because the recorded voice says it too.
  - The crew packet's no-signal line uses a straight apostrophe, "Your answer didn't go through" (`app/p.html:236`). Run 5's apostrophe check reads `plumb.html` only.
  - "We can't add that kind of file" (`DOC_TYPE_NO`, `app/plumb.html:24713`) has a straight apostrophe and shows to anyone adding a document.
- **Roles:** crew, homeowner. **Polish.** Severity **low**.
- **Suggested fix:** curly apostrophes; widen run 5's check to `app/p.html` and to the `const` strings; leave the tour line to Agency with a new recording.
- **Acceptance test:** the run-5 apostrophe check run over `p.html` fails on line 236 today.
- **Tier:** small.

### C13. Small taps run 5 left on homeowner and crew screens

- **Suspected** (still open per run 5's report, not measured again here): **Hide** on the homeowner's Money (35 by 38), calendar day cells (39), calendar arrows (36), the "How SitePlumb works" link (18 high). Run 5 left them because stretching them moves the layout.
- **Roles:** homeowner (Hide), crew (calendar). **Polish.** Severity **low**.
- **Suggested fix:** the existing `.hit44` tap area on Hide and the calendar arrows (no pixel change); day cells wait for the calendar redesign.
- **Acceptance test:** add the four controls to `app/qa-tapsize.js`; it fails today.
- **Tier:** small.

### Smaller things noticed (Suspected, from reading only)

- A homeowner on two houses who adds a photo to a concern or idea: the photo is queued under the house open in the book (`P().id`, `app/plumb.html:6614`), while the concern itself is saved to `clientProj()` (`:15083`). If those differ, the photo could go up under the other house. Worth one sim check before launch.
- Photos cannot be taken at all in a private Safari tab: `processPhoto` rejects when IndexedDB is missing (`:6422`), and the message the person sees is the general failed-photo line. Rare for crews, possible for a homeowner opening an invite in a private tab.
- Rules GAP lines in the same area (from `npm run rules`): a crew can still read money left on an unmigrated selection ("RESIDUAL"), and anyone holding a crew link can read the builder's account id (`createdBy`, BREAK-IT 3). Both are known and listed; they belong to the money and rules audits, so they are not counted here.

## Top 10 in fix order

Each line can be pasted as a long-run item.

1. **C1 Photos waiting to send look saved, and sign-out does not warn about them.** Tier hard (offline, sync). Files: `app/plumb.html` (`setSync`, `unsentHouses`, `signOutUnsent`, `CloudFiles`, the sync pill), `app/sim.js` or `app/qa-smoke.js` for the test. Needs Peter's yes on the brief.
2. **C4 A homeowner's OK on a change order can hang or vanish on one bar of signal.** Tier hard (money, sync). Files: `app/plumb.html` (`CO.approve`, `CO._decline`, `CO.online`), sim money tests. Needs Peter's yes; coordinate with the money audit.
3. **C2 Crews and homeowners can list and open team-only Field Notes photos in Storage.** Tier hard (rules). Files: `storage.rules`, `rulescheck.js`, `app/plumb.html` (photo path for team-only notes), a one-time move script for old photos. Needs Peter's yes and a rules publish.
4. **C3 The contract price rides on the house record crews download.** Tier hard (money, rules). Files: `app/plumb.html` (contract writes and reads, around `:14304`, `:14314`, `:15778`), `firestore.rules`, `rulescheck.js`, `functions/lib` if a move is needed. Needs Peter's yes; coordinate with the money audit.
5. **C5 First open with no signal can start without sync, and stays stuck after signal returns.** Tier hard (offline, auth). Files: `app/sw.js` (install list), `app/plumb.html` (boot, `Sync._init`, `online` handler, sign-in fallback), a WebKit test.
6. **C6 Crew packet links that are slow to clear the security check say "no longer available".** Tier normal. Files: `app/p.html`, its sim checks.
7. **C10 Photo back-fill copies every open house to every phone and keeps the last login's photos after sign-out.** Tier hard (offline storage). Files: `app/plumb.html` (`backfillPhotos`, `scheduleBackfill`, `liveSignOut`, `idb`). Do after C1 so waiting photos are never deleted.
8. **C11 The app never asks the phone to keep its data.** Tier small. Files: `app/plumb.html` (after sign-in), sim test.
9. **C8 Android Back closes the app while a sheet is open.** Tier normal. Files: `app/plumb.html` (sheet open and close helpers), a Playwright check. Needs a real Android check.
10. **C7 Pinch zoom is off in the whole app.** Tier normal. Files: `app/plumb.html` (viewport line, input font size), `app/qa-iphone.js` and pixel baselines.

Next after these: C9 notifications open the right thing (normal, `functions/lib/push.js`, `app/sw.js`, `app/plumb.html`), C12 words and apostrophes (small, `app/plumb.html`, `app/p.html`), C13 tap sizes (small, `app/plumb.html`, `app/qa-tapsize.js`).

**Why this order:** C1 and C4 can lose real work or a homeowner's yes without anyone noticing, which is the worst thing for trust in a pilot. C2 and C3 break CLAUDE.md rule 2 (crews never see money or team-only items) and need a rules publish, so they should go in the same publish. C5 is the one way a crew can end up quietly not syncing for a whole day. The rest are first-impression and comfort fixes.

## Not covered

- Nothing was tried on a real iPhone or Android phone, in a real basement, or with a real push notice. Every phone-only finding (C5 how often, C7 Android zoom, C8 Back, C9 taps, C11 Safari clearing data) needs a real-phone check.
- `npm run sim` was not run, by Peter's instruction. So nothing here was checked against the full simulated walk.
- The Storage half of `npm run rules` could not run in this sandbox (every Storage line stops at a "Null value error" on the cross-service lookup). Firestore lines all passed. The CI Rules check on main is green, so C2 rests on the GAP lines that print in both places.
- `npm run props:sync` was started and had printed nothing past its header when this file was finished; its result is not counted.
- No live data, accounts, settings or billing were read or changed. Billing screens a crew or homeowner might see (read-only houses after a lapse) were read in code only.
- Out of scope by the brief and not looked at: the "Not saved" pill fix, note-number clashes, deploys from non-main branches, qbCallback, in-app problem reports, estimating, takeoff, CRM, POs, time tracking and bill capture. The builder office and money areas belong to the other two audits.
- Two phones on one house at once was read in code (keep-both merge) but not run live.
- Accessibility beyond tap size and zoom (VoiceOver labels, contrast in sunlight) was not checked.

## Looks solid

- Bookings edited on two phones keep both versions (B1, `app/plumb.html:13551` to `13646`).
- Sign-out asks first when notes or changes have not been sent (`:8543` to `8556`). Photos are the gap (C1).
- An app update waits until nobody is typing (`swTypingOpen`, `:25665`).
- The photo queue is kept per account, so one login does not send another's photos (`_others`).
- Sending an invoice with no signal saves it as a draft instead of pretending it went (`:19454`).
- A homeowner's change order OK refuses outright when the phone knows it is offline. The gap is one bar of signal (C4).
- Read-only houses after a lapse tell crews and homeowners clearly that a change was not saved and is still on the phone (`:8225` to `8235`).
- The crew packet opens from the phone when there is no signal and says plainly when an answer needs a connection.
- The iPhone invite path to the Home Screen copies the invite link so the installed app can pick it up (`:20696` to `20712`).
- Push tokens are cleared on sign-out, so a shared phone stops getting the last person's notices.
- The service worker never saves Storage files or sign-in tokens (`swNoCache` in `app/sw.js`).
- Member emails are no longer on the house record crews download (`functions/lib/claimStamp.js:120` to `125`).
- Run 5's copy fixes are in, except the tour line in C12.
- `npm run harness` 1522 lines ok, `npm run suppressions` ok, workflow guard PASS, all Firestore rules lines pass.

## Fix plans for the top 3

These are plans only. Each touches offline, sync, money or rules, so each waits for Peter's yes before anyone starts.

### Plan for C1: photos waiting to send

Heads-up: tonight's "Not saved" pill fix also edits `setSync` (`app/plumb.html:14925` area). Start C1 after that lands, on a fresh branch from main, to avoid a clash.

1. **Write the failing tests first** (sim or `qa-smoke.js`): (a) signed-in crew, network off, add a photo, network on but Storage blocked: the pill must not read "Saved · live". (b) Same state, tap Sign out: the prompt must mention the waiting photo. Both fail today.
2. **Add one helper** to `CloudFiles`: `pendingMine()` returns the count of queue rows for the signed-in account that are not done and not failed (reuse the per-account filter already behind `_others`).
3. **Pill:** in `setSync`, beside the `unsentHouses()` check, treat `pendingMine() > 0` as still saving. Label "Sending 3 photos…" (count from the helper; words to Agency first, placeholder until they answer). Tapping it says the photos are kept on this phone and go up with signal.
4. **Wake the pill:** call `setSync(syncStatus)` when a queue row is added, finishes or fails, so the label moves without waiting for a house save.
5. **Sign-out:** in `signOutUnsent` (`:8551`), add the photo count to the existing warning, with the same Keep and Sign out anyway choices. Sign out anyway must keep the photo blobs in IndexedDB (they are per account already) so the same person signing back in still sends them.
6. **Send sooner:** on `visibilitychange` to visible and on `online`, run the queue once (one runner at a time; the queue already has a lock).
7. **Check:** `npm run harness`, `npm run suppressions`, the two new tests, the iPhone layout check for the longer pill label, then a real phone in airplane mode.
8. **Changelog line** in plain builder words, no apostrophes or semicolons, for example "The status pill now shows photos still waiting to send, and sign out warns about them".

### Plan for C4: a homeowner's OK on one bar of signal

1. **Write the failing test first** (sim money lane): homeowner taps Approve while the Firestore write is held for 15 seconds. Today the sheet shows nothing and the button can be tapped again after a reload. Expect a "Sending your OK…" state within 1 second and a clear line at 10 seconds.
2. **Show it is sending:** in `CO.approve` and `CO._decline` (`app/plumb.html:12669` to `12686`), set the row to a local "sending" state before the `await`, redraw the detail sheet with the button off and the words "Sending your OK…" (Agency words).
3. **Do not let it slip in later:** switch the plain `set()` to a `runTransaction` that reads the change order and writes only if it is still `sent` and still at the same `rev`. A transaction cannot be queued offline, so a write that cannot reach the server fails instead of landing hours later against a changed price.
4. **Time limit:** if the transaction has not finished in 10 seconds, show "No signal right now. Your OK has not gone yet. Try again with a bar of signal." and turn the button back on. If it later finishes anyway, the snapshot listener redraws it as approved, which is the true state.
5. **Rules:** check `firestore.rules` still allows the homeowner's write with the same fields inside a transaction (it should, the fields do not change). Run `npm run rules`; no publish needed if nothing in the rules changes.
6. **Coordinate** with the money audit chat before merging, since it may be changing the same function.
7. **Check:** harness, suppressions, the new sim test, then a real phone with Network Link Conditioner on "Very bad network".

### Plan for C2: team-only photos in Storage

1. **Write the failing rules lines first** in `rulescheck.js`: a crew and a homeowner on the house cannot list or read a file under the team-only photo folder. Today these print as GAP; turn them into must-deny lines. They fail.
2. **New folder for team-only photos:** when a Field Notes photo is added to a team-only note, upload it under a separate path (for example `sites/{site}/photos-team/{id}`) instead of the shared photos folder. The change is in the photo upload path in `app/plumb.html` (`processPhoto` and the `CloudFiles` row's path).
3. **Storage rules:** in `storage.rules`, allow read and list of `photos-team` only for the builder's own team (the same check the team-only notes use in `firestore.rules`), never crews or homeowners.
4. **Old photos:** a one-time script (dry run first, then write on Peter's word) copies existing team-only note photos to the new folder and removes the old copies. Do not delete anything until the copy is checked.
5. **Reading side:** team members' phones read team-only photos from the new path; the back-fill (C10) skips `photos-team` for crew and homeowner logins so they never even try.
6. **Check:** `npm run rules` on CI (the Storage half does not run in this sandbox), harness, then Peter publishes rules with the Publish workflow and checks MATCH. Do C3 in the same publish if it is ready.
