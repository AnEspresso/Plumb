# SitePlumb handoff

## Current state (October 2, 2026)

**v2.444.0 is live** at siteplumb.com/app. Main is the source of truth; the old `handoff` branch is retired.

**How work ships.** Every change is a small pull request on `AnEspresso/Plumb`. Bots never push to `main`, never merge, and never publish Firestore or Storage rules. Peter approves; Projects Manager merges. App PRs bump `PLUMB_VERSION`, `APP_VERSION`, `SW_CACHE_EXPECTED` and `CACHE` in `app/sw.js`, and keep `app/index.html` byte-identical to `app/plumb.html`.

**How rules ship (since Release D, 2.447.0).** `firestore.rules` and `storage.rules` go live only through the `Publish rules (Firestore + Storage)` workflow (`.github/workflows/deploy-rules.yml`): run by hand from `main`, the Rules suite runs first, then it waits for Peter's approval in the `rules-publish` environment, publishes both files together, and checks live matches the repo. Nobody pastes rules into the Firebase console any more, Storage included. `FIREBASE-rules-packets.txt` is history. The deploy key (`FIREBASE_RULES_DEPLOYER`, a service account) needs these roles: Firebase Rules Admin, Service Usage Consumer, Cloud Storage for Firebase Viewer, and Firebase Viewer. Firebase Viewer lets the deploy read the project's Firebase setup; without it the first publish failed with "Firebase Storage has not been set up".

**What the website serves.** The `Publish site` workflow (`.github/workflows/pages.yml`) builds the site from an allowlist in `scripts/build-site.sh` and deploys it to GitHub Pages. Only the marketing pages, `site.css`, images, icons, `CNAME`, the root retirement `sw.js`, and the app files a phone needs are public. Notes like this one, scripts, tests and old builds are not served. Pages must be set to deploy from **GitHub Actions** (repo Settings, Pages, Source). The old `publish/` folder of stale app copies is gone.

**Secrets.** Never write a password, token or key into any file in this repo, including notes, handoffs and walk scripts. Secrets live only in GitHub Secrets and in the untracked `.secrets/` folder. The App Check debug token is a secret too. The `Secret scan` workflow runs gitleaks with `.gitleaks.toml` on every push and pull request and fails if a new commit contains a credential.

**Testing.** In `app/`: `node sim.js` (jsdom, about 1045 checks) and `node qa.js` (real Chrome, 92 checks). CI runs them in `SitePlumb QA`; its `verify-live` job only passes after a merge has deployed.

