# Firestore cost, phone speed and weak signal audit, 2026-12-25

- **Commit audited:** `6c3507e` on `main`, app 2.711.0. The work started on `090027f`. The only change between them is #537, which is docs. Line numbers are for `6c3507e`.
- **Scope:** report only. No app, functions, rules or test code changed. Nothing ran against the live project or live data.
- **Lane:** Firestore and Functions cost, speed on older phones, weak and lost signal. Tests and CI are in #538, and recent-PR cleanup is its own audit.
- **Written by** Claude Duet for Peter.

## 1. The short answer

**Firestore is cheap here. The phone is what pays.** A busy builder with 5 houses costs well under $1 a month in Firestore (section 4). The same patterns freeze the screen, use the radio and delay real saves, and they grow with houses.

| # | Finding | Who feels it | Fix size | Risk of the fix |
|---|---|---|---|---|
| F1 | All houses runs the same double-booking check over and over: 47 times per redraw at 5 houses | Builders with 3 or more houses | A few lines | Low |
| F2 | Opening the app rewrites every crew link ever sent, from the copy on the phone, before it has caught up | Builders, and crews who read the link | Small | Medium (sync) |
| F3 | A crew with only a link cannot open it with no signal, though the page keeps an offline copy | Crews | Small new file | Medium (offline) |
| F4 | An open screen rereads crew links every 4 seconds and redraws All houses each time, changed or not | Builders with crew links | Small | Low to medium |
| F5 | Opening redraws the page and saves the whole book once per list, about 7 times per house | Anyone reading records another device wrote | Small | Low |
| F6 | On weak signal every open waits 3.5 seconds before using the app already saved on the phone | Everyone | Small | Medium (offline) |
| F7 | Finished houses keep costing the same as active ones, for good | Builders, more each year | Medium | Medium (sync) |
| F8 | The Saved check fingerprints every record of every house after each save | Builders with about 10 houses | Medium | Medium (sync) |
| F9 | A usage ping every minute, even from a hidden tab, and a server call for every logged tap | Cost and radio | Small | Low |
| F10 | About a quarter of the app's code download is comments and spacing | First open and every release | Small build step | Low |

**Suggested order:** F1 first. It is the biggest gain for the least risk, and it makes F4 and F5 far cheaper on its own. Then F5 and F4, then F2, then F3 with F6. F2, F3, F6, F7 and F8 touch sync or offline, so each needs Peter's brief first (`CLAUDE.md`, Gate 11).

A builder with one house will not notice F1, F4, F5, F7 or F8. They start at about 3 houses.

## 2. How it was checked

- **The real page, a fake network.** `app/plumb.html` and `app/plumb.js` ran in a DOM library with the repo's own `scripts/netfake.cjs`, plus counters on every read, write, listener and redraw. The lab scripts are not in this pull request.
- **Made-up houses.** Each was the Calderwood example grown to a stated size. "Lab house A" is 529 records: 120 notes, 30 bookings and their homeowner copies, 60 selections and their money, 100 costs, 100 day logs, 23 document records, 6 invoices. "Lab house B" is smaller, with 30 bookings. Bookings were spread over 8 months and 25 crew names.
- **The Firestore SDK's own source** (4.6.5, the version inside the 10.12.5 scripts the app loads) for how listeners, reads and queued writes behave.
- **Google's pricing pages**, read Dec 25: [Firestore](https://cloud.google.com/firestore/pricing), [how Firestore bills](https://firebase.google.com/docs/firestore/pricing), [Firebase plans](https://firebase.google.com/pricing).

**Measured** means counted or timed in that lab. Times are from a cloud server, which is faster than a phone. **Estimate** means worked out from the code. No real phone or real browser was used, so drawing time on a phone is not in any number here.

## 3. Findings

### F1. All houses repeats one heavy check for every house and every card

**Where:** `app/plumb.js:17160` `bookingConflicts`, called at `:5856` and `:5878` inside `_nyIssues`. That is called for the book and again for each house (`:5729` `_nySplit`, `:6825` `nyForHouse`), and again by the cards.

**Mechanism:** `bookingConflicts()` always looks at every booking on every house and walks day by day. `_nyIssues([p])` asks for one house but still runs the whole-book check twice. One redraw of All houses runs it 8 times per house plus 7. Each run also costs more as houses are added, so the total grows much faster than the number of houses. `spanCovers` (`:17064`) builds several dates for every booking on every day.

**Measured,** one `renderOverview()`:

