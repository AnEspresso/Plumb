# PM-44 · QuickBooks sandbox vs production (2.571.0)

**Is this how Lauren Tan would fix it?** Yes. Going live needed three secrets changed together, and an old sandbox connection would quietly break export after the switch. Now `QB_ENV` alone picks the Intuit host and the key pair, a connection from the other mode is ignored, and a test that runs before every functions deploy locks this in.

Branch `claude/2.571.0-qb-sandbox`, based on main 974c169 (2.570.0). Run date 2026-12-06.

---

## 1. What was verified

### Code path (connect → callback → status → export → disconnect), as of 2.570.0

| Step | Where | What it does |
|---|---|---|
| Connect | `functions/index.js` `qbConnect` | Needs a Firebase user. Writes `qbStates/{random}` {uid, ts}. Returns the Intuit authorize URL (`appcenter.intuit.com/connect/oauth2`, scope `com.intuit.quickbooks.accounting`, `client_id = INTUIT_CLIENT_ID`). |
| Callback | `qbCallback` (browser GET from Intuit) | Checks the state doc (≤10 min, deleted on use), exchanges the code at `oauth.platform.intuit.com/oauth2/v1/tokens/bearer`, stores `qb/{uid}` {realmId, tokens, expiresAt, connectedAt, `env: process.env.QB_ENV \|\| 'sandbox'`, company}. Shows "QuickBooks connected ✓" and posts `qb-connected` to the opener. |
| Status | `qbStatus` | `{connected, company, realmId, env: doc.env \|\| 'sandbox'}`. |
| Export | `qbExportCosts` → `lib/exportCosts.js` | Builder plus money gate only, `kind==='spent'` payments only, one lock per cost in `qbExports/`, an Intuit `requestid` per cost, and a `qbId` write-back. Creates a vendor per payee, a customer per street, and the accounts **Plumb Clearing** (Bank) and **Construction Costs (Plumb)** (Expense). |
| Disconnect | `qbDisconnect` | **Only deleted `qb/{uid}`. It did not revoke the token at Intuit.** |

### Was the switch already one setting? Not quite. Five gaps found on 2.570.0

1. **The keys did not follow the switch.** Intuit issues separate Development (sandbox) and Production key pairs. `INTUIT_CLIENT_ID`/`SECRET` were the only pair, so going live meant changing **three** secrets together (QB_ENV plus both keys). Flip one without the others and connect fails at Intuit with an unclear error.
2. **The label and the host could disagree.** The host used `QB_ENV === 'production'`, but the stored and displayed env was the raw `QB_ENV || 'sandbox'`. `QB_ENV=Production` (capital P) or `prod` would have used the **sandbox host** while the app said "Production"/"prod".
3. **A stale connection after the switch.** The sandbox `qb/{uid}` doc stayed. After a flip, status still said *Connected · Sandbox Company · sandbox*, and export sent sandbox tokens and realm to the production host. That fails as "token refresh failed" with a 500 error, and the toast reads "Export failed: …".
4. **Disconnect did not revoke** the Intuit token (see the decision below).
5. **The stale toast.** "Connect QuickBooks first (gear → Dev)". The gear's label is **Workbench** (`aria-label="Open Workbench"`, `title="Workbench"`), the Settings row is **Workbench** ("Storage, sync & diagnostics"), and "Dev" is only a small badge inside the panel header.

Nothing else is hardcoded. The redirect URI comes from `callbackUrl()`, which is `QB_REDIRECT_URI` or `https://us-central1-plumb-467a0.cloudfunctions.net/qbCallback`. That one URL serves both modes. The auth and token URLs are the same for sandbox and production. The client never names a host.

