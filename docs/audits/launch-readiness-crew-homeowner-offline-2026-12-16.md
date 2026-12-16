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
