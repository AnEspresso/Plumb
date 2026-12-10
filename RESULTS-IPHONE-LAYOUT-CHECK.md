# iPhone layout check (qa-iphone.js), 12/10/2026

Peter decided 12/9/2026: scroll, sheet and status-bar bugs were about half the recent redos, and one scroll fix failed 3 times on his iPhone. This adds an automatic iPhone layout check to the existing WebKit lane in CI, so those bugs fail a check before they reach his phone.

No app change, so no version bump (still 2.582.0, as on main, index.html byte-identical to plumb.html and to main). No rules, Functions, money, ledger, wording or sync touched.

## Is this how Lauren Tan would fix it?
Yes: the same bug family came back five times (2.537, 2.538, 2.539, 2.570, 2.572), each fixed by hand and guarded only by sim.js text matches that cannot see a layout. This turns the family into one saved check that measures real layout in the Safari engine, rather than another note.

## What it is
- `app/qa-iphone.js` (new). Called from `app/qa-smoke.js` as one more WebKit lane, so it runs in the existing `engines` job of `.github/workflows/qa.yml` (step renamed, header comment updated). No second browser harness. `QA_ONLY=webkit,iphone` limits lanes locally; `node qa-iphone.js` runs it alone (`QA_IPHONE_DIR` serves a copy of the app, used for the revert proof).
- Playwright WebKit, iPhone 14 device settings (touch, mobile) at 390x844, 2x.
- Notch: the served copy of index.html has `env(safe-area-inset-top/bottom)` replaced by 59px / 34px (iPhone 15 Pro: Dynamic Island, home indicator), and `(display-mode: standalone)` made always-true, which turns on the 48px soft edge (`--top-soft`) exactly as on Peter's phone. The file on disk is never changed. WebKit on Linux has no safe areas of its own, so this is the only way to get a notch.
- Real layout: the Example bar (`body.on-excursion`) is removed after the demo opens. With it, headers use `padding-top:var(--s-3)` and every top-edge bug is hidden. Demo data, signed-in layout.

## What it covers (139 checks)
Screens (16): builder book, house pages (daily log, selections, open items, crews, progress, permits, documents, photos), calendar; crew To-Do and Selections; homeowner Home, Updates, Selections, Docs.
Sheets (26, builder 18, crew 3, homeowner 5): house sheet, switch house, field note, settings, idle crews, privacy and legal, company, money, money More, job cost, invoices, an invoice, a selection, a person, crew packet, calendar day, schedule a crew, open items, crew settings / build brief / field note, homeowner settings / build brief / raise a concern / share an idea / approve a selection. A sheet that no longer opens is a failure, not a skip.

Per screen: scroll every scroller to its end, the last thing is on screen, above the home indicator and not covered by a bar (hit test); the page itself never scrolls behind the app; at rest nothing tappable and no title starts above `--top-edge` (59 + 44 minimum); nothing tappable inside the status bar at any scroll position or inside the home-indicator band; swipe probe (see below).
Per sheet, also: opens; panel stays below the soft edge and on screen; closes with a real touch tap on its Done / Cancel button; scrollers keep `overscroll-behavior:contain`.
Once: the opaque `#topInset` strip is fixed, full width, paper-coloured, above the page and below every sheet. The notch is really in the page (a silent harness failure cannot turn the check into a no-op). The page spot behind a sheet is put back when it closes (book and a house page).

Swipe probe: WebKit on Linux has no `Touch` constructor, so cancelable touchstart/touchmove/touchend events carry a touch list the way a phone would. The expected answer is computed from the real layout: a swipe that starts on anything that cannot scroll (dim area, title, controls, foot) must be cancelled; one that starts inside a scroller must be left alone. This runs the real `SheetLock`, with real `scrollHeight`, which jsdom cannot give.

