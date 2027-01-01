# Pilot plan: record a paper OK on a selection

**Status: PROPOSAL, awaiting Peter's decision. Nothing here is built.** Written for issue #745.

This plan covers the app and the record only. The paper is the builder's own. SitePlumb supplies no form and no words for it.

## The short version

During the pilot, some homeowners will not use the app. Today their selections stay on **Waiting**. The proposal: a builder with Money takes a photo of the page the homeowner signed, and the selection shows **Approved, signed on paper**. It works the way **Record a paper signature** already works on change orders, inside the selection the builder already opens. No new tab, room or door.

It touches money (an OKed charge can be billed) and needs a rules change, so each build step needs a brief from Peter.

## What happens today

### Change orders (the pattern to follow)

1. The builder opens a sent change order and taps **Record a paper signature**.
2. The builder takes a photo of the signed page. The photo is required.
3. **Save paper signature** needs signal. If the change order was revised since the screen opened, nothing saves.
4. The photo is stored in the house's `costs` folder, which only builders with Money can open.
5. The change order becomes Approved, marked as paper, with the photo, the builder who recorded it, the server time and the revision. The server rules require these.
6. The builder sees **Signed on paper · photo** and can open the photo. The homeowner sees the same words but no link. The server can email them a copy when receipts are switched on.
7. The app offers no way to change it afterwards.

This button exists only while the paper-trail switch is on.

### Selections

1. Only the homeowner can OK a selection, from their own login. The builder sees **Waiting**.
2. An OK saves two things at once: the selection is marked approved, and a record (`selok`) keeps the price in cents, the item, room, spec lines, the homeowner's name and the server time. Records are never edited or deleted.
3. Builders with Money and the homeowner can read those records. Crews cannot.
4. A homeowner can take an OK back, until the item is Ordered, Delivered or Installed.
5. The OK matters elsewhere: a charge waiting on it is not billed, **Installed** needs it, and **Ordered** without it asks first.
6. A change to the price of an upgrade, or to an amount over an allowance, can clear the OK. A credit keeps it.

## Proposed builder flow

1. Open the house, then Selections, then tap the selection.
2. Under **Homeowner approval**, below **Waiting**, tap **Record a paper signature**.
3. The screen shows the item, the room, and the price or allowance exactly as they are now. Check them against the page.
4. Take a photo of the signed page.
5. Tap **Save paper signature**.
6. The selection shows **Approved**. Tapping it opens the approval sheet with **Signed on paper · photo**.

The button shows only when all of these are true:

- the house is live (not the example house)
- the person is a builder with Money
- the selection is not already approved, and is not still pending
- this phone has no unsent change to that selection or its price

It works with no homeowner on the house, which is the main pilot case.

## What gets saved

One write that succeeds or fails as a whole, the same shape as a homeowner OK:

- **On the selection:** approved, the time, and a mark that it was signed on paper. No money and no photo name, because crews can read this record.
- **In a new `selok` record:** the same price and spec snapshot as an in-app OK, plus the paper mark, the photo name, and who recorded it. No homeowner name is filled in, the same as change orders.
- **The photo:** in the same `costs` folder as change order paper photos.

Before saving, the phone reads the selection and its price from the server. If either differs from what the screen showed, nothing saves and the builder is asked to open it again. Nothing is queued for later.

## Where it shows, by role

| Place | Builder with Money | Team without Money | Homeowner | Crew |
|---|---|---|---|---|
| Selection sheet | Approved. Sheet says signed on paper, with photo link, agreed price and time recorded | Approved. Sheet says signed on paper, no photo, no price | Not their screen | Not their screen |
| Homeowner selections list | | | **✓ Approved**, with a **Signed on paper** line. No photo | |
| Waiting counts and lists | Leaves "Waiting approval" | Same | No longer counts as needing them | Nothing |
| Billing | Charge can be invoiced | No money shown | Upgrades and allowances read as OKed | Nothing |
| House record (print or PDF) | "Signed on paper", date, agreed price. Earlier OKs listed | | "Signed on paper", date, agreed price | Nothing |
| Full house data download | The record is listed with the other selection sign-offs, and the photo file is named | | | |
| Crew link | | | | No change. It shows specs, not selection OKs |
| Homeowner look-only link | | | No change. It does not list selections | |
| Email | None. Selections send no receipt today | | None | |

Each role keeps the access it has today. The photo stays where only builders with Money can open it.

## Edge cases

### A later change to the selection

- **Price change** (including an allowance price or the unused-allowance credit switch): the same rules as an in-app OK. If it clears the OK, the selection goes back to **Waiting** and the builder records a new page. The old record and photo stay as an earlier OK.
- **Item, room or spec change:** the OK stays, as it does today. The record still holds what was on screen when it was saved.
- **The message after a price change** now says the homeowner will be asked to approve. For a paper OK it needs different words that do not assume the homeowner uses the app (Agency).
- **Selection deleted:** the record stays, as today.

### A wrong photo, or the wrong selection

1. Open the approval sheet and tap **Remove paper signature** (new words, Agency).
2. Confirm. The selection goes back to **Waiting**.
3. Record it again with the right photo.

The first record and photo are kept and marked as paper. Nothing is overwritten. Only a paper OK can be removed this way, never an OK the homeowner gave in the app. Removal is refused once the selection is on a sent invoice. On an Ordered or Delivered item the confirm says so, and the status does not change. A homeowner who is on the house gets the usual notice that it needs their OK.

### A homeowner who answers in the app

