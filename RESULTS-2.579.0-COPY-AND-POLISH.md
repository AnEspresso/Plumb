# 2.579.0: Agency's words dropped in, and the run 5 choices (copy run B)

Date: 2026-12-07. Branch `claude/2.579.0-copy-and-polish`, based on main ce9583e (2.578.0). One PR. Peter (12/7, 8:59 PM): ship tonight, recommended option on every choice.

**Is this how Lauren Tan would fix it?** Yes. Each word sits in the one place it is made, and each kind of mistake has a check that fails on the old words:
- The date is built by one small function that no phone locale can change (`monDYText`), not by `toLocaleDateString`.
- The cloud-refused sentence comes from one function (`syncRefusedText`) that picks the role.
- The house page's budget line now follows the Money sheet's reading, so the two cannot disagree again.
- The long toast and the long street are fixed where the layout starts (toast `width:max-content`, `header .hn-name` wraps), and `qa-copy.js` measures both in WebKit and Firefox.

I wrote no customer copy. Every string below is Agency's, character for character, except one typographic fold (see Decisions, 1).

## Agency rows (AGENCY-COPY-12-07.md)

| Row | Result | Where (`app/plumb.html` unless noted) |
|---|---|---|
| 1 Offer | **Applied.** Settings title "Free Zoom setup", subline "Your first house, set up with you on a call. The call is free." Example bar "Like it? Book a free Zoom setup". "Free while early" is gone from the app. | `renderSettings` (builder branch only: it is not drawn for crews, homeowners, or a builder account wearing either hat); Example bar `excBanner`. Also `app/p.html` has none. |
| 2 Report toast | **Applied:** "Thanks. Your report reached SitePlumb." See "Needs Peter" 1 (it is not fully true). | `submitFeedback` |
| 3 Cloud refused | **Applied, two versions by role.** Builder: "...If it keeps happening, email support@siteplumb.com." Crew and homeowner: "...If it keeps happening, tell your builder." Both start "Saved on this phone, but it didn't reach SitePlumb. Try again." | new `syncRefusedText()`, called by `Sync._permFail` |
| 4 Not connected | **Applied to the two builder-facing toasts:** "This phone isn't connected to SitePlumb yet. Check your connection and try again." | `mintTeamInvite`, `createInvite`. **Not applied** to the two developer-panel lines, see below. |
| 5 Live mode / Example | **Applied.** "Invites work in your own houses, not the Example." on all four invite doors; the Example's own sheet toast is now the whole Agency sentence "Invite codes work in your own houses, not the Example." The sheet's sub-line "In your own builds you invite real ones with a code." became "...your own houses..." (the one word the brief named). | `mintTeamInvite`, `createInvite`, two more invite doors, `peopleDemoInvite`, the Example company sheet |
| 6 Cleared to start | **Applied:** "For now, this only shows on your screen. It doesn't alert their phone yet." (replaces "Until devices are synced…") | the House ready sheet note |
| 7 Job to house | **Applied to the four listed strings:** "Bring in a house" (both title lines), "Name the house first", "House added", "Also where you start a new house". | `renderImport`, `impCreateSite`, `renderSettings` |
| 8 Crew tour | **Not changed, on purpose.** The tour has recorded audio. Text "This is your contractor view" and its audio are both exactly as they were, so they cannot disagree. A sim line pins the text, so changing it without the audio fails. When Agency's line "This is your crew view." is recorded, change both and update that line. | tour step "Welcome" (crew) |
| 9 Buyer | **Applied:** "Signed by homeowner" (seed sign-offs `by:'homeowner'`, shown by the signed spec sheet), "HELD FOR HOMEOWNER" (two seed selections), "Homeowners choose within your lines". | seed, `SETUP_LEVELS` |
| 10 Footer date | **Applied:** "Sent with SitePlumb · this link expires Dec 14, 2026". Built by `monDYText` from the date's own parts and a fixed month list, in the phone's own time zone. | `monDYText` in `plumb.html` (in-app packet preview) and in `app/p.html` (the crew's real page) |
| 11 One sentence | **Applied:** "Add a note or a photo" for both Share an idea and Raise a concern. | `submitIdea`, `submitConcern` |
| 12 One quiet line | **Applied:** exactly "Builders: see how SitePlumb works" on the crew packet (`p.html` and the preview), the homeowner portal line (Settings), and the closeout PDF footer (it was "…works at siteplumb.com"). | `HOUSE_EXPORT_FOOT`, `p.html`, `gp-foot`, `hoRefLine` |
| 13 Example text | **Applied:** "walkthrough with homeowner" (two notes), "Crown molding" (two places: the selection and its invoice line). | seed |
| 14 Sign-out | **Verified, left alone.** "Sign out?", the "…If you sign out now, they may be lost." body, "Stay signed in" (primary), "Sign out anyway" match word for word. The first body stays out because it is not true when a different person signs in next (2.578.0 report). | `SIGN_OUT_UNSENT` |

### Not applied (and why)
- **Row 4, the two developer-panel lines** (`devPushAll` and the usage loader). Their text was "Connect sync first", with no "(workbench)", so the target string is not there. They live in the owner's hidden developer panel. Left as they were. If Agency wants the same sentence there, it is a two-word swap.
- **Row 7, the rest of the bring-in flow still says "job"**, and I did not touch it because Agency's file lists four strings and writing the other sentences is writing copy:
  - body "First, name the job — then we'll catch the build up…" and the placeholder "Job name or street address";
  - toasts "Create the job first" and "You can set up a job any time from the + on the home screen";
  - the start sheet's "Bring an in-flight job in" and "Start with one job…";
  - the sheet title fallback "This job", and the tour lines that say "job" (the tour has audio).
  - **This leaves "Bring in a house" over a body that says "job" on the same screen.** It needs Agency to say "house everywhere" for those sentences.
- **Row 9, two seed notes still say buyer:** "Buyer prospect walkthrough Thursday…" and "Held open so a buyer can personalize…". Agency's row names three strings, not these.
- **Row 5, other "Live mode" text:** the toast "Link is ready to copy. Texts send in Live mode." is not in Agency's file.
- **Row 1, outside the app:** the landing page (`index.html`: "Email me (Zoom free while early)", the free-note) and `app/terms.html` still say "free while…". Agency's row says "from the app", and these pages are not in the file. Peter's 12/7 confirmation is that the call stays free, so these may need Agency's attention.
- **Same class of mistake, not in the file:** `app/p.html` still prints other dates in the phone's locale (the hero date range, "Confirmed" date, question dates). Only the footer was named.
- **Setup question "How custom are your builds?"** uses "builds" for what the builder builds. Not part of row 5.

## Run 5 choices (all the recommended option)

1. **The house page's budget line is the Money sheet's reading. Display only.**
   - `houseBudgetLine(cs)` (the one helper behind the house strip and the Money door) now decides from the hero's own basis: budget against projected. Before, it said "Under budget · {budget minus contracted} left" while the hero said "On budget".
   - 47205 Fieldstone Dr now reads **"On budget"** on the peek card and on the Money sheet.
   - Numbers and words: "On budget" and "No budget yet" are the hero's. "Projected {x} over budget" and "{x} over budget" are the existing words and already used the hero's amount. When a builder has set a lower expected cost, the line reads "Under budget · {x} left" with the hero's amount.
   - **No money math, stored data, billing or sync changed.** `costSummary`, `budgetLeft`, `moneyTotHTML` and every stored number are untouched, and a sim check reads the function source for any write.
   - The build card's "Remaining" is still budget minus contracted, so it can say "$400.00 Remaining" next to an "On budget" line. That is the two different questions on two different words.
   - The 2.462.0 money-figure baseline (`qa-baseline/f2-money-2.462.0.json`) lost exactly one figure: `p10.houseLine` was `["$232,100"]` and is now `[]`. The old line carried that figure.
2. **The calendar legend stays as it is.** No change, and a sim line pins its two layout rules so a later change has to be deliberate.
3. **Builder house header.**
   - The street wraps to two lines (two at most) instead of "5120 Linden Ri…".
   - "On this device" is the book's compact line: small, muted, at the page's left edge, no capsule across the phone. The two states a thumb can tap ("Sign in again", "Not saved") keep their capsule.
   - **Measured:** the pill was 390 wide at x=0 and the street scrolled 247 in a 203 box; now the pill is 104 wide at x=24 and the street fits on two lines.
4. **One more fix the new words needed:** the toast was half the phone wide, so Agency's longer sentences stacked five lines high over the buttons. `.toast` now has `width:max-content`, so the same sentence takes three lines at the real maximum width.

## Baselines that move (not blessed; the parent blesses from the CI `qa-shots` artifact)
I cannot run `qa.js` here (it needs Puppeteer), so this is from what each screen shows. CI will confirm exactly.
- **Expected to move, text only:** the Example bar line on every Example screen ("Like it? Free Zoom setup" is now "Like it? Book a free Zoom setup"): `02-exit-fork`, `08-job-cost-report`, and in the tight set `home`, `house`, `people`, `add-sub`, `company`.
- **Footer date text:** `11-guest-packet`, `12-guest-confirmed`, `13-guest-question`, `14-phtml-packet` ("this link expires 12/17/2026" becomes "Dec 17, 2026").
- **House header (street wrap and compact pill):** none of the six baselines shows a long street on the house header; `tight/house` is the house sheet, not the header. So I expect no baseline to move for the header.
- Any of these may sit under the 0.6% threshold and not fail at all.

## Decisions taken
1. **Apostrophes.** Agency typed straight apostrophes ("didn't", "isn't", "haven't"). The app prints the curly one ’ and the 2.577.0 check fails a straight one on screen (row 14 shipped curly in 2.578.0). That is the only change to Agency's characters; the sim folds ’ to ' and compares everything else exactly.
2. **"Also where you start a new house"** keeps its capital A: Agency's file lists it in lower case as part of a list of replacements, and on screen it begins a sentence.
3. **Row 5's Example sheet:** the whole Agency sentence replaces the old toast, so "Tap Set up to start yours." is gone (Agency's sentence ends after "Example.").
4. **Row 3 role split:** `role==='builder'` gets the support email; crews, homeowners and anyone else get "tell your builder".
5. **Row 4's dev-panel lines** left alone (above).
6. **Row 10's time zone:** the phone's own, as the old footer was. A date is "Dec 14, 2026" for everyone, in every language.
7. **Budget line (run 5):** reuse the existing approved wordings; only the state and the amount follow the hero.
8. **The f2 money baseline** edit is the one intended figure change.
9. **Toast `width:max-content`:** an extra CSS line, taken because the new sentences are longer. It affects every long toast.

