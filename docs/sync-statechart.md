# Offline sync, drawn as states

This shows what a phone and a house go through when the signal comes and goes. It matches the app's sync code (`Sync` in `app/plumb.js`) and the fake server the tests use (`scripts/netfake.cjs`). The property tests in `scripts/sync-props.test.js` play random paths through these states and check the four promises at the end of each path. Run them with `npm run props`. They are not in CI yet.

## A phone

```mermaid
stateDiagram-v2
    [*] --> Online
    Online --> Queued: signal lost (Saved offline)
    Online --> Pushing: a save, 650 ms later (queueSync)
    Pushing --> Acked: the server answers
    Pushing --> Queued: no answer (unavailable, lost ack)
    Acked --> Online: sync base updated (the shadow)
    Queued --> Queued: more saves (each house is marked unsent)
    Queued --> Pulling: signal back (online event)
    Pulling --> Pushing: the server's copy is read first, then every house with unsent work goes up
    note right of Pulling
      Pull before push: while the house list is
      only from the phone's cache (Sync._behind),
      no house is written. A slow tower must not
      let an old copy overwrite a newer one.
    end note
```

## A house on one phone

```mermaid
stateDiagram-v2
    [*] --> Clean
    Clean --> Dirty: edited on this phone (differs from the sync base)
    Dirty --> Clean: pushed and acked
    Dirty --> Conflicted: the pull brings a different server copy of a record this phone changed
    Conflicted --> Dirty: keep-both, the server's copy stays and this phone's is kept (a "Your version" note, an amount in Money, or both day-log texts with the writer's name)
    Dirty --> Clean: deleted on this phone, and the server's copy is what this phone last saw
    Dirty --> Conflicted: deleted on this phone, and another phone changed it since (the record comes back, with a note)
    Clean --> Clean: the pull brings another phone's change
```

### What each list does when two phones change the same record

The server's copy always stays. Each list in `SYNC_COLLS` says in `two` what happens to this phone's version, and `scripts/harness-tests/twoDeviceRule.test.js` fails for a list that does not say.

| `two` | This phone's version | Lists |
|---|---|---|
| `notes` | Kept as a "Your version" note, or in the day's log | Notes, day logs, selections, bookings (only when two people both moved them) |
| `money` | Kept once in Money, Kept versions, in the words of `KEEP_CAP` (`_keepSel` for a selection) | Budget lines, logged costs, contracts, payment stages, draft invoices, a selection's price and cost |
| `server` | Not kept, and `why` gives the reason | Payments, documents, invite codes, crew time off, forwarded mail, the homeowner's copy of a booking |

A new selection takes its number from the clock (`nextSelId`), not from the highest one the phone holds, so two phones never give two selections one number. A change to one half of a selection is not news about its money: a price typed here and not sent yet stays when the homeowner takes an OK back or a teammate changes the note. If the homeowner approved the saved price meanwhile, that price stands and the new one is kept in Money (`_okdOld`). A selection deleted on another phone leaves this phone's unsent words in Field Notes. A crew's finish on an item the builder closed first goes up as the crew's own note, and a builder phone copies it into the item's history (`punchLateNote`, `punchLateSweep`). The selection form and the install spec save only what this person changed since they opened (`selFormMerge`, `specRowsNow`).

A budget line, a logged cost and a contract share one list (`costs`). The server can change the form of these records without changing what they say: it adds the amounts in cents, and QuickBooks adds its mark. So the phone also remembers what the record said (`costSays`). A change of form alone is not a conflict: the edit goes up in the server's form (`costFormOf`) and no copy is kept. A save the phone never heard back about is not a conflict either: the server's confirmed copy becomes the base (`_ackEcho`).

A booking is merged by parts (`Sync._bkMerge`): its days, its status, its note, its link, everything else. The phone remembers what the booking said when it last saw the server's copy (`Sync._bkBase`), so it can tell a change made here from a change made there, and each part keeps the newer of the two. Days two people both changed are a real conflict: the server's stay and this phone's go to Field Notes.