### Keys (no values printed anywhere)
- **GitHub secret names:** the `gh` token here cannot list secrets (HTTP 403). So I read the **last successful functions deploy log** (run 45269902691, 2026-11-23, "Write runtime .env from repo secrets" step). GitHub masks set secrets as `***`, and I classified each line without printing it:
  - `INTUIT_CLIENT_ID`: **SET** (masked)
  - `INTUIT_CLIENT_SECRET`: **SET** (masked)
  - `QB_ENV`: **UNSET** (the log shows the literal default `sandbox`)
  - `QB_REDIRECT_URI`: **not written by the workflow at all**, so the deployed functions use the default `https://us-central1-plumb-467a0.cloudfunctions.net/qbCallback`
  - `INTUIT_PROD_CLIENT_ID` / `INTUIT_PROD_CLIENT_SECRET`: did not exist before 2.571.0 (**UNSET**)
- So the live server is **sandbox** today, with development keys set. Whether those development keys are still valid at Intuit is **unknown. The firebase CLI is logged out and there is no Intuit login here, so Peter would need to confirm on his laptop.**
- Local shell: all of the above UNSET, and there is no `functions/.env` (expected).

### Tests
| Check | 2.570.0 | 2.571.0 |
|---|---|---|
| `functions/qbEnv.test.js` (new, plain node, no network) | **fails** (`qbo.qbEnv is not a function`) | **44/44 pass** |
| `node functions/runtests.js` (what the deploy runs) | not run on 2.570.0 | **11/11 files** |
| `fncheck.js` under the Firestore emulator (mock Intuit), TZ=UTC | 38/38 | **38/38** |
| `fncheck.js`, TZ=America/Detroit | **1 fail** (pre-existing: "purchase carries amount/date/vendor/customer". The test date is UTC midnight and the laptop is a day behind) | **38/38** (fncheck now pins `TZ=UTC`, the zone Cloud Functions run in) |
| `app/subfilter.js` | n/a | PASS |
| `app/sim.js` TZ=UTC | n/a | **2988 checks, PASS** |
| `app/sim.js` TZ=America/Detroit | n/a | **2988 checks, PASS** (one run done in parallel with the UTC run failed `polish-2.533.0 offline packet…`, which has nothing to do with QuickBooks; it passed when run on its own) |
| new sim section `2.571.0 QuickBooks sandbox or live is one setting` run against the 2.570.0 app | **fails** (`QB_NOT_CONNECTED is not defined`, plus the 4 version lines) | passes |

fncheck.js used to be a by-hand check only. No workflow ran it. It now runs in the **Rules suite** (`npm run fncheck`, which installs `functions/` deps and runs under the Firestore emulator). Note: `deploy-rules.yml` calls `rules.yml`, so a rules publish now also needs fncheck to pass.

### Walk (Example build, 390×844)
Shots and JSON: `/workspace/home-redesign/consistency/2.571.0/walk/` (script `qbwalk.py`, output `walk.json`). **Chrome with iPhone emulation.** WebKit could not launch: the installed `webkit-2272` does not match this Playwright, which needs `webkit-2336`. I looked at every shot.

The Example build is local-only, so the real state is `qbEligible() === false`. The connected, sandbox and live states were **stubbed in the page** (`qbEligible` and `_qbState`). No server and no Intuit were involved. Each file name says `stub`.

| Shot | Visible text |
|---|---|
| `workbench-qb-example-build-real` | Sign in live with cloud sync to connect QuickBooks. |
| `workbench-qb-stub-not-connected-sandbox` | **Connect QuickBooks** / Sandbox (test company) |
| `workbench-qb-stub-connected-sandbox` | **Connected** · Sandbox Company US 066d · Sandbox (test company) **Disconnect** |
| `workbench-qb-stub-connected-live` | **Connected** · Hollis Homes LLC · Live **Disconnect** |
| `money-more-stub-sandbox` | **Send new costs to QuickBooks** / Goes to the QuickBooks test company (sandbox), not your real books. |
| `money-more-stub-live` | **Send new costs to QuickBooks** / To Hollis Homes LLC. |
| `money-more-stub-not-connected` | (no QuickBooks row; "Download costs for your accountant" stays) |
| `toast-not-connected` | Connect QuickBooks first (Settings → Workbench) |

