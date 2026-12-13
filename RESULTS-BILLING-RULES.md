# Billing PR 1: billing rules

Plan: "SitePlumb subscription billing plan" (Claude Doc), PR 1 of 7. Hard tier (rules). Nothing changes for any house today.

## What this is for
Billing needs two things from the rules before any server code exists:
- A phone must never be able to say a house is paid for. Only the server decides which houses are open.
- When a company's trial or subscription ends, its houses go read-only for everyone on them, and reads and downloads keep working.

The rules cannot count a company's houses or check Stripe, and refusing an offline-made house would lose work on the phone. So the server (PR 2 onward) writes `bill = { org, open }` on each house with the Admin SDK, and the rules only (1) keep `bill` server-only and (2) refuse writes on a house whose `bill.open` is false. A house with no `bill` is open, exactly as before. Every house on main today has no `bill`.

## The rules
`firestore.rules` and `firestore-next.rules` (still identical):
- `sites/{id}` create: refused if it carries a `bill` key.
- `sites/{id}` update: new `billKept()` (`bill` is the same before and after; the owner too) and `houseOpen()` (no save while `bill.open == false`). The app writes houses with `set(..., {merge: true})`, so a save that does not name `bill` keeps it.
- Records under a house: new `sOpen()` on every create, update and delete line (the generic lines, the A1 lines and the crew time off lines). Read lines are untouched.
- The A1 record write lines (documents, homeowner bookings, invoice copies, change orders and their days, consent, flags, numbers, selection OKs) now open with the list of collections their branches cover. Every branch already tests its own collection, so who may write what is unchanged; on any other record the line now ends at once. Without it, adding `sOpen()` pushed one emulator pass of a refused homeowner invoice write over Firestore's 1,000-expression limit (the Rules suite's R2 `clientInvOk` line), the same problem crew time off met in 2.582.0.
- `invites` create: refused for a read-only house.
- New `billing/{orgId}`: get for a builder member of `orgs/{orgId}`; no list, no write. New `billingPrivate/{orgId}` (Stripe customer and subscription ids) and `stripeEvents/{id}` (the webhook's done-list): no read, no write. The server uses the Admin SDK for all three.

`storage.rules` and `storage-next.rules` (still identical): new `houseOpen()` on create, update and delete under `live/sites/{id}`. Reads are untouched.

No app change, no `functions/**` change, no version bump.

## Choices made here (each can be changed before merge)
- A read-only house refuses the owner too, including deleting the house. A company that pays again gets its houses back as they were. Recommendation: keep it, because "every house read-only for everyone" is the plan's rule and a delete can't be undone.
- Deleting a file on a read-only house is refused too (a delete is a write). Downloads still work.
- A teammate reads `billing/{orgId}` as well as the owner, so the app can tell any builder why a house is read-only. Only the owner will be able to pay or open the portal (PR 4).

## The check
`rulescheck.js` (`npm run rules`, `npm run rules:next`, CI job "Rules suite"), block "Billing PR 1":
- (1) no phone sets, changes or removes `bill` (create, add, open a read-only house, remove, move to another company), for the owner, a teammate, a crew and the homeowner; saves that leave `bill` alone still work.
- (2) the owner and a teammate can't save a read-only house; everyone still reads it.
- (3) notes, daily logs, homeowner notes, documents (A1) and crew time off: writes refused on a read-only house, the same writes allowed on an open house and on a house with no `bill`; reads still allowed.
- (4) no new crew code for a read-only house.
- (5) `billing/{orgId}`: the company's builders read it; a crew, homeowner, stranger, another builder and no sign-in can't; nobody writes, lists or deletes it from a phone. `billingPrivate` and `stripeEvents`: no read, no write.
- (6) uploads and deletes refused on a read-only house; downloads still work.

Denials are proven by rule logic (INV_LOGIC, INV_LOGIC_CREATE, INV_RULE, INV_A1, INV_OFF), never the 1,000-expression limit.

Proof, test first: the first commit on the branch (7c8d759) has only the checks. The Rules suite failed there on every billing denial line and on the billing reads, and everything else passed. The second commit only moves the read checks onto records no write touches. The rules commits pass.

## Left for Peter
- **Publish the rules after merge.** Actions → "Publish rules (Firestore + Storage)" → Run workflow on `main`, approve the `rules-publish` reviewer. Then "Check live rules (read only)" should print `RESULT MATCH`.


## Update, Dec 13: homeowners keep their approvals and replies

Peter's decision: a read-only house stays read-only for builders and crews, but the homeowner can still approve and
reply. The rules now let the homeowner make, on a read-only house, the same writes their own lines already allow on an
open one: notes (replies), selection approvals with their proof, invoice and change order approvals, flags, e-sign
consent, the spec sign-off on the house, and photos (photos are the only files a homeowner can upload).

- `sOpen()` (records) and `houseOpen()` (house save, Storage) are true for the homeowner; the bill check is unchanged
  for everyone else.
- Nothing new is open to the homeowner: every other check on their writes still applies (a street change is still
  refused, for example).

Test-first: eed100a adds the tests. On the old rules the 9 read-only lines failed and their open-house twins passed
(which proves the fixtures). The rules commit after it makes them pass.