## What it cannot do (stays on-device QA)
The iOS soft fade itself, momentum and rubber-banding, the keyboard (`kbSync`, 2.564.0), share sheets, real finger gestures. Textareas and note boxes nested in a sheet (`#briefLook`, `#iNote`) have `overscroll-behavior:auto`; they are not asserted (only the sheet's own scroll containers are). No bug found in the app: the check passes clean on 2.582.0 (139 checks, 0 failed, about 65 s alone).

## Revert proof
Each row: one past fix reverted in a COPY of index.html (`QA_IPHONE_DIR`), `node qa-iphone.js`, then the copy thrown away. Baseline on the real file: 139 checks, 0 failed. Every revert fails the check.

| Past fix reverted | Failing | Example failing line |
|---|---|---|
| 2.572.0 soft-edge clearance (`--top-soft` back to 0) | 46 | `builder: house, daily log ... top (at rest): #siteBtn.hn-btn "288 Calderwood Ln" starts inside the status-bar soft edge (y 59 < 103)` |
| 2.572.0 sheet height cap (`min(92dvh,var(--sheet-room))` back to `92dvh`) | 28 | `builder: house sheet (sheet): the panel stays below the status-bar edge ... panel .pmodal.sheet starts at y 77, inside the status-bar soft edge (needs y >= 103)` |
| 2.570.0 opaque status-bar strip removed | 2 | `the status-bar strip (#topInset) is fixed over the clock, full width, opaque paper ... [null ...]` |
| 2.537/2.538/2.539 SheetLock not started | 43 | `crew: To-Do: a swipe ... lock: a swipe on the title .sv-head "SitePlumb Clearwater Plumbin" is not inside a scroller but was not cancelled (the page behind can move)` |
| 2.538.0 `.sheet-body,.pmodal{overscroll-behavior:contain}` removed | 16 | `builder: settings (sheet) ... lock: .sheet-body "Company People, calendar, an" scrolls but has overscroll-behavior auto, not contain` |
| 2.539.0 pages not guarded (`PAGES='.subview'` emptied) | 7 | `builder: calendar ... lock: a swipe on the title .sv-head "Schedule All houses" is not inside a scroller but was not cancelled` |
| 2.539.0 `.sv-body{overscroll-behavior:contain}` removed | 5 | `crew: To-Do ... lock: #svBody.sv-body "Houses 288 Calderwood Ln" scrolls but has overscroll-behavior auto, not contain` |
| 2.537.0 page spot put back on sheet close | 2 | `the book: the page spot behind a sheet is put back when the sheet closes [was 120, now 0]` |
| 2.554.0 house page room above the House bar (`body.on-house-desk main{padding-bottom}` to 0) | 7 | `builder: house, crews ... bottom: the last thing in #main ... is covered by .hs-split "Back Calderwood Ln"` and `... (#copyright) ends at y 836, inside the home-indicator band (below 810)` |
| home-indicator padding on the Done foot (`.leave-bar` loses `env(safe-area-inset-bottom)`) | 22 | `builder: calendar ... home (at rest): #calDoneBtn "Done" sits in the home-indicator band (y 836 > 810)` |

Each failing check names the screen or sheet, the element and the numbers. Reverts are targeted reversals of the specific rule each commit added, not whole-commit `git revert`s (later commits touch the same lines).

## Results
- `node qa-iphone.js` on 2.582.0 (main at the head of this PR): 139 checks, 0 failed. The revert proof below was run the same day on 2.581.0 (before main moved to 2.582.0, a rules-only change for these files); the reverted rules are unchanged in 2.582.0.
- `QA_ONLY=webkit,iphone node qa-smoke.js` on 2.582.0: 211 checks, PASS (Firefox lanes not runnable on this box; they run in CI).
- `sim.js` PASS (3340 checks; one earlier run failed `polish-2.533.0 offline packet` on an untouched file and passed on rerun, a known timing flake, not related), `subfilter.js` PASS, `breakit.js` PASS, parity (`cmp index.html plumb.html`) holds.
- CI (engines, ritual, gitleaks) on the head SHA: see the PR.

Local note: this box needs `PLAYWRIGHT_BROWSERS_PATH=/tmp/pwb` and a `playwright` module path (`NODE_PATH` shim to `/node_modules/playwright-core`).
