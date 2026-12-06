# 2.563.0 Show hidden search boxes, filter Plan ahead: RESULTS

Branch `claude/2.563.0-hide-search-plan-ahead`, version `2.563.0 - Hidden search boxes`, cache `plumb-v2.563.0`. Tier normal (no payments, Firestore, rules, auth or offline touched; no rules change, no production writes).

**Is this how Lauren Tan would fix it?** Yes: root cause fixed (the class is the one switch), the allowlist that excused the bug is gone so the automatic check fails on main and passes now, proven both ways, and a lever rather than a workaround.

## Root cause (reproduced on 2.562.0 first)
Both `hoSearch` and `errBadge` start with `class="... hide"` and `.hide{display:none}`. The code then did `style.display=''`, which only removes an inline style, so the class wins and the element stays hidden.
- `hoSearch` (Homeowner calendars, "Type an address or name…"): `openHoAccess` set `style.display=(...>10?'':'none')`. The box never showed. Reproduced on the 2.562.0 build: Playwright waited 30s to click it, "element is not visible", live element `class="mb-2 hide"` (`walk/BASE-2.562.0-demo-walk-fails.txt`).
- `errBadge` (Workbench, "Errors on this device"): only `trapError` touched it, with `style.display=''`, and nothing set it when the panel opened. It never showed, and showing it that way would have shown a "0".
- Plan ahead: `renderIdleSheet` filtered only the Open schedules list; the Plan ahead cards came straight from `calSuggestions()` unfiltered (sim on 2.562.0: typing "Ir" left 2 cards, a miss left 2 cards).
- Schedule picker titled **Find a house** (`openHomes` → `openPick`, `#ssScrim .ss-search`, `ssSearch`): it does NOT carry the `hide` class (`<div class="ss-search">`, CSS `display:flex`), so its `style.display` switch works. Left alone. A sim check pins this.

## Fix (app/plumb.html)
- `openHoAccess`: `se.classList.toggle('hide', !(houses>10))`.
- New `setErrBadge(n)`: text = count (empty at 0), toggles `hide` (shown only when n>0). Called from `trapError` and from `renderDevErrors` (so opening the Workbench shows the right count).
- `renderIdleSheet`: Plan ahead cards filtered by `sub + ' ' + specLabel(trade)` with the same query as Open schedules. When none match the Plan ahead heading and cards are hidden (no new wording). The box still appears only with more than six free crews.

## The check added (Lauren Tan lever, app/sim.js)
The 2.562.0 lever scanned every `hide`-class id for `style.display=''`, but excused `hoSearch` and `errBadge` through `KNOWN_SAME_HOLE`. That list is removed; nothing is excused now. (I briefly tried also flagging `'block'`/`'flex'`; those are fine because a real inline value beats the class, so only `''` is a hole. Left as `''` only.)
Plus behavioral sim coverage: Homeowner calendars (11 houses shown, 10 and 5 hidden, typing filters, miss, clear); Errors badge (count 2 and 1 shown, zero hidden with no text); Plan ahead (Ir leaves only Ironhill, trade filter, miss hides section, clear restores); and the ssSearch not-affected pin.

### Fail on main, pass after the fix (no --bless)
- Run on the origin/main (2.562.0) app with the new sim.js (`sim-main-2.562.0-FAILS.out`), TZ=UTC: FAIL (11). The lever fails with `holes: hoSearch,errBadge of 26`; the Homeowner, Errors badge and three Plan ahead checks fail; the other 4 are the version/cache asserts expecting 2.563.0 on the old tree.
- Run on this branch (`sim-utc.out`), TZ=UTC: `sim [index.html 2.563.0]: 2892 checks ... PASS`.
- TZ=America/Detroit (`sim-detroit.out`): 2892 checks PASS.
- `node subfilter.js`: PASS.

## Walk
Chrome with iPhone emulation (UA, touch, 390x844 @2x). WebKit is not installed here. Run on the PR build served from the worktree: Example (`/app/?demo=1`) and "Continue without an account" (local). All checks PASS in both modes, no page errors. Shots and notes in `/workspace/home-redesign/consistency/2.563.0/walk/` (`demo-*`, `local-*`, notes `.txt`, script `../walk.js`).
- (a) Homeowner calendars with 12 houses: search on screen, "Type an address or name…", typing "walk rd" 13 rows → 3, a miss leaves the All houses row, clear restores 13; at 10 houses hidden. (The Example has 10 houses and a new local account has 1, so the walk copies houses in memory to pass 10; nothing saved.)
- (b) Errors badge: zero → hidden, no "0"; 3 errors → clay badge "3"; Clear → hidden. The Workbench is owner-only, so the walk opened the panel directly.
- (c) Idle & Plan Ahead: typing "Ligh" (a Plan ahead crew) leaves Lighthouse Electric under both Open schedules (9 → 1) and Plan ahead (4 → 1); "zzzz" hides Plan ahead and shows No idle crews match; clearing restores 9 and 4. Local mode: "Iron" the same.

## CI
PR #178: engines pass, gitleaks pass, ritual pass (5m11s), verify-live skipped. Known flake: qa.js "header fits at 320px" can fail on the live weather label; re-run before chasing.

## Phone success check for Peter (labels verified in code)
1. Settings shows **2.563.0**.
2. Open a house, **Schedule**, tap **More**, then **Homeowner calendars**. **Peter can only see the "Type an address or name…" search if he has MORE THAN 10 houses** (11 or more). With 10 or fewer it stays hidden, by design. With more than 10, type part of an address; the list narrows; clear it and all houses return.
3. Schedule, **Free crews** tab, sheet **Idle & Plan Ahead**. With more than six free crews the **Search idle crews…** box shows. Type part of a crew name, for example **Ir**: both **Open schedules** and the **Plan ahead** cards narrow to that crew. A miss shows **No idle crews match "…"** and the Plan ahead heading disappears. Clear it and everything returns.
4. The Schedule **Find a house** picker (tap the middle house tab, "Find a house", has **Search…** only when it lists more than 10) is unchanged; it never had this bug.
5. Errors badge: **Settings → Workbench → Errors on this device**. The Workbench only opens for the owner (or a QA/granted login), so only Peter sees it. A clay number appears beside the heading when this device has errors; with none, no badge and no "0".
