# S2: only the sole member claims an owner-less company record

Break-it run 3, S2 (`RESULTS-BREAKIT-RUN3-SECURITY.md`, finding table and P-S2). Hard tier.

## The hole
A company record from before 2.528.0 has no `owner`. The `orgs` update rule let a builder claim it once as "the owner of one of its houses", naming that house in `ownerSite`. But any account can create a house naming any company, and a house's creator counts as its owner. So a teammate on the record could create a house, claim the company with it, and drop the real owner. Owner powers are the company setup, workbench grants (`prefs.devGrants`) and the team list. House access was never affected.

## What live data looks like (Firestore read, read only, Dec 12 2026, run 48992494230 on main)
`orgs` has 6 records. 1 has an owner. 5 have none:
- 3 have one member each. Nobody else is on them, so nobody can take them. Their builder can still claim them.
- 2 have two members each. These are the records S2 could take.

## The fix
`firestore.rules` and `firestore-next.rules` (still identical): the claim branch also needs `oOld().members.keys().hasOnly([uid()])`. Only the record's only member can claim it. Everything else on `orgs` is unchanged: the owner branch, the teammate branch, create, get and list.

Why not remove the claim branch, as P-S2 first proposed: the 3 one-member records would lose their owner powers for good until someone set the owner by hand. With this rule they keep the claim, and the hole is closed for every record.

No app change, no `functions/**` change, no version bump.

## The check
`rulescheck.js` (`npm run rules`, `npm run rules:next`, CI job "Rules suite"):
- GAP `BREAK-IT 3 (S2)` is now INV `BREAK-IT 3 (S2) fixed: a teammate who creates a house naming the company is DENIED claiming…`.
- `orgs claim: the owner of one of its houses claims it` (orgL, two members) is now `BREAK-IT 3 (S2) orgs claim: DENIED … while another builder is on the record`.
- New one-member record `orgS`: its builder is DENIED claiming it naming no house, claims it naming its house, then adds a teammate, who cannot drop the owner.

Proof, test first: commit de78516 has only the new checks. The Rules suite fails there on exactly the two S2 lines. The fix commit passes.

## Left for Peter
- **Publish the rules after merge.** Actions → "Publish rules (Firestore + Storage)" → Run workflow on `main`, approve the `rules-publish` reviewer. Then "Check live rules (read only)" should print `RESULT MATCH`.
- **The 2 shared owner-less records.** No phone can claim them now, the real owner included. Their owner is set once by hand. Nothing is broken for their builders today: a teammate's setup change still waits for review, and the members can't be changed until there is an owner.
- **App (later, optional).** `Org._ownerSite` still tries a claim on a shared record. The rules now refuse it, and that phone then stops sending company setup changes until the app reloads (`_pushDenied`). It only matters on the 2 shared records, and it goes away once their owner is set.

## On merge
Nothing deploys from the rules files on merge: rules go live only when Peter publishes them. `pages.yml` republishes the site, as every merge does (no app change in it).
