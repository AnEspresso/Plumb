# Full visual, UX and cohesion audit: website and app

Date: 2026-12-20 (run 2026-12-21). App version on the branch: 2.628.0. This is an audit only: this file is the only change. No app, site, rules, Functions, money or version edits.

**Measured against.** The locked North Star (`docs/north-star.md`): Refined Paper look, 12px button corners, 48px tap targets (44px only for tight grids such as calendar days), 4.5:1 contrast, clay only when blocked or overdue, one question and one main button per screen, the frozen layout law (book, house, office; no tabs; no dead ends; Field Notes in three taps), the Balance Rule, and the Long-Term Strategy runway.

**How it was done.**
- The repo was served locally. Playwright Chromium (installed in `/tmp/pw`) rendered every page and app state at iPhone (390x844, touch, mobile) and Desktop (1440x900).
- 28 website renders, 202 app renders and 46 tour-step renders. Each one was screenshotted to `/tmp/pw/shots`. None are committed.
- Each render was also probed for: every control under 48px (allowing for invisible pseudo-element hit areas), button corner radii, sideways scroll, and axe-core `color-contrast` (plus `link-name`, `button-name`, `heading-order` and landmark checks on the website).
- Suspected defects were re-measured with targeted scripts (for example text width vs chip width, or content past the sheet edge) before they went into this report.
- States that need a live sign-in were audited from their HTML, CSS and copy in `app/plumb.html`. They are marked **C** below.
- Line numbers refer to the files at the base commit `d0a3ffd`.

---

## 1. Executive summary (phone-length)

**Scores (out of 10)**
- **App: 7.5.** Calm, consistent Refined Paper. Every main screen passes the 4.5:1 contrast check, and almost every sheet has a 48px Done. The gaps are a few leftover old screens and some cramped phone layouts.
- **Website: 6.** Good writing, a clear offer and a real product film. But it still runs on the old palette, fails contrast on every page, uses pill buttons, and one page scrolls sideways on a phone.
- **Website and app as one product: 5.5.** They look like two cousins, not one family. The site is lighter, rounder and fainter. The app and the crew packet page (`app/p.html`) already match each other.

**Top 5 highest-leverage fixes**
1. **Close the back door to the old tabbed house screen.** Tapping a row in Open items, Idle houses or "Not cleared yet", or a builder notification, lands on the old four-tab house view (Log / Needs you / Build / Files). That view carries the old "Waiting on you" labels. This breaks the frozen layout law. Fix it with one house router plus a check that the tab bar never shows for a builder.
2. **One shared token file for the website and the app.** Moving `site.css`, `privacy.html` and `terms.html` to the app's Refined Paper tokens fixes every website contrast failure. It also gives the site 12px buttons and the app's paper and white panels in one change.
3. **Field Notes label chips fit on a 390px phone.** "Damage" and "Decision" are wider than their chips today. Field Notes is the three-tap promise.
4. **Teach the tap-size check 48px for buttons.** Today 46px house Back and Home buttons, 36px crew calendar arrows, a 16px "Void payment" link and 26px desktop Money chips all pass it. One check change catches every one, now and later.
5. **Clean up the guided tour and Money "More".** The tour names doors and rows that changed after the Daily Log redesign, and points at selectors that no longer exist. Money "More" mixes actions, a house-wide money setting and reports in one flat list. Both need Agency words.

---

## 2. Coverage checklist

S = live screenshot audited at both viewports (iPhone 390x844 and Desktop 1440x900). C = code-audited (HTML, CSS, classes, tap sizes and copy read in the file), because it needs a live sign-in, Stripe, QuickBooks or the server.

### Website and standalone pages

| Page | Published? | Audit |
|---|---|---|
| `index.html` (home) | Yes | S, 8 phone and 7 desktop viewport slices, plus full page |
| `homeowners.html` | Yes | S |
| `switch.html` (leaving CoConstruct) | Yes | S |
| `pitch-a.html` (How it works, linked from the home footer) | Yes | S |
| `pitch-b.html` | Yes (not linked) | S. Renders the same as `index.html`. |
| `404.html` | Yes | S, plus C. It redirects to `/` (or into `/app/` for auth email links). |
| `app/privacy.html` | Yes | S |
| `app/terms.html` | Yes | S |
| `app/p.html` crew packet: link-first paint (`?h=&t=&s=&e=`) | Yes | S |
| `app/p.html` crew packet: full packet (fixture) | Yes | S |
| `app/p.html` crew packet: after "These dates work" (confirmed and calendar offer) | Yes | S |
| `app/p.html` crew packet: no signal and no saved copy | Yes | S, plus C for the 20s wait and the Try again line |
| `app/p.html`: suggest dates, ask a question, preferences, expired or closed link | Yes | C |
| `app/tokens.html` (materials sheet) | **No** (not in `scripts/build-site.sh`) | S |
| `app/restore-2.319.0-full-site/index.html` | **No** | S |

