#!/usr/bin/env node
/* Tests for scripts/build-site.sh: the one place app/index.html is made.
 * Pure Node plus bash. Run: node scripts/harness-tests/buildSite.test.js   (also runs in workflow-guard.yml's harness loop)
 *
 * Why: app/index.html used to be committed as a 2 MB byte copy of app/plumb.html, so every app change was
 * shown twice and a parity check, a copy step in bump and a release check all existed to keep the two equal.
 * Now plumb.html is the only source and the build writes the served /app/index.html from it. This test is the
 * parity guarantee: it runs the real build into a temp folder and fails if
 *  1. the build fails (for example because it still expects a committed app/index.html),
 *  2. the built app/index.html is not byte for byte app/plumb.html,
 *  3. a path the live check expects (the first list in pages.yml) would not be served, including /app/ and /app/index.html,
 *  4. app/index.html is tracked by git again, or the .gitignore no longer keeps it out.
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const cp = require('child_process');
const { cleanGitEnv } = require('../lib/cleanGitEnv.js');

const ROOT = path.resolve(__dirname, '..', '..');
let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const out = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'build-site-')), '_site');
const b = cp.spawnSync('bash', [path.join(ROOT, 'scripts', 'build-site.sh'), out], { cwd: ROOT, encoding: 'utf8', env: cleanGitEnv() });
t('bash scripts/build-site.sh builds the site without a committed app/index.html', b.status === 0, (b.stdout + b.stderr).slice(-400));

const built = path.join(out, 'app', 'index.html');
const src = path.join(ROOT, 'app', 'plumb.html');
t('the built app/index.html exists', fs.existsSync(built));
t('the built app/index.html is byte for byte app/plumb.html', fs.existsSync(built) && Buffer.compare(fs.readFileSync(built), fs.readFileSync(src)) === 0);
t('the built app/plumb.html is still served too', fs.existsSync(path.join(out, 'app', 'plumb.html')) && Buffer.compare(fs.readFileSync(path.join(out, 'app', 'plumb.html')), fs.readFileSync(src)) === 0);

/* plumb.css and plumb.js are served without comments and spacing (#565, scripts/stripApp.js); scripts/harness-tests/stripApp.test.js holds the detail */
const served = (f) => path.join(out, 'app', f);
t('the built site serves the app styles (app/plumb.css), smaller than the source', fs.existsSync(served('plumb.css')) && fs.statSync(served('plumb.css')).size > 0 && fs.statSync(served('plumb.css')).size < fs.statSync(path.join(ROOT, 'app', 'plumb.css')).size);

t('the built site serves the app code (app/plumb.js), smaller than the source', fs.existsSync(served('plumb.js')) && fs.statSync(served('plumb.js')).size > 0 && fs.statSync(served('plumb.js')).size < fs.statSync(path.join(ROOT, 'app', 'plumb.js')).size);

/* every path the Publish site live check expects to answer 200 maps to a built file (a folder URL serves its index.html) */
const pages = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'pages.yml'), 'utf8');
const m = /for p in ((?:\/\S*\s+)+?)do/.exec(pages);
const paths = m ? m[1].replace(/;/g, ' ').trim().split(/\s+/).filter((p) => p.startsWith('/')) : [];
t('pages.yml lists the public paths the live check expects (including /app/ and /app/index.html)', paths.includes('/app/') && paths.includes('/app/index.html') && paths.includes('/app/plumb.css') && paths.includes('/app/plumb.js') && paths.includes('/'), JSON.stringify(paths));
for (const p of paths) {
  const rel = p.endsWith('/') ? p + 'index.html' : p;
  t('the built site serves ' + p, fs.existsSync(path.join(out, rel)) && fs.statSync(path.join(out, rel)).isFile());
}

/* the copy must not come back into git */
const tracked = cp.spawnSync('git', ['ls-files', '--', 'app/index.html'], { cwd: ROOT, encoding: 'utf8', env: cleanGitEnv() });
t('app/index.html is not tracked by git (it is built, not committed)', tracked.status === 0 && tracked.stdout.trim() === '', tracked.stdout);
const ign = cp.spawnSync('git', ['check-ignore', '-q', '--no-index', 'app/index.html'], { cwd: ROOT, env: cleanGitEnv() });
t('.gitignore keeps a generated app/index.html out of commits', ign.status === 0);

fs.rmSync(path.dirname(out), { recursive: true, force: true });
if (fails) { console.log('\n' + fails + ' check(s) failed'); process.exit(1); }
console.log('\nall build-site checks passed');