What a crew answers on its link is never anybody's change. Every builder's phone copies it onto the booking, so a phone with nothing else to send writes the answer alone, in one transaction that reads the link and the booking together (`Sync._bkAnswerPush`). An answer counts only for the days it was given for (`pkYes`): new days take the old answer off the booking and off the link (`bkNewDays`, `pkRespMoved`), and the booking waits for a new one. Once the link is off or has ended, the booking keeps what the crew had said for its days, no question is open, and nothing waits for a reply (`pkAnswerHeard`). `status` on the booking is the one place that says Confirmed.

### How two money saves that meet end

The server checks a save against the newest copy it holds. When another phone's save lands between this phone's read and its write, the answer is a refusal, the same one a person with no access gets. So a refusal after a read is never the last word: `Sync._txRun` reads the record again, and when the server's copy has changed it builds the save again on top of it, at most `TX_LOOKS` times. A refusal of the same copy is a real one, and only then does the app say "Not saved".

| Two saves | How they end |
|---|---|
| Two payments on one invoice | Both are on the invoice. Paid over the total, the rest shows as the homeowner's credit |
| Two credits or charges on one sent invoice | Both are on it, the server's first. Each save carries one (the rules take one at a time), so a phone with several sends them one after another. A credit that would now take off more than is due is not added: it is kept in Money and the person is told |
| Two invoices sent | Each gets its own number. `InvNo.send` reads the number and the invoice, and writes both in one save, so an invoice is sent with its number or still a draft |
| A void and an OK | The void stays, and the homeowner is told the invoice was voided |
| A price or a total changed while the homeowner taps Approve | Nothing is approved. The new amount is shown and the homeowner is asked again |
| A sent invoice and this phone's draft of it | The sent invoice replaces the draft. Words changed on the draft since are kept in Money |

## The four promises the tests check

| Promise | What it means for a builder |
|---|---|
| (a) No edit is lost | Two phones change the same note or day log with no signal: both changes stay. The server's comes first, and the other is kept with the writer's name. The same goes for an amount: a draft invoice, a selection's price, a payment stage, a budget line, a logged cost, a contract or the contract total. An amount is kept under Money (Kept versions), never in Field Notes, because every builder on the house reads the notes and not every builder has Money: `keepNote` picks the place from the kind of record. A delete goes only if nobody changed the record since. |
| (b) A replayed save gives the same result | A save the server got twice, or got without the phone hearing back, ends the same as a save that went through once. |
| (c) Every house with unsent work goes up on reconnect | When the signal returns, the server ends up holding what the phone holds, for every house. |
| (d) A cleared field clears on every phone | A stage window that was cleared is gone from the server and from every phone, and no phone brings it back. |

## Known failures (found by these tests on main, all fixed now)

These were listed in `KNOWN` in `scripts/sync-props.test.js`; `KNOWN` is empty now and each check is back in the main property. A new one goes in `KNOWN`, and each run prints it. When one is fixed, the test fails on purpose until its entry is removed.

- **K1** (Dirty, then Clean with nothing sent): a house field set for the first time with no signal, on a house whose server record does not have that field yet, is marked as sent after the app is closed and opened again before the signal returns. It never reaches the server. Fixed in 2.591.0.
- **K2** (Conflicted, then Dirty): a note's "Your version" copy is signed by the note's original author, not by the person who made the edit. Fixed in 2.593.0.
- **K3** (Pushing, then Queued after a lost ack): if a teammate changes the same note before this phone sends again, this phone makes a "Your version" copy of an edit the server already had. Fixed in 2.592.0.
- **K4** (Pushing, then Queued, with signal): one save that fails without being refused during a reconnect stops the push for every house after it. The phone says Saved offline although it has signal, and nothing tries again until the next save or the next time the signal returns. Fixed in 2.591.0.
