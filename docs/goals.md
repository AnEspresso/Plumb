# SitePlumb goals

One page to judge SitePlumb before and during the pilot. **Every target and limit here is a proposal for Peter** to approve or change.

- **Target:** what we aim for.
- **Limit:** the line we do not cross. Past it, we fix that goal before adding anything new.
- **Baseline:** where we start. None of the pilot numbers exist yet.

## 1. Field speed

A builder can save a note fast, one-handed, on a bad signal.

- Number: seconds from tapping the app icon to a saved one-line field note.
- Target (proposed for Peter): 10 seconds or less.
- Limit (proposed for Peter): 20 seconds.
- How measured: by hand with a stopwatch, on the pilot builder's own phone at a jobsite. Take the middle of five tries. No tracking goes in the app.
- Baseline: from the pilot.

## 2. Sync

Work done with no signal arrives later, and nothing is lost or written over.

- Number: edits lost or written over, per week. Two versions kept side by side is not a loss.
- Target (proposed for Peter): 0.
- Limit (proposed for Peter): 0. The first lost edit stops new features until it is fixed and has a check.
- How measured: ask the pilot builder each week and read their bug reports. The two-phone test (`scripts/sync-props.test.js`) is the early warning.
- Baseline: from the pilot.

## 3. Money and proof

Amounts are right to the cent, and every approval shows what, who and when.

- Number: wrong or unproven money records, per week. Wrong means off by even one cent, or an earlier amount changed without a record. Unproven means an approval with no amount, name or time.
- Target (proposed for Peter): 0.
- Limit (proposed for Peter): 0. The first one stops new features until it is fixed and has a check.
- How measured: each week, check that week's approvals and invoices with the pilot builder against their own figures. The money test (`scripts/ledger-props.test.js`) is the early warning.
- Baseline: from the pilot.

## 4. Usage per merged item

Each finished change costs less Claude time.

- Number: Claude run minutes per merged item, per week. An Opus minute counts 3 times.
- Target (proposed for Peter): 20% below the first full week.
- Long-term aim: 10x less Grok and Claude usage, with no loss in reliability. The 20% target is the first step.
- Limit (proposed for Peter): 25% above the first full week.
- How measured: the weekly report from the usage ledger (`scripts/lib/usageLedger.js report`). Check how many runs it says gave no minutes, because a gap makes the number look better than it is.
- Baseline: the first full week in the ledger.
