# Website fact-check and visual audit, 2026-12-26

- **Checked by:** Claude Duet, for Peter. Read only: this pull request adds this report and changes nothing else.
- **Commit:** `fae9dba` on `main` (#605), app version 2.730.0. Line numbers are for that commit.
- **Pages:** the seven public pages: `index.html`, `pitch-a.html`, `homeowners.html`, `switch.html`, `404.html`, `app/terms.html`, `app/privacy.html`. The example build and an empty crew link were opened too.
- **Live site:** all seven pages were opened on siteplumb.com on December 27 (UTC). Their words match `fae9dba`.
- **Sizes:** every page was measured at 1440×900 and 390×844 in Chrome from the built site. The live pages were looked at on a desktop width. A real iPhone was not used.
- **Not tried:** no sign-in, no real alert, no payment and no QuickBooks connection.

## 1. Zero-embarrassment verdict

**NOT YET.** The money is right to the cent, every link works and the layout holds at both sizes. But a custom builder can catch the site in a promise the app does not keep.

Fix these first:

1. **QuickBooks.** Four lines say a builder can send paid costs to QuickBooks. The row that connects it is hidden from every ordinary builder.
2. **Building order and dates.** The house is "weather-tight" two workdays before its windows go in, trim starts before the rough-in inspection, and crews are pictured on Sunday, Christmas and New Year's Day.
3. **"Three taps."** The steps listed are four, one of them does not exist, and a Leak sent with no words and no photo saves nothing.
4. **Homeowner alerts.** The page promises alerts for new invoices and waiting decisions. With the app closed, neither is sent.
5. **The homeowner's example.** The homeowner page opens the builder's screen.
6. **"Your builder needs an answer by Friday."** The app has no such line.

**Count: 161 claims checked. 119 pass, 36 fail, 6 cannot be proven from the code.** A claim repeated on another page counts once for each page. 6 of these rows (5 fail, 1 not proven) are not in this file because the repo is public. Peter has them, with their corrected words.

Settled since the December 24 audit: the budget table shows Contracted on phones, typed dates are gone from the pictures, the price reads the same everywhere, and no page says "fewer fights". Still open from it: "draw schedule", "video call", "Two minutes" and the homeowner alerts.

## 2. Complete fact-check table


### Home (`index.html`): 44 pass, 12 fail, 1 not proven

| Line | What the page says | Result | Checked against | Working, or what is wrong and the right words |
|---|---|---|---|---|
| 831, 952 | Windows, +$1,525.00, approved, installed | PASS | app/plumb.js:14263 (status list) and the Calderwood example | Matches the example house |
| 835 | "An example record. The names and numbers are made up." | PASS | docs/voice.md rule 6 | Needed: the front door, porch roof, chimney and stone records (955 to 960) are not in the example build |
| 847 | "Every finish has an allowance, a price and a date" | **FAIL** | app/plumb.js:13975-14035, 14107-14165 | Allowance is optional, and a finish carries no date of its own. The only date is the one on the approval. **Say instead:** Every finish shows its price, and its allowance when there is one. |
| 847 | Homeowner sees the cost, taps Approve; the book keeps the amount, name and time | PASS | app/plumb.js:14107-14165; firestore.rules:960 | The time is the server's |
| 848 | Selections and allowances, with the room on each | PASS | app/plumb.js:13975-14035 |  |
| 848 | A later price change adds a new yes; the earlier one stays | PASS | app/plumb.js:14107-14165; firestore.rules:960 | Approval records are add-only |
| 850 | Phone picture: "Your builder needs an answer by Friday" | **FAIL** | app/plumb.js:13975-14035 | The homeowner screen has no answer-by date. A builder will look for it and not find it. **Say instead:** Great Room · Selected |
| 850 | Fireplace +$2,200.00, quartz +$1,850.00, marble hex +$600.00, cabinets included | PASS | app/plumb.js:274-286 | All four match the example build |
| 860 | Pick a label, say a few words, tap Send | PASS | app/plumb.js:6215-6233, 21827 |  |
| 860 | A shared note reaches the homeowner that evening | PASS | firestore.rules:1126-1129, 1257 | Sooner, once it syncs |
| 863 | Diary: "Overcast, 64°" in a picture dated today | **FAIL** | app/plumb.js:245 | Reads wrong for Michigan in winter. The line never changes with the date. **Say instead:** Drop the weather: "Framing and rough-in inspection requested." |
| 864-865 | Diary: windows installed two workdays AFTER "House is weather-tight" | **FAIL** | app/plumb.js:245-247 | A builder knows the house is not weather-tight until the windows are in. The live example build has the same order. **Say instead:** Roof dried-in, exterior doors hung. (drop "House is weather-tight") |
| 869 | Field Note picture: "South windows are in. Trim starts Thursday." beside a diary still asking for the rough-in inspection | **FAIL** | index.html:863 | Trim comes after insulation and drywall, weeks after rough-in. The picture also shows a finished, trimmed window. **Say instead:** South windows are in. Flashing done, ready to look at. |
| 867 | Notes, photos and dates save on the phone first; invoices and approvals wait for a connection | PASS | app/plumb.js:10285-10294 |  |
| 874 | Crew packet: dates, way in, specs for that trade | PASS | app/p.html:258-277 |  |
| 864-910 (all data-when="0") | Crew, today and closing dates in the pictures fall on workdays (the rule in dates.js: "a crew is never pictured on a Sunday") | **FAIL** | dates.js:7, 14-18 | "0 is always today" on any day. Seen live on Sunday Dec 27: "Dec 23 – Dec 27", and "Closed, verified Dec 25, 2026" (Christmas). Holidays are not skipped either. **Say instead:** dates.js: move 0 back to the last workday, and skip New Year's Day, Memorial Day, July 4, Labor Day, Thanksgiving and Christmas |
| 877 | No app to download, no login; crew taps the dates work or suggests better ones | PASS | app/p.html:258, 277 |  |
| 878 | Text message wording | PASS | app/plumb.js:19290-19297 | The real link is longer. It carries the packet code after /app/p.html |
| 878 | "You press Send from your own phone." | PASS | app/plumb.js:19306 |  |
| 879 | English or Spanish, one tap | PASS | app/p.html:44-52; app/p-es.js:16-18 |  |
| 879 | Change the spec and the same link shows the new one | PASS | app/plumb.js:19290 |  |
| 879 | Crew link: never a price, a contract or another crew | PASS | app/plumb.js:19187-19297 | True of the texted link |
| 888 | Foundation 52,000 / 52,000 / 55,400 / $3,400.00 over | PASS | app/plumb.js:844-872 | 52,000 − max(52,000, 55,400) = −3,400 |
| 889 | Framing 122,800 / 118,800 / 78,400 / $4,000.00 | PASS | app/plumb.js:844-872 | 122,800 − max(118,800, 78,400) = 4,000 |
| 890 | Plumbing 44,000 / 43,200 / 12,900 / $800.00 | PASS | app/plumb.js:844-872 | 44,000 − 43,200 = 800 |
| 891 | HVAC 44,000 / 43,800 / 21,900 / $200.00 | PASS | app/plumb.js:844-872 | 44,000 − 43,800 = 200 |
| 892 | Electrical 45,000 / 44,700 / 0 / $300.00 | PASS | app/plumb.js:844-872 | 45,000 − 44,700 = 300 |
| 895 | Budget left = budget minus the larger of contracted or paid | PASS | app/plumb.js:10724 | siteFacts test runs the app's own function |
| 884 | A line that runs over shows the day you log it | PASS | app/plumb.js:11302-11313 |  |
| 896 | "Set up your draw schedule once" | **FAIL** | docs/voice.md money table; app/plumb.js:10636 | The feature is real. The app and voice guide call it Payment stages. **Say instead:** Set up your payment stages once and bill each one from there. |
| 896 | Invoices go out with the balance due worked out | PASS | app/plumb.js:10638-10645 |  |
| 896 | "Already on QuickBooks Online? Send your paid costs over when you are ready." | **FAIL** | app/plumb.js:21301 (QB_SETTINGS_ROW_ON=false), 12142, 4263 | The row that connects QuickBooks is hidden from every ordinary builder. **Say instead:** Keep your QuickBooks. SitePlumb sits beside your books and your estimating tool. |
| 902 | Punch list by room; a trade marks an item finished from their link, with a photo | PASS | app/p.html; app/plumb.js:15956-16007 |  |
| 902 | One printed sheet for the walk-through | PASS | app/plumb.js:15956-16007 |  |
| 903 | Homeowner can download the record of their house | PASS | app/plumb.js:3394-3400, 13968 |  |
| 907 | "1 open · 3 closed" | PASS | index.html:908-910 | Counted: 1 open, 3 closed |
| 908-910 | Sheet layout, "Done when", photo counts | PASS | app/plumb.js:15979-16007 |  |
| 919 | You: everything, every house | PASS | app/plumb.js:2310 |  |
| 919 | Project manager: no invoices; budget on unless you turn it off | PASS | app/plumb.js:2310-2316 (moneyCo:0, moneyJob:1) |  |
| 919 | Crew sees photos and daily notes: "What you share with them" | **FAIL** | app/plumb.js:10385-10470 | Crews get only notes and photos assigned to their trade. They never get the daily log. **Say instead:** Notes and photos you assign to their trade |
| 919 | Crew sees their own dates only | PASS | firestore.rules:1256 (crewOwnBk) |  |
| 919 | Crew: finishes for their trade, no prices; homeowner: their own, with prices | PASS | firestore.rules:1254-1258 |  |
| 919 | Homeowner: own invoices, never a draft | PASS | firestore.rules:1230, 1254 |  |
| 919 | Budget and job costs hidden from crew and homeowner | PASS | firestore.rules:1253 |  |
| 919 | Crew see only houses they are on | PASS | firestore.rules:572-584 |  |
| 924-925 | Founder story: watched a builder, wrote it during that build | Not proven | Peter only | Nothing in the code can prove it. Peter confirms. |
| 925 | One person builds it and answers the email; no call center | PASS | docs/voice.md facts |  |
| 929 | $99 a month per company, first house free, crews and homeowners never pay | PASS | app/plumb.js:2900 (BILL_WORDS); app/terms.html section 8; functions/lib/billing.js |  |
| 931 | Every house, crew and homeowner on one price | PASS | app/plumb.js:2900; docs/voice.md facts |  |
| 931 | "A free video call" beside "Book a free setup call" (933) and "One free Zoom setup call" (switch.html:98) | **FAIL** | docs/voice.md facts | One thing, three names. **Say instead:** A free Zoom setup call for your first house. |
| 931 | Cancel any time | PASS | app/plumb.js:2900; app/terms.html section 8 | By email |
| 931 | "download any house before you go" | **FAIL** | app/terms.html section 8; app/privacy.html deletion list | The download leaves out photo and document files. The Terms say so, the sales page does not. **Say instead:** Download any house before you go. Ask me for the photos and files. |
| 932 | No estimating, takeoff or time tracking | PASS | CLAUDE.md rule 4 |  |
| 932 | Crew list and house budget from a spreadsheet; every row shown first | PASS | app/plumb.js:11181-11194 |  |
| 932 | Jobs under way come over by hand | PASS | app/plumb.js:10991 |  |
| 933, 938 | "Book a free setup call" opens an email titled "Zoom onboarding" | **FAIL** | index.html:933 | Nothing is booked, and "onboarding" is software talk in the builder's own Sent mail. **Say instead:** Email me to set up a call, subject "Setup call" |
| 943 | © 2026 | PASS | All five page footers | Correct today, wrong on January 1. See the fix list |

### How it works (`pitch-a.html`): 23 pass, 8 fail, 2 not proven

| Line | What the page says | Result | Checked against | Working, or what is wrong and the right words |
|---|---|---|---|---|
| 58 | No account to look around | PASS | /app/?demo=1 opened live with no sign-in |  |
| 56 | "who should not use it" | **FAIL** | pitch-a.html:113-119 | The page never says who should not use it. **Say instead:** Here is a day on site with SitePlumb, who sees what, and what it leaves to other tools. |
| 65-67 | Three quoted lines (camera roll, text thread, double-book) | Not proven | docs/voice.md rule 6 | Labelled as things, not people, but they read as quotes from builders nobody named. |
| 72, 77 | "Three taps": Add a field note, pick the house, tap Leak and send | **FAIL** | app/plumb.js:6215-6233, 21827 | The sentence lists four taps. There is no house step: the note opens on your last house. A Leak with no words and no photo closes without saving anything. **Say instead:** Heading: "Logged before you leave the room." Text: "You tap Add a field note, tap Leak, take a photo or say a few words, and tap Send. The house is at the top." |
| 77 | A leak goes to Needs you | PASS | app/plumb.js:6622 |  |
| 80 | Packet picture: parking, power and water, Text this link | PASS | app/plumb.js:19306 |  |
| 80 | HVAC dates "Jan 1 – Jan 5" | **FAIL** | dates.js | Seen live Dec 27. The crew starts on New Year's Day. Same cause as the home page dates. **Say instead:** Fixed by the dates.js change |
| 82 | You look the packet over, then text the link | PASS | app/plumb.js:18865-18869 |  |
| 82 | Crew taps the dates work or suggests others | PASS | app/p.html:258-277 |  |
| 82 | Change a spec after sending; same link shows it | PASS | app/plumb.js:19290 |  |
| 85 | Homeowner picture: "Still open" row shows "Great Room · +$2,200.00" | **FAIL** | app/plumb.js:13920-13949 | The app's row reads "Mechanical (HVAC / Fireplace) · Great Room", with no price. **Say instead:** Match the app row |
| 85 | $4,825.00 still to pay | PASS | app/plumb.js:10504 | $1,800.00 due + $3,025.00 not yet invoiced = $4,825.00 |
| 87 | "The 'any update?' text is never written." | **FAIL** | Nothing in the app | A promise nobody can keep. **Say instead:** They can look before they text. |
| 90 | $656,300.00 budget, $302,500.00 contracted, $259,600.00 paid out | PASS | app/plumb.js:844-872 | siteFacts sums the example lines |
| 90 | $3,400.00 over budget, projected | PASS | app/plumb.js:11313 | Foundation is the only line over |
| 90 | $4,800.00 invoiced, $3,000.00 paid, $1,800.00 due | PASS | app/plumb.js:288 | 4,800 − 3,000 = 1,800 |
| 90 | $3,025.00 not yet invoiced | PASS | app/plumb.js:10634, 10704, 11333 | 1,525 − 700 + 2,200 = 3,025. It counts the fireplace the homeowner has not approved yet. See the app question |
| 92 | Budget, contracted and paid, line by line, to the cent | PASS | app/plumb.js:11302-11313 |  |
| 92 | "you send paid costs to QuickBooks Online when you are ready" | **FAIL** | app/plumb.js:21301, 12142 | Same as index.html:896. **Say instead:** Invoices sit beside it. |
| 93 | "The names and numbers are made up." | PASS | docs/voice.md rule 6 |  |
| 99 | Roles work without setup | PASS | app/plumb.js:2310 |  |
| 101 | You: "...budget, invoices and QuickBooks" | **FAIL** | app/plumb.js:21301, 12142 | Same as index.html:896. **Say instead:** The whole book. Every house, the schedule, selections, budget and invoices. |
| 102 | Project manager: budget and job costs unless you turn them off, no invoices | PASS | app/plumb.js:2310-2316 |  |
| 103 | Homeowner never sees budget or job costs | PASS | firestore.rules:1253 |  |
| 104 | Crew: trade, dates and specs on one link that stays current | PASS | app/p.html |  |
| 110 | Notes, photos and dates save first and send later | PASS | app/plumb.js:10285-10294 |  |
| 110 | "Log twenty items in a poured basement and it catches up on its own" | Not proven | Nothing measured | The offline queue has no 20-item limit, but nobody measured this example. Voice rule 6 wants a measured number. |
| 110 | Invoices and approvals wait for signal | PASS | app/plumb.js:10285-10294 |  |
| 111 | "Saved · live" and "Offline · saved here" | PASS | app/plumb.js:10285-10294 |  |
| 118 | One person, no call center | PASS | docs/voice.md facts |  |
| 119 | No estimating, no timesheets; crew list and budget from a spreadsheet | PASS | CLAUDE.md rule 4; app/plumb.js:11181 |  |
| 125 | $99 a month per company, first house free, cancel any time | PASS | app/plumb.js:2900; Terms section 8 |  |
| 57, 126 | "Book a free setup call" opens an email titled "Zoom onboarding" | **FAIL** | pitch-a.html:57 | Same as index.html:933. **Say instead:** Email me to set up a call |

### For homeowners (`homeowners.html`): 14 pass, 6 fail

| Line | What the page says | Result | Checked against | Working, or what is wrong and the right words |
|---|---|---|---|---|
| 50 | Photos and notes from the site, filed by day | PASS | app/plumb.js:13959 |  |
| 51 | The builder picks what to share | PASS | firestore.rules:1126-1129 |  |
| 53 | Allowance, cost, then Approve | PASS | app/plumb.js:13975-14035 |  |
| 54 | Approvals are dated | PASS | app/plumb.js:14107-14165 |  |
| 56 | What the builder needs, in one list | PASS | app/plumb.js:13920-13949 |  |
| 56 | "Answer early and the install stays on the schedule." | **FAIL** | Nothing in the app | An early answer helps. It does not guarantee the date. **Say instead:** An early answer keeps the install from waiting on you. |
| 59 | "Crew days on a calendar" | **FAIL** | docs/voice.md people and places table | The word is Schedule. **Say instead:** Crew days on the schedule, so you know if Thursday is a good day to walk the lot. |
| 68 | Homeowner sees allowances, upgrades, invoices and what is due | PASS | app/plumb.js:10504; firestore.rules:1254 |  |
| 71-72 | Never crew pay, contracts, margins or job costs | PASS | firestore.rules:1253 |  |
| 74 | Never photos the builder has not shared | PASS | firestore.rules:1126-1129, 1257 |  |
| 75 | Never any other house | PASS | firestore.rules:572-584 |  |
| 42-43 | "Open the example build" and "Look around before the invite arrives" for a homeowner | **FAIL** | app/plumb.js:3457-3461; opened live | The button opens the BUILDER view: Needs you, Company, all the houses. A homeowner has to find the small Homeowner button at the top. **Say instead:** Let the link open the homeowner view. Until then: "Tap Homeowner at the top to see your side." |
| 80 | "Two minutes, once." | **FAIL** | docs/voice.md rule 6 | Nobody measured it, and there are four steps. **Say instead:** Four steps, once. |
| 83 | Code looks like PB- and 10 characters | PASS | app/plumb.js:5202-5209 |  |
| 83 | Usually arrives as a text with a link | PASS | app/plumb.js:4949, 16758 |  |
| 85 | Code is filled in; name, email, password; joins one house | PASS | app/plumb.js:5367-5391 |  |
| 87 | iPhone: Share, Add to Home Screen, same email, no code to carry over | PASS | app/plumb.js:9316-9326 |  |
| 86, 88 | Step 3 "if you want", then step 4 "Turn on alerts" | **FAIL** | app/plumb.js:9316, 9326 | On an iPhone alerts work only from the Home Screen app, so step 3 is required for step 4. **Say instead:** Step 3: "Add it to the home screen. On iPhone, alerts need this." |
| 89 | Alerts for "Invoices, and decisions your builder is waiting on" | **FAIL** | functions/lib/push.js:156-181; functions/index.js:457-470; app/plumb.js:9074, 9106-9117 | With the app closed, the server only sends: invoice canceled, credit or charge added, payment voided. A new invoice or a new choice shows only while the app is open. **Say instead:** Alerts when an invoice changes. Off until you say so. Open the app to see new invoices and choices. (Better: build the two alerts.) |
| 95 | The example build is open to anyone | PASS | Opened live with no sign-in |  |

### Leaving CoConstruct (`switch.html`): 13 pass, 4 fail, 1 not proven

| Line | What the page says | Result | Checked against | Working, or what is wrong and the right words |
|---|---|---|---|---|
| 59 | CoConstruct quote: "transition to Buildertrend is entering its final phase" | PASS | coconstruct.com, read Dec 27 | Word for word |
| 59 | "where the client picks every finish" | **FAIL** | docs/voice.md rule 4 | The word is homeowner. **Say instead:** where the homeowner picks every finish |
| 69 | Selections: allowance, real price, difference, dated yes | PASS | app/plumb.js:13975-14165 |  |
| 70 | Homeowner login, their house only, photos you chose | PASS | firestore.rules:572-584, 1257 |  |
| 71 | Daily notes with photos file by date and house | PASS | app/plumb.js:1934 |  |
| 72 | Crew list and budget from a spreadsheet, every row shown first | PASS | app/plumb.js:11181-11194 |  |
| 73 | "Paid costs to QuickBooks Online when you want them there." | **FAIL** | app/plumb.js:21301, 12142 | Same as index.html:896. **Say instead:** Budget, contracted, paid. Invoices. |
| 77-79 | No estimating or bidding, no time tracking; jobs under way by hand | PASS | CLAUDE.md rule 4; CSV_KINDS |  |
| 90-91 | Buildertrend includes selections and a client portal | PASS | buildertrend.com, read Dec 27 |  |
| 92 | "Field Notes, in three taps" | **FAIL** | app/plumb.js:21827 | Same as pitch-a.html:77. **Say instead:** Field Notes, with a photo or a few words |
| 93 | Buildertrend offline: daily logs and the time clock | PASS | buildertrend.com/help-article/mobile-app-faqs, read Dec 27 |  |
| 94-95 | Buildertrend includes estimating and time tracking | PASS | buildertrend.com, read Dec 27 |  |
| 96 | Buildertrend's team guides the move | PASS | coconstruct.com, read Dec 27 |  |
| 97 | Buildertrend support: "Help center, training and an account manager" | **FAIL** | buildertrend.com/support, read Dec 27 | Leaves out live phone, chat and email support, and the dedicated account manager is only on a higher plan. **Say instead:** Phone, chat and email support, training; account manager on higher plans (Counsel first) |
| 98 | Buildertrend setup: guided onboarding, about 12 weeks | PASS | buildertrend.com/support, read Dec 27 | Weeks 1 to 2 setup, 3 to 12 onboarding. Its pricing page also says most builders start within a few days, so add that to be fair (Counsel first) |
| 99, 104 | Buildertrend posts no price; quote after a call | PASS | buildertrend.com/pricing, read Dec 27 |  |
| 99, 103 | $99 a month per company, first house free, billed monthly | PASS | app/terms.html section 8 |  |
| 110 | "save you a talk a week" | Not proven | Nothing in the app | Reads as a measure nobody took. |

### Not found (`404.html`): 1 pass, 0 fail

| Line | What the page says | Result | Checked against | Working, or what is wrong and the right words |
|---|---|---|---|---|
| 35-37 | Unknown address shows the not-found page with a working home link | PASS | Opened live |  |

### Every page: 2 pass, 0 fail

| Line | What the page says | Result | Checked against | Working, or what is wrong and the right words |
|---|---|---|---|---|
| nav, footer | Every link, anchor and email address goes somewhere real | PASS | All 5 page sources read; targets #house, #who, #price, #talk exist | No placeholder links |
| all | No change orders claimed, no "fewer fights" wording | PASS | app/plumb.js:7053 (off by default) | Matches the app's default |

### Terms (`app/terms.html`): 11 pass, 0 fail, 1 not proven

| Line | What the page says | Result | Checked against | Working, or what is wrong and the right words |
|---|---|---|---|---|
| 47 | Effective date matches the Privacy Policy and the in-app notice | PASS | app/plumb.js:6575 | December 24, 2026 |
| 50 | "SitePlumb LLC, doing business as SitePlumb" | Not proven | Lawyer | "Doing business as" usually points to a registered assumed name. Ask the lawyer whether to file one or drop the phrase. |
| section 2 | SitePlumb handles no payments between builder, crew and homeowner; only its own plan, by Stripe | PASS | functions/lib/stripe.js |  |
| section 4 | Deleting a house cancels its crew links | PASS | functions/lib/packetRetire.js |  |
| section 4 | A gate code goes in a texted link only if turned on | PASS | app/plumb.js:6440, 6488 |  |
| section 8 | $99 plus tax, renews monthly, cancel by email, no refund for the month | PASS | app/plumb.js:2900; functions/lib/billingPay.js |  |
| section 8 | After canceling: first house free, others read-only and downloadable | PASS | functions/lib/billing.js; app/plumb.js:2900 |  |
| section 8 | A failed card keeps houses open while Stripe retries | PASS | functions/lib/billing.js |  |
| section 8 | Download leaves out photo and document files | PASS | app/plumb.js:15771-15948 |  |
| section 9 | Solo houses read-only 90 days, then erased | PASS | functions/lib/houseRetire.js:23-24 |  |
| section 9 | Shared houses stay with the other builder | PASS | functions/lib/deleteAccount.js |  |
| section 9 | Deleting the owner account cancels the plan that day, no refund | PASS | functions/lib/billingPay.js:4, 215 |  |

### Privacy Policy (`app/privacy.html`): 11 pass, 1 fail

| Line | What the page says | Result | Checked against | Working, or what is wrong and the right words |
|---|---|---|---|---|
| intro | SitePlumb LLC, a Michigan limited liability company | PASS | Company records, Dec 16 |  |
| Contacts | Card text read on the phone; card photo not sent to a recognition service | PASS | app/plumb.js:16947 |  |
| Contacts | Company lookups: Google Places, Clearbit, Jina AI, AllOrigins | PASS | app/plumb.js:17135; siteFacts test |  |
| Billing | Stripe takes the card on its own page | PASS | functions/lib/stripe.js |  |
| Location | Location stays on the phone; house address sent to Google once | PASS | app/plumb.js:21688, 21735-21760 |  |
| Weather | "the calendar sends each house's city name" | **FAIL** | docs/voice.md | The word is schedule. The fact is right (only the city goes, app/plumb.js:17516-17518). **Say instead:** the schedule sends each house's city name (with the next legal edit) |
| Who can see | Role limits are enforced by the server | PASS | firestore.rules:1253-1258 | Read line by line. See the note on held rows in section 1 |
| Deletion | 30-day and 7-day emails; crews are not emailed | PASS | functions/lib/houseRetire.js:23-24 |  |
| Deletion | QuickBooks connection ended, crew list deleted with the last builder | PASS | functions/lib/deleteAccount.js |  |
| Deletion | Crew links and gate codes shut on those houses | PASS | functions/lib/houseRetire.js (shutDoors) |  |
| Deletion | Settings, Privacy & legal, Delete my account | PASS | app/plumb.js:3649, 4303 |  |
| Contact | support@, hello@, noreply@ and receipts@ used the same way everywhere | PASS | functions/index.js (RECEIPT_FROM); siteFacts test |  |

## 3. Desktop and mobile layout issues

Measured on all seven pages at both sizes: no sideways scroll, no clipped text, no broken or blurry image (the pictures are drawn, not photographed), no text under 4.5:1 contrast (`scripts/site-contrast.mjs` passed), and every button and menu link is at least 48px.

| Size | Where | What is wrong | Clean fix | PR |
|---|---|---|---|---|
| 390×844 | Home, first screen and menu | Price is about 14 screens down, and the Price link is hidden on phones | Add one line under the hero buttons: "First house free. Then $99 a month per company." | small |
| 390×844 | Home, whole page | 14,070px long, about 17 screens | After the wording fixes, let the closing-day and diary pictures share one screen each. Do not cut the money table | normal |
| 390×844 | Home, first screen | "See example" in the header and "Open the example build" right below it do the same thing | Keep the big one. Show Sign in alone in the header until the visitor scrolls | small |
| 390×844 | Home, closing headline (938) | "book." sits alone on the third line | Break it as "The house is" / "in the book." | small |
| 390×844 | Home, money note (896) | "tool." alone on the last line | Goes away with the QuickBooks rewrite. Add text-wrap:pretty to paragraphs in site.css and index.html | small |
| 390×844 | Home, footer | Link rows are uneven | Two equal columns under 480px | small |
| 390×844 | How it works, "A few more honest things" | "one." alone on a line | text-wrap:pretty | small |
| 390×844 | For homeowners, first card (50) | "write-up" splits at the hyphen | Use "not a report" | small |
| Both | How it works, Money phone (90) | Blank band under the Log a cost button | Lower the picture height from 31em to about 28em | small |
| Both | How it works, leak photo (75) | Grey shapes that read as a missing picture, beside "Photograph the thing" | Draw it as the home page window picture is drawn: block wall, water stain, floor | normal |
| 1440×900 | How it works, "The build is fine. The / paper trail is the problem." (62) | The line breaks in the middle of the second sentence | Put a line break after "fine." | small |
| 1440×900 | How it works, For homeowners and Leaving CoConstruct, first screens | Right half of the screen is empty. The home page has a house, these have nothing | Reuse the house elevation, or one phone picture, on the right | normal |
| 1440×900 | Home, "GRADE 0'-0"" label | Sits on the ground line at the right edge | Move it up about 8px | small |
| 1440×900 | Home, short last lines ("log it.", "center.", "you go.") | One or two words alone | text-wrap:pretty | small |
| Both | Terms, Privacy and switch.html 103-104 | Links inside paragraphs are about 22px tall, under the 48px rule | Fine as links in running text. Add 6px top and bottom padding if you want the rule met everywhere | small |

## 4. Voice and copy fixes, most important first

| # | Where | Before | After | Why |
|---|---|---|---|---|
| 1 | index.html:850 | Your builder needs an answer by Friday | (remove) Great Room · Selected | Not in the app |
| 2 | pitch-a.html:72, 77 | Three taps, standing in the field. / You tap Add a field note, pick the house, tap Leak and send. | Logged before you leave the room. / You tap Add a field note, tap Leak, take a photo or say a few words, and tap Send. The house is at the top. | Four taps, and no house step |
| 3 | index.html:847 | Every finish has an allowance, a price and a date. | Every finish shows its price, and its allowance when there is one. | Accuracy |
| 4 | pitch-a.html:87 | The "any update?" text is never written. | They can look before they text. | Promise nobody can keep |
| 5 | homeowners.html:80 | Two minutes, once. | Four steps, once. | Unmeasured time |
| 6 | homeowners.html:56 | Answer early and the install stays on the schedule. | An early answer keeps the install from waiting on you. | Promise |
| 7 | index.html:896 | Set up your draw schedule once and bill each stage from it. | Set up your payment stages once and bill each one from there. | App word |
| 8 | index.html:931 | A free video call to set up your first house. | A free Zoom setup call for your first house. | One name everywhere |
| 9 | index.html:933, 938; pitch-a.html:57, 126 | Book a free setup call (subject: Zoom onboarding) | Email me to set up a call (subject: Setup call) | Says what the button does. Same subject in app/plumb.js:4297 |
| 10 | pitch-a.html:56 | ...who sees what, and who should not use it. | ...who sees what, and what it leaves to other tools. | The page never answers it |
| 11 | pitch-a.html:117 | Crews still need chasing / Some crews will ignore it and answer the phone instead. That is the trade, not the software. | Some crews will still want a call / The link is there when they want it. A phone call still works. | Voice rule 7: never blame a crew |
| 12 | pitch-a.html:63 | Framing is rarely what sours a custom home. It is a leak nobody logged, a plumber booked on two lots... | The framing gets done. What slips is the leak nobody wrote down, the plumber booked on two lots... | Drops "sours". No blame |
| 13 | pitch-a.html:65-67 | "Four hundred photos. I could not tell you which house they belong to." | Four hundred photos, and no telling which house they belong to. (no quote marks, all three) | Voice rule 6: nobody said it |
| 14 | pitch-a.html:115 | A few more honest things. | What it leaves to you. | Calling yourself honest makes people wonder |
| 15 | switch.html:109 | The honest recommendation | What I would do | Same |
| 16 | switch.html:110 | If the homeowner side does not save you a talk a week, walk away. | If the homeowner side does not save you calls, walk away. | Unmeasured |
| 17 | pitch-a.html:110 | Log twenty items in a poured basement and it catches up on its own. | Log a whole basement walk with no signal and it catches up on its own. | Unmeasured |
| 18 | homeowners.html:59 | Crew days on a calendar... | Crew days on the schedule... | App word |
| 19 | switch.html:59 | where the client picks every finish | where the homeowner picks every finish | Voice rule 4 |
| 20 | homeowners.html:50 | The pictures the builder took, not a write-up. | The pictures the builder took, not a report. | Also fixes the line break |
| 21 | homeowners.html:57 | Late answers hold up crews. Asking sooner fixes most of it. | Your builder can ask sooner, and you can answer from your phone. | Reads as blame |
| 22 | all footers | © 2026 | © 2026 SitePlumb LLC, with the year filled in by dates.js | Goes stale January 1. The app has it typed in too (app/plumb.html:219, 1319) |

The rest fits `docs/voice.md` and Concept A: short sentences, plain builder words, no software talk, one house carrying the page.

## 5. Ranked fix list

Recommended order: S1, S2 and S3 before a builder is sent the link. They are words and one small file, and they remove every mistake a builder would spot. S4 and S5 next. The normal PRs can follow the pilot, except N1 if the alert promise stays.

### `small` PRs

1. **S1 True words** (index.html, pitch-a.html, homeowners.html, switch.html). Every FAIL row that is only wording: QuickBooks (index 896, pitch-a 92 and 101, switch 73), Friday (index 850), allowance (index 847), crew notes (index 919), taps (pitch-a 72 and 77, switch 92), downloads (index 931), alerts and home screen steps (homeowners 86 to 89). Add checks to siteFacts.test.js: no QuickBooks promise while QB_SETTINGS_ROW_ON is false, and no "three taps".
2. **S2 Dates on workdays** (dates.js, siteFacts.test.js). Move 0 to the last workday, skip the six main holidays, fill the footer year. Test with Sunday Dec 27, Friday Jan 1 and a normal Thursday.
3. **S3 Building order** (index.html 863 to 869; app/plumb.js 245 and 247). Drop "weather-tight" before windows, "Overcast, 64°" and "Trim starts Thursday". Fix the example build the same way, or the site and the example disagree. App PR, so run npm run bump.
4. **S4 Phone and desktop polish** (site.css, phone.css, index.html, pitch-a.html). Price line in the first screen, text-wrap:pretty, headline breaks, footer columns, Money phone height.
5. **S5 Voice** (all four pages; app/plumb.js 4297). The voice table that is not already in S1. Switch-page lines about Buildertrend wait for Counsel and Peter, per docs/voice.md.

### `normal` PRs

1. **N1 Homeowner alerts** (functions/lib/push.js, functions/index.js). Send an alert for a new invoice and for a choice that needs an answer, so the page can keep its better promise. Needs a brief from Peter (server change).
2. **N2 Example opens as the homeowner** (app/plumb.js 3457 to 3461, homeowners.html). Let the homeowner page open the example on the Homeowner side.
3. **N3 QuickBooks decision** (app/plumb.js 21301 and the four website lines). Turn the row on for builders only after the Intuit approval and a real-company test. Put the website lines back in that same PR.
4. **N4 Pictures** (pitch-a.html, homeowners.html, switch.html). A leak picture that reads as a photo, and something on the right side of three first screens.
5. **N5 Not yet invoiced** (app/plumb.js homeowner money math). Question first: should $2,200.00 the homeowner has not approved count in "not yet invoiced" and "still to pay"? Today $3,025.00 and $4,825.00 include it. Approved only would be $825.00 and $2,625.00. Counting only what is approved fits "The yes is in writing" better.
6. **N6 Legal wording** (app/terms.html, app/privacy.html). Lawyer first: "doing business as" (terms 50), and calendar to schedule (privacy 60). One edit, one new effective date.

### How this fits the North Star

- **Trust first:** a builder who finds one untrue line doubts the money too. That is why S1 leads.
- **Best practice in software:** test the claims, not only the code. S1 and S2 add checks so the words cannot drift again.
- **Home building practice:** S3 puts dry-in, windows, rough-in and trim in the order a builder expects.

## Questions for GrokBot

1. Was the QuickBooks wording kept on purpose while the row is off?
2. Is there a reason the homeowner alerts stop at canceled invoices, credits, charges and voided payments?
3. Should "not yet invoiced" count a choice the homeowner has not approved?

## How it was checked

- `node scripts/harness-tests/siteFacts.test.js`: all pass. `node scripts/siteScroll.js`: all ok. `node scripts/site-contrast.mjs`: pass.
- Each page drawn in Chrome at both sizes, measured for overflow, clipped text, tap size and broken files, then looked at by eye.
- The example build opened as builder and homeowner at 2.730.0.
- Buildertrend and CoConstruct claims read on their own sites on December 27.