Earlier guards still hold. I checked them in the walk and in sim: the 2.568.0 `openChoice` white panel, the 2.568.0 qa.js "text clipped inside an ancestor" check, the 2.569.0 Field Notes i guard (sim section present), and 2.570.0's no `backdrop-filter` anywhere plus `#topInset` present.

## 2. What could not be verified, and why

- **Live Intuit sandbox walk: NOT done, and none was faked.** It is blocked because:
  - There are no QA credentials on this box (no `.secrets/`; `QA_EMAIL`/`QA_PASSWORD` exist only as GitHub secrets for CI).
  - Intuit's connect screen needs a human Intuit login (Peter's developer account owns "Sandbox Company US 066d").
  - The firebase CLI is logged out. Per the rules, I did not log in to Google, Firebase or Intuit.
  - The HANDOFF claim ("QA login connected to Intuit sandbox 'Sandbox Company US 066d'. Calderwood export: 5 sent, 4 already there, 0 failed", added by 2026-09-05) remains a **lead, not proof of today's server**. Intuit sandbox refresh tokens expire if unused for long, so that QA connection may need a fresh connect.
- **Whether the deployed development keys still work at Intuit:** unknown (above).
- **Intuit portal labels and app-review rules:** these are not in this repo, so I could not check them in code. The Intuit steps below follow Intuit's documented flow as I know it. Use whatever wording the portal shows.

## 3. What changed (2.571.0)

**Server (`functions/`)**
- `lib/qbo.js` is the only reader of `QB_ENV` and the Intuit keys:
  - `qbEnv()` is `'production'` only when `QB_ENV === 'production'` exactly, and `'sandbox'` otherwise.
  - The same switch picks the host **and** the key pair: `INTUIT_CLIENT_ID/SECRET` (sandbox) or the new `INTUIT_PROD_CLIENT_ID/SECRET` (production). There is no fallback between the pairs.
  - `keysSet()`, `statusFor(doc)` and `disconnect(db, uid)` are new.
  - `freshTokens` ignores a connection made in the other mode, so export says `not-connected`.
- `index.js`:
  - `qbConnect` returns a clear 503 when the current mode has no keys: "QuickBooks production keys are not set on the server" (the toast shows "Could not start: …").
  - `qbCallback` stores `env: qbo.qbEnv()`.
  - `qbStatus` = `statusFor`, which always reports the server's mode, and an other-mode connection counts as not connected.
  - `qbDisconnect` = **revoke at Intuit** (`developer.api.intuit.com/v2/oauth2/tokens/revoke`, best effort, 5 s), **then delete** `qb/{uid}` either way.
- New `functions/qbEnv.test.js` (runs in `npm test`, so before every functions deploy, and in the Rules suite). It locks:
  - the exact-'production' rule
  - typos staying on sandbox
  - the key pair following the switch
  - no fallback to the development keys
  - stale connections being ignored in both directions
  - revoke, then delete (and delete even when Intuit is down)
  - only `lib/qbo.js` reads `QB_ENV`, the keys, or an Intuit API host
  - the deploy workflow writes both pairs and never hardcodes `QB_ENV=production`

**Deploy (`.github/workflows/deploy-functions.yml`)**: it also writes `INTUIT_PROD_CLIENT_ID` and `INTUIT_PROD_CLIENT_SECRET` (empty until Peter adds them). `QB_ENV` is still `secrets.QB_ENV || 'sandbox'`.

**Checks**: `fncheck.js` pins `TZ=UTC`. `npm run fncheck` is new and is a step in `rules.yml`.

**App (`app/plumb.html` → `index.html`)**: Workbench **QuickBooks** line:
- Connected: **Connected** · company · **Sandbox (test company)** or **Live**.
- Not connected: **Connect QuickBooks** with the server's mode on the line below.

Money **More**, **Send new costs to QuickBooks**: the label is unchanged and a second line was added:
- sandbox: "Goes to the QuickBooks test company (sandbox), not your real books."
- live: "To {company}."

