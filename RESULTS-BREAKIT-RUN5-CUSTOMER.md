# Break-it run 5 of 5: the customer-facing sweep (2.577.0)

Date: 2026-12-07. Branch `claude/2.577.0-breakit-customer`, based on main 7f61f37 (2.576.0). This is the last run.
Goal: find anything a builder, crew or homeowner would trip on before production, on every screen, at iPhone size.

**Is this how Lauren Tan would fix it?** Yes, in one line: each problem is fixed where it starts (one date helper, the trade list, one tap-area rule), and each kind that showed up has a check that fails on it: a raw date on any crew or homeowner screen, a trade the app cannot name, a straight apostrophe on screen, and a small control measured in a real browser.

## Screens and roles walked
- **Where:** the local build and the Example build (`/app/?demo=1`), in WebKit (iPhone 13 profile) at **390×844 and 375×667**. Every Google and Firebase host was blocked, so nothing reached production. No production read or write.
- **Builder:** the book, All houses and Needs you, the house peek sheet, all 10 houses and their tabs (Log, Needs you, Build, Files), Field Notes, Money and budget, invoices, calendar and Free crews, Company, People, Settings, More choosers, selection and spec sheets, Decisions.
- **Crew:** all 25 crews: house list, each house, and its Todo, Selections, Documents and Packet tabs, Field Notes, calendar, Settings.
- **Homeowner:** all 10 homes: Home, Progress, Specs, Documents, Money, invoices and approvals, Raise a concern, Share an idea.
- **Free pages:** `p.html` (crew packet, read in code, the page needs a live link), 404, Terms, Privacy, landing, homeowners, switch and pitch pages (spell-checked only, nothing changed).
- **Census:**
  - **Live:** 2,934 screen states, 2,607 taps, 2,798 unique visible lines (about 13,000 words, plus every placeholder, label and title). 0 page errors. 0 horizontal overflow at either size.
  - **Static:** 21,834 string runs and 49,762 words in `app/plumb.html`, spell-checked against hunspell en_US. Nothing misspelled; the unknown words are product, street and trade names.
  - **Tools:** `walk/crawl.cjs` (the crawler), `walk/census_static.py`, `walk/analyze_text.py`, `walk/shot.cjs`. Table: `walk/census-table.md`. Raw data: `walk/crawl/*.json`.