## Needs Peter
1. **Row 2 is not fully true as written.** "Your report reached SitePlumb" is shown after the report is saved on the phone. The full text stays on the phone; only a 30-character event line (`feedbackNew`) goes up, and only when signed in and connected. The old "sent to the dev list" was equally loose. The words are Agency's, so I used them. If reports should truly reach SitePlumb, that is a sync change (rules and a new place for reports), which I did not start.
2. The "job" words left in the bring-in flow (above).
3. The landing page and terms say "free while early" (above).

## ESCALATE
None. Nothing here touches payments, billing, Firestore data, sync, rules, auth or offline. No rules, `functions/**`, `firebase.json` or workflow file changed. L2–L7, R3, R4, S2, S5–S8, F1 and qbCallback untouched. The two 2.578.0 "copy needed" items (stage-window toast, the payment-kept-outside sentence) are not added; behaviour is as it was.

## Deterministic checks
- **Sim, new section `copy and polish (2.579.0)`, 31 checks** (3171 to 3202). Every probe catches its own error. It covers:
  - rows 1 to 14, each string exactly, and the old strings gone: "Free while early", "sent to the dev list", "blocked by security rules", "(workbench)", "Invites work in Live mode", "your own builds", "Until devices are synced", "Bring in a job" and the three other job strings, "by:'Buyer'", "HELD FOR BUYER", "Buyers choose", "walkthrough with client", "moulding", "Add a photo or a note", "at siteplumb.com";
  - the Zoom offer is hidden from a crew, a homeowner and a builder wearing either hat;
  - the footer date with `toLocaleDateString` replaced by a junk locale: Dec 14, 2026 / Jan 3, 2027 / Jul 9, 2026, in the app and in `p.html`;
  - both role versions of the cloud-refused toast, through the real `_permFail`;
  - the invite toasts through the real functions, in Example and in real mode with no connection;
  - the peek line against the Money hero on every house for the owner and a PM, and 47205 Fieldstone Dr by name; the function source has no write;
  - the tour text is pinned (row 8), and the legend rules are pinned.