### App (`app/plumb.html`, demo mode `?demo=1`)

**Entry**
- S: first launch on iPhone (Home Screen gate), first launch on desktop (sign-in with the install nudge), demo arrival with the Example bar, Add to Home Screen sheet, in-app guest packet preview (`?packet=`).
- C: the sign-in form while signed in, the password reset sheet (`#pwResetScrim`), the Welcome fork (`#welcomeScrim`), join by code, and the live invite and accept flows (`openInvitesHTML`, `openTeamInvite` sent state).

**Builder: the book and the house**
- S: book (top and scrolled), house sheet (288 Calderwood, top and bottom; 509 Beaumont), and the eight house desk pages (Daily log, Selections, Open items, Crews, Progress, Permits, Documents, Photos).
- S: the old tabbed house view, reached from Open items, Next site and Idle houses (see M1).

**Builder: calendar**
- S: Schedule (all houses), a day, Schedule a crew.

**Builder: house sheets**
- S: Switch house, Field Notes (from a house, from the book, label help open), log picker, Next site, Schedule, a stage, Ready, an entry (record), Add document, Getting in (access), Homeowner card, Homeowner access.
- S: a selection, Add selection, Selection notes, a person, Edit crew, Install packet, Open items, Needs you inbox.

**Builder: Money**
- S: Money (509 Beaumont), Money "More" (two houses), Cost report, New budget line, Log a cost, Copy budget lines, Payments, Ledger, Invoices, an invoice, Draw schedule, Invoice alerts.
- C: Money History and Change orders. They are gated off in demo, so the call left Money open.

**Builder: office**
- S: Company, People (team, homeowners, crews), roster, Add to roster, Homes, Edit houses, Idle houses, Add a house, Start, Import, First-time setup, Invite team, Join code.
- S: Settings, Idle crews, Privacy and legal, Notifications, Decisions log, Report a problem, Recently deleted bin, Exit example.
- S with C: Delete account. Demo shows the "could not reach the server" state. The owned-houses preview was code-audited (`renderDelAcct`, `app/plumb.html:8930`).
- C: Your plan (`#bpScrim`, `openBillPlan`, `app/plumb.html:8419`), Subscribe (`#bsScrim`, `billSubHTML`), the payment-page failure sheet (`#bfScrim`), phone and email verification (`BILL_WORDS`), QuickBooks (`#qbScrim`, `openQbSheet`, `app/plumb.html:16839`) and the QuickBooks connect, disconnect and ended lines.

**Crew**
- S: house list, To-Do, Selections, a house, Settings, Build brief, Field Notes ("Post an update"), My schedule, packet.

**Homeowner**
- S: Home (top and bottom), Updates, Selections, Money, Documents, Settings, Build brief, Raise a concern, Share an idea, Approve a selection (confirm), Calendar.

**Guided tours**
- S: TOUR.team, all 10 steps, run at both viewports.
- S plus C: TOUR.sub (crew), TOUR.client (homeowner) and TOUR.teamLegacy. These are shown only to QA and the owner (`walkAllowed`, `app/plumb.html:5366`).
- C: TOUR.grand. It is not reachable: `startGrandTour` starts TOUR.team.

---

## 3. The three pinned items

### 3a. Money "More" menu (`moneyMore`, `app/plumb.html:16114`, opens `openChoice` into `#choiceScrim`)

**What a builder sees (509 Beaumont, iPhone):** a sheet titled "Money" with seven rows of the same weight: Add a budget line, Send an invoice, Record a payment, "Credit unused allowances: On" (with a four-line explainer), Cost report, Copy budget lines from another house, Download costs for your accountant. Change orders, History and Send to QuickBooks slot in when they are allowed. Then Done.

**On the bar:**
- Tap targets: pass. Rows are full-width and over 48px. Done is 48px. Corners are 12px. Contrast passes.
- Intuitiveness: **fails the "one question" rule.** Three kinds of thing sit in one flat list: things you **do** (add, invoice, payment, change order), things you **read** (cost report, history, download) and one **house-wide money setting** (credit unused allowances).
  - The setting looks exactly like an action row, chevron included, but tapping it flips a setting for the house.
  - When approved items are affected, a confirm opens first (`creditSwitch`, `app/plumb.html:16100`) and warns they go back to the homeowner for a new OK. That is good. When none are approved, it flips at once with only a toast.
  - A setting that can send approvals back to the homeowner should not look like "Send an invoice".
