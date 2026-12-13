# S5: old crew links and link expiry

Break-it run 3, S5 (`RESULTS-BREAKIT-RUN3-SECURITY.md`, finding table and P-S5). Hard tier (rules).

## The hole
- A crew link made before links carried `createdBy` could be taken over by any signed-in session holding the link, an anonymous one included. That session became its publisher and could rewrite it (the house, the crew, the notes on it) and push its expiry to 2100.
- A new link had no cap on `expires`, so a builder's phone (or a script with a builder's account) could make one that never expires.

## The fix
`firestore.rules` and `firestore-next.rules` (still identical), `match /packets/{token}`:
- `packetPublisher()`: an old link with no `createdBy` is taken over only by a signed-in, non-anonymous account that is a builder on the live house the link names (`packetSiteOk(resource.data.siteId)`), and it must name itself as `createdBy`. A link with `createdBy` works as before.
- New `expiresCapOk()`: `expires` is a whole number less than 400 days from now. It applies to a create and to the publisher's update. The app sets `max(booking end + 3 days, now + 7 days)`, and closes a link on house delete with `expires = now - 1`, so both pass.

Why not remove the old-link branch, as P-S5 first proposed: the app's republish (`pkPublishOne`) writes `createdBy` for whoever is signed in, so it is how a builder takes over their own old links. Removing the branch would leave those links stuck. Counting live links with no `createdBy` first was not done: the Firestore read workflow prints document IDs, and a link's ID is its secret token, in a public Actions log.

No app change, no `functions/**` change, no version bump.

## The check
`rulescheck.js` (`npm run rules`, `npm run rules:next`, CI job "Rules suite"):
- Both GAP `BREAK-IT 3 (S5)` lines are now INV `BREAK-IT 3 (S5) fixed: … DENIED`.
- New DENIED lines: the anonymous session with an expiry inside the cap, the house's crew, a builder of another house, the publisher moving the expiry to 2100.
- New keep lines: a builder of the house takes over the old link, a 30-day link is created, the publisher republishes inside the cap and closes the link on house delete.
- The packet fixtures (`pkD1`, `pk()`) moved from year 2100 to now + 30 days.

Proof, test first: commit 8836d70 has only the checks. The Rules suite failed there on the S5 lines (the builder's takeover line failed too, because the anonymous session had already taken the link). The fix commit passes.

## Left for Peter
- **Publish the rules after merge.** Actions → "Publish rules (Firestore + Storage)" → Run workflow on `main`, approve the `rules-publish` reviewer. Then "Check live rules (read only)" should print `RESULT MATCH`.
