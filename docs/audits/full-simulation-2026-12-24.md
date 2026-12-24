# Full customer simulation and visual audit, 2026-12-24

- **Commit tested:** `77a9438` on `main`, app version 2.703.3. No newer commit had landed when this report was finished.
- **Live site:** https://siteplumb.com serves the same version (read from `app/sw.js` on Dec 24). It was only looked at. Nobody signed in and nothing was written.
- **Scope:** read-only for app code. This pull request adds this report and four screenshots.
- **Line numbers** are for `77a9438`.

## 1. Executive verdict

**Not ready for a first builder yet. One blocker, and it is a small fix.**

A trade opens the packet link where there is no signal and taps "These dates work". The page says **Confirmed**. If they close the page before the signal returns, the answer is gone, and the builder never hears it. Nobody is told.

After that blocker there are five real bugs. Everything else that was tapped works: every builder, homeowner and crew flow completes on all three screen sizes, the money is right to the cent, crews see no prices, and every automated suite passes.

| Level | Count | Meaning |
|---|---|---|
| P0 | 1 | Fix before a real builder uses it |
| P1 | 5 | Real bugs |
| P2 | 25 | Looks, words and small friction |

**Suggested fix order**

1. **P0-1, P1-2 and P1-3 together.** They are all in `app/p.html`, in the same few functions, and one saved-answers queue fixes the first and third.
2. **P1-1.** Two or three lines of CSS. It shows today on the live Example on a computer, which is where the home page sends every visitor.
3. **P1-4.** One condition in one function.
4. **P1-5.** Copy the time limit that selections already have.
5. **P2-1 to P2-6**, then the rest as one or two cleanup pull requests.

P0-1, P1-2, P1-3 and P1-5 touch offline and saving, so under `CLAUDE.md` and Gate 11 each needs Peter's brief first.

## 2. How it was tested, and how far to trust each result

| Label used below | What it means |
|---|---|
| **Example** | The built-in Example build, real taps in Chrome. Nothing leaves the phone. |
| **Simulated account** | A signed-in builder, homeowner or crew in the real app, with the repo's own fake server (`scripts/netfake.cjs`). |
| **Real rules** | The real `p.html` against the Firestore and Storage emulators running this repo's `firestore.rules` and `storage.rules`. |
| **Live** | siteplumb.com, looked at in a cloud browser at 1440 and 500 wide. |

- Local runs used Chrome 159 (the build the repo pins), at 390x844, 430x932 and 1280x900. Taps were real hit tests, so a covered button counts as a failure.
- Every outside address was blocked, so no run could reach live Firebase.
- Google's script host is blocked on this machine, so the Firebase scripts came from the repo's `firebase` 12.19.0 package, not the 10.12.5 the site loads. Both hold offline writes the same way.
- Every P0 and P1 was reproduced at least twice on a fresh load.

## 3. Results

### Automated suites

| Suite | Result | Evidence |
|---|---|---|
| `npm run sim` | **Pass** | All four shards passed. |
| `npm run props` | **Pass** | Ledger: 4 properties, 1,000 cases each. Sync: 1,002 random sequences with lost and doubled writes, no edit lost. The sync half took 22 minutes here. A first try stopped at my own 15 minute limit. |
| `npm run moneyflows` | **Pass** | 166 of 166. |
| `node scripts/guard.js` | **Not found** | The file does not exist. `npm run guard` (`scripts/prePush.js`) was run instead: **pass**, 5 steps run, 4 skipped by design because nothing in functions, rules or a PR title changed. |
| `npm run test:rules` | **Pass** | Every invariant holds. A first run failed 61 storage checks because this machine sent the emulator's own traffic to a proxy. With that corrected it passed, and so did `rules:next`. |
| `app/qa-copy.js` | **Pass** | 5 of 5 at 390. At 430 one check fails, because it expects a street name to wrap, and at 430 it fits on one line. That is the test, not the app. |
| `app/qa-tapsize.js` | **Pass, with a gap** | 31 of 31 at 390. It does not look at several small controls listed in P2-15. |
| `app/qa-tourtargets.js` | **Pass** | 3 of 3 at 390 and at 1280. |
| `app/qa-offline.js` | **Pass** | 5 of 5 in Chrome with a real service worker. In Safari's engine (WebKit) it passed in GitHub's engines job on `76eae3f`, the last commit that changed the app. |
| `app/qa-iphone.js` | **Pass** | 185 of 185 in Chrome with a simulated notch. Also passed in WebKit in the same GitHub job. |

### Builder