- Words: the sheet title "Money" repeats the sheet underneath. "On" and "Off" live inside the row title instead of on a switch.
- Consistency: the chooser is the shared one-panel `own-panel` design. Good. It just has no grouping.

**Recommendation (normal tier, needs a money brief and Agency words):**
1. Title the sheet by its question (Agency to word it, for example "What do you want to do?").
2. Group the rows into three ruled panels with small section heads: actions first, then reports, then "This house" settings.
3. Show "Credit unused allowances" as a real switch row (the existing Settings switch pattern) with its explainer under it, not a chevron row.
4. Lever: add optional `group` and `kind:'toggle'` fields to `openChoice` items, so every chooser gets grouping and switches for free, instead of building a custom Money sheet.

### 3b. Field Notes `i` button (`.fn-i`, `app/plumb.html:1060`; markup at `5096`; `toggleFieldHint` at `25527`)

**On the bar:**
- Tap target: **passes.** The button measures 48x48 with 12px corners. The 22px glyph is drawn in `--ink-2` (`rgb(74,68,59)`, well over 4.5:1).
- Placement: inline after "What is it?", so the help sits next to the question it answers. Good.
- Help panel (`#fieldKindHint`): plain words that say where each label goes ("Goes to Needs you", "House record"). It opens in flow and pushes the note box down instead of covering it. That is right for one-handed use.
- Weakness 1: the glyph is quiet and reads as decoration, so many builders will not find it. That is acceptable, because the labels must work without it. But the labels currently **do not fit** (see M2): "Damage" and "Decision" spill past their chips at 390px, right under the `i`.
- Weakness 2: the crew version of Field Notes ("Post an update") has no labels and no `i` at all, so "Same camera everywhere" (tour step 2) is not true for crews (see S8).

**Verdict:** the `i` button itself is on the bar. Fix the chips under it (M2). Then decide whether crews get the same labels (S8, needs Peter and Agency).

### 3c. Guided tour wording and targets (TOUR object, `app/plumb.html:9642` to `9890`)

**TOUR.team** (the builder tour every demo visitor can start from "Show me around" or Settings, Replay the tour): all 10 step targets resolve and are visible at both viewports. The words have drifted since the Daily Log redesign:

| Step | Says | What the app shows now |
|---|---|---|
| 6 "The doors" | "Schedule, Selections, Money, Field Notes" | The house's first band is **Daily log**, Field Notes, Schedule, Selections, Money. Daily log is now the first door and the tour skips it. |
| 8 "The rest of this house" | "Progress, log, photos, documents, permits, crews" | Daily log is no longer in that band (it moved up). Open items is in the band and is not named. The order shown is Open items, Crews, Progress, Permits, Documents, Photos. Beat `s8c` points at `[data-door=log]` inside the "rest" step. |
| 9 "Company" | "Calendar, invoices, roster, team" | The Company rows are **Schedule**, **People**, Decisions, Invoices, Add a house. Beat `s9b` points at `#companyBody .set-row`, which matches nothing (Company rows are `SET_GEAR_ROW`), so the orb has no target. |
| 7 "The packet" | "Still open is what the crew sees. Live." | The house "Still open" list includes builder-only items (questions and date requests from other crews). The line overstates it. Agency should check it. |

No step in TOUR.team uses stage, percent or "waiting on you" words.

**Crew and homeowner tours** (QA and owner only today):
- TOUR.sub targets `.sv-banner` (CSS only, no element renders it) and `#svUpdate` (no such element).
- TOUR.sub targets `#subtab-selections`, and TOUR.client targets `#cltab-progress`. Both exist but are hidden, because the crew and homeowner shells no longer show a tab bar.
- TOUR.client targets `.cl-hero` (not rendered) and `.cl-stats`.
- In the run, these steps fell through and the tour skipped ahead.

**Old tours:**
- TOUR.teamLegacy ("Classic walkthrough", QA and owner) still says "current stage and %, what it's waiting on" and "Tap Build" on the old tab bar.
- TOUR.grand is unreachable dead code (`startGrandTour` runs TOUR.team). It still says "the stage you're in, the percent complete, what's waiting on you" and steps through `nav .tab[data-v=decisions]`, `#decWaiting` and `#buildSchedule`, which are the old tabbed views.

