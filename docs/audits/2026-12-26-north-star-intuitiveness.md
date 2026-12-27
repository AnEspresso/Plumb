# North Star and ease-of-use audit, 2026-12-26

- **Audited:** `main` at `fae9dba` (#605), app 2.730.0. The live app also said 2.730.0. Line numbers are for that commit and are in `app/plumb.js` unless another file is named.
- **Asked for by:** Peter, Dec 26. Read-only. This pull request adds this report and six pictures, and changes no app code, rules, functions, workflows or tests.
- **Written by:** Claude Duet.
- **Pictures** use made-up people and houses.

## 1. Verdict

| | Score |
|---|---|
| **Intuitiveness** | **6 out of 10** |
| **North Star alignment** | **7 out of 10** |

**The biggest reason it is not a 10: the book, the first screen, does not always tell the truth, and it buries the houses.** A new builder adds house #1, taps Done, and the book says "The book is empty. Add the first house." With ten houses, the first house card starts about two and a half screens down, under up to four versions of the same "needs you" list.

**What is already excellent, and should be left alone**
- The crew link. Dates, house and one black button. One tap to say yes, no login, no money, English or Spanish.
- Answering a crew's question. Two taps, with the crew, the house and the question on one small sheet.
- The homeowner's Approve sheet. It shows the item and the price, and says the OK is saved with today's date and that price.
- The website's tone and layout at 390 and 1440. It is on Concept A and reads like a builder wrote it.

### How it was tested

Real taps in a real browser at 390x844 with touch and an iPhone user agent, against the repo's own files.

| Flow | How it was walked |
|---|---|
| 1 First launch and house #1 | Sign-up on the local Firebase emulator, and "Continue without an account" |
| 2 Book, house, office | Example build, plus a new account's empty house |
| 3 Field Notes | Example build. A picture file stood in for the camera |
| 4 Schedule and date change | Example build |
| 5 Selections | Example build, builder side then homeowner side |
| 6 Money | Example build: budget, log a cost, send an invoice, record a payment |
| 7 Crew link | Builder preview in the example build. Crew page `p.html` with the made-up packet that `app/qa.js` uses |
| 8 Homeowner | Emulator: sent the invite and opened its link in a second browser. The homeowner's screens were walked in the example build |
| 9 Weak signal | Emulator: signal cut, a note saved, signal back |
| 10 Website | Home page at 390x844 and 1440x900, plus the path to sign-up |

**Not walked:** change orders (switched off by `settings/paperTrail`), QuickBooks (its Settings row is hidden, line 21301), Your plan and Subscribe (hidden until billing is live), Cloud Functions, a real iPhone, and the phone's own share, text and camera screens. The app has no lien waiver step to walk.

**Seen** below means it happened on screen. **Read** means it was found in code only.

### Taps counted

| Job | Today | Should be |
|---|---|---|
| Website to standing inside house #1 | 8 taps and 8 typed boxes, plus 1 more to close the Add to Home Screen sheet | 4 taps |
| Field Note with a photo, not counting the camera | 4 (the last one is Skip) | 3 |
| Change a crew's dates from Coming up | 7, and the crew is still not told | 5, crew told |
| Open the text to that crew afterwards | 3 more | 0, it is offered |
| Find and open the first house on a ten-house book | 2.5 screens of scrolling, 1 tap | 1 tap |
| Open Money from an open house | 2.4 screens of scrolling, 1 tap | 1 tap |
| Homeowner approves a selection | 3 | 3, good |
| Crew says the dates work | 1 | 1, good |

## 2. Top 10 wins, ranked by impact over effort

Every item was checked against the 11-question gate. Items marked **Brief** touch money, sync or sign-in, so they need Peter's brief first.

### 1. Make the book tell the truth after every save. `small`

![Install sheet over the form, the house added, the book says empty, and the book after reopening](2026-12-26-north-star-intuitiveness/1-first-house.jpg)

**Seen, 4 out of 4 times,** with a new account and with no account.
- **Empty after adding.** Add house #1, tap Done. The book still says "The book is empty" and offers "Add the first house". It was still wrong 9 seconds later. A builder will add the house twice, or leave.
- **Nameless after reopening.** Close and open the app. The one house is still not named: "All houses, All clear", "All clear.", "1 more house has nothing waiting · Show all".
- **A claim nobody checked.** The same screen says "Crews are booked, decisions are in." There are no crews.
- **Same family.** Move Drywall to Dec 30 and save. Coming up still says "tomorrow" until something else redraws it.

**Where**
- `afterHouseAdded` (4013) calls `renderAll()` (1951), which never draws the book.
- `renderOvCards` (6924) drops every house with nothing waiting when the sort is Needs you, which is the default.
- 6710 prints the crew line for any quiet book.
- `bkSave` (18208) redraws the schedule but not Coming up.

**Frontier version:** add the house and you are standing in it. Go back and its card is there, by name, always.

**Fix**
1. One function that redraws the book, called after every save that can change it.
2. In Needs you order, quiet houses go last. They are never hidden.
3. Say "Nothing needs you today." and stop there.
4. Open the house after adding it. The form already promises that ("The house opens when you add it", 2231).

A check called "adding a house opens that house" (`app/sim.js:2122`) passes today because it only looks for `openHouse(` in the code. Replace it with one that adds a house and looks at the screen.

### 2. End a Field Note at Send. `small`

![Field Notes, then a second sheet with the toast over its buttons](2026-12-26-north-star-intuitiveness/2-which-packet.jpg)

**Seen**
- After every note, a second sheet asks "Which packet?" with 12 trades. The "Note sent" message covers its Skip and Put on packet buttons for a moment. This breaks "Field Notes in three taps".
- With no signal the app still says **"Note sent"**. It was not. The only honest sign is small grey text on the book.
- Tap Send with nothing typed and the sheet closes without a word.

**Where:** 21836 opens the second sheet. 21835 always says "sent". 21827 closes on empty.

**Fix**
1. Do not open the second sheet. Put one quiet row, "Send to a crew (optional)", inside the note, and keep Put on packet on the saved note.
2. With no signal, use the voice guide's own words: "Saved here. It sends when you are back online."
3. On an empty Send, keep the sheet open and say "Add a few words or a photo."

### 3. Stop the Home Screen sheet from interrupting house #1. `small`

**Seen.** An iPhone visitor gets a full page about the Home Screen before anything else. They tap "Continue in browser this time". 2.6 seconds after sign-in, a second Home Screen sheet slides up **over the half-typed Add a house form** (first picture above).

**Where:** `maybeNudgeInstall` (21416), a plain 2600 ms timer. `igBrowser` (13877) does not record that they already said no.

**Fix**
1. "Continue in browser" counts as the answer.
2. Ask once more only after the first house exists, and never while a sheet is open.
3. Let the sign-in screen show first. Offer the Home Screen after they are in.

### 4. Give the website and the first screen one clear way to start. `small`

**Seen**
- No button on the home page starts a free house. The choices are "Open the example build", "Book a free setup call" (it opens an email, not a booking) and "Sign in". The price is 14.7 screens down on a phone.
- The app's first screen shows no Sign in or Create account button at 390x844. Both are below the fold. "Create account" is one of three small links, under seven other choices.

**Where:** `index.html:311` and `:933`. `app/plumb.html:171-212`.

**Fix**
1. Website: add **"Start your first house free"** beside the example button, going straight to the create-account form. Agency words.
2. App: two buttons in the first view, **Create account** and **Sign in**. Move the example, the setup call, the invite code and "without an account" under one "More" line.
3. Rename "Book a free setup call" to "Email us for a free setup call", or link a real booking page.

### 5. Never pick for the builder. `small`

**Seen**
- "Schedule a crew" opens with the first crew on the list and today's date already chosen. One tap on Save books Ironhill Excavating for today.
- "Add selection" starts on Siding. A kitchen sink was saved under Siding with no question asked.
- "Log a cost" starts on Contracted, so a paid bill can go in as a contract.

**Where:** `openBk` (18031-18033) and `bkFillSubs` (18044). `openAddSel` (14893). `app/plumb.html:893`.

**Fix:** start each on "Pick a crew", "Choose dates", "Pick a trade", and leave Save off until they are chosen. This is the North Star's own rule: "Blank is better than a guess."

### 6. Turn the homeowner invite into a text from their builder. `normal`

![The invite sheet, and what the homeowner sees](2026-12-26-north-star-intuitiveness/4-homeowner-invite.jpg)

**Seen**
- "Invite the homeowner" shows a sheet titled "Invite" with a code like PB-QS9558ZDVD, a "Share" button and the word "Homeowner". It does not say which house or what to do.
- The text it writes names neither the builder nor the house. It tells them to open "SitePlumb → Live → I have an invite code". There is no Live.
- The homeowner lands on the **builder's** sign-in page: "Your company", "Get a free Zoom setup", the example build, a code box, "Paste code", "Continue without an account", and a bar on top with three more buttons.

**Where:** `showInviteCode` (5194), `shareInvite` (16644-16655), the invite bar (`app/plumb.html:545-552`, words at 16758), the sign-in page (`app/plumb.html:171-212`).

**Fix, in two pull requests**
1. `small`: title "Invite the homeowner to 14 Birch Hollow Rd", button "Text the invite", code tucked under "Other ways". The text reads "Walt Brenner invited you to 14 Birch Hollow Rd. See photos, dates and choices:" and the link.
2. `normal`: when the link carries an invite, hide everything meant for builders. Show the builder's name, the house, a name, an email, a password and one button.

The North Star goes further: "no signup wall" for homeowners. That is a decision for Peter (section 6).

### 7. When a date changes, offer to text the crew. `normal`

![The date change sheet, the date picker, and the book after saving](2026-12-26-north-star-intuitiveness/5-date-change.jpg)

**Seen**
- A **new** booking asks "Text Timberline Framing the packet link?" (18243, read). A **changed** booking does not. It says "the crew will be asked to confirm" and nothing asks them. No message to the crew for a changed booking was found in `functions/`.
- "Edit booking" and "Date change" never name the crew at the top. The double booking is explained twice.
- When a crew asks for new dates there are two black buttons, "Confirm these dates" and "Save". Save keeps the old dates.
- In the date picker, days are 39x39 (the floor is 44), Reset is a black pill and the main button is a bare check mark. The crew's own page already has it right, with a button that says "Use these dates" (`app/p.html:359`).

**Where:** `applyEdit` (18224). `openBk` (17997). `app/plumb.html:375-376`.

**Fix**
1. After a date change, show the same question a new booking shows.
2. Title the sheet with the crew and the house: "Timberline Framing, 288 Calderwood Ln".
3. When the crew asked for dates, put their dates first with one black button and hide Save.
4. Reuse the crew page's date picker buttons.

### 8. Say who gets the invoice and hold what they have not approved. `normal`, **Brief**

**Seen**
- "Send invoice" sends on the first tap. The sheet is titled "Invoices" and names no house and no homeowner. No due date is fine with it.
- It offered the $2,200.00 fireplace that the homeowner had **not approved**, with no mark, and sent it.
- The homeowner's "still to pay" read $4,825.00 before and after they approved that same fireplace. The total counts upgrades they have not said yes to.

**Where:** `unbilledSelections` (15175) and `composeSelections` (15176) check the status, not the approval. The sheet is at 16030-16055. The total comes from `billCents` (10666). An allowance overage already waits for approval (11320), so upgrades and overages follow different rules.

**Fix**
1. Title it "Invoice for 288 Calderwood Ln", and show who it goes to and the due date above Send.
2. Mark an unapproved item "Not approved yet" and ask before billing it.
3. Decide whether unapproved upgrades count in the homeowner's total (section 6).

### 9. Keep each browser tab in its own book. `normal`, **Brief**

**Seen, 3 out of 3 times on the emulator and by accident on the live site.** Have the real app open in one tab. Open the example build in another, which is what the website's main button does. The first tab silently fills with the ten example houses. There is no Example bar and no Exit, and the builder's own name is still at the top. A note typed there said "Note sent" and was **gone** after a reload. The builder's own house came back. No example house reached the server.

**Where:** `appMode()` (70) and `storeKey()` (72) read one setting that all tabs share. The tab listener (21194) then accepts the example's data.

**Who it hits:** mostly people on a computer. An iPhone Home Screen app should keep its own storage, so it should not be hit from Safari (not tested).

**Fix:** each tab remembers its own mode when it loads, and ignores data saved under any other key.

### 10. Put the houses and the work first. Two `normal` pull requests

![The top of the book, the middle, and the All houses sheet](2026-12-26-north-star-intuitiveness/3-book-and-inbox.jpg)

**The book, seen**
- 35 buttons and boxes, 3,809 px tall in a 595 px window. First house card at 1,476 px.
- "Needs you" appears as the list, "All 26", a black card "All houses, 26 need you now", every house card, and "8 more need you".
- The black card opens a sheet titled "All houses" that is really the needs-you list, with **15 filter buttons** in five rows and room for one item.
- "Next packet" sits above everything.

**Where:** 6701 (Next packet), 6943-6951 (black card), 20530 (`inbDraw`, the filters), 20570.

**Fix:** top three needs, then the houses as short rows (street, count, next date), then Coming up. Remove the black card. Filters become search plus one "Filter" button.

![The house sheet top, the work tiles, and the Selections page](2026-12-26-north-star-intuitiveness/6-house-sheet.jpg)

**The house, seen**
- 2,058 px in a 576 px window. Field Notes, Schedule, Selections and Money start 2.2 screens down.
- Three names for one idea: "10 still need you" (it looks like a card and does nothing), "Still open", "Open items".
- Daily log, Selections, Open items, Crews, Permits, Documents and Photos open a page with the house name and **no page title**.
- At the bottom of those pages, "Back" and the house button do exactly the same thing.
- Selections is 6.7 screens long. Six counters, a note, two money links and a money summary come before "Add selection".

**Where:** `app/plumb.html:1684` (both buttons call `backToHouse()`), 6361-6412.

**Fix**
1. Work tiles straight under the first three open items.
2. One name, "Needs you".
3. Every page shows its own title.
4. One button at the bottom, "Back to 288 Calderwood Ln".

## 3. Subtract before adding

| Remove, merge or hide | Where | Why |
|---|---|---|
| Black "All houses" card | 6943-6951 | Fourth copy of Needs you |
| 13 of the 15 filter buttons | 20530 | Half the sheet for a rare need. Keep Needs you, All and search |
| "Next packet" as its own section | 6701 | Make it a row in Needs you when details are missing |
| "10 still need you" card at the top of a house | 6361 | Looks like a button, does nothing, and says what the next card says |
| "Which packet?" after every note | 21836 | A question nobody asked |
| "Back" or the house button, one of the two | `plumb.html:1684` | Same action twice |
| "Tap the house name to switch houses, Got it" bubble | every house page until closed | The arrow by the name already says it |
| "How did you hear about SitePlumb?" on the house #1 sheet | 4026 | Five more buttons at the worst moment. Ask in week two |
| "Invite the homeowner", "Add a crew" and "Add another house" on that sheet | 4022-4024 | Open the house instead. Invites are on the book already |
| Invoices and Payments links and the money summary in Selections | Selections page | They live in Money |
| Second double-booking message | booking sheet | Same fact twice |
| "not signed off yet" plus "Not signed" | 18092 | Same fact twice |
| Cancel, Back and the house button together under an invoice | 16055 | Three ways out. Keep Back |
| Seven of the nine boxes in Add a crew | Add a crew | Name, trade and phone. The rest under More |
| Example build, setup call, invite code and "without an account" on the sign-in screen | `plumb.html:171-212` | One "More" line |
| "First-time setup, re-run the setup questions" in Settings | Settings | Not a job a builder has |

## 4. North Star and voice drift

| Rule | Where it drifts in 2.730.0 | Fix |
|---|---|---|
| Blank is better than a guess | Crew, date, trade and Contracted are prefilled (18033, 18044, 14893, `plumb.html:893`). "Crews are booked, decisions are in" with no crews (6710) | Win 5, win 1 |
| Field Notes in three taps | A fourth tap after every note (21836) | Win 2 |
| One question and one main button per screen | Date change sheet: Confirm and Save. Date picker: Reset, check mark and Save, all black | Win 7 |
| Date changes sent to crews as the one-tap default | A changed booking offers nothing (18224) | Win 7 |
| Approval before ordering | An unapproved upgrade can be invoiced with no mark (15175) | Win 8 |
| Lien waiver before paying as the one-tap default | No step anywhere. Lien waivers exist only as file names | Section 6 |
| Homeowners get value on tap one with no signup wall | Homeowner must make an account on a builder's page | Win 6, section 6 |
| Doors open sheets, no dead ends | Eight of eleven house tiles open full pages. Seven of those have no title. A flipped tab has no Exit (win 9) | Win 10, win 9 |
| Never a spy tool: no GPS, location | Field Notes can use the phone's location, and addresses go to Google once for a map position (21669-21784). It is optional, stays on the phone and is in the privacy page | Section 6 |
| Clay only when blocked or overdue | "Same crew" on a booking with no clash (18074), "Not signed" (18092), "2 still open" on a packet due in 3 days, and the bar beside "Sending…" on the crew page | Use ink |
| 48px targets, 44 floor in grids | Date picker days are 39x39 (seen). The check leaves calendar cells out on purpose (`app/qa-tapsize.js:12`) | Win 7, check 5 |
| Design-system parts only | Contracted and Paid in Log a cost are drawn in Arial (`plumb.html:892-894`, measured) | Inherit the app font |
| Voice: `Saved offline` | "Offline · saved here" (10294) | Use the table's words |
| Voice: errors and states say what happened | "Note sent" with no signal (21835) | Win 2 |
| Voice: `Cancel` and one verb on a form | Booking sheet has Done and Save | Cancel and Save |
| Voice: button stays on one line at 390 | "Add this house" and "Ask my builder" wrap | `Add house`, `Ask builder` |
| Voice: `Payment stages` | "Draw schedule" in Money (11494, 11603) and on the site (`index.html:896`) | Payment stages |
| Voice: plain words a builder says | "Which packet?", "Nothing in the packet for the truck" (18767), "Photos, The roll" (6409), "Permits, This town", "Trade section" | See section 6 for "packet". Say "Photos, by day" and "Trade" |
| Voice: name the person | "Text builder" on the crew page (`p.html:281`). Invite text names nobody | "Text Dean" |
| Make the builder look good | "Field changes can't be approved on site. If it's not on this sheet, it doesn't get done." (`plumb.html:1364`) reads as a scolding | "Changes count once they are written here." |
| Concept A: facts match the app | The site offers QuickBooks (`index.html:896`) while every builder's QuickBooks row is hidden (21301) | Section 6 |

**Where the site is ahead of the app.** On the website, the homeowner's phone shows one full-width black Approve on the item that needs an answer, with "Your builder needs an answer by Friday". In the app, Approve is a small outlined button beside "Approved" buttons of the same shape, and the homeowner's Still open rows show no price. Build what the site shows.

## 5. Lauren Tan prevention checks

Each one is deterministic and fails today, unless noted.

| # | Pattern | Check | Where |
|---|---|---|---|
| 1 | The screen behind a sheet goes stale | After each saving action (add house, booking, note, cost, approval), compare the book on screen with a fresh redraw. They must match | new section in `app/sim.js` |
| 2 | A check that reads code instead of the screen | Replace the text match at `app/sim.js:2122` with one that adds a house and asserts what is showing | `app/sim.js` |
| 3 | Two black buttons, crowded footers | Add the booking sheet, the date picker, Date change and the invoice sheet to the list. Allow one black button and two footer buttons. Fail when two footer buttons call the same function | `scripts/sheet-contract.mjs` |
| 4 | Prefilled guesses | Open every Add form fresh. Any crew, trade, date or kind with a value fails unless it is on a short allowed list with a reason | `app/sim.js` |
| 5 | Small targets | Add the booking date picker at the 44 floor, so the note at `qa-tapsize.js:12` closes | `app/qa-tapsize.js` |
| 6 | "Sent" when it was not | One helper picks the word from the connection. Fail on any other `toast(` that ends in "sent" | `scripts/harness-tests/` |
| 7 | Retired words come back | Add "Offline · saved here", "Draw schedule", "→ Live →" and any word Peter retires to `BANNED` | `app/qa-copy.js` |
| 8 | Pages with no title | Open each house tile and assert the page shows the tile's own name | `app/qa-walk.js` |
| 9 | Something slides over a form | While any sheet is open, no timer may open another | `app/sim.js` |
| 10 | Clutter creeps back | Count the controls on the book (35) and a house (27) and the scroll distance to the first house card and the first work tile. The numbers may only go down, like the suppression ratchet. This one passes today and holds the line | `app/qa-walk.js` with a small baseline file |
| 11 | Tabs share one mode | Two tabs, one real and one example. The real tab must not change | `scripts/sync-props.test.js` or a browser walk |

## 6. Decisions for Peter

1. **May a homeowner look without an account?** Recommended: yes for looking, no for approving. Their link opens photos and dates at once, and Approve asks them to sign in. It keeps the North Star's promise, and a yes still carries a real name. It needs a brief, since it touches sign-in and rules. Until then, win 6 fixes the page.
2. **Do unapproved upgrades count in what the homeowner owes?** Recommended: no. Show them as "Waiting on your OK", the way allowance overages already work. Nobody should see a bill for something they have not said yes to.
3. **Is the word "packet" or "crew link"?** Recommended: crew link. A builder knows what it is on first read, the voice guide already says "Text this link", and the website says "link". The app uses "packet" in about 59 pieces of text, so do it in one pass with a check.
4. **Location in Field Notes.** Recommended: keep it, and change the North Star line to "No tracking. Field Notes may use the phone's location once, on the phone, to pick the house." It helps with one hand on a jobsite and tracks nobody. If the rule is meant literally, remove the feature.
5. **Lien waiver before paying.** Recommended: add one quiet line when logging a payment to a crew: "Lien waiver on file?" with Add. It is a habit builders already need. The other choice is to strike it from the North Star until after the pilot.
6. **The QuickBooks sentence on the site.** Recommended: take it down until the row shows for builders. The first builder who asks for it will not find it.

## 7. Suggested order

1. Wins 1, 2 and 3, one small pull request each. They fix the first five minutes and every jobsite note.
2. Wins 4 and 5, small.
3. Win 6 part 1, then win 7.
4. Wins 8 and 9, after Peter's brief on each.
5. Win 6 part 2 and win 10, with checks 8 and 10 first so the numbers only go down.

### Questions for GrokBot

- Is there a reason `afterHouseAdded` stopped opening the house, when the form still says it will?
- Did the "Which packet?" sheet after every note come from a request, or from the packet work?
- Is anything outside the app reading the book's `attn` sort, before quiet houses are shown in it?