Not-connected toast: **Connect QuickBooks first (Settings → Workbench)**. A not-connected reply also refreshes the line, so the More row disappears.

Version **2.571.0 - QuickBooks sandbox or live is one setting** (PLUMB_VERSION, SW_CACHE_EXPECTED, sw.js `plumb-v2.571.0`, 4 sim lines). `app/index.html` is the same as `app/plumb.html` (`cmp` passed).

**When the PR merges**, the normal **Deploy Cloud Functions** workflow runs on its own, because `functions/**` changed (no `--force`; I did not run it). With `QB_ENV` unset, the server stays **sandbox**. The only behavior changes:
- Disconnect also revokes the token.
- Status always carries `env`.
- `QB_ENV` values other than exactly `production` can no longer give a mismatched label.

The QA sandbox connection doc (env `sandbox`) keeps working.

## 4. Decisions (recommended option first)

1. **Make the key pair follow `QB_ENV`.** **Done (recommended).** The other option, telling Peter to overwrite `INTUIT_CLIENT_ID/SECRET` with production keys at the same time he sets `QB_ENV`, keeps three moving parts and makes going back to sandbox a re-key.
2. **Disconnect revokes the Intuit token.** **Done (recommended).** Deleting only our copy left SitePlumb listed as connected inside the customer's QuickBooks, with a live refresh token at Intuit. Intuit expects apps to revoke on disconnect. Revoke is best effort: our copy is always deleted. Still open: **account deletion** (`lib/deleteAccount.js`) deletes `qb/{uid}` without revoking. That is a small follow-up, which I left alone so this pass doesn't touch account deletion.
3. **Costs already marked as sent to the *sandbox*.** **Peter decides before going live; no code change in this pass.**
   - The problem: `qbId` and the `qbExports/{site}__{cost}` lock are not tied to a company. A cost sent to the sandbox reads "Already in QuickBooks" forever and **will never send to the real company**. Calderwood (QA house) is expected to have such marks, which is fine for a test house.
   - Recommended: before flipping, run a read-only count of costs with `qbId` per house. If only test houses have them, do nothing. If a real house has them, approve a one-off repair that clears those sandbox marks and locks.
   - Longer term: stamp the company (realmId) next to `qbId` so a mark from a different company is visible. Not done here, because it changes money records.
4. **Who can connect.** Today the only **Connect QuickBooks** button is in the Workbench, which `devAllowed()` limits to the owner, the QA logins and grantees. **A paying builder cannot connect QuickBooks yet.** Per the brief, I did not move it in this pass. Recommended: decide this in the Money IA pass, before the first paying customer.
5. **Real books get new accounts.** The first live export creates **Plumb Clearing** (a *Bank* account), **Construction Costs (Plumb)** (an *Expense* account), a Customer named after the street, and a Vendor per payee. Recommended: Peter and his bookkeeper agree on this before the first live export (HANDOFF already says "sit with their bookkeeper").

## 5. Peter-only steps

Labels marked ✔ were checked in code at 2.571.0. Intuit portal wording may differ slightly; follow what the portal shows.

