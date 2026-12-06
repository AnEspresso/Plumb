# 2.564.0: Sit sheets on top of the keyboard

Branch `claude/2.564.0-keyboard-aware-sheets`, based on origin/main 2c3f423 (2.563.0). Tier NORMAL. No Firestore rules, no payments, no sync, no auth, no data writes.

**Is this how Lauren Tan would fix it?** Yes: it fixes the root cause (sheets are pinned to the page, which the keyboard does not resize) once, in the shared sheet code, with an automatic check that fails on 2.563.0 and passes now, proven in a real browser with a simulated keyboard. It is a lever (one rule every sheet inherits, plus a check that every future sheet is built so the rule reaches it), not a per-modal patch.

## 1. Root cause (reproduced on the 2.563.0 tree)

- Every sheet is `.sheet-scrim`: `position:fixed; inset:0; align-items:flex-end`. The sheet sits at the bottom of the **page** (layout viewport).
- iPhone Safari (and Chrome on Android) do **not** resize the page when the keyboard opens. They only shrink the *visual viewport* (`window.visualViewport`). A box pinned to the bottom of the page therefore ends up *under* the keyboard.
- The shared sheet code had no keyboard handling at all. The only code that read `visualViewport` was `nyAskKb`, built for one sheet (the answer-to-a-crew-question sheet). Every other sheet, including Idle & Plan Ahead and Homeowner calendars, had nothing.
- The existing safe-area padding (`env(safe-area-inset-bottom)`) is the home-bar gap, not the keyboard.
- Reproduced in Chrome (iPhone size 390x844, keyboard simulated by shrinking `visualViewport` to 508 px high). On 2.563.0 with the keyboard "open": scrim bottom 844, sheet bottom 820, Back / house footer at 755-820, while the visible area ends at 508. So the footer and the lower 312 px of the sheet are behind the keyboard. Only the title and search box stay above it, exactly what Peter's screenshots showed. (Screenshots: `walk/main-demo-b-idle-plan-ahead-2-keyboard-open.png`, `walk/main-demo-a-homeowner-calendars-2-keyboard-open.png`.)
- Honest limit: the "shrinks and drops" look on the real iPhone includes Safari's own scroll-the-page-to-show-the-box move, which a mocked keyboard cannot reproduce. The cause above (nothing ties the sheet's bottom to the visible area) is the same either way, and the fix works for a panned viewport too (tested with `offsetTop` 120).

## 2. The fix (shared code only)

All in `app/plumb.html`:

- **`kbSync()`** (replaces `nyAskKb`) listens to `visualViewport` resize/scroll and focus. When a text box has focus and the gap (page height minus visible height minus offsetTop) is at least 100 px and the page is not pinch-zoomed, it sets `--kb-inset` (keyboard height) and `--kb-vvh` (visible height) on `<html>` and adds `kb-open`. When the keyboard goes, it removes all three. A Safari toolbar change (under 100 px), a checkbox, a pinch zoom, or a shrink with no text box focused are ignored.
- **One CSS block** (phones, under 700 px wide):
  - `html.kb-open .sheet-scrim>*` gets `margin-bottom:var(--kb-inset)` and `max-height:calc(var(--kb-vvh) - top gap)`, so every sheet's bottom edge (with its Back / house footer) rests right on the keyboard, and its list scrolls inside.
  - the 24 px gap the scrim leaves under most sheets goes to 0 while the keyboard is open; the sheet's own bottom padding drops from the home-bar size to a small gap.
  - Field Notes (`#sheet`, not inside a scrim) lifts by `bottom:var(--kb-inset)` (phone width, under 480 px).
- **Animation**: while things move, `html.kb-anim` is on for 450 ms and the lift and the close share `--kb-dur: .28s` and `--kb-ease: cubic-bezier(.2,.8,.2,1)` (the same curve as the Field Notes sheet). The search-select sheet keeps its own slide-up transition. The app-wide reduced-motion rule already switches transitions off.
- **Focused box stays visible**: 330 ms after the lift, `kbReveal` scrolls the box into view inside its sheet's own scroller (never the page), and the same on tapping a second box with the keyboard already up.
- **Nothing without a keyboard**: no `kb-open` means none of the new rules apply. Measured: 264 elements (every sheet scrim, sheet and Field Notes, at 390x844 and at desktop 1280x800) have identical computed position, padding, margin, max-height, alignment, transition and radius on 2.563.0 and 2.564.0 (`walk/no-change-notes.txt`: 0 differ).
- Version 2.564.0 "Sheets sit on the keyboard", `SW_CACHE_EXPECTED`, `app/sw.js` cache name and the 4 assert lines in `app/sim.js` bumped. `app/index.html` copied from `app/plumb.html` and checked with `cmp`.
- No wording customers see changed.

Not covered (said plainly): tablets/desktop widths (700 px and up) and landscape phones keep today's behavior by design ("no change on desktop"); Field Notes lift is for phone-width pages only. Full pages that are not sheets (e.g. the guest packet) are out of scope.

## 3. The automatic check (in `app/sim.js`, section "2.564.0 sheets sit on the keyboard")

jsdom has no layout, so the check guards the shared path in two halves:
- **Behavior**: a second jsdom boot with a mocked `visualViewport`; focus a text box in an open sheet, shrink the viewport, assert `--kb-inset` = page height - visible height - offsetTop (336 px, and 436 px when iOS panned the viewport 100 px), `--kb-vvh`, `kb-open`; assert nothing is published with no keyboard, after closing, with no box focused, for a 60 px toolbar-size shrink, for pinch zoom, and for a checkbox.
- **Source**: the one shared CSS rule exists (margin-bottom from `--kb-inset`, max-height from `--kb-vvh`, scrim gap to 0, one shared transition curve, Field Notes), every one of the 50+ `.sheet-scrim` elements holds a `.pmodal` / `.sheet` / `.ss-sheet` as its direct child (so a future sheet built another way fails the check), and no sheet-specific keyboard code (`nyAskKb`) is left.
- The old `answer sheet lifts for the keyboard` check was updated to look for the shared `kbSync` and no `nyAskKb`.

