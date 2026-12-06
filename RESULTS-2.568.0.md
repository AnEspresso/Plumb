# 2.568.0: Restyle the shared More chooser

## What was wrong
The Money **More** menu (and every other small chooser) is built by one shared function, `openChoice`, in `app/plumb.html`. It put the rows straight into `#choiceBody` with no wrapping panel, so on 2.567.0 the rows sat on the bare `#EDE8DD` sheet background with hairline rules (59 px rows) and a differently styled small-grey sub line. Every other restyled list sheet wraps its rows in a white panel (`.own-panel`).
(The title was already 24 px serif and the chevron was already drawn as the SVG icon by CSS; the `&rsaquo;` text character was only hidden. The panel was the real hole.)

## What changed (once, in the lever)
`openChoice` now builds one `<div class="own-panel">` around the rows (white, 1 px `#D3CAB8`, 16 px corners, ruled 64 px rows), uses the standard `row-sub` for the second line, and uses the empty `<span class="row-chev" aria-hidden="true">` SVG chevron instead of the `&rsaquo;` text (same pattern as the 2.551.0 packet). Nothing else was touched: row labels, titles, **Done**, and what each row does are unchanged. An empty list still says "Nothing here." with no empty panel.
All callers inherit it: Money More, Calendar More, Needs attention, Download this house, the Documents audience chooser, Packet More.
No rules, Functions, data writes, money math, QuickBooks, or billing touched.

**Is this how Lauren Tan would fix it?** Yes: root cause fixed once in the shared `openChoice` (not a Money-only patch), guarded by an automatic check on the shared path, proven fail-on-main and pass-after, and it is a lever so future choosers cannot drop back to the bare list.

## The check added (sim.js, section "2.568.0 shared chooser")
Runs through the real `moneyMore()`, `calMore()` and a made-up chooser (with and without a sub line, and empty). It asserts: all rows are inside ONE `.own-panel` with nothing loose in `#choiceBody`; every row has the SVG chevron span and no text chevron anywhere; sub lines use `row-sub`; tapping a row still closes the sheet and runs its action; titles/Done unchanged; the `openChoice` source builds the panel; `#choiceBody` has no second writer; the white-panel CSS exists for both owner scopes.

Fail-on-main / pass-after evidence (no --bless):
- 2.567.0 `index.html` + the new `sim.js`: **FAIL (13)** — 9 chooser checks (Money More: panel, chevron, row-sub; Calendar More: panel, chevron; made-up chooser: panel, chevron, row-sub; source check) plus the 4 expected version/cache lines. Log: `/workspace/home-redesign/consistency/2.568.0/sim/fail-on-2.567.0-main.log`.
- 2.568.0: `node subfilter.js` PASS; `TZ=UTC node sim.js` PASS (2951 checks); `TZ=America/Detroit node sim.js` PASS (2951 checks). Logs in the same `sim/` folder.

## Walk (Playwright, 390x844, DPR 2)
WebKit was not installed for this Playwright version, so Chrome with iPhone emulation was used. Example build (`/app/?demo=1`) on 2.567.0 (before) vs this PR (after). Folder: `/workspace/home-redesign/consistency/2.568.0/walk/`
- Money → More (title Money): `before-money-more.png` / `after-money-more.png`. Before: no panel, 59 px rows on paper. After: white panel, 1 px `#D3CAB8`, 16 px radius, 64 px+ rows, SVG chevron, 48 px **Done**, no errors.
- Schedule → More (title Calendar): `before-calendar-more.png` / `after-calendar-more.png`. Same result.
- Download this house: `before-download-house-more.png` / `after-download-house-more.png`. Same result.
- Measurements: `before-chrome.json`, `after-chrome.json`. Script: `_scripts/walk.py`. I looked at the after shots; all labels are unchanged and the longest rows wrap cleanly inside the panel.
- Not walked: the real signed-in build (needs a login); the Example build runs the same code.

## Product choice
None needed. (Row height went 59 → 64 px minimum and the sub line went from small grey to the standard 15 px second ink, as on every other panel; if Peter prefers otherwise it is a one-line change.)

## Phone success check for Peter (labels verified in code)
1. Money: open a house → **Money** → tap **More** (aria-label "More money actions"). Title **Money**; the rows (**Add a budget line**, **Send an invoice**, **Record a payment**, … **Download costs for your accountant**) should sit in one white rounded panel with thin lines between them, a chevron on each, and **Done** underneath.
2. Schedule → tap **More** (aria-label "More calendar actions"). Title **Calendar**; **Add to calendar app** and **Homeowner calendars** in the same white panel.
3. Tap any row; it should do exactly what it did before and close the sheet.

## CI
Head SHA and the three checks (engines, ritual, gitleaks): recorded in the PR; see final line below.

## One extra fix needed for CI (not part of the chooser)
The `ritual` QA step failed with "header fits at 320px for every house and role [crew list siteWx +13 ...]". Untouched main (2.567.0) fails the same check when re-run now (control run on commit f9095d8), so it is not caused by this change: the header's town and weather line shows live weather, and today's label is long enough that its inner box sits past the screen edge, even though the line is already clipped with an ellipsis. The check now ignores boxes clipped inside an ancestor that itself fits the screen (`app/qa.js`, check only; no app change). Reproduced with a long label at 320 px: old scan flags `siteWx +112`, clip-aware scan flags nothing.
