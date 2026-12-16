# Launch readiness audit: security, what each role can see, and data loss

Date: 2026-12-16. Branch `duet/launch-readiness-security-2026-12-16`, from main `3970771` (app 2.593.0). Audit only: this file is the only change. Nothing live was read or written, no rules were published, nothing was deployed.

## What the earlier audits already cover, and how this one differs

Break-it runs 1 and 3 (`RESULTS-BREAKIT-RUN1-PRIVACY.md`, `RESULTS-BREAKIT-RUN3-SECURITY.md`) did an adversarial read of the rules, Cloud Functions and workflows, and their fixes are on main: S1 and S3 (2.575.0, crews and homeowners join only by invite, notes are theirs by sign-in), S2, S5 to S8 (PRs #210, #213 to #216), F1 (main-only workflows, #207), L1 (push token on sign-out), and the site-private move (2.581.0 and 2.582.0, #197 and #198: gate code, homeowner phone, crew contacts and new member emails off the house record). Run 4 covers offline and keep-both, run 5 and `docs/customer-check.md` the customer-facing sweep, `BOOK-WALK.md`, `GOLD-RC.md` and `RESULTS-IPHONE-LAYOUT-CHECK.md` the screens. None of them looked at what the app does with text and ids that another person wrote (script injection), at what a builder teammate can permanently delete, or at backups and restore. This file starts there, then rechecks the run 1 and run 3 items that were left open (L2 to L7, the photos listing), because those are still open on main today.

## How the evidence was gathered

- `npm ci` (with `PUPPETEER_SKIP_DOWNLOAD=1`, no browser needed): ok.
- `npm run suppressions`: ok (no new empty catch; 1,898 empty catches in the baseline).
- `npm run harness`: ok, exit 0.
- `node scripts/workflowGuard.test.js`: PASS.
- `npm run rules` (Firestore and Storage emulators, project `demo-plumb-rules`, no login): all 1,228 Firestore invariants and 22 gap lines pass. 46 Storage lines fail on this box only, every one with the same emulator error (`storage.rules line [25] ... Null value error`): the local Storage emulator could not read Firestore from inside the rules. CI's Rules workflow is the place to trust for Storage.
- Two scratch probes outside the repo (`/tmp/probe`): one against the Firestore emulator with the repo's `firestore.rules`, one that boots the real `app/plumb.html` in jsdom (the same boot `sim.js` uses). Their output is quoted where used. `npm run sim` was not run, as asked.

Labels: **Confirmed** means a command, probe or exact line shows it. **Suspected** means read from code or docs only.

## Findings

### F1. A crew or homeowner can run their own code inside the builder's app (stored script injection)

- **What a real user would hit.** Nothing they can see, until it is used. A crew (or a homeowner) who writes a note straight to the server, not through the app, can put code in the note's id or its photo address. Then:
  1. The builder opens the house and taps **Issues** (or **Photos**, the feed, or a crew packet list).
  2. The app draws that note. Its photo address closes the `<img>` tag early and adds an `onerror` script, which runs at once. Its id runs when the builder taps the row.
  3. The script runs as the builder: it can read every invoice, payment and cost on every house the builder runs, send invites, delete records, export to QuickBooks, and copy the builder's sign-in from the phone.
- **Role affected.** Builder (and any teammate). Written by a crew or homeowner.
- **Place.** House (Field Notes, Issues, Photos), office (feeds that draw notes).
- **Launch blocker.** Yes. **Severity:** High. **Confirmed.**
- **Evidence.**
  - Rules let it in (emulator probe on the repo's `firestore.rules`): `crew creates a note whose id and photo address carry script -> allowed`, `homeowner creates the same kind of note -> allowed`. Nothing in the rules checks `data.id` against the record id or the type of `photoUrl` (`firestore.rules:961-981`, `ownNewOk`, `clientItemNewOk`; no `recordId` match for `items` or `logs`).
  - The pull stores the record exactly as written: `app/plumb.html:13602` (`const rec=d.data`) then `:13633` (`p[c.f].push(nr)`). The row is keyed by `String(r.id)`, so a `data.id` unlike the document id is simply added.
  - The app draws them raw: `app/plumb.html:6658` `thumbHTML` writes `<img src="${u}">` with `it.photoUrl` (`:6655`); `:6731-6732` `id="issue-${it.id}"` and `onclick="openRecord(${it.id})"`; `:6726` `onclick='openLightbox(${it.id})'`; the same `openRecord(${it.id})` at `:20147`, `:22686-22690`, `:24516`.
  - jsdom on the real app (builder session, the record as the pull stores it, Issues drawn): `issue row onclick: openRecord(1);window.__pwnId=1;//)`, `img attributes: src=x | onerror=window.__pwnImg=1`, `script ran from the id: true  script ran from photoUrl: true`.
  - Also worth knowing: `esc()` (`:6659`) is safe in HTML text but not inside a JavaScript string in an `onclick` attribute, because the browser turns `&#39;` back into `'` before the script runs. Many `onclick="f('${esc(x)}')"` calls rely on it. Today those carry ids builders write, so they are not reachable by a crew, but the next one may be.
- **Files.** `firestore.rules` (records match), `app/plumb.html` (`thumbHTML`, `photoSrc`, every `openRecord(${it.id})` / `openLightbox(${it.id})`, the pull at `Sync` records listener).
- **Suggested fix (brief for Peter: rules and sync).** Two layers, both needed, because the app copy alone can be skipped by a script and the rules alone do not cover old records already on the server.
  1. App (one PR, bump): on every pull, keep a record only if `String(rec.id) === doc.id`, and drop `photoUrl`, `fileUrl` unless they start with `https://firebasestorage.googleapis.com/` (or are `blob:` made on this phone). Draw ids through one helper that quotes them as JSON (`JSON.stringify(String(id))` then `esc`), never bare. Make `thumbHTML` set `src` with `esc(u)`.
  2. Rules (separate PR, Peter publishes): for `items` and `logs`, a crew or homeowner create needs `recNew().id == recordId` (or its number form, matching how the app keys records) and, if present, `photoUrl is string && photoUrl.matches('^https://firebasestorage[.]googleapis[.]com/.*')`.
- **Acceptance test that fails first.** A sim section that pushes a pulled record `{id:"1);window.__x=1;//", photoUrl:'x" onerror="window.__y=1'}` into a builder's house, draws Issues, Photos and the feed, fires `error` on every `img` and clicks every row, and asserts `window.__x` and `window.__y` stay unset (both are set on 2.593.0, per the probe). Plus a `rulescheck.js` INV: a crew note with `data.id != recordId` is DENIED, and one with a non-Storage `photoUrl` is DENIED.
- **Tier.** Hard (sync, rules, auth impact).
