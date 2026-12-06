# 2.572.0: Keep titles clear of the iPhone status-bar edge (PM-48)

## Proven cause: iOS itself, plus our titles sitting inside it
**Mostly iOS, and our CSS only in that it put titles and buttons in the zone iOS softens.** Evidence:
1. **Peter's shots.** In `peter-2570-settings.png` the top band (clock and Dynamic Island) is crisp and flat paper, ending at about 62 pt (the iPhone's status-bar inset). Directly under it a soft fade runs down to about 110 pt, *over the dimmed page*. That fade is not in our CSS: 2.570.0 probed every fixed or sticky element in the band and found no filter, mask, gradient, opacity or backdrop-filter, and 2.570.0 removed every `backdrop-filter`. The circled words (Company/Settings tops, **Schedule**, the house title and its chevron) all sit between about 62 and 110 pt. `Calderwood Ln` crews-door title at ~86 pt, **Schedule** at ~86-107 pt, button tops at ~70-95 pt.
2. **Our 2.570.0 strip did not remove it.** `#topInset` (fixed, top 0, full width, opaque paper, inset tall) is present and shows as the flat band above the fade, but the fade sits *below* it. So the strip is not the lever.
3. **Research (third-party, not Apple documentation).** iOS 26's Liquid Glass adds a "scroll edge effect"; WebKit calls the top one the "scroll pocket". A write-up that measured it on an installed web app (rexdotsh/ios-pwa-top-blur) found the band reaches about 105 pt down on a 62 pt status bar, roughly 43 pt below the bar, that no web API controls it, and that `theme-color` and `viewport-fit` are not read by it. Its list of reports also includes azu/irodr#142 (header padded below Safari's blur) and WebKit bugs 295843, 301994, 305546. Peter's 62 -> 110 pt matches that measurement.
Chromium and WebKit on this box cannot reproduce iOS's system fade, so this cannot be shown in a screenshot here. Only a real iPhone shows the fade.