**Fail on 2.563.0, pass after the fix.** The section is runnable alone (`/workspace/home-redesign/consistency/2.564.0/kb-section-runner.js`, takes sim.js and an index.html):
- On the 2.563.0 `index.html`: **8 passed, 7 failed** (the 7 are the keyboard-behavior and shared-rule checks). Output: `walk/sim-section-on-2.563.0-main.txt`.
- On the 2.564.0 `index.html`: **15 passed, 0 failed**. Output: `walk/sim-section-after-fix.txt`.
- The pixel claim itself (sheet bottom equals visual viewport bottom) cannot be asserted in jsdom, so it is proven in the real-Chrome walk below; the jsdom check cannot fully replace it.

## 4. Build ritual

- `cmp app/plumb.html app/index.html`: identical.
- `node subfilter.js`: PASS.
- `TZ=UTC node sim.js`: **PASS**, 2907 checks (`sim-utc.out`).
- `TZ=America/Detroit node sim.js`: **PASS**, 2907 checks (`sim-detroit.out`).
- (Run with `NODE_PATH=/tmp/simdeps/node_modules`; the repo and `app/node_modules` symlink were not touched.)

## 5. Playwright walk (real Chrome with iPhone emulation, 390x844 @2x; WebKit is not installed on this box)

Keyboard simulated by shrinking `visualViewport` by 336 px (an iPhone keyboard with its accessory bar), no real software keyboard. Run on the PR build in both the Example (`/app/?demo=1`) and the plain app ("Continue without an account"); each ALL PASS, no page errors, off-machine requests blocked.

| Sheet | Before (no keyboard) | Keyboard open | After keyboard closes |
|---|---|---|---|
| Idle & Plan Ahead, tap **Search idle crews…** | sheet bottom 820 (same as 2.563.0) | sheet bottom 508 = top of keyboard; footer bottom 492; sheet height 492 (no taller than the 508 visible); box on screen; list scrolls inside | back to 820, top 44 as before |
| Homeowner calendars, 12 houses, tap **Type an address or name…** | bottom 820 | bottom 508; footer bottom 492; box on screen; list scrolls | back to 820, top 54 |

Extra checks (all PASS): Field Notes new-entry sheet (Note box, `#sheet`) rests on the keyboard with its box visible; the search-select picker sheet rests on the keyboard; a panned visual viewport (offsetTop 120) puts the sheet bottom on the visual viewport bottom and its top inside it; a keyboard-sized shrink with no box focused changes nothing; after the keyboard closes `<html>` is clean (no class, no vars).

Animation: sampled each frame: opening the sheet bottom goes 820 → 745 → 586 → 535 → 522 → 512 → 508 (smooth ease-out, 11 in-between frames, never backwards); closing goes 508 → 583 → 742 → 793 → 811 → 816 → 820 (same curve, 10 in-between frames). Samples: `walk/anim-samples.txt`.

Files, all under `/workspace/home-redesign/consistency/2.564.0/walk/`:
- `main-demo-*` = 2.563.0 (the bug); `fix-demo-*` and `fix-local-*` = 2.564.0, numbered `-1-before-no-keyboard`, `-2-keyboard-open`, `-3-keyboard-closed`, for `a-homeowner-calendars` and `b-idle-plan-ahead`.
- `extra-c1/c2/c3/c4-*.png`, `extra-notes.txt`, `anim-samples.txt`, `no-change-notes.txt`, `demo-fix-notes.txt`, `local-fix-notes.txt`, `demo-main-notes.txt`.
- Scripts and sim logs next to them in `/workspace/home-redesign/consistency/2.564.0/`.

## 6. Phone success check for Peter (a real iPhone; labels checked in code)

1. Open the Example or your own app on the iPhone and open a house, then the Schedule ("Calendar" door on the house page).
2. Tap **Free crews** (the chip under the Schedule tabs). The sheet is titled **Idle & Plan Ahead**. (The box shows with more than six free crews.)
3. Tap **Search idle crews…**. The keyboard comes up. Expect: the sheet slides up with it in one smooth move and its bottom edge, including the **Back** / house-name buttons, sits right on top of the keyboard. The list scrolls inside, the box stays in view above the buttons. Nothing about the sheet is hidden behind the keyboard or its up/down/checkmark bar.
4. Dismiss the keyboard (checkmark or tap the grey area). Expect: the sheet eases back down to exactly where it was before.
5. On the Schedule, tap **More** (More calendar actions), then **Homeowner calendars** (needs more than 10 houses for the box to show), tap **Type an address or name…** and repeat step 3 and 4.
6. Any other sheet with a text box (for example Field Notes' **A few words…** note box, or a crew search) should do the same.
If anything is still behind the keyboard, send me the sheet name and a screenshot with the keyboard up.

## 7. Choices left for Peter

- With the keyboard up on a short sheet that has a long intro paragraph (Homeowner calendars), the list area is small (about two rows) because the intro text still shows. Hiding the intro text while typing would give the list more room; I did not change that without asking.
- The sheet bottom edge sits flush on the keyboard (like iOS's own sheets). Say if you want a small visible gap instead.
- Tablets and landscape phones are left as today.

## 8. CI

Filled in after the push (head SHA and the three check conclusions: engines, ritual, gitleaks). See the end of this file on disk, or the PR.
