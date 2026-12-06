# 2.570.0: No blur and nothing under the clock

## Proven cause (it is NOT iOS)
Peter's three screenshots (Schedule, builder home, Progress) are crisp: no blur at the top of any of them. What he sees is the app's own sheet scrims. Every open sheet (house sheet, Settings, Company, Field Notes, Money, All needs, Add a house...) leaves the page behind it visible above the sheet, and the app laid a `backdrop-filter: blur(3px/6px)` over that whole page. The wording at the top of the screen (SitePlumb, Company, Settings, the house name) is therefore smeared whenever a sheet is open.

Elements (app/plumb.html at 2.569.0): `.scrim` (blur 3px, but computed 6px in the probe's top band), `.sheet-scrim` (6px), `.ss-scrim` (6px), `.pmodal-scrim` (6px, used by the house, Settings, Company, Money, All needs, Add a house sheets), and `#devDot` (6px, the owner gear dot). Probed with Chromium at 390x844, safe-area emulated by rewriting `env(safe-area-inset-top)` to 59px and bottom to 34px in the served HTML.

Ruled out: no top-bar blur, no filter/mask/opacity/gradient overlay on any fixed or sticky element in the band. `header` has a paper-to-transparent gradient, but only at the header's own bottom edge and nothing scrolls under it. `.pick-list` has a bottom fade mask only. `body::before` is a 1% grain overlay, not blur. Every scroll container on every screen starts at y=118 or lower (the page is a fixed-height flex column, headers outside the scrollers), so with a 59px inset no text ever sits under the clock (painted text in the top 59px band: none on any screen after scrolling every scroller 260px).

## Screen x role (390x844, inset 59px, scrolled)
| Screen | Role | Content scrolls under the inset? | Blur / fade over wording (2.569.0) | After 2.570.0 |
|---|---|---|---|---|
| Builder home | builder | no (scroller top 181) | no | no |
| All houses / All needs | builder | no (118) | scrim blur 6px | none |
| House sheet | builder | no (171) | scrim blur 6px | none |
| Progress, Permits, Documents, Photos, Crews, Log, Selections (house pages) | builder | no (157) | no (full page) | none |
| Items | builder | no | no | none |
| Schedule / Calendar (home) | builder | no (181) | no | none |
| Money | builder | no (165) | scrim blur 6px | none |
| Field Notes | builder, crew, homeowner | no | scrim blur 6px | none |
| Settings | builder | no (118) | scrim blur 6px | none |
| Company | builder | no (181) | scrim blur 6px | none |
| Add a house | builder | no | scrim blur 6px | none |
| Crew home | crew | no (186) | no | none |
| Homeowner home | homeowner | no (186) | no | none |
All on the Example build (`/app/?demo=1`).

## Fix
1. Sheets dim only. No `backdrop-filter` anywhere in app CSS. Dim raised a little so a sheet is still clearly on top: .scrim .34 to .45, .sheet-scrim .38 to .5, .ss-scrim and .pmodal-scrim .55 to .6.
2. `#devDot` is a solid dark dot (#15130F), no blur.
3. New opaque Refined Paper strip `#topInset` (fixed, top 0, full width, height `env(safe-area-inset-top)`, #EDE8DD, pointer-events none, z-index `--z-inset:90`: above page content, below nav scrim 100, sheets 200, lightbox and tour 400). It is defensive: today nothing scrolls under the clock, but this makes it impossible later (and on iOS overscroll). Zero height off iPhone. No header padding changed, no layout moved.
4. Tour orb glow `filter:blur(.5px)` left as is: it blurs only the orb itself (not what is behind it), decoration during the tour only. The check allow-lists exactly that.

## Check (sim.js, section "2.570.0 no blur, nothing under the clock")
CSS-source checks: no `backdrop-filter` in any style block; the only `filter:blur` is the tour orb; each of the four scrims still has a dim rgba background and no blur; devDot opaque; `#topInset` rules (fixed/top 0/left 0/right 0/height env inset/#EDE8DD/pointer-events none/z-index token below nav and sheet); element right after `<body>`; header padding untouched; 2.568.0 openChoice, qa.js clipped-text check and 2.569.0 Field Notes i guard still present. I added the new `inset` token to the older "CSS z-index is only named tokens" check (still bans raw numbers). No qa.js check added (CI-only, cannot run locally; the sim.js source check carries it).
Fail on main: new sim.js run against the 2.569.0 tree: exit 1, 14 failures including no-backdrop-filter (`backdrop-filter:blur(3px) | ... blur(6px)`), all four scrims, devDot, all four strip checks. Output: walk/sim-on-2.569.0-fail.txt.
Pass after: `TZ=UTC node sim.js` and `TZ=America/Detroit node sim.js` both exit 0 (2977 checks); `node subfilter.js` PASS; app/plumb.html == app/index.html (cmp). No --bless.

## Decisions (recommended option taken)
- Scrims dim-only (recommended; Peter wants no blurred wording anywhere). Alternative was keeping a lighter 3px blur: rejected.
- devDot solid (recommended). Tour orb glow kept (decoration on the orb, not over text).
- Strip colour is Refined Paper #EDE8DD (one value, matches the iPhone theme-color).

## Is this how Lauren Tan would fix it?
Yes: root cause proven (the scrim blur, not iOS), an automatic check that fails on 2.569.0 and passes now, and a lever (the strip and a no-blur rule) rather than a workaround.

## Walk shots
`/workspace/home-redesign/consistency/2.570.0/walk/` : `before-*` (2.569.0) and `after-*` (2.570.0) for every screen in the table, plus `*-sheet-open-fieldnote.png` for builder (`before-sheet-open-fieldnote.png`/`after-sheet-open-fieldnote.png`), crew and homeowner (before: blurred SitePlumb/Company/Settings behind the sheet; after: sharp, only dimmed). Probe scripts and JSON are in the same folder. Viewing limits: Chromium with emulated inset, not a real iPhone.

## CI
First head `8e53c82ffa27efa7bcf8b42d898205aff8d2c153`: engines pass, gitleaks pass, ritual fail only on pixel baselines `02-exit-fork` (4.37%) and `08-job-cost-report` (4.85%). I looked at the CI DIFF images: only the page behind the open sheet, which used to be blurred and is now sharp and dimmed (plus the solid gear dot on the cost report). Those two baselines were then replaced with the CI-rendered shots from run 47692022940 (artifact qa-shots). Not `--bless` locally, so the pixels match ritual Chrome.
Final head SHA and the three check conclusions are recorded after this commit's CI finishes.

## Steps for Peter (iPhone, installed home-screen app)
1. Close SitePlumb fully (swipe it away in the app switcher) and open it again from the home screen. It updates itself on reopen; open it once more if it still looks the same.
2. Optional version check: tap the small gear dot at the bottom-left (the Workbench), scroll to **Install & build**; **Version** should read 2.570.0 - No blur and nothing under the clock.
3. On the home screen tap **Settings**: the page behind is dimmed but SitePlumb, Company and Settings at the top stay sharp.
4. Tap **Add a field note**, and tap a house name on the home list to open the house sheet: same, nothing blurred.
5. The gear dot is now solid dark.