**Recent versions** (newest first; `git log` has the full list):
- 2.547.0 Look-and-feel PR 2: App only: no rules or Functions change, no new copy. Reuses the 2.546.0 `body.own` Refined Paper tokens on the eight house pages (Photos, Documents, Crews, Items, Daily log, Permits, Progress, Selections: white panels on paper, joined 48px tracks for Documents filters / Open-Closed / All houses filters, every tap 48px, 12px corners), All houses (and the Decisions list on the same sheet), Edit houses and Add a house; the other segmented controls, bare bar buttons, fields and switch hit areas on the smaller owner sheets pick up the same layer. Icon sweep: `ICON.check` / `ICON.arrow` / `ICON.chev` / `ICON.out` line SVG (1.8 stroke) replace the text check, arrow and chevron glyphs on owner buttons and rows; the words are unchanged. One small state fix: the Items Open / Closed pill now follows the filter (`renderIssues`), so the black fill always shows the selection. Stretch: the crew and homeowner pages take the same tokens through their own `body.shell` scope (`setShellScope`, set by `showSubView` / `showClientView`, cleared by the owner book and sign-out; its CSS is a separate `<style id="shellScope">` block), with the House-sheet panels, 48px taps and white fields; no auth, session or invite logic touched. Guest packet (`p.html`) and sign-in / welcome / Example intro are untouched (every `body.own` and `body.shell` rule is scoped, so they keep today's look). Style pass on the same PR (Peter's 2.546.0 screenshots, visual only, no Copy change): house stage cards (line icons for the window date and "House ready", full-width buttons, no leading dot), one black primary Add button on the four house pages, one plain-white search field, one ink for Documents visibility labels, Permits as one panel with a wrapping inbox address and standard Copy / Open portal / How to forward emails buttons, Add a crew gap and equal Done / Save widths, a 1px `#D3CAB8` edge under the house header, Settings Replay the tour as a ruled row in the panel and the version line as the number only (`2.547.0`, never the internal PR name), the Add a house flow dismisses as one 48px 12px bar button (`.flow-dismiss`, words unchanged), People joined black track plus ink section titles plus live (not faded) portal-calendar rows, Decisions filter on one row, setup-wizard button room, Find a house (serif title, white list, Done bar), Privacy & legal rows in a white panel, Selection templates white Build style cards, Idle & Plan ahead scrolling with the sheet (no inner scroll box) with white Plan ahead cards, Invoice alerts line chevron, Report a problem line icons (`ICON.cal` / `ICON.megaphone` / `ICON.bug` / `ICON.bulb`). The floating gear (`#devDot`) and the Settings dev rows are untouched.
- 2.546.0 Look-and-feel PR 1: App only: no rules or Functions change. Owner-scope (`body.own`) Refined Paper tokens plus the six daily screens: House sheet, Schedule/Calendar, Money, Settings, Field Notes, and Company. Serif 24px titles, white panels on warm paper, 48px buttons with 12px corners (Peter, 12/1), one joined black-fill tab control, taps ≥48px, line-SVG icons on these screens. No new customer copy; Settings “Extra large” fits on one line. 2.538–2.543 scroll, SheetLock, bounce, House-return and Schedule tab logic unchanged. Crew, homeowner, and sign-in shells, plus house pages and the remaining owner screens, wait for PR 2. Ready for Peter's merge approval. Independent of held PR #151.
- 2.545.0 Home needs-you counts: App only: no rules or Functions change. One needs-you list (`nyBook`: every house's own rows plus true cross-house items like Double-booked) now feeds the All houses hero, the Needs you panel and All N, the Needs you inbox, and the per-house pills. Cause: `_nyIssues` kept only the first three On deck, not booked rows book-wide (so All N and the pills split) and `allNyPreview` counted only pri<=1 (so On deck only read Nothing urgent); `nyCardBits` also cut to two rows with no sign of more. The cap is gone, the hero reads N need you now for the whole list, and a card with more than two rows adds a `[+N more]` placeholder row that opens the house (copy for Agency to word). The Needs you inbox smart tab now falls back to the first rows instead of Nothing urgent. Next packet (`packetWait`) is a separate path and is in no count. Ready for Peter's merge approval. Independent of held PR #151.
- 2.544.0 Owner home Refined Paper: App only: no rules or Functions change, no new copy (only the middle dot in the Next packet title became a line break). Peter chose Direction A on 12/1. The owner book (`#overview`) now has white grouped panels (Next packet, Needs you, Coming up), 70x56 Company and Settings tiles, Find a street and Edit on one row over a full-width three-way sort, a dark All houses bar, house cards with a clay count pill on the address line and a 5px clay rail, SVG chevrons, and a 64px Field Notes bar with a line camera. Every rule hangs off `#overview` (the type tokens are re-set there, smallest text 14px, and still follow Settings > Text size). `qa.js` Field Notes mark check is now 28px (the 82x56 picture is gone). Ready for Peter's merge approval.
- 2.543.0 Schedule keep-house from a house only: App only: no rules or Functions change, no new copy. `calTabHouse` is now remembered only when `fromTheHouse()`; from Settings a pick shows the street but All houses and Free crews turn the middle tab back to Pick a house (2.541.0 behavior). From a house stays as 2.542.0.
- 2.542.0 Schedule tab keeps the house: App only: no rules or Functions change, no new copy. The middle Schedule tab remembers its house (`calTabHouse`) independently of the All houses filter, so from a house (or after a pick from Settings) All houses and Free crews leave it as the street; tapping it returns to that house. A fresh Schedule from Settings still starts at Pick a house. Ready for Peter's merge approval.
- 2.541.0 Schedule house tab and subline: App only: no rules or Functions change. The middle Schedule tab with no house picked now says Pick a house (was One house) and opens the house picker; with a house it stays the street only, cut with an ellipsis if too wide. The subline under Schedule follows the tab: All houses, the full address, or Free crews (shown, with the Free crews tab picked, while the Idle & Plan Ahead sheet is open over the Schedule; no new calendar mode). Agency 11/30. Ready for Peter's merge approval.
- 2.540.0 Schedule title and House return spot: App only: no rules or Functions change. Calendar and Schedule are one design: the page title is Schedule from Settings and from a house, and the All houses / house / Free crews tab row shows on both (the house tab is already picked from a house). The Settings row Trades Calendar is now Schedule, with the subline Every house and crew on one calendar (Agency 11/30). Coming back with House now reopens the house sheet at the exact spot you left (the save and restore pointed at the old `#houseBody`; they now read the sheet's `.sheet-body`), and if the sheet got shorter the tile you came from is scrolled into view. From a house, All houses leaves that house but the way out still says House and reopens the house sheet. Ready for Peter's merge approval.
- 2.539.0 Sheet and page scroll consistency: App only: no rules or Functions change. The shared `SheetLock` now also covers the Field Notes / New entry sheet (rebuilt with a fixed title and buttons and a scrolling middle; swipe down to close only from the grip, so a pull on the body no longer closes or undocks it), Calendar and Schedule (the All houses / house / Free crews tabs now sit in the fixed head), the house pages behind each house sheet tile (header and House bar fixed, only the page scrolls), and the crew and homeowner pages. A swipe that starts on a text box is no longer let through blindly; only a focused box that is selecting is left alone. `contain` on `.sv-body`, `#guestScrim`, `.login`; removed from `.idle-scroll` and `.jc-feed-box`. Ready for Peter's merge approval.
- 2.538.0 Shared sheet scroll lock and bounce: App only: no rules or Functions change. One scroll guard (`SheetLock`) now covers every sheet and replaces the invoice-only `InvLock`: a swipe that starts inside something that scrolls is left to iPhone Safari (so the invoice bounces at both ends again), and a swipe that starts on the dim area, title or foot is cancelled so the page behind never moves or latches. Shared CSS `contain` on `.sheet-body` and `.pmodal`; `resetModalScroll` now resets `.sheet-body`. Crew, homeowner and calendar pages and nested lists are left for 2.539.0 after Peter checks this on the phone.
- 2.537.0 Invoice sheet scroll lock on iPhone Safari: App only: no rules or Functions change. While the invoice sheet is open, a swipe that starts on the dim area, the title or the foot can no longer move the page behind (a touchmove guard cancels any swipe the sheet cannot scroll, and the page spot is put back on close). Second fix after 2.535.0.
- 2.535.0 Monday cleanup: App only: no rules or Functions change. With the invoice sheet open a swipe moves only the invoice (the page behind stops scrolling), the Invoice total follows a custom line as it is typed (it showed $0.00 until a save), and two flaky sim.js checks are steady (the offline-packet price scan no longer trips on a timestamp, and the selection-proof checks wait for the write to finish).
- 2.534.0 Homeowner entry: App only: no rules or Functions change. From the builder's text link a homeowner joins in fewer steps: the invite banner now leads with Join now (make the account right in the browser; the home-screen copy only needs a sign-in), I have an invite code opens the box and pastes in one tap and pulls the PB- code out of a whole pasted text, an invited signup skips the confirm-password box, and homeowners.html says the same order.
- 2.533.0 Polish: App only: no rules or Functions change. A crew can reopen an already-opened packet link with no signal (a crew-safe copy kept on the phone, with no money in it), the builder can enter the house contract total so the Draw schedule Contract line works, marking a selection Ordered without the homeowner's OK now asks first, and a deleted selection's number is never reused (it showed an old Earlier OK on a new selection).
- 2.532.0 Approvals on record: a homeowner's selection OK now keeps the agreed price (in cents), who, and the server time in a new `selok` record. App only: no rules or Functions change; the rules are a separate draft PR.
- 2.531.0 Download this house: a printable house record (builder copy and homeowner copy) and a money spreadsheet. Builder: house page; homeowner: Home tab. App only: no rules or Functions change.
- 2.530.0 Bad signal: every house with unsent changes goes up when signal returns, and the pill says Saved · live only when that is true. Two phones on one note, selection or daily log no longer replace each other silently. App only: no rules or Functions change.
- 2.529.0 Simple Draws v1: a Draw schedule row on Money; a stage becomes an ordinary invoice with one tap (Bill this stage). Dollars only, builder only, no homeowner schedule. **Needs the separate rules PR (draws collection) published by Peter after this is live;** until then a stage says Not saved and the app loads clean for every role. A stage keeps its own history lines (stage.hist).
- 2.444.0 says what is missing before packet sign-off, how to turn notifications back on, and where an invite goes.
- 2.443.0 plain words for invite and sign-in errors; Agency's invite message rewrites.
- 2.442.0 text the install packet in one tap, even before the crew is booked.
- 2.441.0 People opens up in the example build; signed-in accounts can enter an invite code.
- 2.440.0 Field Notes opens on the house you are at; Pin this house here.
- 2.435.0 a phone that was closed pulls first and no longer writes its old copy over newer edits.
- 2.434.0 Crew, not Sub, everywhere the app shows it.
- 2.433.0 the app links back to the site.
- 2.432.0 the calendar button says Open calendar.
- 2.429.0 an invited crew sees their own bookings.

## 2.532.0 - Approvals on record (November 26, 2026)

**What changed.** When a homeowner approves a selection on a real house, the phone now sends one batch: the same `sel` write as before (only `approved`, `approvedAt`, `signed`) plus a new `selok` record in `sites/<id>/selok`. The record holds `priceC` (integer cents, credits negative), `allowanceC` when there is one, `approvedBy`, a snapshot of item / cat / room / spec / specCustom, and the usual stamp (`byUid`, server `at`, `appV`, `tappedAt`). Its id is `{selId}-{tappedAt}`, and `tappedAt` is the `sel.approvedAt`, which is how the current OK is found. Nothing is added to `sel`. Removing an OK is still one `sel` write and leaves the proof alone; a re-approve after a price change writes a new record.

**Safe before the rules.** If the batch is refused (`selok` not allowed yet) the phone falls back once to the old `sel`-only write, so approving works exactly as before. A refused listener stays quiet. After the rules are published that fallback is refused too: the homeowner sees "Not approved yet." (with "the price may have just changed" on a priced selection) and nothing looks saved.

**Choices (Peter, 11/26/2026).** 1A: after the rules publish, a bare OK without its `selok` is refused. 2A: earlier agreements are always kept, and show only as a quiet "Earlier OK" line on the **builder copy** of the house record. The homeowner copy, the builder's Signed sheet and crews never show them. `SELOK` is a read-only cache like `HIST` (never in `SYNC_COLLS`); only the homeowner and builders with Money subscribe.

**Showing it.** The Signed sheet adds agreed price, allowance and recorded time for the current OK. The house record shows "agreed X" (plus "now Y" if the price moved) and says "could not be loaded" if the list is missing on a live house.

**This PR is app only.** No rules, storage or Functions files. A separate **draft** rules PR adds the locked `selok` collection and the bare-OK refusal. Peter merges it and runs Publish rules only after 2.532.0 is confirmed live. Honest limits: the builder can still write `sel.approved` itself, and the `spec` snapshot is not cross-checked against the live spec.

**Still to do.** A short real-phone check on the installed app: approve, remove, approve again, then open the house record. `selok` records cannot be deleted, so use a clearly named QA selection.

## 2.531.0 - Download this house (November 26, 2026)

**What changed.** A quiet **Download this house** button. Builder: bottom of the house page, next to "Mark house finished", only for the owner or a Team member with Money (Invoices) on and only on a house where this phone is the builder. It opens a small sheet with three rows: **House record, my copy** (everything, with the money, banner "Builder copy... Not for the homeowner."), **House record, homeowner copy** and **Money spreadsheet (.csv)**. Homeowner: bottom of the Home tab, under Raise a concern / Share an idea; it goes straight to the print view with the homeowner copy. Crew, and Team with Money off, get no button. The record opens in the existing print view (`#invPrintView`, Done and Print / Save as PDF); the spreadsheet goes through `_csvShare`. One quiet footer line at the end: "Builders: see how SitePlumb works at siteplumb.com". `privacy.html` now says to tap Download this house, and that photos and files still need an email. App only: no Firestore, Storage or Functions change, nothing for Peter to publish.

**Option A (Peter decided 11/26/2026).** The builder sheet offers both the builder copy and the homeowner copy. The homeowner copy is the same function the homeowner's own button uses (`houseExportParts(p,'client')`), so the two cannot disagree.

**The safety rule is in code.** `houseExportParts` picks the reader from the session and `siteRoleFor(p)`; a homeowner, or a phone that is not the builder on that house, always gets the homeowner subset. Job costs, budget lines and margins are never read. Change orders and invoices that have not loaded say so ("could not be loaded. Try again with signal.") instead of printing nothing; the spreadsheet refuses to save a short copy. The "made by" line uses `orgPrefs().company` when set.

**Left alone.** The account-delete screen itself (the Privacy page carries the "download first" words). No photo or file ZIP, no JSON, no whole-book download.

**Still to do.** A short real-phone check: iPhone Safari and the installed app, Print / Save as PDF then Save to Files on a house with many items (no row cut across pages, footer last), the spreadsheet share sheet, and a Team (Money off) phone and a crew phone showing no button.

## 2.530.0 - Bad signal (November 26, 2026)

**What changed.** An edit made with no signal now remembers its house. When signal returns, or the app comes back to the front, every house is pushed, not just the one on screen (a push of a house with nothing new does nothing). The public pages (`pitch-a.html`, `switch.html`) now say notes and photos work with no signal and that sending an invoice and a homeowner's approval wait for a bar of signal. `.gitignore` now lists `.secrets/`. App only: no Firestore, Storage or Functions change, nothing for Peter to publish.

**The pill rule.** `setSync` is the only place that picks the words. "Saved · live" shows only when no real house still differs from the server (`Sync.unsentHouses()`, asked only at that moment because it fingerprints every record). Otherwise "Saving…". No signal says "Offline · saved here". A save the server refused says "Not saved" first. A house the server no longer lists does not count. If houses are still unsent after a push pass, it retries about 8 seconds later, three times at most, then says "Offline · saved here".

**The conflict rule (Option A, Peter decided 11/26/2026).** When a server copy is about to replace a record this phone has unsent changes on, and the two differ, nothing is dropped. A daily log keeps both texts, the server's first, with the writer's name on this phone's; if one holds the other, the longer stays. A note or selection: the server copy wins, and this phone's version is saved as a new Field Note starting "Your version:" with a toast. A shared photo is left off that copy and the note says so (`Sync._keepBoth`, called from `_attachColls`).

**Still to do.** `scripts/bad-signal-walk.mjs` is the live two-phone check, run by hand after the release is live. A real iPhone in airplane mode and a no-bars basement is still worth doing once.

## History (older entries, kept for context)

**v2.428.0 is live.** A claim writes the house. The status line tells the truth. Delete lives under Privacy. A stale crew link says the old confirm does not count. Overlay stayed out. Capture stays. Same texted link. Field Note assist stays parked until this stamp is the one phones trust.

**v2.427.0 is live.** House sits at the bottom of every homeowner page. A–Z is Cottage before Elmhurst, by the street, not the number. Overlay stayed out. Capture stays. Same texted link.

**v2.426.0 is live.** A homeowner stays a homeowner — Selections is not a dead end, Settings is not Company, and signing back in does not empty the book. Overlay stayed out. Capture stays. Same texted link.

**v2.425.0 is live.** Saving is one house, not the whole book. A homeowner keeps their hat after sign out. Another phone cannot overwrite who lives there. Overlay stayed out. Capture stays. Same texted link.

**v2.424.0 is live.** The house you add is the house you open. A homeowner waits on screen until the builder shares it, and joining them publishes every house, not just the one in front of you. Overlay stayed out. Capture stays. Same texted link.

**v2.423.0 is live.** Sign out and delete account return you to the door. Homeowners and crew still join with an invite — they are not a company role. Overlay stayed out. Capture stays. Same texted link.

**v2.421.0 is live.** Confirm sits above the sheet that asked for it — Field Notes delete is no longer behind the note. Closing a question or booking from Needs You returns to that list. Privacy from Legal returns to Legal; from the door it does not. After a spec change, the old→new line and the crew hold stay until both have signed. Overlay stayed out. Capture stays. Same texted link.





**v2.418.0 is live.** Homeowner: decisions first, money folded. Status strip and Selections are the work. Costs & payments sit under The rest of this house, and on Selections they stay closed until tapped. Invoice OK stays a decision. Field Notes stay. Overlay stayed out.



**v2.417.0 is live.** Build brief on the house: what matters most, the look, and the tradeoffs. Builder and homeowner write it. Crew reads it. It rides the house to every phone. Specs and sign-off stay put. Field Notes stay. Overlay stayed out.

**v2.416.0** Crew confirms the current packet, records what was installed, and the builder verifies. Spec changes drop confirm the same way they drop sign-off. Dates, prices, and notes do not. Same texted link stays live. Field Notes stay. Overlay stayed out. Guest confirm on a texted link is live (packet rules published).

**v2.415.0** Home features the next packet; Needs you and Field Notes stay. Packet shows spec diffs. Sign-off drops on required details, add/remove selection, and packet-doc change — not on dates, prices, or notes.

**PARKED 2026-09-15 — Astra workspace overlay, do not merge.** Peter + Astra + Grok agreed: keep the workflow, put it in *this* app, retire the overlay. Preview was https://siteplumb-qa.pmgottschalk.chatgpt.site/workspace-20260910/ (2.416 + workspace.js). Not a replacement PWA. Not a second brand.

GitHub (read only, do not merge):
- `codex/siteplumb-communication-loop-qa` @ `051b2a82` — pre-overlay engine (key, diff, withdraw, holds, link/retry). **No clean whole-commit lift** — those commits also mix finance UI, QA infra, and date/doc hashing we do not want.
- `codex/staging-recovery-appcheck` @ `cab87fa` — overlay + `qa/staging/`. Staging is a **spec**, not a deploy.
- `main` is 2.428.0.

Regressions Astra named (existing-app suite, not staging-security tests):
- QA branch: **29**.
- Staging-recovery source: **34** = those 29 + 5 access-loss (in-app + standalone guest, missing + permission-denied, plus cache/transient must not revoke).

Steal later, into paper/oak/clay, phone-first, capture stays:
1. Home = one next packet; other urgent work still discoverable. **Shipped 2.415.**
2. Revision integrity: instruction snapshot + approvals **shipped 2.415**; crew ack / evidence / verify **shipped 2.416 (client)**; server-enforced **shipped 2.419**.
3. Durable build brief (priorities, look, tradeoffs) across devices. **Shipped 2.417 (on the house, synced).**
4. Homeowner: decisions first, money folded. **Shipped 2.418.**
5. AI / performance tradeoffs only when they remove work.

Fingerprint boundary (broader is not better):
- DROP sign-off and crew confirm: required install details; add/remove a selection on that packet; packet-doc replace/revision bump.
- DO NOT drop: booking dates/crew/expiry; prices/invoices; field notes; optional unused specs; brief; admin audience.
Same texted link still republishes live specs. Sign-off and confirm are what fall away.
When un-parked: port behaviors against **our tree**, do not cherry-pick their commits. Next: AI only when it removes work. Guest packet work is published; confirm is bound to current specs.



Do not merge workspace.js / workspace.css. Do not hide #ovCapture. Do not reskin sage. Do not deploy qa/staging as-is.

---

**v2.414.0 ready to ship.** Can't mark Installed without homeowner sign-off. Spec changes drop packet signatures. Guest packet stays live; sign-off no longer applies.
















































**v2.383.0 is live.** Calendar House is top left. Money lost the extra dark Done. All houses timestamps stay one line: Aug 31 · 1:07p.


**v2.382.0 is live.** Field Notes chips center their words. Site and sub say house and crew when they mean the build or the worker. Trade, build, street, on site, Home Screen, and Site super stay.


**v2.381.0 is live.** Password reset and welcome have the same sheet handle. Chips and segs are 48px.


**v2.380.0 is live.** Headings use .sec, not eyebrow. Form labels use .meta. Guest packet and calendar rooms untouched.


**v2.379.0 is live.** Guest packet uses the system. Rows, one primary, same tokens. Under 50 KB. App Check order unchanged. Calendar More stays secondary.


**v2.378.0 is live.** Crew sheet Save is the primary. Cancel is gone. Idle is rows, header Done only.


**v2.377.0 is live.** Person sheet uses one primary: Open packet. Edit is quiet. Header Done stays. Foot Done is gone.


**v2.376.0 is live.** Calendar banners follow the month you’re on. Schedule someone follows the house on that day.


**v2.375.0 is live.** Day sheet follows this house. Free this day is this house’s crews. One dark button: Schedule someone this day. Header Done stays. Invite is a quiet line, not a pink box.


**v2.374.0 is live.** House calendar drops the company idle count. All houses still shows who is idle this month.


**v2.373.0 is live.** Calendar flags follow this house. Banners and the red wash stay off other jobs when you are on one house. All houses still shows the portfolio.


**v2.372.0 is live.** Calendar has one primary: Schedule a crew. Leftovers live in More. Booking sheet is Schedule a crew, packet is a row, Save is the dark button, no pink card.


**v2.371.0 is live.** Packet dark button follows the calendar: Schedule this crew when there are no dates, Text this link when there are. Not booked is said once. Empty-truck line stays off when specs are already on the truck.


**v2.370.0 is live.** Packet uses rows and one primary. Text this link when booked, Schedule this crew when not. Leftovers live in More. Pink still-open box is gone. Same taps.


**v2.369.0 is live.** Money leftovers live in More. Even lines have no leftover aside. Packet is on the person, not the crew row. Documents Add sits above search. Everyone is clay only when mixed.


**v2.368.0 is live.** Documents, Crews, Settings and Photos use rows and one primary. Sign out is danger. Same taps.


**v2.367.0 is live.** Field Notes mark is 82x56 and readable on the dark button. Words, fill, place, and tap stay.

**v2.366.0 is live.** Field Notes on the book is a full-width primary: the camera mark plus Write a field note. Same tap, same place under Needs you.


**v2.365.0 is live.** Money hero (projected vs budget) and a calmer home screen. Log a cost is the one primary. More opens a choice sheet. Needs you is three rows then All N. Field Notes card stays after Needs you. Seed v20.


**v2.364.0 is live.** One sheet on every overlay, three button roles, sentence-case sections, house/crew words, five named z layers. Rem type folded into --t-*. Old class names kept as aliases for JS.

**v2.363.0 is live.** Design tokens and inline styles folded into the system. ui-system.css is the last style block. Literal font-size, spacing, radius, and hex in the old CSS now use tokens. Inline style attributes dropped from 926 to 59.

**v2.362.0 is live.** Audit 7: parity restored (always `cp index.html plumb.html` last), tour mute handler, clipboard promises, stale tests, guest packet page `app/p.html` (25 KB), house/crew words, Needs You cap, trapError on money/sync/packet.

**v2.361.0 is live.** Packet hint is one line, under the field, not overlapping Unassigned.

**v2.360.0 is live.** Packet is the one trade control on Edit item. File to a trade is gone. After Field Notes, Which packet? still asks once.

**v2.359.0 is live.** Edit item: tap a change to see that earlier version (Save puts it back). Each chip group shows two options plus …. Empty photo is a short Add a photo row.

**v2.358.0 is live.** Tap a Still-open item → Open / Closed list. Check mark closes it. Tap the row to edit. Each save logs who, when, and what changed.

**The Expectation (live).** Title capitalized. Three first-person lines. SitePlumb is that book.

**The Expectation copy (live).** Title case. Partnership line. Homeowner / Builder / Trades as specified.

**The expectation type (live).** Title is large. Body under it is small.

**First screen is grand (live).** House and SitePlumb type scaled up. The expectation is the next section.

**The expectation (live).** Homeowner, builder, trades — three lines. SitePlumb is that book.

**Offer on the home page (live).** Same words as the hero: Free Zoom video chat setup. First house only.

**Homepage format (live).** No “say goodbye.” Gold only on Plumb. What you get / The first hour eyebrows. Limits: not yet. Money: signed for, paid.

**Opener last beat (live).** The expectation — partnership, vision, the book on time. No fake quote.

**Opener restack (live).** Eyebrow under the house line. Organized weeks. One Plumb Truth. Say goodbye to miscommunication. One source. Homeowner Partner quote.

**Homeowner Partner quote (live).** Partnership. SitePlumb asks. Direct line to my vision.

**Hero is one button (live).** Free Zoom video chat setup¹. First house only. Example book stays in the nav.

**Site opener is live.** Stillwork is gone. Organized weeks. Plumb jobs. Plumb Truth + The Homeowner Partner. Say goodbye to miscommunication. Gold only on Plumb, not SitePlumb.

**v2.357.0 is live.** From a house, Schedule is Schedule (no All sites chip). Money: Budget, Signed for, Paid, On an invoice, They paid, Still due — sentence case, not ALL CAPS.

**v2.356.0 is live.** Packet from a house: ‹ House, not Got it. Book a crew has Cancel. Escape closes Field Notes. Homeowner Schedule back is ‹ House.

**PIN — Ink 2.355 consider 2+3 (do later).** House Schedule title Trades Calendar + All sites chip. Money ledger words. Not this pass.

**Site offer + compare (live).** Free is its own line with *1. How it works has air. Compare: core features sage, not-yet ink, competitor pain clay. No dollar range.

**Site film polish (live with 2.355.0).** Frame 1 caption is the book. Coming up is labeled. The rest lists all seven doors.

**v2.355.0 is live.** Demo does not toast out of space. Marketing film matches the book (Coming up, Find a street, kind/fact, house briefing). Hero is See Calderwood only.

**PIN — site, after Words 2.354 census (do not do now)**
- og:image is still the app icon, not the book
- Home Roles still name owner / PM / homeowner / crew — not superintendent + office
- How it works og:url points at Home; “No invoices” for the homeowner (app shows invoices)
- Switch still has a Buildertrend dollar range
- Terms §§10–11 say PLUMB
- Lab ship bar leftover words in public HTML (hidden unless lab=1)

**v2.354.0 is live.** Empty search says No house matches. Card need you is 14px dark.

**v2.353.0 is live.** House doors, bands, Still open, Coming up: 16px dark type.

**v2.352.0 is live.** House cards: kind on its own line, 16px fact, no second count.

**PIN — Spanish on the crew packet (and Field Notes labels), not a language menu.** US custom shops: English office, Spanish field. Do not add a Settings globe. Do not translate the whole app. When a crew cannot read the packet: Spanish on the packet + Field Notes labels only. After the first sit, not before Ink.

**v2.351.0 is live.** Done with this house. Find a street. Finished houses leave Needs You and Coming up, stay on All homes. Photos for finished houses load when you open the house. Quiet finished house asks once.

**PIN — production ramp (2026-08-28). Do not rewrite the book for this.**

The app can take **one** custom office if we sit the first hour. It is not a silent launch to ten shops. Production home building (Hyphen / 200 lots) is a different product — do not ramp there.

Before the first real login (not code unless named):
- Sit a **clean Live login** with that builder. Calderwood is not their company. People / invites / empty book only exist in Live.
- Prove **lock-screen push** on a real phone (`firebase login:ci` on a computer). In-app toast is not a lock screen.
- Watch one **invite land** (PM, homeowner, or first crew) on their phone.
- No CoConstruct / spreadsheet import. House one is Add a house. House five from an old list is a stall — **CSV / paste streets only if they stall.**
- No builder-owned **download my book**. Trust issue if they ask what happens if SitePlumb dies. Before shop two.

First 90 days (do not invent until they hit it):
- Builder house is a phone card on Mac/PC; homeowner/crew go full page. Pick one look after the sit.
- Fat plan sets can fill a phone. Photos already shrink; finished houses skip boot. Cloud-first docs later.
- Warranty vs Done with this house: Orchard left Needs You with a nail-pop. **Warranty band only if they ask.**
- Money / QuickBooks: sit with their bookkeeper. Do not rebuild Money.
- Estimator stays pinned.
- Roles: confirm on the sit. Warning if they open Money to the PM.

At 5–20 companies (SitePlumb the business, not the house briefing):
- A price (even “free this year”) and a way to turn a shop off.
- Private “this company last saved / last invite” so Peter knows they did not bounce.
- Support = one text. Same-day: can’t log in, invite didn’t land, house missing.
- One-page “your data, your houses” for a paid shop.
- One Firebase project is fine. Do not split infrastructure.

Not inadequacies — leave them:
- Coming up opens a booking. Book camera asks which house. People is Live-only in the example. Tour. One 1.3 MB file. Not Procore.

Ramp order: (1) first hour sit + one invite on a real phone (2) laptop day = lock-screen push (3) import only if they stall at house 3+ (4) price + download my book before shop two (5) never: production ERP, estimator, recut tour, split the app.


**v2.350.0 is live.** Book a crew names the other house. Homeowner Updates has a post. Packet Text this link works in the example.


**PIN for later (Ink leftovers, not this pass):**
- People is Live-only in the example. First hour is a new Live login.
- Coming up opens a booking, not the house. Leave it. Coming up is the calendar.
- Book camera from the book asks which house. Correct.
- Builder house is a phone card on Mac/PC. Homeowner and crew go full page. Pick one look after the first builder sit.

**v2.349.0 is live.** Ink 1-7: homeowner Schedule is House and shows crews. To pay sits on Selections. Crew packet is House. Search crews. McCarver shows results or nothing found. Money is 8th-grade. Save-fail toast names the house list.


**v2.347.0 is live.** Spoken tour four-screen Phase A passed. **PIN — tour: leave it.** Do not recut, rebake, or Continue to Phase B unless Peter says a sentence is wrong after watching it on his phone.


**v2.348.0 is live.** Homeowner and crew use the same house briefing as the builder (Still open, On the job, The rest of this house). Add a crew / Save / other house on the brief. **Tour stays pinned.**

**PIN — Coming up row:** Tap `Framing · 288 Calderwood Ln` on Coming up opens **Edit booking**, not the house briefing. Leave it. Coming up is the calendar. Open the house from All homes. Do not mix two jobs on one row until a builder hits it.

**PIN — laptop QA, two-across doors:** On a Mac/PC, open Calderwood. On the job must be a 2×2 (Field Notes · Schedule / Selections · Money). Open items full width. Money must not sit alone. Phone already two-across. GrokBot can virtualize Mac 1440×900 and PC 1920×1080 for this. Lock-screen push still needs a real computer (`firebase login:ci`).

**PIN — leftovers still open:** Long forms after this shell pass. McCarver lookup fixed in 2.325.0 — re-run ink to confirm phone.

**PIN — Coming up row:** Tap `Framing · 288 Calderwood Ln` on Coming up opens **Edit booking**, not the house briefing. Leave it. Coming up is the calendar. Open the house from All homes. Do not mix two jobs on one row until a builder hits it.

**PIN — laptop QA, two-across doors:** Peter did not have a laptop when 2.324.0 shipped. On a Mac/PC, open Calderwood. On the job must be a 2×2 (Field Notes · Schedule / Selections · Money). Open items full width. Money must not sit alone. Phone already two-across.

**PIN — tour voice, do not skip:** On-screen copy and `app/tour-audio/cues.json` already say **label** (not chip), **the rest of this house** (not Full site), and name the person. Rebake: `python3 scripts/bake-tour-voice.py`. Stale until rebaked: `s2b`, `s6d`, `s8a`–`s8e`, `s10c`. Do not ship a walk until voice matches cues.

**PIN — tour voice:** Rebaked in 2.325.0 from cues.json (s2b, s6d, s8a–s8e, s10c). Walk the spoken tour on a phone after hard-refresh before blessing it.

**PIN — leftovers still open:** Homeowner and crew shells (same language as the builder house — dedicated pass). Long forms: add-a-sub after a hit is Save; book-a-day other house is on the brief; packet already says Text this link. McCarver lookup fixed in 2.325.0 — re-run ink to confirm phone.

**Pinned — before the homebuilder touches a real job:** Create *their* owner login (not the QA book) and sit with them for the first hour: company → first house → invite PM / homeowner / first crew. Public face 16/16.

**PIN — before the real homebuilder uses it:** sit with them for the first hour on a **clean owner login** (not QA). Company → first house → invite their PM / homeowner / first crew. Same first hour we walked. Do not skip this.

# SitePlumb — handoff (current build v2.324.0)


Paste this file into a new chat, attach the artifacts alongside it, and work continues without re-explaining anything.

---

## What SitePlumb is

A single-file PWA for residential construction project management — it connects the **builder**, the **subcontractors**, and the **homeowner** around one build. Peter is the owner/product lead and QAs on an iPhone; Grok writes all code and ships complete builds.

- **Live:** siteplumb.com (GitHub Pages, custom domain)
- **Repo:** `AnEspresso/Plumb` — app files in `app/`, marketing site at repo root, CI at `.github/workflows/qa.yml`
- **Backend:** Firebase project `plumb-467a0` (Blaze), Firestore + Auth + Storage, compat SDK 10.12.5, App Check enforced
- **Architecture:** `index.html` is the canonical single file; `plumb.html` is a **byte-identical parity copy** (both must always match)
- **Roles:** builder (`builder`), subcontractor (`subs`), homeowner/client (`client`)

---

## Current state

**Pinned next after gold-master freeze:** Field Notes *file to* on the desk — optional trade + room after Send or on edit, so photos filter and land in that packet. Not on the field screen.

**v2.289.0 is built, not shipped.** Full 2.288 pass: Welcome/Book/Houses were one 485px slice. Now Today, camera, book are named stages. 2.288 is live.

**Gold-master RC:** [GOLD-RC.md](GOLD-RC.md) — next is #1 empty-state hide + #2 All homes as a header.

**Tools now in the repo:** `node scripts/contact-sheet.mjs` (4 viewports, overflow fails), `app/tokens.html`, `TOOLS.md`, Firestore emulator on **8088**, CI job `surfaces`.

**Gold-master sim (locked):** North Oak Custom Homes. Quiet week + chaos week. iPhone / Android / Mac / PC. Score everything. QA logins wiped for the sim; restore from `qa-backup/pre-sim-2026-08-16T14-16` (10 builder/team sites + Calderwood homeowner). Demo mode not touched.

Restore (unchanged):
- `restore-2.239.0` (cc5faf9)
- `restore-2.248.0` (065dabe)

Restore (unchanged):
- `restore-2.239.0` (cc5faf9)
- `restore-2.248.0` (065dabe)

Restore:
- `restore-2.239.0` (cc5faf9) — before #2
- `restore-2.248.0` (065dabe) — #2 done, before 2–5

The black bar lists all three. Tap it, then download that zip.

(Retired: the black download bar and `/publish/` zips. The site is now published by the `Publish site` workflow.)

**QA still to add** (pin — do in this order):
1. Live packet link (guest page as the sub) — done
2. Teammate account — done (PM role, all 10 sites). Sign-in lives only in `.secrets/qa_team_*` and GitHub Secrets.
3. Homeowner signed in — done (288 Calderwood Ln). Sign-in lives only in `.secrets/qa_home_*` and GitHub Secrets.
4. Signed-in sub — done (Northwind Mechanical, HVAC, 288 Calderwood Ln). Sign-in lives only in `.secrets/qa_sub_*` and GitHub Secrets.
4. QuickBooks — done. QA login connected to Intuit sandbox “Sandbox Company US 066d”. Calderwood export: 5 sent, 4 already there, 0 failed.
5. Push notification — **PIN: wait for a laptop.** In-app notices are live (2.239). Lock screen needs a Firebase CI token (`firebase login:ci`) then Grok deploys `onPacketReply` + `notifyTest`. Cannot be done on the phone. Ask Peter when he has a computer.


**QA login:** The live QA account lives in `.secrets/qa_email` and `.secrets/qa_password` (never in the app or zip). Use it for real-mode live QA. Do not print the password. Do not put it in HANDOFF, the app, or the zip.

**Ship rule (retired):** shipping is now a pull request that Peter approves. No ship password or write token goes in any file.

Recent arc:

| Version | What shipped |
|---|---|
| 2.419 | Server checks the packet: crew confirm must match current specs |
| 2.418 | Homeowner: decisions first, money folded. Costs sit under The rest of this house. |
| 2.417 | Build brief on the house: what matters most, the look, the tradeoffs. Builder and homeowner write it. Crew reads it. Sign-off stays. |
| 2.416 | Crew confirms the current packet, records what was installed, builder verifies. Spec changes drop confirm with sign-off |
| 2.415 | Home features the next packet. Packet names required-detail changes after a previous approval |
| 2.201 | Demo expanded 4 → 10 sites, one per build stage, full selections + money, reseeds on every entry |
| 2.202 | Demo role chips follow the active site instead of hardcoding Calderwood |
| 2.203–2.204 | Privacy/Terms open in an in-app sheet (z-index 220, above the demo banner); demo survives service-worker reloads |
| 2.205 | Production error telemetry — real-user errors report home over the existing Sync.event pipe, deduped, capped 5/session |
| 2.206–2.210 | **Guest sub packet links** (the big feature — see below) |
| 2.211 | **Bookings promoted to synced records** — they used to ride in the site meta blob (last-writer-wins), so two devices could silently wipe each other's bookings |
| 2.212 | Fixed a regression from 2.211: the packet prefetch called Firestore before App Check was activated, so every guest link was refused |
| 2.242 | Field and Notes sit beside the house in the lens |
| 2.236 | Double-booked names the dates. Their calendar shows the overlap |
| 2.235 | Packet updates say what changed. You can tell them |
| 2.234 | A sent packet updates live when the packet changes |
| 2.233 | Packet link sits after the review, never between |
| 2.232 | The reason you tapped leads the booking |
| 2.231 | Needs You opens the booking or a reply, not the calendar |
| 2.230 | The house card opens every still-open fact on that job |
| 2.229 | Needs You is one card per house and opens the packet |
| 2.228 | Gone quiet stays on home and opens what is up next |
| 2.227 | Confirm and reset emails open the app, not the marketing site |
| 2.226 | Closing a sheet returns you to the one underneath. Spec cards open the packet, not the site |
| 2.225 | Sheets stack. Needs You no longer pulls you off home |
| 2.224 | Install packet is a briefing: strip, still open, for the truck. Docs default hidden |
| 2.223 | Show all and Recent decisions are separate lines |
| 2.222 | Six new Needs You kinds: declined, blocked, site not ready, waiting, homeowner, on deck |
| 2.221 | Category Needs You cards. Confirm asks first and writes a receipt. Demo matches |
| 2.220 | Compact Needs You briefing. Clay bar only on blockers |
| 2.219 | Needs You live-listens packet replies so a force-quit is not required |
| 2.218 | Needs You confirm/answer on the card. House-card whisper. Live packet page |
| 2.217 | Needs You polls every few seconds while home is open |
| 2.216 | Chosen dates stay above the note. Schedule-a-sub uses the same range calendar |
| 2.215 | Range calendar for suggest-dates: start, end, check, note. No continue |
| 2.214 | Suggest new dates is both dates then a note. Leaving the calendar refreshes Needs You. One-day windows print as a single date |
| 2.213 | Packet links retry a refused first read instead of saying expired. Suggest new dates is Start then End. Confirm these dates is a real button that updates the open booking fields. Packet replies refresh within seconds so NEEDS YOU is not half an hour late |

**Test suites (all green at 2.213.0):**
- `sim.js` — 531 checks, jsdom, full app logic
- `subfilter.js` — sub-isolation fuzz, 25 subs × 10 sites, 3000 configs
- `qa.js` — 43 checks in real Chrome (Puppeteer): hit-tests, real fonts, pixel baselines, axe accessibility, monkey sweep, site coverage
- `qa-smoke.js` — WebKit + Firefox core flows (runs in GitHub Actions)
- GitHub Actions: `ritual` → `engines` → `verify-live`, all blocking

---

## The guest sub packet link feature (v2.206–2.213)

The design premise: **subs live in text messages, not apps.** So the packet arrives as an SMS, opens as one page, and is answerable in one tap — no account, no install, link expires on its own.

**Builder side:** open a booking → "Packet link…" (also offered right after scheduling, and on every calendar day-sheet row) → an **approval preview** shows the exact guest page → "Approve & text the link…" writes the snapshot and opens the share sheet.

**The snapshot** (Firestore `packets/{token}`, unguessable `pk`+32hex token, capability-URL pattern) is composed from the same trade-filtered accessors the in-app sub view uses, and carries:
- dates, note, trade, sub name, builder name
- install specs for that trade (with gaps marked "awaiting builder/homeowner")
- documents **strictly routed to that trade** (default-deny — untagged contracts/lien waivers never ride along)
- context: permit status (trade-specific, falling back to Building Permit), inspection state, site readiness (green ✓ / red ⚠), open punch items on their scope
- "Before you arrive" recent site history (their feed entries + shared milestones + latest daily-log lines)
- **No prices or budget data of any kind** (sim-asserted)
- **Text only** — no photo or file URLs, deliberately: the link expires but Storage URLs don't

**Guest side:** one-tap confirm, or suggest different dates (Start, then End, optional note — still available *after* confirming), ask a question, add to calendar (device .ics via Blob / Google Calendar template, with a remembered default), and a Preferences section.

**The loop back:** replies and questions stamp onto the synced booking and surface in the builder's **NEEDS YOU** feed automatically (background sweep on overview render, 12s for waiting packets, 45s for settled, and again when the phone comes online). Builder can accept suggested dates with **Confirm these dates** (updates the open sheet immediately; Save cannot overwrite a just-confirmed suggestion), answer questions inline (answer appears when the sub reopens their link), or **share a question to the homeowner** — builder edits the wording first, which *is* the approval gate. Nothing passes sub↔homeowner directly.

**Scheduling auto-arms specs:** saving a booking for a trade with unanswered install specs snaps the specs deadline to land 4 days before the crew arrives (only ever tightens) and toasts who owes what.

---

## Deploy ritual (strict order — never skip)

1. Python `re.subn` with `count=1` and `sys.exit(1)` on failure for every source edit (never `str_replace` on lines containing `\uXXXX`)
2. Version bump: `PLUMB_VERSION` + `APP_VERSION`
3. Changelog string: **no apostrophes, semicolons, or backslashes**
4. `sw.js` cache tag bump (`plumb-vX.X.X`)
5. Parity: `cp index.html plumb.html` then `diff -q`
6. Scans: CJK must be 0, double-backslash-u must be 0, identity sweep must be 2
7. `node --check` on the largest script block
8. `node subfilter.js` → PASS
9. `node sim.js` → exit 0
10. `node qa.js` → exit 0 (use `--bless` only for *intended* visual changes, after eyeballing the screenshot)
11. Stage to `/mnt/user-data/outputs/upload/` with `APP-` / `ROOT-` prefixes, then `present_files`

**Peter deploys** by uploading files through the GitHub web UI (laptop preferred; renaming on iPhone is fiddly). Zips sometimes lose the `.zip` extension on iOS — offering individual files is the reliable fallback.

**Every bug Peter finds becomes a permanent sim or qa check.** This is non-negotiable and has caught several regressions.

---

## Hard-won lessons (do not relearn these)

- **Bookings must stay in `SYNC_COLLS`.** They ride as records (`sub:'bk'`), not in the site meta blob. Meta is whole-object last-writer-wins and silently ate bookings across devices.
- **App Check must be activated after `initializeApp` and before the first Firestore call.** Skipping it makes reads unattested and refused. `_pkDb()` is the single init path for all packet code; sim asserts the ordering.
- **`openConfirm` takes `onConfirm`; `openPrompt` takes `onOk`.** Mixing them makes buttons silently do nothing.
- **Fraunces has an intrinsically hooked J and descending f** at every axis setting. All serif body text is Source Serif 4; Fraunces survives only on wordmark selectors.
- **Demo entry must run as the very last step of boot**, or plumbSuspend recovery stomps it back to real mode.
- **UI-layer bugs are invisible to jsdom.** Real-device screenshots and qa.js hit-tests are the only way to catch z-index/layout/tap-target issues.
- **`data:` URIs for .ics silently fail on iOS** — use a Blob URL.
- **The `verify-live` CI job must not byte-compare against the tested commit** — re-runs and later pushes make that fail forever. It compares versions instead.
- Per-account workspace isolation: `storeKey()` → `plumb.state.real.<uid>.v1`.
- Editing money never rewrites it: single-contract auto-pick fires on new entries only, never on edits.
- **Never map a permission-denied packet read to "this link has expired."** iMessage's in-app browser often fails App Check on the first try. Retry quietly; say "needs a connection" if it still cannot open.
- **Do not skip waiting packet sweeps for 30 minutes.** After a send, the first stamp is "no reply." A 30-minute skip hides the sub's reply. Waiting packets refresh after 12 seconds.
- **Confirm these dates must write the open booking fields.** A toast without refreshing `#bkStart` / `#bkEnd` lets Save write the old dates back over the accept.
- **Gate codes and the homeowner phone never ride the house doc (2.526.0).** Every member reads `sites/{id}`, homeowners included. Getting in rides `docs/site-access` (aud `subs`: builders and crews) and the homeowner card rides `docs/site-team` (aud `team`: builders only), because `docs` is the one collection the rules filter by audience. The docs listener hands them to `p.siteAccess` / `p.siteTeam` (`Sync._siteRecSnap`), `metaOf` strips them, and a cleared field is deleted by name on push (the docs write merges). A texted packet carries the gate code only when the builder turns on "Include the code in texted crew links".
- **A house-doc field is never deleted to turn something off.** `metaDelta` sends only the keys present, so a deleted key stays on the server. Write `{show:false}` instead (see `p.hoSched`).

---

## Environment

- Working dir `/workspace/siteplumb/` — marketing site at root, app in `app/`
- `app/index.html` is canonical; `app/plumb.html` is the parity copy
- node_modules: jsdom, puppeteer, playwright, @fontsource packages, pixelmatch, pngjs, axe-core
- Live-site and Firebase writes are always Peter's side

---

## Open queue

0. **PIN — laptop required:** Firebase CI token + deploy `onPacketReply` / `notifyTest` so packet replies hit the lock screen. Peter cannot do `firebase login:ci` on the phone. When he has a computer: `npx firebase-tools@latest login:ci`, paste the token, Grok deploys. Then QA: Gear → Notifications → Turn on → Send a test.

1. **Peter deploys 2.213.0** and re-runs the 12-step list (especially 4, 8, 9, 10, 11)
2. **New communication surfaces** (picked next, not built): NEEDS YOU stays the inbox; house card gets a quiet line; booking sheet is the full thread. No Messages tab.
3. **Trademark attorney clears "SitePlumb"** — the true go-to-market gate
4. **Push notifications when a sub replies** — currently NEEDS YOU updates when the app is opened; a real push needs a small Cloud Function (same pattern as the QuickBooks one)
5. **Estimating / takeoff** — the confirmed competitive gap, biggest remaining feature
6. Intuit production filing (QuickBooks sandbox is fully working: OAuth, vendor auto-creation, cost export, duplicate guard)
7. Design-partner outreach — the marketing site is ready
8. Tier-3: email verification at signup (partially built), logged-out marketing landing page
9. Queued QA upgrades: Firestore rules emulator suite (dedicated session), ESLint no-undef across script blocks, Lighthouse budgets in CI
10. Peter's side if desired: real-device farm (~$29–39/mo, would automate the last iPhone-only QA), UptimeRobot
11. Revisit: Firebase config is baked into the HTML so invitees can connect (standard practice, but Peter wants to revisit — delete `PLUMB_FIREBASE_CONFIG` to undo, which disables invite flows)

---

## Working agreements

- Peter drives with direct commands; the assistant leads technically, verifies against actual source before claiming anything, and ships complete builds rather than option menus
- Peter gives explicit approval before shipping ambiguous product decisions, but expects completeness once direction is set
- QA instructions for Peter: **numbered, super simple, one action per line, with ✅/❌**
- Bug reports arrive via Workbench "Copy Bug Report" (version, mode, role, sync state, UA, errors, last 30 events) — pasted directly into chat
- Bring independent construction-domain judgment; Peter is a homeowner building his own house, not a trade professional