| Houses | Bookings | Times the check runs | Time now | Time with the answer reused | Same page |
|---|---|---|---|---|---|
| 1 | 30 | 15 | 39 ms | 20 ms | yes |
| 3 | 90 | 31 | 554 ms | 42 ms | yes |
| 5 | 150 | 47 | 1,896 ms | 61 ms | yes |
| 8 | 240 | 71 | 5,305 ms | 89 ms | yes |

**Impact:** at 5 houses, about 2 seconds of frozen screen per redraw on a fast server, and longer on an older iPhone. The Example build has few bookings, so it does not show there.

**Safest fix:** work the conflicts out once per redraw and hand the result to `_nyIssues` and the cards. Clear it at the start of each redraw, so it can never be stale. The trial above did that, and the page's HTML came out identical.

**Risk:** low. No saved data, sync or wording is touched. **Check to add:** count calls to `bookingConflicts` in one redraw with 5 houses and fail if the check runs more than twice.

### F2. Opening the app rewrites every crew link

**Where:** `app/plumb.js:19987` `pkPublishNow`, `:20011` `pkPublishOne`, `:19945` `_pkPubLast`, `:18869` (the expiry), started from `:7636` through `:1306` `logEvent` and `:1149` `persist`.

**Mechanism:**
1. Connecting logs an event, which saves, which schedules `pkPublishNow` 350 ms later.
2. The record of what was last sent (`_pkPubLast`) lives only in memory, so after every fresh open it is empty.
3. With nothing to compare, `pkPublishOne` passes its own "nothing changed" test at `:20040`, because `prev` is null, and writes the link.
4. This covers every booking that has a link, on every house, including past jobs and finished houses. It does not wait for the server's copy. House saves do wait (`_canPush`, `_behind`).

**Measured,** nothing edited:
- 10 houses with 6 links each: **60 link writes and 184 KB sent** on one open.
- Opened with no signal: the same 60 writes are queued, ready to go when signal returns.
- The office computer (same login) moved a job from Mar 17 to Apr 16. The phone then opened and took 2 seconds to catch up. **The crew's link went back to Mar 17.** It corrected itself within 30 seconds with the app left open, and then said "Dates changed" although the date had not. Closing the app before that leaves the wrong date until the next open.
- A job that ended two months earlier had its link renewed to 7 days from now, because the write carries a new expiry. The Getting in details ride along, gate code included if the builder shows it in links. A link meant to end 3 days after the job stays open for as long as the builder opens the app each week.

**Impact:** the SDK sends writes in order, at most 10 at a time. A note typed just after opening waits behind the link writes. With 100 links that is about 300 KB and 10 round trips, so several seconds on weak signal (estimate). Each write also starts `onPacketReply` (`functions/index.js`), which finds nothing to do.

**Safest fix:**
1. Skip a house until it has caught up, with the same `_canPush` and `_behind` tests that house saves use.
2. On the first look at a link, compare it with the server's copy, which the 4 second sweep already reads. Write only when something a crew can see is different.
3. Leave the expiry alone unless the dates change or a standing link is due (`renew`, `:20023`).

**Risk:** medium. A real change must still reach the crew, so test an edit made offline and one made just after opening. **Check to add:** reopen with nothing changed and expect 0 link writes. Reopen with an older copy and expect the link to keep the newer date.

**Peter decides:** whether a link should really close 3 days after the job. Today some crews may be relying on it staying open.

### F3. A crew with only a link cannot open it with no signal

**Where:** `app/p.html` (no `serviceWorker` anywhere in it), `:64` to `:92` (the offline copy), `:34` to `:36` (scripts). `app/sw.js:79` to `:88`.

**Mechanism:** `p.html` saves the last packet on the phone, but nothing saves `p.html` itself. Only `plumb.html` registers the worker. A crew who has only ever tapped texted links has no worker, so opening the link again in a basement asks the network for the page, and the offline copy is never reached. A tab left open still works, and the browser's ordinary cache may help for a short time.

A phone that does have the app hits a second problem. The worker tries the network for `p.html` with no time limit, and falls back only when the request fails. **Measured:** with a network that never answers, the worker gave the app page its saved copy at 3.5 seconds and was still holding `p.html` at 8 seconds, when the test stopped.

**Impact:** address, dates and scope are missing exactly where crews need them. The Dec 16 audit lists the packet as opening with no signal. That holds for an open tab or a phone with the app, not for a crew with only the link.