| Flow | 390 | 430 | 1280 | Evidence |
|---|---|---|---|---|
| Example home, house sheet, all doors | Pass | Pass | **Warn** | P2-4, P2-5 |
| Add a house | Pass | Pass | Pass | House count goes up by one. |
| Punch: add, photo optional, edit, close, Undo, reopen, sign-off sheet | Pass | Pass | Pass | 12 of 12 steps. |
| Remind trade, link reused while items are open | Pass | Pass | Pass | One tap opens a text with the count. The second tap uses the same link. |
| Schedule a trade, packet preview | Pass | Pass | Pass | 4 of 4 steps. It warns when specs are not signed. P2-2, P2-6 |
| Field Notes: Note, Leak, Damage | Pass | Pass | **Warn** | Saves and lands in Needs you. P2-3, P2-4 |
| Selections: add, edit, allowance | Pass | Pass | Pass | $1,234.56 saved as 123456 cents. Text in the price box is refused. |
| Money: cost, invoice, payment, void, Cost report, More | Pass | Pass | Pass | 7 of 7 steps. $1,800.00 due becomes $999.50, and voiding puts back $1,800.00. A double tap records one payment. |
| Guided tour, 10 steps | Pass | Pass | Pass | P2-15 |
| Settings, Billing and QuickBooks (looked at only) | Pass | Pass | Pass | Shows "Connect QuickBooks" and "Subscribe". Simulated account. |
| Company, All needs, Calendar | Pass | Pass | **Warn** | P2-14 |
| Finish a house | Pass | Pass | Pass | P2-7 for the button that puts it back. |
| Recently deleted: delete a note, restore it | Pass | Pass | **Not finished** | At 1280 the test could not scroll to Delete. The button is there. |

### Homeowner

| Flow | 390 | 430 | 1280 | Evidence |
|---|---|---|---|---|
| Home and every door, and back | Pass | Pass | **Fail** | P1-1 |
| Approve a selection, remove an OK, already ordered | Pass | Pass | Pass | "Not yet" leaves it open, and Approve records it. An ordered item leads to "Ask my builder" and the question arrives. |
| Raise a concern, share an idea, ask for a quote | **Warn** | **Warn** | **Warn** | All arrive. A concern counts twice (P1-4). |
| Upgrades and payments, invoice | **Warn** | **Warn** | **Warn** | Totals are right. Approval can hang on weak signal (P1-5). |
| Schedule, Photos, Documents, Progress, Settings | Pass | Pass | Pass | P2-9 |
| Open items the builder did not share | Pass | Pass | **Fail** | Hidden on phones. On a computer they can be reached in the Example (P1-1). |
| Approve with no signal | Pass | | | Says it could not save, and does not mark it approved. Simulated account. |

### Crew and the packet link

| Flow | 390 | 430 | Evidence |
|---|---|---|---|
| Houses, packet, selections, documents, My schedule | Pass | Pass | 6 of 6 steps. No dollar amount on any crew page. |
| Field Notes with no signal | Pass | | "Offline · saved here", then it reaches the server when signal returns. Simulated account. |
| Packet online: confirm, suggest dates, ask, record work | Pass | Pass | Each one read back from the emulator. Real rules. |
| I finished this, with and without a photo | Pass | Pass | Real rules. A sent-back note shows. |
| The 4 second hint, then Try again at 20 seconds | Pass | Pass | Hint absent at 2.5 s, there at 4.9 s. |
| No signal, then answer the packet | **Fail** | **Fail** | P0-1 |
| No signal, finish an item with a photo, page left open | Pass | Pass | Sends itself, photo included. |
| Same, but the page is closed first | **Fail** | **Fail** | P1-3 |
| Expired, revoked and missing links | Pass | Pass | No crash, and a plain line with Try again. App Check was not running here, so the final wording for a dead link was not seen. |
| Spanish | Pass | Pass | Whole page, no sideways scroll. |

### Website and legal pages

| Page | 390 | 430 | 1280 | Live | Evidence |
|---|---|---|---|---|---|
| `index.html` (Concept A) | Pass | Pass | Pass | Pass | House pins, Approve and EN/ES all work. No contrast failures. P2-20 to P2-22 |
| `homeowners.html`, `switch.html` | Pass | Pass | Pass | Pass | All links resolve. |
| `app/terms.html`, `app/privacy.html` | Pass | Pass | Pass | Pass | P2-23 |
| `404.html` | Pass | Pass | Pass | Pass | |
| Example build top bar | Pass | Pass | **Warn** | Pass | P2-15 |

### Technical checks on every screen