**A. Intuit Developer portal** (developer.intuit.com, Peter's Intuit login)
1. Open the SitePlumb app and go to **Production** keys and credentials. Complete whatever Intuit asks before it shows production keys: app details, compliance questionnaire, categories. Values you can use:
   - Host domain: `siteplumb.com`
   - Launch URL: `https://siteplumb.com/app/`
   - Disconnect URL: `https://siteplumb.com/app/`
   - End-user license (terms): `https://siteplumb.com/app/terms.html` (published by pages.yml)
   - Privacy policy: `https://siteplumb.com/app/privacy.html` (mentions QuickBooks/Intuit)
2. Under **Production → Redirect URIs**, add exactly ✔ `https://us-central1-plumb-467a0.cloudfunctions.net/qbCallback`. This is the code default. Leave the Development redirect URI as it is.
3. Scope ✔ `com.intuit.quickbooks.accounting` (Accounting).
4. **App review:** connecting your own and your customers' companies from SitePlumb needs production keys only. Intuit's App Store listing review is only needed to *list* SitePlumb on the QuickBooks App Store. **Confirm in the portal** whether it asks for an assessment before it releases the keys.
5. Copy the production **Client ID** and **Client Secret**. Do not paste them anywhere except the GitHub prompts below.

**B. GitHub secrets (laptop).** Each `gh secret set` prompts for the value, so it does not end up in shell history.
```sh
gh secret set INTUIT_PROD_CLIENT_ID     --repo AnEspresso/Plumb
gh secret set INTUIT_PROD_CLIENT_SECRET --repo AnEspresso/Plumb
# leave INTUIT_CLIENT_ID / INTUIT_CLIENT_SECRET as the development (sandbox) keys
```
When you are ready to go live (after decision 3 and the bookkeeper chat):
```sh
gh secret set QB_ENV --repo AnEspresso/Plumb --body production   # exactly lowercase "production"
gh workflow run deploy-functions.yml --repo AnEspresso/Plumb    # leave "force" off
gh run watch --repo AnEspresso/Plumb
```
To go back to sandbox:
```sh
gh secret delete QB_ENV --repo AnEspresso/Plumb
gh workflow run deploy-functions.yml --repo AnEspresso/Plumb
```
To check which secrets exist without printing them: `gh secret list --repo AnEspresso/Plumb` (names and dates only).

**C. Real login test** (Peter signed in live as himself, cloud sync on, builder with money access)
1. **Settings → Workbench ✔** → section **QuickBooks ✔**. Before connecting, the line reads **Connect QuickBooks ✔** with **Live ✔** under it. If it says **Sandbox (test company) ✔**, the deploy did not pick up `QB_ENV`. Any sandbox connection you had now shows **Connect QuickBooks** again, as designed.
2. Tap **Connect QuickBooks** → toast **Finish connecting in the QuickBooks window ✔** → sign in to Intuit and pick the real company → the page **QuickBooks connected ✓ ✔** → back in the app, toast **QuickBooks connected ✓ ✔**. The line reads **Connected ✔** · *company* · **Live ✔**.
   - If you see "Could not start: QuickBooks production keys are not set on the server" ✔, step B was missed.
3. Recommended small test: make a throwaway house, record one **$1 payment** to payee "SitePlumb test", then open **Money → More → Send new costs to QuickBooks ✔**. The second line should read "To *company*." Toasts: **Sending costs to QuickBooks… ✔** then **1 sent ✔**. In QuickBooks, find the Expense: payee "SitePlumb test", paid from Plumb Clearing, account Construction Costs (Plumb). Then delete it in QuickBooks. Deleting the payment in SitePlumb shows ✔ "This cost is already in QuickBooks. Deleting it here won’t remove it there, so delete it in QuickBooks too."
4. **Disconnect ✔** → toast **QuickBooks disconnected ✔** → the line goes back to **Connect QuickBooks** / **Live**. In QuickBooks, the connected-apps list should no longer show SitePlumb (this checks the revoke).

**What Peter must provide if the blocker is keys or login:** the Intuit production key pair (into the two GitHub secrets above), the `QB_ENV` secret at go-live, his own Intuit login for the connect screen, and decisions 3–5. To re-check sandbox first: sign in as QA (or yourself), then **Settings → Workbench → QuickBooks → Connect QuickBooks** with the sandbox company, send costs from Calderwood, and **Disconnect**.

## 6. CI / PR / version
- Version 2.571.0. PR to main titled "2.571.0: QuickBooks sandbox vs production is one setting". Not merged; the parent merges with `plumb-merge.sh`.
- This report is committed in the same commit as the code, so engines, ritual and gitleaks run on the exact head SHA.
- The PR also triggers the **Rules suite** (functions/** and package.json changed), which now includes fncheck.

**Lauren Tan:** Yes. The root cause was fixed: one switch now picks host and keys, a connection from the other mode is ignored, and the CI test makes that hard to break again.