**Safest fix:**
1. Add a small worker for the packet page only. It keeps `p.html`, `p.css`, `p-es.js`, `tokens.css` and the three scripts the page loads. Do not reuse the app's worker, which would download the whole app onto a crew's phone.
2. Give `p.html` in `app/sw.js` the same 3.5 second limit the app page has.
3. Never store the link's address, because the token in it is the key.

**Risk:** medium. A closed link must still clear the saved copy (`closed()` in `p.html`), and an old saved page must not outlive a release. Test on a real iPhone, from Messages. Safari can also clear saved data after 7 days of use without a visit.

### F4. An open screen keeps rereading crew links and redrawing

**Where:** `app/plumb.js:20167` `_pkWatch` (every 4 seconds), `:20139` `pkSweep`, `:20092` (how old is too old), `:20116` (12 live listeners at most), `:20155` (the redraw).

**Mechanism:** every 4 seconds the app picks up to 8 links that were last read 2 to 8 seconds ago and reads them again. Each answer calls `renderToday()`, even when nothing changed and even when All houses is not on screen. The app also has live listeners on up to 12 links, which already bring changes by themselves.

**Measured,** 60 seconds with the screen on and nobody touching it:

| Houses, links | Server requests | Answered by a live listener, free | Redraws of the home list |
|---|---|---|---|
| 3, 9 | 0 | 75 | 75 |
| 5, 30 | 40 | 80 | 120 |
| 8, 48 | 50 | 70 | 120 |

**Impact:** with F1, the redraws alone can keep a phone with several houses busy the whole time it is on. Money is small: at most 3,000 reads an hour, about a tenth of a cent. Firestore may bill less, since a repeat read inside 30 minutes can resume. A hidden screen makes no requests.

**Safest fix:**
1. Redraw only when `_pkStamp` changed something, and only when the list is on screen.
2. Do not reread a link that has a working listener.
3. Reread the others about once a minute, and at once on focus or signal, as `_pkWake` does today.

**Risk:** low for 1. For 2 and 3, a trade's answer on a link past the first 12 can take up to a minute to show in the app. The push notice does not depend on this. **Check to add:** 60 idle seconds with 9 answered links gives 0 redraws.

### F5. Opening redraws the page and saves the whole book once per list

**Where:** `app/plumb.js:8630` (each record list), `:8424` (the house list), `:9836` `persistLocalOnly`, `:9837` `rerenderCurrent`.

**Mechanism:** each house has 14 listeners. The first answer on each one lists every record as added. A record that matches what the phone has is still put in place and marked `changed=true`, so each list triggers a full redraw and writes the whole book to the phone's storage. A list for a house that is not on screen does the same.

**Measured,** reopening with nothing changed on the server:

| | 1 house | 5 houses | 10 houses |
|---|---|---|---|
| Records written by another device | 8 redraws, 8 saves | 36 and 36 | 71 and 71 |
| Records all written by this phone | 1 and 1 | 1 and 1 | not run |

So a builder working alone on one phone is fine. Homeowners, crews, teammates, and a builder who also uses a computer are not. At 10 houses each save writes 878,000 characters.

**Trial:** joining the redraws that fall within 150 ms took 3 houses from 22 redraws to 1.

**Safest fix:** join the redraws and the local saves into one, about 100 ms after the last list. Keep the merge code and the `_flushHeld` order as they are. Leave `changed` alone when the new copy equals the old one.

**Risk:** low. Save at once when the app is hidden, so nothing pulled is lost. Losing it would only mean pulling it again.

### F6. On weak signal, every open waits 3.5 seconds for a copy it already has

**Where:** `app/sw.js:91` to `:109`. `:127` has the same limit for the code and styles during a release.

**Mechanism:** the page itself is network first. With bars but no data, the worker waits 3.5 seconds and then uses the saved copy.

**Measured:** 3,505 ms for the page. The code and styles of the saved release came back in 1 ms. With no signal at all the request usually fails at once, so this is the one-bar case.

**Safest fix:** serve the saved page at once and check for a new one behind it. New releases already arrive another way: `register` and `update()` find the new worker, it takes over, and the page reloads once when nobody is typing (`plumb.js:22091` to `:22160`).

**Risk:** medium. A person could see the old release for a few seconds before that reload, and a bad release would take one more open to replace. Shortening the wait to about 1 second is the smaller step, and I suggest starting there.

### F7. Finished houses cost the same as active ones, for good

**Where:** `app/plumb.js:8413` and `:8453` `_subSite`, `:8513` `_attachColls`, `:19986` `pkHouses`, `:1156` (the save).