- **`app/qa-copy.js` (new), run in the CI engines job from `qa-smoke.js` on WebKit and Firefox:** the long street fits on two lines, the status is a small line and not a capsule, and a long toast is as wide as a toast may be.
- **Updated on purpose:** the Zoom row and Example bar lines, the closeout footer (`FOOT`), two budget-line lines (the old "Under budget · left" expectations), the version lines.
- **Proof the checks bite:** the new `sim.js` run against 2.578.0's `app/` (a clean copy of ce9583e): **36 checks fail** (4 version lines, 2 closeout footer lines and the rest the behaviour lines), and every row's check fails there. `qa-copy.js` on 2.578.0: all 3 fail in WebKit and Firefox (street 1 line and cut, pill 390 wide, toast 220 wide and 140 high); on 2.579.0 all 3 pass in both.

## Local suite (final code)
| Check | Result |
|---|---|
| `node subfilter.js` | PASS |
| `TZ=UTC node sim.js` | **PASS, 3202 checks** |
| `TZ=America/Detroit node sim.js` | **PASS, 3202 checks** |
| `node app/breakit.js` | PASS: 25 crews, 10 homeowners, 2,001 doors, raw-date scan included |
| `qa-copy.js` (new), `qa-tapsize.js`, `qa-stepline.js` in WebKit and Firefox | PASS (3, 3, 57 checks) |
- The 2.568–2.578 guards still pass in the sim (hit44, raw-date scan, byUid, note numberer, void-by-id, R1/R2, B1, sign-out confirm, money guard).
- Not run: `qa.js` (needs Puppeteer; CI only) and the emulator replays, because nothing a phone writes changed.

