# 2.562.0 Fix Free crews search: RESULTS

- Branch `claude/2.562.0-free-crews-search`, version `2.562.0 - Free crews search`, cache `plumb-v2.562.0`. Tier normal.
- No Firestore rules, data, sync, auth, payment or offline code touched. Nothing published.

## Is this how Lauren Tan would fix it?
Yes. It fixes the root cause (one switch, the class, instead of two that disagree), adds an automatic check that fails on the old code, is proven in the sim (both time zones) and in a phone-size walk, and the second check is a lever that catches this whole kind of mistake, not just this box.

## Root cause (plain words)
Schedule → **Free crews** opens the **Idle & Plan Ahead** sheet. Its search box (placeholder **Search idle crews…**) was written in the page as `<input id="idleSearch" class="ov-search hide …">`. The `hide` class means `display:none`. The code that decides whether to show the box did this: `sb.style.display = idleAll.length>6 ? '' : 'none'`. Setting the inline style to an empty string just means "no inline opinion", so the class wins and the box stays hidden no matter how many crews are free. It is the same leftover-class bug that kept **Remove this booking** hidden from 2.372.0 to 2.554.0.

Reproduced on the 2.561.0 tree first (Example, 17 free crews, 390x844): `class="ov-search hide mb-2"`, inline display empty, computed display `none`, size 0 x 0. Shot: `walk/repro-main-2.561.0.png`.

## The fix
`app/plumb.html`, `renderIdleSheet()`: the class is now the one switch: `sb.classList.toggle('hide', !(idleAll.length>6))`. The old inline line is kept as a harmless clear. So the box shows when more than six crews are free (the rule that was already written) and stays hidden at six or fewer. No new wording: the existing placeholder simply becomes visible.

## Tests added (app/sim.js, section "calendar recut", 5 new checks)
1. **Free crews: no error playing the sheet.**
2. **With more than six free crews the Search idle crews box is on screen** (no `hide` class, computed display not `none`, 8 rows listed).
3. **Typing narrows the list, a miss says "No idle crews match", clearing brings every crew back** (8 → 1 → 0 → 8).
4. **With six or fewer free crews the box stays hidden.**
5. **Lever:** no element that starts hidden by the `hide` class (26 of them in the markup) may be shown by `style.display=''`. It reads the page source, so the next element with this mistake fails the sim. Elements that clear or toggle the class too (like the prompt body) pass.

### Fail on main, pass after fix (no --bless)
Same new `sim.js` run against an untouched `git archive origin/main` tree (2.561.0 `index.html`), `TZ=UTC node sim.js`: `sim-main-2.561.0.out`
- `x 2.562.0 Free crews: with more than six free crews the Search idle crews box is on screen  [{"hide":true,"shown":false,"inline":""} rows 8]`
- `x 2.562.0 lever: ... [holes: idleSearch of 26]`
- plus the four version asserts (expected, that tree says 2.561.0). 2874 checks, 6 FAIL.

On the fixed tree: `TZ=UTC node sim.js` and `TZ=America/Detroit node sim.js` both **2880 checks, PASS: all lifecycles, sync matrices and fuzz hold** (`sim-utc.out`, `sim-detroit.out`). `node subfilter.js`: PASS. `cmp app/plumb.html app/index.html`: identical.

Note: `app/node_modules` in the repo is a link to a folder that no longer exists on this box (`/workspace/qadeps3`), so I installed jsdom in `/tmp/simdeps` and ran the sims with `NODE_PATH`. Nothing in the repo changed for that.

## Walk (Playwright, 390x844 @2x, touch, iPhone UA, off-machine requests blocked)
WebKit is not installed on this box, so this walk used Chrome with iPhone emulation, not WebKit. Script `walk.js`, notes and shots in `/workspace/home-redesign/consistency/2.562.0/walk/`.
- **Example** (`/app/?demo=1`, 9 free crews): **ALL PASS**. Schedule → Free crews: Idle & Plan Ahead opens, the box is on screen (302 x 48), placeholder "Search idle crews…". Typed "plumb": 9 → 1 (Ridgeline Plumbing). "zzzz": "No idle crews match". Cleared: 9 again. Shots `demo-02` … `demo-05`.
- **PR build, local** (`/app/`, Continue without an account, house added with Add a house, nine crews added): **ALL PASS**, same steps. Shots `local-02` … `local-05`.
- No page errors in either.
- Not tested: a real iPhone, WebKit, a signed-in cloud account.

## CI
See the PR (checks listed there once it is open). Local gate: sim x2 and subfilter pass as above.

## Found, not changed (Peter decides)
The new lever check found two more elements with the same hole, listed in the test as known so it passes:
- **Find a house search** (`hoSearch`, Homeowner access, meant to show when you have more than 10 houses): same bug, never shows.
- **Errors badge** (`errBadge`, in the developer Errors panel): same bug, a clay count badge that never shows. Showing it would also show "0" when there are no errors, so I did not guess.
Say the word and I will fix `hoSearch` (a one-line change like this one) and decide `errBadge` with you.

## Phone success check (labels verified in code)
The box only shows with **more than six** free crews this month (the rule already in the code), so use a builder account with seven or more crews.
1. Settings shows **2.562.0**.
2. Open a house → tap **Schedule** → tap the **Free crews** tab (it is in the row of tabs at the top of the Schedule).
3. The sheet **Idle & Plan Ahead** opens. Under its title there is now a box reading **Search idle crews…**. Before this release there was no box.
4. Type part of a crew name or trade (for example "plumb"): the list under **Open schedules — <month>** narrows. Type something that matches nothing: it says **No idle crews match "…".**
5. Clear the box: every crew is back. Tap **Back** to leave (the foot shows **Back** and your street).
6. With six or fewer free crews there is no box, as before.