**Recommendation:**
1. **Small:** delete TOUR.grand and TOUR.teamLegacy (and the "Classic walkthrough" row, `app/plumb.html:9523`), with their audio map entries (`app/plumb.html:18473`). Nothing reachable uses them.
2. **Normal, the lever:** add an automatic check to `app/qa.js`. For every TOUR role, run each step's `nav` and assert that `sel` and every `play[].point` resolve to a **visible** element in that role. This would have caught all seven stale targets and keeps the tour honest after the next redesign.
3. **Needs Agency copy:** new lines for steps 6, 8 and 9 of TOUR.team (and 7 if Agency agrees). Rebuild or retire TOUR.sub and TOUR.client before crews and homeowners ever see them.

---

## 4. Ranked findings

Each finding gives: where, the dimensions affected, what is wrong and why it matters, the fix (shared lever first), the model tier, and whether it can stack in `claude-queue.yml`. "Needs Agency copy" marks any customer-facing wording change.

### Must-fix

**M1. The old four-tab house screen is still reachable.**
- **Where:** `openSiteFromOverview` (`app/plumb.html:10968`) called directly by:
  - `openItemsGo` (`:11114`, a row in Open items)
  - `todayGo` (`:12223`, "Not cleared yet" in Next site, `:7230`)
  - `idleSiteGo` (`:11136`, a row in Idle houses)
  - the builder notification tap (`:14433`)
  - the push deep link (`:8536`)
  - the new-house path (`:7509`, code-audited)
- **Dimensions:** Intuitiveness, Consistency, Design.
- **What is wrong (screenshot proof on iPhone and desktop):** the builder lands on the old house view with a bottom tab bar (Log / Needs you / Build / Files, or a left sidebar on desktop), nested tabs ("Waiting on you / House issues / Selections", "Schedule / Permits / Crews") and an old Money panel.
- **Why it matters:** this breaks the frozen layout law ("A house is one page, no tabs"). It shows the stale "Waiting on you" labels. An older builder suddenly sees a different app. The house desk avoids this only because `houseGoDesk` adds `body.on-house-desk`. The Money door is fine: `houseGoMoney` returns to the house sheet.
- **Fix (lever):** one router, `openHouse(pid, door)`, that every caller uses (house sheet, or desk page for a named door). Then retire the legacy view's chrome.
- **Check:** in `app/qa-iphone.js` or `app/qa.js`, for the builder, run every opener in SHEETS plus these row taps and assert `nav .tabs` is never visible.
- **Tier:** hard. Standalone (touches navigation everywhere; part of the pinned plumb.html split).

**M2. Field Notes labels do not fit on a 390px phone.**
- **Where:** `#fieldKindChips .chip`, `app/plumb.html:1078` to `1083` and `2946`.
- **Dimensions:** Design, Ease of use.
- **What is wrong:** at 390px the five chips are forced onto one row (`@media (min-width:390px){flex-wrap:nowrap}`). Measured: "Damage" text is 65px in a 60px chip and "Decision" is 66px in 60px. The words touch and spill past the chip borders on an iPhone 14, 15 or 16. Every builder Field Note starts here.
- **Fix:** keep the 3 + 2 wrap until the row really fits (about 430px), or size the chips with `minmax` in a grid.
- **Lever:** a "text fits its control" probe (`scrollWidth <= clientWidth` for every `.chip`, `.btn` and segment button) in `qa-iphone.js` at 390px and at Large text.
- **Tier:** small. Stackable.

**M3. The Cost report runs off the right edge of the sheet.**
- **Where:** `#jcScrim` (`openJobCost`).
- **Dimensions:** Design, Ease of use.
- **What is wrong:** on iPhone, content reaches 36px past the panel edge. The third column ("$61,800.00 paid") is cut.
- **Why it matters:** a builder reading the one report meant for the accountant cannot trust a cut-off number.
- **Fix:** two-up figures on phones (budget and contracted, then paid and projected), using the shared stat-pair pattern already used in the old Money panel.
- **Lever:** add "nothing paints past its sheet panel" to the `qa-iphone.js` sheet rules.
- **Tier:** normal. Stackable. Money display only, no math, but Peter should confirm it needs no money brief.

**M4. Crew calendar arrows are 36px.**
- **Where:** crew "My schedule" (`#calview` in the crew role).
- **Dimensions:** Ease of use, Consistency.
- **What is wrong:** month arrows measure 36x36 and Today 71x36. The builder's calendar uses 48x48 and 246x48 for the same controls. A crew member on a ladder gets the smaller buttons.
- **Fix:** the crew calendar header uses the builder header component (or the same `--tap` sizes).
- **Lever:** the tap-size change in S2.
- **Tier:** small. Stackable.

