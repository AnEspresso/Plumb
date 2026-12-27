# Offline sync, drawn as states

This shows what a phone and a house go through when the signal comes and goes. It matches the app's sync code (`Sync` in `app/plumb.js`) and the fake server the tests use (`scripts/netfake.cjs`). The property tests in `scripts/sync-props.test.js` play random paths through these states and check the four promises at the end of each path. Run them with `npm run props`. They are not in CI yet.

## A phone

```mermaid
stateDiagram-v2
    [*] --> Online
    Online --> Queued: signal lost (Offline · saved here)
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

## The four promises the tests check

| Promise | What it means for a builder |
|---|---|
| (a) No edit is lost | Two phones change the same note or day log with no signal: both changes stay. The server's comes first, and the other is kept with the writer's name. The same goes for an amount: a draft invoice, a selection's price, a payment stage or the contract total. An amount is kept under Money (Kept versions), never in Field Notes, because every builder on the house reads the notes and not every builder has Money: `keepNote` picks the place from the kind of record. A delete goes only if nobody changed the record since. |
| (b) A replayed save gives the same result | A save the server got twice, or got without the phone hearing back, ends the same as a save that went through once. |
| (c) Every house with unsent work goes up on reconnect | When the signal returns, the server ends up holding what the phone holds, for every house. |
| (d) A cleared field clears on every phone | A stage window that was cleared is gone from the server and from every phone, and no phone brings it back. |

## Known failures (found by these tests on main, all fixed now)

These were listed in `KNOWN` in `scripts/sync-props.test.js`; `KNOWN` is empty now and each check is back in the main property. A new one goes in `KNOWN`, and each run prints it. When one is fixed, the test fails on purpose until its entry is removed.

- **K1** (Dirty, then Clean with nothing sent): a house field set for the first time with no signal, on a house whose server record does not have that field yet, is marked as sent after the app is closed and opened again before the signal returns. It never reaches the server. Fixed in 2.591.0.
- **K2** (Conflicted, then Dirty): a note's "Your version" copy is signed by the note's original author, not by the person who made the edit. Fixed in 2.593.0.
- **K3** (Pushing, then Queued after a lost ack): if a teammate changes the same note before this phone sends again, this phone makes a "Your version" copy of an edit the server already had. Fixed in 2.592.0.
- **K4** (Pushing, then Queued, with signal): one save that fails without being refused during a reconnect stops the push for every house after it. The phone says Offline · saved here although it has signal, and nothing tries again until the next save or the next time the signal returns. Fixed in 2.591.0.