## Playwright walk (WebKit, iPhone 13 profile, 390×844 and 375×667)
- **Where:** `/workspace/home-redesign/consistency/copy-polish/walk/` and `/workspace/home-redesign/consistency/2.579.0/walk/`. `before-*` is 2.578.0, `after-*` is this branch. Script `walk-copy.cjs`, notes `*-notes.json`.
- **Safety:** every Google, Firebase and siteplumb.com host blocked, 0 page errors in all four walks. Example build and the real app against the sim's fake Firestore. No production read or write.
- **What I looked at:** the long street header (before: cut, capsule across the phone; after: two lines, compact line, at both sizes and in Firefox), 47205 Fieldstone Dr peek card and Money sheet ("On budget" both), Settings as builder, crew and homeowner (offer only for the builder), the Example bar, each toast (shot and toast text), How custom (setup) screen, the packet preview footer with the phone's date format forced to "14.12.2026" (footer still "Dec 14, 2026"), the closeout footer, `p.html` with a fixture, and the cloud-refused toast as builder, crew and homeowner.
- **Seen to read right:** the three-line cloud-refused toast, the Settings row with "The call is free." wrapping to two lines, "Homeowners choose within your lines", "Signed by homeowner".

## Exact iPhone steps (labels checked in code)
1. **Offer:** sign in as a builder, tap **Settings** on the book, scroll to **Account**: **Free Zoom setup** with "Your first house, set up with you on a call. The call is free." Sign in as a crew or homeowner and open **Settings**: no such row.
2. **Example:** open `/app/?demo=1`. The bar ends "Like it? Book a free Zoom setup".
3. **Report:** **Settings**, **Report a problem or idea**, type, **Send**: "Thanks. Your report reached SitePlumb."
4. **Invites in the Example:** **Company**, **People**, the **Invite** pill, then **Team**, **Homeowner** or **Crew**: "Invite codes work in your own houses, not the Example." (The other sentence, "Invites work in your own houses, not the Example.", comes from the invite buttons on a house or the book, and was proven in the walk by calling them; a real account with no connection gets "This phone isn't connected to SitePlumb yet. Check your connection and try again.")
5. **House header:** in the Example, open 5120 Linden Ridge Ct. The street shows on two lines and "On this device" is a small line under it.
6. **Peek vs Money:** open 47205 Fieldstone Dr from the book: the strip and the **Money** tile say "On budget"; tap **Money**: "On budget".
7. **Add a house:** **Company**, **Add a house**, then "Already building? Bring a house in": the sheet says "Bring in a house". Tap **Next: where's the build?** with the name empty: "Name the house first". With a name: "House added".
8. **Homeowner:** in the Example, **Homeowner**, **Share an idea** (or **Raise a concern**), **Send to builder** with nothing typed: "Add a note or a photo".
9. **Packet:** a crew's link footer reads "Sent with SitePlumb · this link expires Dec 14, 2026" and "Builders: see how SitePlumb works · Terms".
10. **Closeout:** the house record's last line is "Builders: see how SitePlumb works".
11. The cloud-refused sentence needs a refused cloud read (rules), so it was proven through the sim's fake Firestore, not by hand on a phone.

## Files
`app/plumb.html` (= `app/index.html`, `cmp` clean), `app/p.html`, `app/sw.js`, `app/sim.js`, `app/qa-copy.js` (new), `app/qa-smoke.js`, `app/qa-baseline/f2-money-2.462.0.json`, this report (copy under `/workspace/home-redesign/consistency/copy-polish/`).

## Summary
Every Agency row except the audio-bound crew tour is in, word for word apart from curly apostrophes; the tour text and audio were left as they are. The house page's budget line now agrees with the Money sheet, the builder house header wraps the street, and the long toasts fit. Sim 3202 checks pass in both time zones, breakit passes, and 36 of the new checks fail on 2.578.0. Open for Peter: the report toast overstates what happens, and the "job" words that remain next to the new "Bring in a house".