- **Screens:** 111 at each of 390, 430 and 1280.
- **Script errors:** none.
- **Failed requests to our own files:** none.
- **Sideways scroll:** none, on the app, the packet or the website.
- **Accessibility scan (axe, WCAG A and AA) on the website:** no violations.

## 4. P0 blocker

### P0-1. A trade's answer can vanish while the page says it went through

- **Status:** new. Not in the Dec 16, 19 or 20 audits.
- **Where:** `app/p.html:504` `writeResp`, `:518` `writeWork`, `:551` `gpSendQuestion`. Seen at 390 and 430.
- **Proof level:** real rules. Failed every time: twice at each width with the signal cut, and twice from the saved copy.
- **Steps:**
  1. Open a packet link with signal.
  2. Lose the signal and tap **These dates work**. The page shows "Confirmed. You said these dates work".
  3. Ask a question. The page shows "Sent. Dean Walsh will get back to you."
  4. Close the page. Get signal back. Open the link again.
- **What happened:** the server has no answer and no question. The page asks for the dates again. No error was ever shown.
- **Why:** the page waits for the save to be refused before it says "Could not save". With no signal Firestore does not refuse. It holds the save in the page's memory and waits. Closing the page throws it away.
- **Also:** on the saved copy, the "Offline copy" line disappears as soon as the trade taps, so the last hint goes too.
- **Why it matters:** the builder thinks the trade never answered, and the trade thinks they are booked. The home page also promises that dates "save to the phone first and send when the signal comes back".

![No signal: the page says Confirmed (left). Reopened with signal, the answer is gone (right).](full-simulation-2026-12-24/p0-packet-no-signal-390.jpg)

**Two ways to fix it**

1. **Keep the answer on the phone and send it later (recommended).** "I finished this" on the same page already does this: it saves to the phone, shows "Sending", then "Not sent yet. It is saved on this phone", and sends again when signal returns (`:565`, `:610`, `:626`). Move dates, questions and work records onto that same queue. Show Confirmed only once the server has it.
2. **Refuse to take an answer without signal.** Smaller, but the trade has to remember to come back.

Option 1 is better because it works one-handed on bad signal, follows the outbox rule in the North Star, and reuses code that is already there and tested.

**Two things to get right:** a saved Confirm must carry the dates it was for and be dropped if the builder has changed them since. Questions should be added to the list, not replace it, which also fixes P1-2.

**Check to add first:** a packet test with the network off: answer, close, reopen with signal, expect the answer on the server, and expect the page never to say Confirmed before then.

## 5. P1 real bugs

### P1-1. On a computer, homeowners and crews see the builder's page beside their own, and can tap it

- **Status:** new. Caused by the fix for item S13 of the Dec 20 audit (the 720px column).
- **Where:** `app/plumb.css:3549` to `3552`, and `renderAll()` at `app/plumb.js:1901`, which paints the builder's house page for every role. From 900px wide and up. Phones and 820px are fine.
- **Proof level:** Example (1024 and 1280), simulated account (1280), and **live** (1440).
- **Steps:** open the Example on a computer, tap **Homeowner**, and look to the right of the column. Tap the third row.
- **What happened:** in the Example the homeowner opens the builder's unshared daily log, with its Save and Share controls. The crew can do the same. In a simulated homeowner account, the builder's Field Notes sheet opens and saves a note to the house.
- **What still protects people:** in a real account the server only sends a homeowner what is shared with them. The visible harm is in the Example, plus controls that should not be there.
- **Fix:** hide the builder's `header`, `main` and `nav` whenever `body.shell` is on, at every width. Then have `renderAll()` skip the house page for crew and homeowner. Hiding is the one-line fix, and skipping the paint is the root cause.
- **Check to add:** at 1280, for homeowner and crew, nothing outside the column can be tapped.