## Option taken: (B) clearance, as one shared lever
Option A (drop `viewport-fit=cover` or change the status-bar style) rejected: the write-up reports the edge code does not read `viewport-fit`, and dropping it would zero `env(safe-area-inset-bottom)` for the bottom nav. The meta stays as is.
- `--top-soft` is 0 everywhere and **48px in the installed app only** (`@media (display-mode: standalone)`).
- `--top-edge = env(safe-area-inset-top) + --top-soft`. Every top-of-screen padding or offset now uses `var(--top-edge)` instead of the bare inset: `header`, `#overview .ov-head` (builder home Company/Settings), `.ov-head`, `.sv-head` (crew and homeowner), `.hdr-sync`, `.dev-head`, `.invbar` and its close button, the photo viewer close button, the guest page, the legal-doc bar, the login page.
- Sheets and dialogs: `--sheet-room = 100dvh - --top-edge - --s-6`. `.pmodal`, `.sheet`, `.sw-sheet`, `#houseScrim .pmodal`, `.pmodal-tall` are `min(N dvh, var(--sheet-room))`, `.pmodal-scrim` padding-top is `max(--s-6, --top-edge)`, `#sheet` max-height is capped too. So no sheet top, grab handle or title (Settings, Company, Money, Field Notes, All needs, house sheet...) enters the soft zone.
- Left alone on purpose: the keyboard-open max-heights (`html.kb-open`, a transient state where height matters more) and the Example build banner (not a real account's screen).
- No backdrop-filter added; `#topInset` unchanged (still opaque `#EDE8DD`).
Cost: on the installed iPhone app, headers start 48pt lower than before, and sheets are at most 48pt shorter than before.
If a real iPhone still shows softness, the one number to raise is `--top-soft` (one line).

## Screens covered (builder, crew, homeowner; Example build, 390x844)
Builder home (Company, Settings), house sheet, house pages (Schedule, Field Notes, Money, Photos, Documents, Crews, Items, Log, Permits, Progress, Selections), Company, Settings, Field Notes, All needs, Home calendar (Schedule), Add a house; crew home; homeowner home.

## Measurement
`walk/probe.py` (Playwright/Chromium 390x844, touch). Emulation: `env(safe-area-inset-top)` rewritten to 59px (bottom 34px) in the served HTML; `@media (display-mode: standalone)` rewritten to `@media all` (Chromium cannot enter standalone mode); the Example build's `body.on-excursion` class (dark banner + 76px offset a real account never has) is removed and its banner hidden so layouts match a real account. Number = pixels from the status-bar inset to the topmost painted text or control (needs >= 44, the iOS soft edge is ~43-48pt deep). Text boxes can read ~3px above their line box, so 45 is a pass.

| screen | before (2.571.0) | after (2.572.0) |
|---|---|---|
| own/home | 0 | 48 |
| own/house | 54.2 | 83.8 |
| own/door-cal | -3 | 45 |
| own/door-field | 175.1 | 175.1 |
| own/door-money | 10.4 | 73.7 |
| own/door-photos | 0 | 48 |
| own/door-docs | 0 | 48 |
| own/door-crews | 0 | 48 |
| own/door-items | 0 | 48 |
| own/door-log | 0 | 48 |
| own/door-permits | 0 | 48 |
| own/door-progress | 0 | 48 |
| own/door-sel | 0 | 48 |
| own/company | 124.4 | 124.4 |
| own/settings | 11.7 | 74.9 |
| own/field-note | 175.1 | 175.1 |
| own/all-needs | 11.4 | 74.7 |
| own/home-calendar | -3 | 45 |
| own/add-house | 319.8 | 319.8 |
| subs/home | 0 | 48 |
| client/home | 0 | 48 |

Screens at 175+ or 319 (Field Notes, Add a house, Company) are centered dialogs, already far below the zone. `walk/before-*.png` and `walk/after-*.png` are the shots (home, house, every door, Company, Settings, Field Notes, All needs, Add a house, crew home, homeowner home). I looked at home, crews door, Settings, Money, Progress, crew home and homeowner home: titles and buttons start at ~107pt (59 + 48); sheet tops sit at ~107pt.
Walk folder: `/workspace/home-redesign/consistency/2.572.0/walk/`.
This walk proves clearance, not the fade itself.

## The check (sim.js, section "2.572.0 titles clear of the iPhone status-bar edge")
CSS-source checks: `--top-soft` is 0 and >= 44px (<= 64px) in standalone; `--top-edge` defined once as inset + `--top-soft`; no bare `env(safe-area-inset-top)` left in the CSS except `#topInset`, the `--top-edge` definition and the keyboard max-heights; each of 12 header/control rules starts below `var(--top-edge)`; `--sheet-room` and every sheet/dialog cap; no `backdrop-filter` (and no `-webkit-backdrop-filter`); `#topInset` still fixed, full width, inset tall, opaque #EDE8DD, no taps; meta unchanged; 2.568.0 openChoice, qa.js clipped-text check, 2.569.0 Field Notes i guard still present. The 2.570.0 header-padding check and the 2.554.0 dvh check were updated to the new form (same intent). No qa.js check (CI-only, cannot run here); the sim source check carries it. No `--bless`.
**Fails on 2.571.0:** new sim.js run against a clean `2da5c0a` tree: exit 1, 23 failures (all 17 new clearance checks, plus the version and cache lines and the two updated older checks). The no-blur and `#topInset` checks pass on both, as intended. Output: `walk/sim-on-2.571.0-fail.txt`.
**Passes after:** `TZ=UTC node sim.js` and `TZ=America/Detroit node sim.js` both exit 0 (3009 checks, `walk/sim-pass-*.txt`); `node subfilter.js` PASS; `app/plumb.html` == `app/index.html` (cmp). Version, `SW_CACHE_EXPECTED`, `app/sw.js` cache and the 4 sim.js assert lines are 2.572.0.

## Is this how Lauren Tan would fix it?
Yes: root cause proven from Peter's own shots and the WebKit research (iOS's fade, not our blur), one shared token instead of per-screen margins, and an automatic check that fails on 2.571.0 and passes now; honest that only a real iPhone confirms it.

## CI
Recorded in the PR after the head commit's engines, ritual and gitleaks runs finish.

## Steps for Peter (real iPhone, installed home-screen app)
1. **Fully close SitePlumb**: swipe up from the bottom to open the app switcher and swipe SitePlumb away. Then reopen it from the home screen icon. It updates itself on reopen; close and reopen once more if the version below is not new yet.
2. Check the version: tap the small gear at the bottom-left (**Open Workbench**, labelled Workbench), scroll to **Install & build**; **Version** should read `2.572.0 - Keep titles clear of the iPhone status-bar edge`.
3. On the home screen, **Company** and **Settings** should now start a little lower, with plain paper between them and the clock, and nothing soft around them.
4. Open a house: the house name and **Schedule** (open **Schedule** on the house) should sit lower and crisp. Check Progress, Money, Field Notes, Permits, Selections, Documents.
5. Tap **Settings** on the home screen: the sheet should open lower, its grab handle and **Settings** title crisp.
6. If anything is still soft, send one screenshot; the fix is raising a single number (`--top-soft`).
Only a real iPhone shows this fade; nothing on the computer can.