- **They OK first:** the button is gone. If both happen at the same moment, the server read stops the paper save, so there is one OK.
- **They join after the paper was recorded:** they see **✓ Approved** and **Signed on paper**. They can take it back the way they can any OK, until Ordered. The paper record stays as an earlier OK, and the builder sees **Waiting** again.
- **They answer a spec question:** no effect on the OK, as today.
- **They think it is wrong:** the **Signed on paper** line adds the change order wording, "Not you? Tell your builder." The existing **Something's wrong** button still works where it shows today.

### Other

- **No signal:** nothing saves. The builder is told, using the existing "Needs a connection" line, and picks the photo again later.
- **Photo uploads but the save fails:** the selection stays **Waiting**. The unused photo stays in the folder, as with change orders.
- **An older app on another phone:** it shows **Approved** and may still say the OK came from the homeowner's login until it updates. The split below ships the reading side first to keep this window small.
- **One page covering several selections:** see choice 8.

## Product choices for Peter

| # | Choice | Recommendation | Reason |
|---|---|---|---|
| 1 | Does a paper OK count the same as an in-app OK (billing, Ordered, Installed)? | Yes, always labelled signed on paper | One kind of Approved. That is the reason to record it |
| 2 | Who can record it? | Builders with Money | Same as change orders and the photo folder |
| 3 | Rules-checked record, or just a mark on the selection? | Rules-checked record | The price and photo are kept and cannot be edited later. Costs one rules change |
| 4 | Tie it to the paper-trail switch, like change orders? | No | In-app selection OK records do not use the switch |
| 5 | Can a homeowner who joins later take a paper OK back? | Yes, until Ordered | Keeps their access as it is today |
| 6 | Can the homeowner open the photo? | No | Same as change orders. The builder has the paper |
| 7 | Fixing a wrong photo | Remove and record again, both kept | One path to learn. Nothing is erased |
| 8 | One page that lists several selections | One selection at a time for the pilot (the same page can be photographed again) | Smallest build. Add a multi-pick only if the pilot asks |
| 9 | Ask for the date on the page? | No, show the date it was recorded | Same as change orders. Blank is better than a guess |
| 10 | Email the homeowner a copy? | Not for the pilot | Needs new server work, and a homeowner who does not use the app has no sign-in email on file |
| 11 | Allow recording with no signal? | No | Same as other approvals. A late save could land against a changed price |

## Files a future change would touch

| File | What changes |
|---|---|
| `app/plumb.js` | `SELOK` (paper record), `selActionsHTML` (button and hint), a paper screen modeled on `CO.paperForm` / `paperPick` / `paperSave` / `paperPhoto`, `openSignoffInfo` and `selOkInfo` (sheet wording, photo, remove), `renderClient` (homeowner line), `houseExportParts` (record wording), `saveSel` (price change message), the Selections intro line in `renderSelections` |
| `app/sim.js` | New checks |
| `app/moneyflows.js` | A paper OK followed by an invoice |
| `firestore.rules`, `firestore-next.rules` | A second way to create a `selok`: builder with Money, paper only, with a photo, the same price and item match as today, saved together with the selection. The homeowner way is unchanged |
| `rulescheck.js` | Cases for the above |
| `app/sw.js`, version lines | By `npm run bump` |

No change expected in `storage.rules` (builders with Money can already add photos to `costs`) or in `functions/`.

## Proposed tests

Each new check is shown failing on the old code first.

**App (`app/sim.js`)**

1. The button shows for a builder with Money on a waiting selection, and for nobody else. Not on the example house, not when pending or already approved.
2. **Save paper signature** stays off until a photo is picked. A file that is not a photo is refused.
3. Saving writes the selection and one record together, with whole cents, the photo name only on the record, and no money on the selection.
4. No signal, a changed price, or an OK given in the meantime: nothing is written and the builder is told why.
5. The sheet, homeowner line and house record say signed on paper. Team without Money and crews get no photo link and no price.
6. Remove paper signature: offered only on a paper OK, refused on a sent invoice, keeps the earlier record.
7. A price change after a paper OK clears it the same way as an in-app OK.
8. A second builder phone holding an older copy of the selection syncs without losing the OK.
9. The new buttons are at least 48px tall and wide.

**Rules (`npm run test:rules`)**

1. Allowed: builder with Money, paper mark, photo, matching price, saved with the selection.
2. Refused: builder without Money, crew, homeowner claiming paper, no photo, wrong price or item, record without the selection write, any edit or delete.
3. Every existing homeowner `selok` case still passes, and the heaviest saves stay within the rules limits.

## Split into pull requests

Each needs a brief from Peter (money, then rules).

1. **App, reading only.** Teach the sheet, homeowner list and house record to show a paper OK. Nothing can create one yet. Version bump.
2. **Rules only.** The paper way to create a record, with its tests. Peter publishes through `Publish rules`.
3. **App, recording.** The button, photo screen, save and remove. Merge after the rules are published. Version bump.

## Not in this plan

- Homeowner approval of crew instructions (the crew link sign-off) is separate. A paper OK on a selection does not sign it.
- Invoice approvals.
- Anything about what the paper says, and any change to the terms or privacy pages.
- Any new words shown to people go to Agency before they are built.

## North star gate

The proposal meets the Pre-Recommendation Gate in `docs/north-star.md` with one limit: taking the photo works anywhere, but saving needs signal. That matches every approval in the app today (choice 11). The new words still need Agency, and each build step still needs Peter's brief.

## Is this how Lauren Tan would fix it?

Yes. The root cause is that a selection OK can only be created by a homeowner login. The plan adds one second, clearly marked source to the same record, checked by the server rules and by tests that fail first, instead of letting a builder flip a flag or keep the signed page somewhere outside the house.
