## What changed

## Brief
Brief: <where Peter asked for or approved this>
Required when the change touches money or billing, Firestore data or sync, security rules, auth, or offline (CLAUDE.md, Gate #11). Name the issue, comment or message and the date. For any other change, write `Brief: not needed, no risky area`.

## Before and after proof
For a fix: name the check you added (the `t(` line in `app/sim.js`, or the test file) and show it failing on the old app (main commit SHA) and passing with the fix. CI checks that a fix adds a check; this line records that it failed first.

## Is this how Lauren Tan would fix it?
Root cause, the check that now catches it, proof it works, and a lever rather than a workaround.