**M5. Every website page fails 4.5:1 contrast.**
- **Where:** `site.css:5` to `12` and the inline styles of `app/privacy.html` and `app/terms.html`.
- **Dimensions:** Design, Cohesion.
- **What is wrong (axe, both viewports):**
  - `--ink-3:#928B7E` on paper is 2.91:1 (eyebrows, notes, the footer wordmark, table heads at 3.21:1).
  - Oak `#B0895A` used as text is 2.76:1 (the "true to the build" tag, film beats, the $99 price line).
  - The legal "← Back" link is 3.03:1.
  - `switch.html` has 20 failing nodes.
- **Why it matters:** older builders read this first. The app already fixed the same tokens (`--ink-3:#5C554A`, `--oak-ink`) and passes on every screen.
- **Fix (lever):** one shared token sheet (for example `tokens.css`) taken from the app's Refined Paper `:root`, imported by `site.css`, privacy, terms and `p.html`. Text uses `--oak-ink`, never `--oak`.
- **Check:** run axe `color-contrast` over the built `_site` pages in CI.
- **Tier:** normal. Standalone (website only: QA does not run on it, so the PR must carry its own axe check). No copy change.

**M6. `pitch-a.html` scrolls sideways on phones.**
- **Where:** `site.css:501`, `.limits{grid-template-columns:repeat(3,1fr);}`.
- **Dimensions:** Design.
- **What is wrong:** the page is 111px wider than the phone. The root cause is that this unconditional rule comes **after**, and overrides, the phone rule at `site.css:214` (`@media(max-width:820px){.limits{grid-template-columns:1fr;}}`). "How it works" is linked from the home footer.
- **Fix:** move the 3-column rule into a `min-width:821px` query.
- **Check:** "no page is wider than the phone at 390px" in the same site check as M5.
- **Tier:** small. Stackable with M5 or alone.

### Should-fix

**S1. Clay is used for counts and normal states, not only for blocked or overdue.**
- **Where and dimensions:** book cards, house sheet and Money. Design, Consistency (Balance Rule).
- **What is wrong (measured `color` = clay):**
  - every house card's "11 need you" count and the "Details needed" link on the book
  - "11 still need you" and the "Still open" section head on the house sheet
  - "$2,550.00 due" in Money, which is due Dec 27 and not overdue
  - "Waiting" pills on the crew house list
- **Why it matters:** when everything is red, nothing is. A homeowner or teammate looking over the builder's shoulder sees a wall of alarms, and it makes the builder look behind.
- **Fix (lever):** two named roles in the tokens, `--attn` (ink, for "needs you" counts) and `--alert` (clay, only on `.is-blocked` and `.is-overdue`). Replace direct `c-clay` and `--clay` text use.
- **Check:** a lint that lists allowed clay selectors.
- **Tier:** normal. Standalone (wide CSS). Peter's design call. No copy change.

**S2. Buttons under 48px that today's check lets through.**
- **Where:**
  - house desk header Back and house name, `.hs-back` and `.hs-home`: 46px on all 8 desk pages and the Person, Next site, Schedule, Stage, Ready and Homeowner access sheets
  - "Got it" on the switch tip: 71x44
  - progress booking rows: 44px
  - "Void payment" (invoice detail): 85x16, a destructive action in clay underline
  - desktop Money "1 cost" and "N costs" chips: 83x26 (48 of them)
  - desktop book "Open calendar": 131x36 pill (999px corners)
  - the Example bar role and Start over / Exit pills: 22 to 24px visible (their hit areas are padded)
- **Dimensions:** Ease of use, Consistency.
- **Fix (lever):** finish follow-up 1 of the 2026-12-19 audit. `app/qa-tapsize.js` asks for 48px on buttons and primary actions, with a named list of 44px grid exceptions (calendar day cells). Then raise the listed controls. Make "Void payment" a full-width quiet row like "Void this invoice" (already 48px).
- **Tier:** normal. Stackable after M4.

**S3. The switch-house tip covers the first Daily log card.**
- **Where:** `#swTip` (`app/plumb.html:4143`) on the house desk.
- **Dimensions:** Design, Intuitiveness.
- **What is wrong:** once settled, "Tap the house name to switch houses · Got it" floats over the "Today" title and chevron of the first card.
- **Fix:** put the tip in the flow under the header (push, not cover), or anchor it under the house name.
- **Tier:** small. Stackable.