![Homeowner view at 1280, with the builder's page showing on the right.](full-simulation-2026-12-24/p1-homeowner-desktop-1280.jpg)

### P1-2. A trade's second question can erase the builder's answer to the first

- **Status:** new.
- **Where:** `app/p.html:551` `gpSendQuestion`, and `:225` `apply`.
- **Proof level:** real rules, 2 of 2.
- **Steps:** the trade has asked one question. They open **Ask a question** and start typing another. The builder answers the first. The trade sends.
- **What happened:** both questions are on the server, and the builder's answer is gone.
- **Why:** the page holds updates back while a form is open, so it still has the old list. Sending replaces the whole list with that old copy plus the new question.
- **Fix:** add the new question to the list on the server (`arrayUnion`, as `punchDone` does at `:619`) instead of replacing the list. Then add a rule that earlier entries may not change, as `punchDone` already has.
- **Check to add:** a rules test where a packet link tries to change an answered question, and expects a refusal.

### P1-3. A photo saved with no signal is lost when the page closes

- **Status:** new.
- **Where:** `app/p.html:565` `pdSave`, `:610` `gpDoneSend`. 390 and 430.
- **Proof level:** real rules, failed at both widths.
- **Steps:** with no signal, tap **I finished this**, add a photo, Send. Close the page. Open it again with signal.
- **What happened:** the note arrives without the photo, and the page says "Sent". The trade is never told.
- **Why:** only the words are saved on the phone. The photo stays in the page's memory, even though the line says "It is saved on this phone".
- **Fix:** keep the photo in IndexedDB with the queued entry. If that is not possible, on reopening say "The photo did not go" with **Add it again**, and do not send silently without it.

### P1-4. One homeowner concern counts as two

- **Status:** new.
- **Where:** `app/plumb.js:5871` to `5880` (homeowner messages) and `:5885` to `5893` (open items). All widths.
- **Proof level:** Example (11 becomes 13) and simulated account (2 becomes 4).
- **Steps:** as homeowner, tap **Raise a concern** and send. As builder, open the house.
- **What happened:** the "still need you" number goes up by two. The same words are listed twice, once as an ordinary item with nothing to say it came from the homeowner, and once as "Homeowner wrote you".
- **Why:** a concern is both a homeowner message and an open item, and both loops add it.
- **Fix:** in the open items loop, skip an item the homeowner sent that has no reply yet. Once the builder replies, it shows as an ordinary open item.
- **Why it matters:** that number is the first thing a builder reads, and it has to be trusted.

![One concern, listed twice, with the count up by two.](full-simulation-2026-12-24/p1-concern-counted-twice-390.jpg)

### P1-5. Approving an invoice on one bar of signal says "Saving…" forever

- **Status:** new for invoices. The same problem in selections was item C4 of the Dec 16 audit and is fixed there.
- **Where:** `app/plumb.js:14798` `invApprove`. All widths.
- **Proof level:** simulated account, 4 of 4 (twice at 390, once each at 430 and 1280).
- **What happened:** after 25 seconds the button still says "Saving…" and nothing explains it. A selection in the same conditions says "Could not save" within 10 seconds and gives the button back.
- **Why:** there is no time limit. The code notes this was deliberate, because a queued save can still land.
- **Fix:** use the same approach as `_clientSignoffGo`: a transaction with a time limit. The approval then goes now or not at all, so an old tap cannot land hours later.

## 6. P2 looks, words and small friction

All are new since the earlier audits unless marked. Seen in the Example unless stated.

**Fix these first**

| # | What and where | Fix |
|---|---|---|
| P2-1 | **Packet date picker looks empty.** On "Suggest different dates" the calendar opens below the screen and the fixed Reset and Use these dates bar covers every day. `p.html:106` `.cal-acts`, `:497`. 390 | Scroll the calendar into view when it opens. |
| P2-2 | **Weeks start on different days.** The Schedule starts Monday (`plumb.js:17086`). The booking picker (`:18955`) and packet (`p.html:448`) start Sunday. Someone can book the wrong day. All widths | Pick one. Recommend Sunday, the usual US calendar and what trades already see. |
| P2-3 | **Empty Field Note closes without a word.** Tapping Send with nothing typed shuts the sheet, so a crew may think it went. `plumb.js:20866` and the matching line below it. All widths | Keep it open and say "Add a note or a photo", as the homeowner's sheet does. |
| P2-4 | **Field Notes opens at the left edge on a computer.** `plumb.css:264` `#sheet`. 1280 | Centre it with `margin:0 auto`. |
| P2-5 | **White haze over house pages on a computer.** Black buttons look grey. `plumb.css:140` `body::after`. 480 and wider | Remove it. |
| P2-6 | **Booking picker days are 39 by 39.** The floor is 44. `plumb.css:601` `.gp-d`. 390 | Set a 44px minimum height, as the packet page does. |

**Layout**

| # | What and where | Fix |
|---|---|---|
| P2-7 | "Put back on the book" spills out of its button. `plumb.js:4260` `.es-acts`. 390, 430 | Shorter words, or a row of its own. |
| P2-8 | Stage sheet labels run into values ("TradesPlumbing"). `plumb.js:15413` `.lr`. 390 | Add a gap to `.lr`. |
| P2-9 | Crew and homeowner calendars still have the old round buttons, and the month wraps to two lines. `#calview`. 390, 1280 | Use the builder's calendar header. |
| P2-10 | Arrows on "Still open" rows sit at uneven distances instead of on the right edge. `plumb.css:3499` and `:2896`. All widths | Let the text block grow (`flex:1`), as `:3194` does. |
| P2-11 | Build brief boxes cut the last line in half. `#briefLook`, `#briefTradeoffs`. 390. Item S10 fixed this for the read-only view only. | Grow with the text, using `growNote`. |
| P2-12 | "Share with your builder": the camera and its label are not lined up, the hint is cut, and the type buttons are 36px tall at 430 and 1280. `#ideaScrim` | Stack the icon over the label as Raise a concern does. 48px buttons. |
| P2-13 | People: Back and Confirm touch. 390 | Standard footer gap. |
| P2-14 | All needs is 360 wide on a computer where other sheets are 560, has 19 filter buttons, and shows "12:00a" on things with no time. `plumb.html:516`. | Standard width, about six filters by type, and hide midnight. |
| P2-15 | Small tap targets: tour sound 37 by 36 and Next 56 by 36, Undo 44 by 28, the Example bar link 17 tall. `plumb.css:1242`, `:1998`, `:1950`. | 48px, and add them to `qa-tapsize.js`. |
| P2-16 | Short messages cover the sheet's buttons for about two seconds. | Show them above the footer. |
| P2-17 | At Extra large text, the bottom Back and house labels lose a few pixels. | Drop the fixed line height there. |

![Packet picker with no days showing, a button that overflows, and labels touching values.](full-simulation-2026-12-24/p2-phone-layout-390.jpg)

**Words and friction**

| # | What and where | Fix |
|---|---|---|
| P2-18 | Leftover jargon and odd words: "Rough-Ins (MEP)", "Double", "Texts send in Live mode" (`plumb.js:18478`), and "Linden is marked finished" for 5120 Linden Ridge Ct (`:5607`). Add a house says it opens the house, but another sheet comes first (`:2181`). | Agency copy pass. |
| P2-19 | Deleting a note asks you to type DELETE, though it can be restored for 90 days (`plumb.html:491`). | A plain Delete and Cancel. Keep typing for houses and accounts. |

**Website, legal and plan**

| # | What and where | Fix |
|---|---|---|
| P2-20 | On a phone the home page has no **Sign in** until the footer, about 13,000px down. `index.html`. 390, 430 | Add it beside See example. |
| P2-21 | **How it works** leads to `pitch-a.html`, in the older style and still saying "Early access". `pitch-b.html` is a second public copy of the home page. | Restyle or retire `pitch-a`. Remove `pitch-b`. |
| P2-22 | Dates in the home page pictures are typed in ("Printed Dec 23", "Dec 21 – Dec 24") and will look old in January. | Work them out from today, as the Example does. |
| P2-23 | The Privacy Policy does not mention Stripe. | Add one line before live billing starts. Peter or the lawyer approves the words. |
| P2-24 | The plan sheet says **Subscribe** with no price. `plumb.js:3122`. Simulated account | Show "$99 a month" beside it. |
| P2-25 | The Example's homeowner calendar outlines double-booked crews in red, and the builder's day list shows "Confirmed" in the same warning color. `plumb.js:17130`, `:17193`. Not seen in a real homeowner account. | Hide the outline from homeowners. Keep clay for the overlap itself. |

## 7. Why the suites missed these

- **Offline packet answers:** the tests expect a save with no signal to fail. The real library never fails it, so the bad path was not tested.
- **Desktop:** most visual checks run at 390. None asks whether something outside the column can be tapped.
- **Double count:** no test checks that one event adds one.

Four new checks would have caught the P0 and four of the P1s: answer offline (with and without a photo) then close the page, a hit test outside the column at 1280, "one concern adds one", and a rules test that answered questions cannot change.

## 8. What could not be tested here

**Needs Peter's iPhone**

- The Home Screen app: opening, notch spacing, updates, and coming back after iOS closes it.
- Packet links opened inside Messages, where iOS drops pages often. This is where P0-1 will bite most.
- The keyboard over sheets, the camera, the share sheet, and notifications.

**Needs live services**

- Stripe: a real checkout, card, receipt and cancel.
- QuickBooks: the Intuit consent screen and a real cost sent. Worth confirming that Intuit has approved live use, because the home page offers it to every visitor today.
- App Check on slow phones, and the final wording for a dead link.
- Real accounts on the live site. Nobody signed in, by instruction.

**Not run**

- Safari's and Firefox's engines on this machine. GitHub's engines job covers them, and it passed.
- The live site at exactly 390 and 430. The cloud browser stops at 500 wide.
