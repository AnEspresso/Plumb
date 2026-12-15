#!/usr/bin/env node
/* Tests for scripts/autoMerge.js: merge a Claude pull request by itself only when it is safe AND every
 * check is green on the exact head commit, checked twice (the second time right before merging).
 * A fake gh holds a little pretend GitHub. No network. Run: node scripts/harness-tests/autoMerge.test.js
 */
'use strict';
const am = require('../autoMerge.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const SHA = 'a'.repeat(40);
const SHA2 = 'b'.repeat(40);
const green = () => [{ name: 'gitleaks', status: 'completed', conclusion: 'success' }, { name: 'guard', status: 'completed', conclusion: 'success' }];

/* A pretend GitHub. Override any field; `hook(callNo, world)` can change it between calls. */
function world(over) {
  const w = Object.assign({
    head: SHA, headRef: 'claude/fix-thing-1', headRepo: 'o/r', base: 'main', draft: false, state: 'open', labels: [], mergeable: true, mergeable_state: 'clean',
    files: [{ filename: 'TOOLS.md' }], diff: 'diff --git a/TOOLS.md b/TOOLS.md\n--- a/TOOLS.md\n+++ b/TOOLS.md\n@@ -1 +1 @@\n+Plain words.\n',
    checks: green(), statuses: [], changedFiles: 1, calls: [], merged: null, hook: null, broken: null, mergeFails: false,
  }, over || {});
  let n = 0;
  w.gh = (args) => {
    const line = args.join(' ');
    w.calls.push(line);
    n++;
    if (w.hook) w.hook(n, w);
    if (w.broken && w.broken.test(line)) throw new Error('api down');
    const pull = () => ({ number: 7, html_url: 'https://github.com/o/r/pull/7', state: w.state, draft: w.draft, mergeable: w.mergeable, mergeable_state: w.mergeable_state, changed_files: w.changedFiles,
      head: { sha: w.head, ref: w.headRef, repo: { full_name: w.headRepo } }, base: { ref: w.base }, labels: w.labels.map((name) => ({ name })) });
    if (/^api repos\/o\/r\/commits\/[0-9a-f]+\/pulls/.test(line)) return JSON.stringify(w.noPr ? [] : [pull()]);
    if (/^api repos\/o\/r\/pulls\/7\/files/.test(line)) return JSON.stringify(w.files);
    if (/^api repos\/o\/r\/pulls\/7 -H Accept: application\/vnd\.github\.diff/.test(line)) return w.diff;
    if (/^api repos\/o\/r\/pulls\/7$/.test(line)) return JSON.stringify(pull());
    if (/\/check-runs/.test(line)) return JSON.stringify({ total_count: w.checks.length, check_runs: w.checks });
    if (/\/status$/.test(line)) return JSON.stringify({ statuses: w.statuses });
    if (/^pr merge/.test(line)) { if (w.mergeFails) throw new Error('not mergeable'); w.merged = line; return ''; }
    throw new Error('unexpected gh call: ' + line);
  };
  return w;
}
const go = (w, env) => { const out = {}; const logs = []; const code = am.run(Object.assign({ REPO: 'o/r', HEAD_SHA: SHA }, env || {}), { gh: w.gh, write: (k, v) => { out[k] = v; }, log: (m) => logs.push(m) }); return { code, out, logs, log: logs.join('\n') }; };
const merges = (w) => w.calls.filter((c) => /^pr merge/.test(c));

/* ---- the happy path ---- */
{
  const w = world(); const r = go(w);
  t('a safe PR with every check green merges, once', r.code === 0 && merges(w).length === 1 && r.out.merged === 'true' && r.out.pr === '7');
  t('the merge is a squash pinned to the exact head commit, nothing more', w.merged === `pr merge 7 --repo o/r --squash --match-head-commit ${SHA}`, w.merged);
  t('the merge never uses admin, auto or delete-branch', !/--admin|--auto|--delete-branch/.test(w.merged));
  t('it says what it looked at', /TOOLS\.md/.test(r.log) || r.out.files === 'TOOLS.md', r.log);
}

/* ---- who is eligible ---- */
const noMerge = (label, over, env, re) => { const w = world(over); const r = go(w, env); t(`no merge: ${label}`, r.code === 0 && merges(w).length === 0 && r.out.merged !== 'true' && (!re || re.test(r.log)), r.log); };
noMerge('no pull request for this commit', { noPr: true }, null, /no .*pull request/i);
noMerge('a branch that is not claude/', { headRef: 'feature/x' }, null, /claude\//);
noMerge('a claude/wip- backup branch', { headRef: 'claude/wip-thing' }, null, /claude\//);
noMerge('a fork', { headRepo: 'someone/r' }, null, /this repository|fork/i);
noMerge('a pull request that is not into main', { base: 'release' }, null, /main/);
noMerge('a draft', { draft: true }, null, /draft/);
noMerge('closed', { state: 'closed' }, null, /no open|not open/);
noMerge('the opt-out label no-auto-merge', { labels: ['no-auto-merge'] }, null, /no-auto-merge/);
noMerge('the hold label (kept for Peter): open, not a draft, safe and green, but labeled hold', { labels: ['hold'] }, null, /hold/);
noMerge('the hold label among other labels', { labels: ['docs', 'hold', 'tooling'] }, null, /hold/);
{
  // The hold skip has to be what stops it, not some other rule: the same pull request without the label merges.
  const w = world({ labels: ['docs'] });
  t('the same safe green pull request without the hold label still merges', go(w).out.merged === 'true');
}
noMerge('a conflict', { mergeable: false, mergeable_state: 'dirty' }, null, /conflict|mergeable/);
noMerge('the workflow_run commit is not the PR head any more', { head: SHA2 }, null, /head/);

/* ---- unsafe changes ---- */
noMerge('the app', { files: [{ filename: 'app/plumb.html' }] }, null, /app\//);
noMerge('a workflow file', { files: [{ filename: '.github/workflows/qa.yml' }] }, null, /\.github/);
noMerge('a file renamed OUT of an unsafe path (the old path counts)', { files: [{ filename: 'docs/x.md', previous_filename: 'firestore.rules' }] }, null, /rules/);
noMerge('a weakened test', { files: [{ filename: 'scripts/a.test.js' }], diff: 'diff --git a/scripts/a.test.js b/scripts/a.test.js\n--- a/scripts/a.test.js\n+++ b/scripts/a.test.js\n@@ -1 +1 @@\n-  assert.ok(a);\n' }, null, /weaker/);
noMerge('more files than could be listed', { changedFiles: 400 }, null, /files/);
noMerge('a diff that cannot be read', { broken: /vnd\.github\.diff/ }, null, /diff/);
noMerge('GitHub down while listing files', { broken: /pulls\/7\/files/ }, null, /files|could not/);

/* ---- the checks ---- */
noMerge('a required check missing (guard never ran)', { checks: [{ name: 'gitleaks', status: 'completed', conclusion: 'success' }] }, null, /guard/);
noMerge('a check still running', { checks: green().concat([{ name: 'rules', status: 'in_progress', conclusion: null }]) }, null, /running|wait/);
noMerge('a check queued', { checks: green().concat([{ name: 'rules', status: 'queued', conclusion: null }]) }, null, /running|wait/);
noMerge('a failed check that is not even required', { checks: green().concat([{ name: 'rules', status: 'completed', conclusion: 'failure' }]) }, null, /rules/);
noMerge('a cancelled check', { checks: green().concat([{ name: 'x', status: 'completed', conclusion: 'cancelled' }]) }, null, /x/);
noMerge('a timed out check', { checks: green().concat([{ name: 'x', status: 'completed', conclusion: 'timed_out' }]) }, null, /x/);
noMerge('a required check that is only skipped', { checks: [{ name: 'gitleaks', status: 'completed', conclusion: 'skipped' }, { name: 'guard', status: 'completed', conclusion: 'success' }] }, null, /gitleaks/);
noMerge('a failing legacy status', { statuses: [{ context: 'ci/other', state: 'failure' }] }, null, /ci\/other/);
noMerge('a pending legacy status', { statuses: [{ context: 'ci/other', state: 'pending' }] }, null, /ci\/other/);
noMerge('GitHub down while reading checks', { broken: /check-runs/ }, null, /could not read GitHub/);
noMerge('no checks at all', { checks: [] }, null, /gitleaks|guard/);
{
  const w = world({ checks: green().concat([{ name: 'verify-live', status: 'completed', conclusion: 'skipped' }, { name: 'n', status: 'completed', conclusion: 'neutral' }]) });
  t('skipped and neutral checks other than the required ones do not block', go(w).out.merged === 'true');
}
{
  const w = world({ checks: [{ name: 'gitleaks', status: 'completed', conclusion: 'success' }, { name: 'guard', status: 'completed', conclusion: 'success' }, { name: 'engines', status: 'completed', conclusion: 'success' }] });
  t('the required list can be changed by the workflow (REQUIRED)', go(w, { REQUIRED: 'gitleaks,guard,engines' }).out.merged === 'true' && go(world({ checks: green() }), { REQUIRED: 'gitleaks,guard,engines' }).out.merged !== 'true');
}

/* ---- re-checked at merge time ---- */
{
  const w = world({ hook: (n, wd) => { if (n === 13) wd.head = SHA2; } });
  // Whatever call number the second look makes, a head that moves before the merge must stop it.
  let moved = false;
  const w2 = world({ hook: (n, wd) => { if (wd.calls.filter((c) => /check-runs/.test(c)).length >= 2 && !moved) { moved = true; wd.head = SHA2; } } });
  const r = go(w2);
  t('a new commit pushed between the first look and the merge stops the merge', merges(w2).length === 0 && r.out.merged !== 'true', r.log);
}
{
  let flipped = false;
  const w = world({ hook: (n, wd) => { if (wd.calls.filter((c) => /check-runs/.test(c)).length >= 2 && !flipped) { flipped = true; wd.checks = green().concat([{ name: 'rules', status: 'completed', conclusion: 'failure' }]); } } });
  const r = go(w);
  t('a check that turns red between the first look and the merge stops the merge', merges(w).length === 0 && r.out.merged !== 'true', r.log);
}
{
  const w = world();
  go(w);
  t('the checks and the files are read twice (first look, then again before merging)', w.calls.filter((c) => /check-runs/.test(c)).length === 2 && w.calls.filter((c) => /pulls\/7\/files/.test(c)).length === 2);
}
{
  const w = world({ mergeFails: true }); const r = go(w);
  t('a merge GitHub refuses is reported, never retried or forced', r.code === 1 && merges(w).length === 1 && /could not merge|refused/i.test(r.log), r.log);
}
t('a bad commit id in the environment is refused before any call', (() => { const w = world(); const r = go(w, { HEAD_SHA: 'x; rm -rf /' }); return r.code === 1 && w.calls.length === 0; })());
t('a bad repository name is refused before any call', (() => { const w = world(); const r = go(w, { REPO: 'o/r; id' }); return r.code === 1 && w.calls.length === 0; })());

console.log(fails ? `\nautoMerge: FAIL (${fails})` : '\nautoMerge: PASS');
process.exit(fails ? 1 : 0);