**S4. Draw schedule says the same line twice and has two close buttons.**
- **Where:** `drawsRender`, `app/plumb.html:16305` and `16317`.
- **Dimensions:** Consistency, Design.
- **What is wrong:** with no stages, "Set up your payment stages for this house." prints twice (`drawSummaryLine` and the empty line). The body has its own Done button and `showInfo` adds a "Got it" footer.
- **Fix:** keep one line and one closer.
- **Tier:** small. Stackable. No new words.

**S5. Three sheets have no footer close.**
- **Where:** Your plan (`#bpScrim`, `:4302`), QuickBooks (`#qbScrim`, `:4307`), Subscribe (`#bsScrim`, `:4312`, which has only a quiet "Not now" link). Code-audited.
- **Dimensions:** Intuitiveness, Consistency.
- **What is wrong:** every other sheet ends with a 48px Done or Cancel. These close only by the grip or a tap on the dim area. That is a near dead end for an older builder in billing.
- **Fix (lever):** the shared sheet template always renders `.sheet-foot` with Done. A static check fails any `pmodal-scrim` whose markup or render has no foot.
- **Tier:** small. Stackable. Billing UI only, existing word "Done".

**S6. Money "More" menu.** See 3a.
- **Tier:** normal. Needs a money brief and Agency copy. Stack after S1.

**S7. Guided tour drift.** See 3c.
- **Tier:** small for the deletions, normal for the target check. The wording needs Agency copy.

**S8. Crew Field Notes is a different sheet.**
- **Where:** `subCapture` sheet, plus the Edit entry sheet (`openRecord`).
- **Dimensions:** Cohesion, Consistency.
- **What is wrong:**
  - The crew sheet is titled "Post an update", although the house door says "Field Notes".
  - It has a different subtitle and no Note / Leak / Damage labels.
  - Its area chips are pills (999px corners) with 44px-wide "…" buttons.
  - "Send to builder" wraps to two lines in its button.
  - The builder sheet uses 12px chips. Edit entry also uses pill chips.