- **Shots:** `/workspace/home-redesign/consistency/breakit-run5/walk/shots/` (before) and `/workspace/home-redesign/consistency/2.577.0/walk/` (after). I looked at them.
- **Role comparison:** `app/breakit.js` still passes (25 crews, 10 homeowners, 2,001 doors). A crawl pass that also read crew and homeowner text for dollar figures found only a crawler artifact (the Example's own role switch), not a leak.

## Findings

### High
None. Nothing blocked a task, lost data, or showed the wrong person's information.

### Medium
1. **A due date or payment date printed as 2026-12-17.** The invoice header, the invoice lists, the homeowner's approve note ("…due 2026-12-14 looks right"), the payment rows, and the void box all printed the stored form. The printed house record put "Due 2026-12-17" beside "Payment · Nov 25, 2026" in one document. `plumb.html` (homeowner money list 14266; invoice sheet 18584, 18593, 18599, 18611; void box 18804; printed record 19005; invoice print 18911; builder list 19170). **Fixed.**
2. **The Example's masonry crew had a trade the app could not name.** The crew screen read "Your builder marked mason ready", "mason · 1 house" and "No selections fall under your scope (mason) yet". Same for trade "carp" on a budget line. **Fixed** (seed uses `concrete`, `fireplace`, `finish`).
3. **Money readings that disagree on one house (not changed).** For 47205 Fieldstone Dr the peek sheet says "Under budget · $232,100.00 left" while the Money sheet says "On budget — Projected to land exactly on budget" (`houseBudgetLine` ~14690 and the peek card). They use different bases (spent against projected). See RISKY below.

### Low
4. **Controls under 44px.** The Example bar's Builder / Homeowner / Crew (24px) and Start over / Exit (26px); the five selection status dots (14px); Void payment (22px). **Fixed** with an invisible tap area. Not changed: the calendar crew legend (20px rows on a 27px pitch), calendar day cells (39px), "Hide" on the homeowner's money (35×38), calendar arrows (36px), the "How SitePlumb works" link (18px), and "Like it? Free Zoom setup" (17px).
5. **Straight apostrophes** in 15 on-screen sentences next to 71 curly ones ("you're", "can't", "Site's clean", "city's email"). **Fixed.**
6. **A hyphen used as a dash** in four sign-in messages. **Fixed.**
7. **Builder house page:** the street is cut ("5120 Linden Ri…") beside "‹ Houses" and the chevron at 390; the "On this device" pill stretches edge to edge. Layout calls, listed only.
8. **Cramped spots at 390:** Field Notes chips "Damage" and "Decision" touch their edges; the invoice's "Reason (e.g. co…" placeholder is clipped and "Add payment" wraps; the crew's house title nearly touches the card below it and repeats the street under it. Listed only.
9. **Example seed text:** " - " between words, "walkthrough with client", "Crown moulding". Changing seed text moves pixel baselines, so listed only.
- **Not bugs:** sheet grabbers (every sheet has Done), 50×30 switches, "dead" taps that were already-selected chips or links that leave the page (mailto, https), `.device` scroll-width flags (checked in shots: nothing is cut). No "running behind" line shows anywhere by default, nothing blames the builder, and no crew screen shows money.

## Safe fixes made (2.577.0, one PR)
1. **Dates:** `invDueText` (the helper the "past due" text already used) is now used everywhere a due date or payment date shows. The printed record uses `_hxDay`. The CSV export keeps ISO on purpose (it is a machine file).
2. **Seed trades:** Old World Masonry is `concrete`, its booking `concrete`, the two Fireplace lines `fireplace`, Deck & porch `finish`.
3. **Tap areas:** one `.hit44` class (`::after` with a per-control size). It is on the Example bar buttons, the selection status dots (on the circle itself, so the step-line check "a tap inside a circle lands on that circle" still passes), and Void payment. No pixel changes.
4. **Words:** 15 straight apostrophes became curly, and 4 hyphens became em dashes.
5. **Version:** `PLUMB_VERSION` "2.577.0 - Dates read as dates and small buttons are easier to tap", `APP_VERSION`, `SW_CACHE_EXPECTED`, `app/sw.js` `CACHE` `plumb-v2.577.0`, the 4 sim assert lines, `app/index.html` = `app/plumb.html` (`cmp` clean).
- No stored data, rules, server, billing logic, offline or sync behaviour changed. No pixel baseline blessed; no CSS change moves a pixel, and the CI engines job will confirm.

### Deterministic checks added
- **`app/breakit.js`:** any crew or homeowner screen showing a raw `2026-10-18` date fails (it caught 7 houses' printed record on the old code).
- **Sim section `break-it run 5` (7 checks):** no raw due or payment date in source; `invDueText` behaves; every crew, booking and budget-line trade on the Example is a trade the app can name (runtime and a source scan of `specialty:` and `trade:`); no straight apostrophe in an on-screen sentence; the tap-area rule and its users exist; no hyphen-as-dash in the sign-in messages. **Against 2.576.0 six of them fail**, and they pass on 2.577.0. The 2.528.0 "note under it names the due date" test was updated to expect the day text.
- **`app/qa-tapsize.js` (new), run in the CI engines job from `qa-smoke.js` on WebKit and Firefox:** it walks outward from each small control with `elementFromPoint` and fails if the area under a thumb is under 44px in either direction. Run locally in WebKit: Example bar (5 controls), status dots (5), Void payment (1) all pass. **CI caught one miss on the first push:** Void payment measured 40–41px in the engines job (font rendering differs from this box), so its tap area was widened (default inset 12px to 14px) and the check passes with margin. `qa-stepline.js` also passes locally (0 failures).

## Local suite (final code)
| Check | Result |
|---|---|
| `node subfilter.js` | PASS |
| `TZ=UTC node sim.js` | PASS, 3,144 checks |
| `TZ=America/Detroit node sim.js` | PASS, 3,144 checks |
| `node app/breakit.js` | PASS, 25 crews and 10 homeowners, 2,001 doors, now with the raw-date check |
| `qa-tapsize.js`, `qa-stepline.js` in WebKit | PASS |
- The 2.568–2.576 guards still hold (sim and ritual sections pass): `openChoice` `.own-panel`, the Field Notes i, no `backdrop-filter`, `#topInset`, `--top-soft`/`--top-edge`, the sign-out push token, the money-sheet role backstop, `breakit.js`, the run-2 money levers, the run-3 byUid levers, and the run-4 note numberer and void-by-id. The qa.js clipped-header check runs only in CI (it needs puppeteer).
- No rules, Functions, `firebase.json` or workflow file touched, so the emulator replays were not rerun.

## Copy for Agency
Nothing below was changed.

| Place (file:line, `app/plumb.html`) | Current text | What is wrong | What the replacement needs to say |
|---|---|---|---|
| 8775 (Settings row), 4544 (Example bar) | "Free Zoom setup" / "Your first house, set up with you on a call. Free while early." / "Like it? Free Zoom setup" | Pricing and marketing wording inside the app ("Free while early") | Whether the offer is still true and how long. One consistent offer line for builders only, and whether it should appear to crews and homeowners at all. |
| 24523 | "Thanks — sent to the dev list" | Developer wording shown to a customer who reports a problem | A plain thanks that says the report reached SitePlumb. |
| 12777 | "Cloud sync is blocked by security rules" | Developer wording. It does not say what happened or what to do. | What happened (the change is saved on this phone, not yet on SitePlumb), and what to do (try again or tell the builder). |
| 7572, 9878, 24417, 24504 | "Connect sync first (workbench)" | "workbench" is the owner's developer panel | What a builder should do when the connection is not ready. |
| 7570, 9876, 10164, 10174 | "Invites work in Live mode" | The Example's own sheet says "Invite codes work in your own builds, not the example"; these say "Live mode" | One name for real versus Example, used everywhere. |
| 5103 | "…Until devices are synced, this is a local marker — it doesn't ping their phone yet." | "synced", "ping" and "local marker" are not builder language | A plain line saying what the Notify button does today. |
| 8564–8600, 8739 | "Bring in a job", "Name the job first", "Job created", "Also where you start a new job" | "job" where every other screen says "house" | Decide: house everywhere, or keep job for the bring-in flow. Then align the toasts. |
| 8955 (tour audio) | "This is your contractor view" | The crew's own word is "crew". The tour has recorded voice, so changing the text alone would not match the audio. | A crew-view line and a matching new recording. |
| 5445, 5515, 5596 (seed) and the signed spec sheet | "Signed by Buyer", "HELD FOR BUYER", "Buyers choose within your lines" | "Buyer" next to "homeowner" everywhere else | Whether "Buyer" is deliberate for the signed sheet. If not, "Homeowner". |
| 22515 | "Sent with SitePlumb · this link expires 12/14/2026" | Third date style (the app says "Dec 14"). It follows the phone's locale. | Whether the footer keeps a numeric date or reads "Dec 14, 2026", and whether it names the year. |
| 17523, 17532 | "Add a note or a photo" and "Add a photo or a note" | Same check, two orders | One sentence for both. |
| 18934, 22516 | "Builders: see how SitePlumb works" / "see how SitePlumb works" | Marketing line in free pages; they must stay the one quiet line | Confirm the single quiet line is the same on the crew packet, homeowner portal and closeout PDF. |
| Seed text near 5409, 5550 and 5514 | "walkthrough with client", "Crown moulding" | "client" is not the app's word; "moulding" is the British spelling | "homeowner", "molding", if the Example's text may change (it moves pixel baselines). |
| `privacy.html`, `terms.html`, landing and pitch pages | Spell-check only: nothing misspelled | n/a | Nothing. |

## ESCALATE
None. Nothing in this sweep touched payments or billing behaviour, Firestore data or sync, security rules, auth or offline.

## RISKY / NEEDS PETER
1. **"Under budget · $232,100.00 left" versus "On budget" for the same house** (peek sheet and Money sheet, 47205 Fieldstone Dr). It is money display, so I did not touch it. **Recommended:** the peek card quotes the same number and wording as the Money sheet's hero, using the one `houseBudgetLine`.
2. **The calendar crew legend** has 20px rows on a 27px pitch. A 44px tap needs a taller legend. **Recommended:** keep the legend as it is (it is a filter, and every crew is also tappable on the day grid), or make it a two-column list with 44px rows once the calendar redesign lands.
3. **The builder house header** cuts the street ("5120 Linden Ri…") and its "On this device" pill runs edge to edge. **Recommended:** let the street wrap to two lines and give the pill the book's compact style. It moves pixel baselines.

## Decisions taken
- Reuse `invDueText` (a day, plus the year only when it is another year) instead of adding a second date formatter, because the "past due" text already used it. The CSV export keeps ISO.
- Seed trades changed in the Example instead of a "make a label out of any key" fallback, because an unknown trade in real data cannot happen (the picker only offers the list); the lever is the check on the seed.
- The tap area goes on the control, not a taller control, so no pixel moves. The selection dots take it on the circle so the step-line check still passes.
- The calendar legend, day cells and other mild cases (35–39px) were listed, not stretched, because stretching changes the layout.
- No customer wording was written. Plain typo and consistency fixes only.
- Process: the launcher saved WIP checkpoint commits; I squashed them into one commit on `origin/main`. No broad `pkill` was used; background processes were stopped by PID.

## Exact iPhone steps (labels checked in code)
1. **Dates:** sign in as a builder on a test house with an invoice → **Company** → **Invoices** (or the house's **Money**) → open the invoice. The header reads "due Dec 13", not "due 2026-12-13", and the payment rows read "Oct 23 · Upgrade deposit". As a homeowner: **Money** → an invoice → the note under **Approve** reads "…due Dec 14 looks right".
2. **Void payment:** on that invoice, **Void payment** is easy to hit (44px area). The box still asks for a reason.
3. **Selection status:** house → **Needs you** (or Selections) → a selection → the five dots under **Status** are easy to tap.
4. **Example:** open `/app/?demo=1`. **Builder / Homeowner / Crew**, **Start over** and **Exit** are easy to hit. As the crew **Old World Masonry** the trade reads "Concrete / Masonry".
5. **Words:** the sign-in **Forgot password** flow reads "New link sent — check your email and spam". Any sheet with "you're" or "can't" shows the curly apostrophe.

## Run state: all five runs are done from my side
- Run 1 (privacy by role), run 2 (money), run 3 (security), run 4 (offline) and this run 5 (customer sweep) are all complete.
- **Not touched, as instructed:** run-1 L2–L7, run-2 R1–R4, run-3 S2 and S5–S8, F1, run-4 B1, the sign-out prompt and the builder-note numbering, and the qbCallback item.
- Reminder: rules changes still need Peter's **Publish rules**. This PR changes no rules and no `functions/**`.

## Files
`app/plumb.html` (= `app/index.html`), `app/sw.js`, `app/sim.js`, `app/breakit.js`, `app/qa-tapsize.js` (new), `app/qa-smoke.js`, this report (copy under `/workspace/home-redesign/consistency/breakit-run5/`).
