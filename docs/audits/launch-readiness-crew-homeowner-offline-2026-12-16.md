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
| `npm run props:sync` | started, see the end of this file |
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