- **Fix (lever):** one chip component (12px, 48px, shared `.chip`) for every chip group. One Field Notes sheet with a role flag. Whether crews get labels is Peter's call.
- **Tier:** normal. Standalone (touches the capture path, which is offline-sensitive: needs Peter's brief). Title change needs Agency copy.

**S9. Narrow phone rows wrap word by word.**
- **Where:** `.row` with `.row-aside` status words: Calendar day sheet ("Overlap" or "Confirmed" squeezes the text to about 120px, up to 9 lines), book Next packet card ("Details needed"), Money Homeowner box ("$7,700.00 / invoiced" on two lines).
- **Dimensions:** Design, Ease of use.
- **Fix (lever):** below 420px, `.row-aside` drops under the title as a meta line (one CSS rule in the row component).
- **Tier:** normal. Stackable.

**S10. The read-only Build brief cuts text off.**
- **Where:** `#briefScrim` for crew and homeowner.
- **Dimensions:** Design.
- **What is wrong:** read-only text sits in fixed-height `readonly` textareas. Measured 66 of 87px and 87 of 108px shown, so "Brass and black in the baths" is cut mid-line.
- **Fix:** render read-only briefs as text blocks. Keep textareas for the builder only.
- **Tier:** small. Stackable.

**S11. The website and the app use two design languages.**
- **Where:** `site.css`, `app/privacy.html`, `app/terms.html`, `app/tokens.html`.
- **Dimensions:** Cohesion, Design.
- **What is different:**
  - Paper is `#F2EEE6` on the site and `#EDE8DD` with white panels in the app.
  - Buttons and pills are fully round (999px, `site.css:62`, `183`, `241`). App buttons are 12px.
  - Site card corners are 18px and 28px.
  - Fraunces is used for site headings (`.pw h3`, `.hbeat-k`, `.expect b`). The app keeps Fraunces for the wordmark only (HANDOFF lesson) and uses Source Serif 4 for headings.
  - The site's phone mock-ups (`.phone .send` and similar) re-draw the app with old values.
  - `app/p.html` already matches the app, so a crew member going from the packet to the website meets a different look.
- **Fix (lever):** the shared token sheet from M5, plus `site.css` buttons on `--r-btn:12px` and `--tap:48px`, and headings on `--f-serif`. Update or delete `tokens.html`, which documents the old palette.
- **Tier:** normal. Standalone, after M5. No copy change.

**S12. Website calls to action.**
- **Where:** `index.html` header and hero.
- **Dimensions:** Intuitiveness, Design.
- **What is wrong:**
  - On iPhone, "Open the example build" wraps to two lines inside a pill (186x65), making the sticky header 67px tall.
  - At 1440x900 the hero's main button "Email me (Zoom free while early)" starts at y=934, below the fold. The house drawing and wordmark fill the first screen.
- **Fix:** a shorter phone label (**Needs Agency copy**), and lower the hero drawing's height so the main button sits in the first screen.
- **Tier:** small. Stackable with M6.

**S13. Desktop crew and homeowner screens stretch edge to edge.**
- **Where:** `body.shell` (crew and homeowner) at 1440px.
- **Dimensions:** Design, Cohesion.
- **What is wrong:** cards run about 1360px wide, so one line of text spans the whole monitor. The builder book has a real two-column desktop, and `p.html` caps at 520px.
- **Fix:** cap the shell column at about 720px, centred.
- **Tier:** small. Stackable.

**S14. "See your house" shows on the homeowner's Home.**
- **Where:** `#clHouseBar` (`app/plumb.html:4103`).
- **Dimensions:** Intuitiveness.
- **What is wrong:** the bottom button goes to `clientGo('home')`, and it shows while the homeowner is already on Home. It does nothing.
- **Fix:** hide it on Home.
- **Tier:** small. Stackable.

**S15. The desktop Money table is cramped.**
- **Where:** `#budgetScrim` table at 1440px.
- **Dimensions:** Design, Consistency.
- **What is wrong:**
  - The line and selector boxes are cut ("Permits & site worl", "Site & E:").
  - Budget shows a raw "64000" next to "$0.00" and "$61,800.00" in the same row.
  - The "1 cost" chip pokes past the panel edge.
- **Fix:** a wider desktop Money sheet, or move the selectors into the line sheet. Show the budget as money until it is tapped to edit.
- **Tier:** normal. Needs a money brief (display only). Standalone.

**S16. Delete account error and button.**
- **Where:** `openDeleteAccount` and `#delAcctScrim` (`app/plumb.html:4692`, `8928`).
- **Dimensions:** Consistency, Intuitiveness.
- **What is wrong:**
  - The error prints the raw server message ("sign in first") under the line.
  - "Keep my account" uses the old `b1` class without `btn`, so it is grey and unlike every other footer.
  - The preview says "other sites" where the North Star word is "house".
- **Fix:** drop the raw message from the customer line (log it instead) and use `btn btn-secondary`. Word changes need Agency copy.
- **Tier:** small. Auth-adjacent: needs Peter's OK.

**S17. Desktop first visit covers sign-in with a Home Screen nudge.**
- **Where:** `#installScrim` over `#login` at 1440px.
- **Dimensions:** Intuitiveness.
- **What is wrong:** a desktop builder is told to "Add SitePlumb to your Home Screen" on top of the sign-in form. The sign-in line ("Sign in to your private workspace. With sync connected this is a real account; otherwise it's stored on this device.") is jargon.
- **Fix:** show the nudge only on phones, after sign-in. **Needs Agency copy** for the sign-in line.
- **Tier:** small. Auth screen: needs Peter's OK.

### Nice-to-have

- **N1. Word drift** (Cohesion, Intuitiveness).
  - Schedule, Calendar, Trades calendar and My schedule name one thing. People, Team, Roster and Crews name another.
  - "Decisions" sits in both Company and Settings.
  - Settings has a "People, calendar, and invoices" row that repeats the Company button.
  - Lever: an Agency glossary in `app/qa-copy.js` (banned synonyms). **Needs Agency copy.** Normal.
- **N2. Close verbs** (Consistency). Done, Got it, Cancel, Back, Not now and Keep my account all close sheets. Rule: Done for read-only sheets; Cancel plus one primary for forms. Small, with Agency.
- **N3. The "On this device" chip** sits under every role header. It is technical; show it only when offline or not yet synced. **Needs Agency copy.** Small.
- **N4. Jargon a builder can see:** "Sandbox (test company)", "No token yet — tap Turn on", "Cloud did not accept this phone", "Homeowner portals and templates ... switch to Live". **Needs Agency copy.** Small.
- **N5. "awaiting builder" in clay italics** on `p.html` and crew Selections ("Awaiting builder: Rough-in dimension"). Balance Rule: it reads as the builder being late, in front of the crew. Use ink and a neutral line (**Needs Agency copy**). Small.
- **N6. Calendar days from the next month** are 1.93:1 contrast (axe) yet still tappable. Raise the contrast or make them inert. Small.
- **N7. `p.html` with no signal and no saved copy** shows only "Opening your packet…" for up to 20 seconds (`__gpWaitMs` default, `app/p.html:575`) before the Try again line. Show the "needs a bar of signal" line at about 4s. Offline path: needs Peter's brief. Small.
- **N8. Tokens declared eight times in the app.** `:root` appears at `app/plumb.html:21` and `2024` with different `--r` and `--r-sm` (18 and 13 vs 16 and 10). The same Refined Paper values are re-declared on `#overview`, `body.own`, `body.shell`, `#login`, `#installGate` and `#guestScrim` (`:2686`, `2802`, `3410`, `3511`, `3598`, `3636`). Buttons carry both old (`b1 b-go`) and new (`btn btn-primary`) classes on about 100 elements. Lever: one `:root`, scopes only override what differs. Hard. Part of the pinned `plumb.html` split.
- **N9. Two old pages still in the repo.** `app/restore-2.319.0-full-site/` (pinch zoom off, old tabs) and `app/tokens.html` (old palette) are not published but are easy to copy from by mistake. Move them to an `archive/` folder or delete them. Small.
- **N10. Website structure.**
  - `404.html` redirects to home with no "page not found" line.
  - `homeowners.html` and `switch.html` have no `h1`.
  - No page has a `main` landmark.
  - An `h4` follows an `h2`.
  - Small.
- **N11. The demo homeowner hero contradicts itself:** "Finished — congratulations" with "Now building · Final walkthrough complete" and "Drywall · Fri, Jan 8" (house p9). Check the hero line logic for finished houses. Small.
- **N12. Edit selection.** The status stepper dots are tappable at 56x14, and "Upgrade or credit" just overflows its segment (148 in 147px). Small, after S2.
- **N13. The Example bar's role switch** (Builder / Homeowner / Crew) is the smallest thing on screen, yet the website sells "Open it as the builder, the homeowner, or the crew". Give it full 48px segments. Small.

---

## 5. Recommended execution plan (for `claude-queue.yml`)

Each item below becomes one issue and one small PR. Every app PR runs `npm run bump`, so the queue runs them one at a time (it does). Items that touch the same CSS block are ordered so they do not fight.

**Queue 1: small, stackable app fixes. No new words, no brief.**
1. M2: Field Notes chips fit, plus the "text fits its control" probe.
2. M4: crew calendar header at 48px.
3. S3: switch tip in flow.
4. S4: Draw schedule, one line and one closer.
5. S10: read-only briefs as text.
6. S14: hide "See your house" on Home.
7. S13: shell column cap on desktop.
8. S5: footer Done on Your plan, QuickBooks and Subscribe, plus the static "every sheet has a foot" check.

**Queue 2: the website (no app files, so add the site checks in the same PRs).**
1. M6: `.limits` media fix, plus a "no sideways scroll at 390px" site check.
2. M5: shared `tokens.css` and axe contrast over the built site.
3. S11: site buttons, corners and headings on the shared tokens; update or archive `tokens.html` (N9).
4. S12 layout half (hero height). The label needs Agency copy.

**Queue 3: checks that raise the floor (normal).**
1. S2: `qa-tapsize.js` at 48px for buttons with a named grid list, then raise the failing controls.
2. S7 part 1: delete TOUR.grand and TOUR.teamLegacy, plus the "every tour target is visible in its role" check.
3. S9: `.row-aside` stacks on narrow phones.
4. M3: Cost report two-up on phones, plus the "nothing past the sheet edge" probe. Peter confirms there is no money brief needed for display-only.

**Standalone, hard, one at a time (Peter's go first).**
- M1: one house router and the "no tab bar for builders" check. Do this before any other house navigation work. It is the first slice of the pinned `plumb.html` split.
- S1: clay roles (`--attn` and `--alert`) and the clay lint. Peter's design call.
- N8: one `:root` token block in the app (with the split).

**Waiting on Agency copy and Peter's brief (batch the words in one Agency request).**
- S6 Money "More" grouping (money brief).
- S7 part 2: tour lines for steps 6, 8, 9 (and 7).
- S8 one Field Notes sheet for crews (offline brief).
- S12 phone header label, S16 and S17 sign-in and delete lines (auth OK).
- N1 to N5 words.

---

## Notes

- Pre-Recommendation Gate: every fix above is visual, wording or navigation. None adds a screen, a tab, a setting or a module. The new checks follow the Lauren Tan test. M1, S1, S6 and S8 carry the gate questions that need Peter (layout law, Balance Rule, money brief, offline brief).
- Not covered by this audit: real-device compositing (iOS soft edge, keyboard, share sheets), WebKit and Firefox rendering (the engines job covers those), and live Stripe, QuickBooks and Firebase responses. Those states were code-audited only.
- Screenshots and probe output stayed in `/tmp/pw` on the runner and are not in the repo.
