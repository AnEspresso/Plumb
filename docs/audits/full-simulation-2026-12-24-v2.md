# Second full simulation and audit, 2026-12-24

- **Commit tested:** `2a968d8` on `main` (#521), app version 2.708.0. `main` moved to `aa03dde` (#522, version 2.708.1) while this was being written. The blocker P0-1 and both causes checked in P1-2 were read or run again on 2.708.1 and are still there. #522 changes only the sign-off names.
- **Live site:** siteplumb.com served 2.708.0 when it was read on Dec 24. It was only looked at. Nobody signed in and nothing was written.
- **Scope:** docs only. This pull request adds this report and five pictures.
- **Line numbers** are for `aa03dde`.

## 1. Verdict

**Not ready for a first builder. One blocker is open, and it stops a builder from paying.** The money, the import checks, the QuickBooks guards, the website and the first audit's fixes all held up.

| Level | Count | Meaning |
|---|---|---|
| P0 | 2 (1 fixed by Duet, 1 open) | Release blocker |
| P1 | 5 | Fix before the pilot |
| P2 | 16 | Polish |

### Go or no-go for Peter's own tests

| Test | Verdict | What to know first |
|---|---|---|
| **Live Stripe** | **No-go until P0-1 is fixed** | A new builder can be locked out of Subscribe. Before you test on your own account, open Settings, Your plan, Subscribe while Stripe is still in test mode. If Stripe's page opens, your company record is yours and you can go on. If it says "The payment page didn't open", you have P0-1. |
| **Live QuickBooks** | **Go with the test company. Hold on your real books** | No cost was ever sent twice here, even with a double tap or a lost answer. The server must be switched to QuickBooks production first, and the QuickBooks row is still hidden from everyone but you and QA (`plumb.js:20826`). Then send one small cost and look at it before you send the rest. |
| **iPhone Home Screen app** | **Go** | Offline notes, dates, questions and photos all survived here in Chrome. You will likely see a red "Not saved" on a homeowner's or crew's phone (P1-2). It is false. Nothing was lost. |
| **CSV import** | **Go for crews. Budget only with its total rows deleted** | A budget with rows like "Total Hard Costs" comes in nearly three times too big (P1-1). |

### Suggested fix order

1. **P0-1.** It blocks revenue and it is a few lines in one object.
2. **P1-1.** One pattern. You will hit it in your own CSV test.
3. **P1-2 and P2-1 together.** They share a cause in `_pkStamp`.
4. **P1-3, P1-4 and P1-5.** All three are about what a crew sees and says.

P0-1, P1-2 and P1-3 touch billing or saving, so under `CLAUDE.md` and Gate 11 each needs Peter's brief first.

## 2. How it was tested

- **Full local copy.** The real app and `p.html`, this repo's real Firestore and Storage rules, and the real Cloud Functions, all on the Firebase emulator. Intuit, Stripe and Resend were stand-ins that logged every call.
- **Six separate Chrome profiles** at once: builder, PM, crew, homeowner, a trade with no login, and a second builder. Phone 390x844, computer 1280x900. Taps were hit tested, so a covered button counts as a miss. Signal was cut and restored per phone.
- **Made-up people and houses only.** One shared house went from signup to budget, crews, selections, approvals, invoices, payments, voids, packets, punch, QuickBooks and account deletion.
- **Known limits.** Firebase scripts came from the repo's 12.19.0 package, not the 10.12.5 the site loads. The app turns off its on-disk Firestore cache in emulator mode, so closing the app itself with unsent work was covered by the repo's sync suite, not by hand. App Check was off, except where noted in P1-4.
- Every P0 and P1 was seen at least twice.

## 3. Scorecard

### Automated suites on `2a968d8`

| Command | Result |
|---|---|
| `node scripts/simShard.js 1/4` to `4/4` | **Pass** |
| `node app/moneyflows.js` | **Pass** |
| `node scripts/ledger-props.test.js`, `node scripts/sync-props.test.js` | **Pass** |
| `npm --prefix functions test` | **Pass** |
| `npm run test:rules`, `npm run rules:next`, `npm run fncheck` | **Pass** |
| `node app/breakit.js`, `cd app && node subfilter.js` | **Pass** |
| `npm run harness`, with `csvImport.test.js` and `siteFacts.test.js` also run alone | **Pass** |
| `npm run money:types`, `npm run guard` | **Pass** |
| `node scripts/siteScroll.js`, `node scripts/site-contrast.mjs` | **Pass**, 8 pages at 2 sizes, 0 contrast failures |
| `cd app && node qa.js` | **171 of 172.** The miss is an old picture: `13-guest-question` still expects "Awaiting builder" where the app now says "To be confirmed". Not a bug. |
| `qa-copy`, `qa-tapsize`, `qa-tourtargets`, `qa-offline`, `qa-iphone`, `qa-walk` | **Not run here.** They passed on GitHub for this commit. |

### 1. First audit's P0 and P1 fixes

| Fix | Result | What was walked |
|---|---|---|
| #501 Builder page beside a homeowner's or crew's on a computer | **Pass** | At 1280, a grid of taps over the homeowner's whole screen hit the builder's page 0 times. The builder's page is hidden for the crew too. |
| #501 One concern counted twice | **Pass** | One concern moved "need you" from 3 to 4. |
| #504 Invoice approval on weak signal | **Pass** | With the server stalled, the button said Saving, then gave a plain message at 10 seconds. Nothing landed later. A double-tapped retry approved it once, at $45,775.79. |
| #506 Packet answers with no signal | **Pass** | Yes to dates, new dates, a question and "I finished this" were each made offline. The page never said Confirmed early. After closing and reopening with signal, all of them arrived. |
| #506 Offline photo | **Pass** | The photo survived closing the page and arrived with its note. |
| #506 Trade's question race | **Pass with signal, fail without** | See P1-3. |
| Known gap: old links that open in the main app | **Still there** | P2-5 |
| Known gap: builder's answer drops a new question | **Still there, and wider than #506 says** | P1-3 |

### 2. The six Dec 24 changes together

| Area | Result | Evidence |
|---|---|---|
| #510 Draft reopen and labels | **Pass** | A draft with a payment stage was reopened twice and stayed at $45,775.79. Payment stages and Upgrades & overages stay apart. |
| #512 Price changes on invoiced upgrades | **Pass** | $2,400.10 to $2,650.35 billed only $250.25. A drop credited only $750.55. Clearing a price credited only $500.00. Voiding offered it again. Double taps on Add payment and Paid in full recorded once. |
| Totals everywhere | **Pass** | A separate calculation matched owes, invoiced, paid, still owed and not invoiced at four points. The homeowner's screen, printout, shared text, spreadsheets and house record all agreed to the cent. |
| #514 Prompts before Approve | **Pass** | Allowance, price and the amount over or the credit show before the homeowner taps. |
| #514 QuickBooks guards | **Pass** | Double tap: two costs sent once each. Lost answer: the next tap said "already sending", and six minutes later it went once with the same request number. A cost changed while sending, and one changed offline afterwards, were both kept and marked "QB edited". |
| #514 No dollars for crews | **Pass on links, fail in the crew's app** | Links show "[removed]". Notification code sends no money to crews (read, not received on a phone). P1-5. |
| #516 Crew import | **Pass** | Template, accents, quotes, blank rows and other column names work. A duplicate company or a broken row is called out and nothing is saved. Phone and contact carry onto a new house. |
| #516 Budget import | **Fail** | Bad amounts are blocked and a clean file saved exactly $86,900.43. Real exports with subtotals are not safe. P1-1. |
| Offline together | **Pass** | Crew, builder and PM each wrote a note offline. All three landed once. When two changed the same note, both versions were kept. |
| #521 Terms notice | **Warn** | One date, one notice, and no plan words for crews, homeowners or the PM. It also shows to brand new accounts. P2-3. |
| #521 Delete a builder who runs a house alone | **Pass** | Within seconds the gate code was gone, the crew link closed, the QuickBooks connection was ended at Intuit once, the company's crew list was deleted, and the house was kept for 90 days. The 90-day clean-up was read and its tests passed. |
| #521 Delete a builder who shares a house | **Warn** | The house, its codes, links and 2 invoices stayed, and Intuit was not called. The builder left behind may not be able to open the money. P2-2. |
| Subscribe | **Fail** | The screen now shows $99 a month and how to cancel. It can refuse the owner. P0-1. |

### 3. Website and legal pages (#509, #518, #521)

**Pass.** `index`, `homeowners`, `switch`, `pitch-a`, `404`, `terms` and `privacy` were opened at 390 and 1280.

- No sideways scroll, no cut text, and no button under 44px.
- The Calderwood table shows Budget, Contracted, Paid and Budget left on a phone.
- "$99 a month per company", the first free house and the spreadsheet import read the same on every page and match the app. Sign in is at the top on a phone.
- The live home page, `switch` and `privacy` match this commit. Both legal pages say December 24, 2026.
- A few leftover words are in P2-14.

## 4. P0

### P0-1. An invited PM can end up owning the company, and then the builder cannot subscribe. **Fix by Duet**

**Fixed by Duet** (Claude Duet) in app 2.708.2, [PR #524](https://github.com/AnEspresso/Plumb/pull/524), branch `duet/company-owner`. It is live once that pull request merges. A matching rules change is [PR #525](https://github.com/AnEspresso/Plumb/pull/525), for phones still on an older version. What follows is the finding as it was seen on 2.708.1.

- **For Grok and Claude Code to look at:** `app/plumb.js`: `Org.wake`, `Org._startSite`, `Org.forNewHouse`, `Org._pickId`, `Org.push`. `app/sim.js`: the section "company owner". Run `node scripts/simShard.js 1/4`.
- **A second way in, found while fixing it:** a PM the company did not list yet could not read it, so their phone started a second company of its own, and houses the PM added went there. Same cause, same fix.
- **Companies already affected** are not changed by the fix. `scripts/login-report.js` now flags them.

![The owner taps Subscribe](full-simulation-2026-12-24-v2/p0-builder-cannot-subscribe-1280.jpg)

**What a builder sees:** they tap Subscribe and get "The payment page didn't open. Check your connection and try again." It never opens, on any connection.

**Repro**
1. Sign up as a new builder. Wait about 50 seconds before adding the first house, as anyone looking around would.
2. Add the house. Invite a PM. Do not reopen the app.
3. The PM joins from the invite.
4. The builder reopens the app and taps Settings, Your plan, Subscribe.

**Result:** `billingCheckout` and `billingPortal` answer `not-owner` to the builder. The same calls get past that check for the PM, who has no Money access, and `qbConnect` gives the PM a QuickBooks sign-in link. Reopening does not repair it. It happened twice, once without trying to cause it. When the house was added right after signup, the builder owned the company as it should be.

**Cause**
- `app/plumb.js:9194`: `Org._boot` looks for a house every 4 seconds and gives up after 10 tries. A house added later gets no company, so no company record is made.
- `app/plumb.js:9259`: `Org.push` makes a missing record with `owner: me`, whoever `me` is. The PM's phone gets there first.
- `functions/lib/billingPay.js:33` and `functions/lib/qbCompany.js:39` trust that owner.

**Smallest clean fix**
1. Start the company record when a house is added, and drop the 10-try limit.
2. Let a phone create a missing record only when `_ownerSite(id)` finds a house that login owns. The function is already there.
3. Check existing records once: any whose owner is only a PM on every house gets the real owner. Look at your own first.

### P0-2. The sign-off screen named the wrong homeowners. **Fixed by Duet in #522**

![The builder's sign-off sheet before the fix](full-simulation-2026-12-24-v2/p0-signoff-example-names-fixed-522.jpg)

**Status:** fixed by Duet, merged and live in 2.708.1. [PR #522](https://github.com/AnEspresso/Plumb/pull/522), branch `duet/signoff-real-names`, merge commit `aa03dde`. Checked again here on 2.708.1: a new approval by the homeowner "Lena Brook" was saved and shown under that name.

**What was seen on `2a968d8`:** homeowner Amy Hart approved the selections. The builder's sheet said "By Caleb West & Maya West", with their signature blocks. Those are Example names. An approval with no date was also given a made-up one, and both were saved to the server.

**Cause:** `load()` gave every house a stand-in couple and date, not only Example houses (`plumb.js:98-99`, `:1287-1288`, `:13807` and `:13863` on `2a968d8`).

**For Grok and Claude Code to look at**
- `app/plumb.js`: `load()`, `selOkInfo`, and the sign-off sheet. `app/sim.js`: the section "real approver". Run `node scripts/simShard.js 1/4`.
- Records saved before the fix still hold the wrong names in `signed.by` and `meta.buyers`. The app no longer shows them. PR #522 has three questions about this.

## 5. P1

### P1-1. Subtotal rows in a budget are counted as budget lines

![A $23,200 budget saved as $64,600](full-simulation-2026-12-24-v2/p1-budget-subtotals-counted-1280.jpg)

**Repro:** import a budget that has "Total Hard Costs" and "Total Project Cost" rows, as most cost reports do. A $23,200.00 budget previews and saves as **$64,600.00**, and contracted goes from $14,500.00 to $43,500.00. Money then says "On budget". No warning.

**Cause:** `app/plumb.js:10771` only skips a row whose whole name is Total, Grand total, Project total or Subtotal.

**Fix:** skip any row whose name starts or ends with total or subtotal, and say so in the preview as it does now. Also flag a row whose amount equals the rows above it, and let the builder keep it.

### P1-2. Homeowners and crews see a red "Not saved" when they did nothing

**Fixed** in app 2.708.3 (issue #528), with P2-1. What follows is the finding as it was seen on 2.708.1.

![A crew's phone right after opening](full-simulation-2026-12-24-v2/p1-crew-false-not-saved-390.jpg)

**Repro A, a new house:** builder adds a house and invites a homeowner and a crew. Each joins, closes and reopens the app. Both see "Not saved. You don't have access to change this."

**Repro B, a crew with a link:** the crew has answered on their link. The builder moves the dates or the crew reopens the app. Same red message, on most opens.

**Cause**
- A: `load()` fills in missing permits and inspections on every phone (`app/plumb.js:1285`, `normalizePermits:158`, `normalizeInspections:149`). A homeowner's or crew's phone then tries to save them and the rules refuse.
- B: `_pkStamp` (`app/plumb.js:19700-19726`) compares the answer as text. The server returns the same answer with its fields in another order, so it looks new. The phone saves the whole booking back, whoever is holding it.

**Fix:** A: fill those in when the house is made, and never save them from a homeowner's or crew's phone. B: compare field by field, and return early unless the role is builder.

### P1-3. A builder's answer made with no signal can erase a crew's new question

**Fixed** in app 2.708.3 (issue #528), with P2-7. What follows is the finding as it was seen on 2.708.1.

**Repro**
1. A trade asks a question on their link. The builder opens it, loses signal, types an answer and taps Send.
2. The trade asks a second question. Their page says "Sent".
3. The builder's signal returns. The second question is gone from the server, the builder's phone and the trade's page.

Seen twice, from two different builder phones. #506 calls this a risk only at the same moment. The gap is really as long as the builder is offline. With signal and a slow connection it held.

**Cause:** `nySendAnswer` (`app/plumb.js:20249`) and `bkAnswerQ` (`:19651`) save the whole question list back from the copy on the phone.

**Fix:** answer inside a transaction that finds the question by its time and text. With no signal, keep the answer on the phone and say "Not sent yet", as `p.html` does now.

### P1-4. A closed crew link shows the first dates it was ever sent with

![A closed link](full-simulation-2026-12-24-v2/p1-closed-link-old-dates-390.jpg)

**Repro:** text a link for Jan 7 to Jan 9. Move the booking to June 10. Close the link or let it expire. The trade opens it and sees **Jan 7 to Jan 9** with a grey "These dates work" button. "This link is no longer available" shows for about 2 seconds and is gone.

**Cause:** the dates are in the link's address, so the page can show something fast. `fail()` in `app/p.html:167` then returns after a short message and leaves them up. The same old dates also show on a slow connection until the page loads. App Check was simulated for this one.

**Fix:** when a link is closed, replace the whole page with that sentence and a way to call the builder. While it loads, say "Checking for the latest dates".

### P1-5. Crews with a login can read dollar amounts the builder typed

**Repro:** type "bid was $4,800.00" in a booking note and "owe $250" in a punch item. The texted link says "[removed]". The crew's own app shows both amounts.

**Cause:** #514 cleans the packet only (`_pkNoMoney`, `app/plumb.js:18768`). The crew's screens (`:10140` and the open items list) print the words as typed. The home page says "a crew phone never even receives a price".

**Fix:** pass crew text through `_noDollars` (`:15666`) before it shows, and warn the builder while typing. The words still reach the phone, so the warning matters most.

## 6. P2

| # | What | Smallest fix |
|---|---|---|
| P2-1 | Fixed in 2.708.3 (#528). **Two builder phones fight over a booking.** With a PM's app open, a second date change within about 2 seconds can snap back. The builder is told, but the saved note reads "Your version: Hale & Sons, LLC 1809561600000", a raw number. `plumb.js:19726`, `:8470` | Same fix as P1-2 B. Print the date with `dayKey`, as `schedKeepCap` (`:9291`) does. |
| P2-2 | **The only owner can delete their account and leave nobody able to open the money.** The PM left behind had no Money access, so could not see the house's 2 invoices, and nobody is marked as its owner. The sheet does not warn. `plumb.js:3639`, `functions/lib/deleteAccount.js` | Ask who takes over first, and give that person the owner's access. |
| P2-3 | The Terms and Privacy notice shows to accounts made the same day. `termsNoteDue`, `plumb.js:6550` | Wait until sign-in finishes before checking the account's age. |
| P2-4 | A crew link says the gate code "stops working Jan 23" when the year is 2028. `p.html:188` | Use the date with the year, as the footer does. |
| P2-5 | Known gap: an old `plumb.html?packet=` link says "Sent" with no signal, then loses it. `plumb.js:19452`, `:19499` | Send those links straight to `p.html`. |
| P2-6 | After a link closes, the trade's phone still holds its last copy, gate code included. | Clear the copy when the server says the link is closed. |
| P2-7 | Fixed in 2.708.3 (#528). A builder who answers a question with no signal gets no message at all. | Part of P1-3. |
| P2-8 | The delete account sheet does not say that crew links stop working and gate codes are removed. The Privacy Policy does. | One line, and "Change the codes at the house too." |
| P2-9 | **A printed invoice looks unfinished.** No company name, invoice date or "bill to". `invPrint`, `plumb.js:15435` | Add all three. A bank or homeowner will expect them. |
| P2-10 | A price change adds a line with the same name as the first, so an invoice shows "Range" twice. | "Range, price change". |
| P2-11 | The app's Money table says Remaining where the website says Budget left. `plumb.js:10976` | Use Budget left. |
| P2-12 | "Draw schedule" heads the payment stages sheet (`plumb.js:11292`), and "Rough-Ins (MEP)" is still a stage name (`:122`). | "Payment stages" and "Rough-ins". |
| P2-13 | Canceling a plan is by email only. The Terms are clear about it, but builders may see it as a hurdle. | Turn on Stripe's cancel button later. Ask the lawyer about it now. |
| P2-14 | Website leftovers against `docs/voice.md`: "draw schedule" and "A free video call" (`index.html:896`, `:931`), "Two minutes, once." (`homeowners.html:80`), "the client" (`switch.html:59`). | Copy pass. |
| P2-15 | From the first audit, the white haze over house pages on a computer is still there. `plumb.css:140` | Remove it. |
| P2-16 | A second contact for the same company is dropped on import. The preview says so. | Offer to add them as another contact. |

**Fixed since the first audit:** Sign in at the top on a phone (P2-20), the duplicate `pitch-b` page (P2-21), dates in the home page pictures (P2-22), Stripe in the Privacy Policy (P2-23) and the price on Subscribe (P2-24). The rest of the first audit's P2 list was not rechecked.

## 7. What would make a builder hesitate at $99

1. **Not being able to pay** (P0-1).
2. **A budget that comes in wrong on day one** (P1-1). The import is the first thing a new builder tries.
3. **Red "Not saved" on the homeowner's first visit** (P1-2). It makes a safe app look broken.
4. **An invoice printout without the company's name** (P2-9).

## 8. Not tested

- Real Stripe, real QuickBooks and real notifications on a phone.
- iPhone Safari and the Home Screen app. Chrome at iPhone size is not the same.
- Real email. The 30-day and 7-day notices were read and their tests passed.
- App Check with real tokens, and the live app signed in.