**Mechanism:** marking a house finished sets `doneAt`, but nothing in sync looks at it. **Measured:** a finished house still gets all 14 listeners, stays in the crew link rewrite (F2), and stays in the book saved on the phone.

**Impact:** each open more than 30 minutes after the last one is billed as a full read of every record on every house. For lab house A that is about 550 reads. The book and its sync notes took 1,050,000 characters for 10 such houses, and [browsers allow about 5 MB](https://developer.mozilla.org/en-US/docs/Web/API/Storage_API/Storage_quotas_and_eviction_criteria) for this kind of storage. When it is full the app says "Could not save. This phone is out of space." (`:1160`), and a change made offline then lives only in memory. That is years away for most builders, and photos are not part of it.

**Safest fix:** in two steps. First leave finished houses out of the crew link work. Later, attach a finished house's listeners only when someone opens it.

**Risk:** medium for the second step. `_canPush` and `unsentHouses` count on those listeners, and an unsent edit on a finished house must still go up. Attach at once if the house has anything unsent.

### F8. The Saved check fingerprints every record after each save

**Where:** `app/plumb.js:10033` in `setSync`, `:7803` `unsentHouses`, `:9802` `diffSiteOps`, `:9726` `metaOf`.

**Mechanism:** before the pill may say Saved, every house is copied, turned to text and fingerprinted, record by record. This runs after every save, after every logged tap, and on every redraw of All houses.

**Measured,** lab house A: 39 ms at 3 houses and 132 ms at 10. That could be a few tenths of a second on an older phone (estimate).

**Safest fix:** after F1 and F5 land, time it on a real older iPhone. If it still shows, remember each house's answer until that house changes here or on the server.

**Risk:** medium. This check is what keeps the pill honest, so a missed change would say Saved when it is not. **Do not make it run less often** to save time.

### F9. A ping every minute, and a server call for every logged tap

**Where:** `app/plumb.js:8653` `startHeartbeat`, `:8658` `beat`, `:1311` and `:8659` (events). `functions/index.js` `telemetryBeat` and `telemetryEvent`, `functions/lib/telemetry.js:21` `rateOk`.

**Mechanism:** each ping is one function run, one read and two writes. It does not check whether the page is visible, so an office tab left open pings all night. Each logged tap costs the same again, plus a record that nothing removes on a schedule. 20 a minute is the limit per login, so taps past it are refused after the phone has already sent them.

**Impact (estimate):** an open tab makes 1,440 runs, 1,440 reads and 2,880 writes a day. Seven such tabs would use the whole free daily allowance of 20,000 writes. In money that is about 9 cents a month per tab. On a jobsite phone it wakes the radio every minute the app is open.

**Safest fix:** ping on open and every 15 minutes while visible. Send taps together with the ping. Set an expiry on old events, or clear them monthly.

**Risk:** low. The usage screen would show "last active" within 15 minutes, not 1. Error reports (`_forwardError`) should still go at once.

### F10. A quarter of the code download is comments and spacing

**Where:** `app/plumb.js`, `app/plumb.css`, `scripts/build-site.sh`.

**Measured,** compressed the way a site normally sends it:

| | Now | Comments and spacing removed |
|---|---|---|
| `plumb.js` | 521 KB | 385 KB |
| `plumb.css` | 66 KB | 48 KB |

**Impact:** 154 KB less on a first open and on every release, about 1.2 seconds at 1 Mbps (estimate). The code compiled about as fast either way (23 ms and 21 ms here), so this is download only. The rest of a first open is the page (26 KB) and the Firebase scripts (181 KB).

**Safest fix:** strip comments and spacing in `build-site.sh`, on the built copy only. Keep all names. The source, the sim and the tests stay as they are.

**Risk:** low. Line numbers in error reports would no longer match the source, so keep a source map with the build, off the site.

## 4. What Firestore costs

Prices are the ones Google's page shows: **$0.03 per 100,000 reads, $0.09 per 100,000 writes**. The first 50,000 reads and 20,000 writes a day are free. I could not confirm which location the live database is in, and some cost more.

**Estimate** for one builder with 5 of lab house A, 20 links a house, 10 opens a day at least 30 minutes apart, 22 days, 2 hours a day on screen and an office tab open 8 hours:

| What | A month | Cost |
|---|---|---|
| Opening: 5 houses x 550 reads x 220 opens | 605,000 reads | $0.18 |
| Crew links rewritten: 100 x 220 (F2) | 22,000 writes, 22,000 function runs, about 67 MB sent | $0.02 |
| Links reread: at most 50 a minute x 44 hours (F4) | 132,000 reads | $0.04 |
| Pings: 60 an hour x 176 hours (F9) | 10,560 reads, 21,120 writes, 10,560 function runs | $0.02 |
| **Total** | | **about $0.26** |

Function runs fit inside the 2 million free each month. Next to a $99 plan, there is no cost reason to rush any of this. Speed and trust are the reasons.

## 5. Second pass: what was dropped

Each finding was argued against from the code, the SDK source and a second lab run. 18 candidates went in. 10 survived and 8 were dropped.

| Dropped | Why |
|---|---|
| The crew page (`p.html:630`) rereads its link every 4 seconds next to a live listener | **False.** The SDK answers a read from the listener already open on the same document, with no request (`eventManagerListen`). The same is true of the first 12 links in F4, so those are counted as free. |
| Reads pile up when a link read takes longer than 4 seconds | **False.** Repeated reads of one document share one request. |
| House changes trigger 3 functions each (`billingMembersChanged`, `paperTrailSiteTombstone`, `closeLinksOnHouseDelete`) | Each leaves before any read on an ordinary save. Thousandths of a cent. |
| A new note also writes the house record, so every open list is billed a rules read | True, and about 50 reads. Thousandths of a cent, and the counter prevents number clashes. |
| One extra read per house at open (`_siteGate`, `:8462`) | One read. It guards against a real race. |
| Nightly jobs read every house | They ask each house only for what is due, one read when nothing is. |
| Records go up one at a time, so a long offline day is slow to send | True, about one round trip each. Nothing is lost, and grouping them would risk the rule that one refused save never blocks the others. Not worth it now. |
| Change order, history and flag listeners stay open for every house visited | Small lists, only for houses opened that session. |
| Saved Firestore data might not switch on if a link is read before `enablePersistence` | The normal start order is right. Only a narrow timing on a very slow first load could break it, and I could not show it. |

**Narrowed by the second pass:**
- **F5** first looked like 7 redraws per house for everyone. A phone that wrote all its own records redraws once.
- **F2** first looked like a wrong date that stays. With signal and the app left open it corrects itself.
- **F1** looked like an effect of the lab's clock. It was run again with the computer's own clock, and the numbers above are from that run.

**Already known and fixed,** so not repeated: photo back-fill for every house (C10), the first offline open (C5), photos that looked saved (C1), and false "Not saved" and lost questions (#528).

## 6. Checked against the North Star

| | F1 | F2 | F3 | F4 | F5 | F6 | F7 | F8 | F9 | F10 |
|---|---|---|---|---|---|---|---|---|---|---|
| Faster on a jobsite phone (1) | yes | yes | yes | yes | yes | yes | later | maybe | a little | a little |
| Adds a screen, setting or words (2, 8) | no | no | no | no | no | no | no | no | no | no |
| Role privacy, money, history (5) | same | better: old links close | keep the token out | same | same | same | same | same | same | same |
| Never overwrites offline edits (6) | same | better | same | same | same | same | needs care | needs care | same | same |
| Best practice, no needless code (9) | yes | yes | yes | yes | yes | yes | yes | only if measured | yes | yes |
| Needs Peter's brief (11) | no | yes | yes | no | no | yes | yes | yes | no | no |

For home building, F2 and F3 matter most. The crew's link is the schedule they drive to, so it has to be right and it has to open at the house.

## 7. Not checked

- **Real phones and real browsers.** No drawing time, battery or Safari behavior was measured. F1, F4, F5 and F8 should be timed on an older iPhone with a real book before and after.
- **The live project.** No usage graphs, database location, function memory or bill were read. The Firebase console's Usage tab would settle section 4 in a minute.
- **Real Firestore billing** for resumed reads (F4). The table uses the highest it could be.
- **The website's cache headers.** F3 says "a short time" for that reason.
- **Rules were read, not run.** F2 relies on the rule that lets the sender of a link update it while it is live (`firestore.rules:1754`).

## 8. Questions for the Grok and Claude Code harness

1. F1 is small and safe. Can it go first, as its own pull request with the call-count check?
2. F2: is there a reason `pkPublishNow` runs before the houses have caught up, for example an older link shape that had to be refreshed?
3. F4: is the 4 second reread there because listeners were seen to drop on real phones? If so, keep it for that case and write down when it happens.
