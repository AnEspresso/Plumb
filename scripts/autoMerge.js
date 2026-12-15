#!/usr/bin/env node
/* Merge a Claude pull request by itself, only when it is safe AND every check is green on the exact head
 * commit. claude-automerge.yml runs this from main (never code from the pull request) each time a check
 * workflow finishes; the last green one merges. It decides twice, the second time right before merging,
 * and the merge itself is pinned to the commit it judged (--match-head-commit), so a push in between
 * cannot slip in. Fail closed: if GitHub cannot be read, nothing merges.
 *
 * Eligible: open, not a draft, from a claude/ branch (not claude/wip-) in THIS repository, into main,
 *   no `no-auto-merge` or `hold` label (hold keeps a pull request for Peter), no conflict, head commit equal to the commit whose checks finished.
 * Safe: scripts/safeChange.js (default deny; app, rules, functions, money, workflows, guards, versions and
 *   thresholds are never safe; a test diff that removes checks is never safe). The old path of a renamed
 *   file counts too.
 * Green: the REQUIRED checks (default gitleaks,guard) exist and succeeded, and no other check on the commit
 *   is pending, failed, cancelled or timed out.
 * Environment: REPO, HEAD_SHA, GH_TOKEN, optional REQUIRED (comma list). Writes merged, pr, url, files to
 *   $GITHUB_OUTPUT. Exit 0 = decided (merged or not), 1 = bad input or a merge GitHub refused.
 */
'use strict';
const fs = require('fs');
const { execFileSync } = require('child_process');
const { classify } = require('./safeChange.js');

const BAD = new Set(['failure', 'cancelled', 'timed_out', 'action_required', 'stale', 'startup_failure']);

function evaluate({ gh, repo, sha, number, required }) {
  const why = [];
  const no = (m) => { why.push(m); };
  let wait = false;
  try {
    // Files, diff and checks first, the pull request last, so the head we compare is the latest we saw.
    const files = [];
    let listed = 0;
    for (let page = 1; page <= 30; page++) {
      const rows = JSON.parse(gh(['api', `repos/${repo}/pulls/${number}/files?per_page=100&page=${page}`]));
      listed += rows.length;
      rows.forEach((f) => { files.push(f.filename); if (f.previous_filename) files.push(f.previous_filename); });
      if (rows.length < 100) break;
    }
    let diff;
    try { diff = gh(['api', `repos/${repo}/pulls/${number}`, '-H', 'Accept: application/vnd.github.diff']); } catch (e) { diff = null; no('the diff could not be read, so it cannot be judged safe'); }
    const cr = JSON.parse(gh(['api', `repos/${repo}/commits/${sha}/check-runs?per_page=100&filter=latest`]));
    const st = JSON.parse(gh(['api', `repos/${repo}/commits/${sha}/status`]));
    const pull = JSON.parse(gh(['api', `repos/${repo}/pulls/${number}`]));

    if (pull.head.sha !== sha) no(`the pull request head is ${String(pull.head.sha).slice(0, 7)}, not the checked commit ${sha.slice(0, 7)} (a new push, so wait for its checks)`);
    if (pull.state !== 'open') no('the pull request is not open');
    if (pull.draft) no('the pull request is a draft');
    if ((pull.labels || []).some((l) => l.name === 'no-auto-merge')) no('it has the no-auto-merge label');
    if ((pull.labels || []).some((l) => l.name === 'hold')) no('it has the hold label (kept for Peter)');
    if (pull.mergeable === false || pull.mergeable_state === 'dirty') no('it has a conflict or is not mergeable');
    if (pull.mergeable === null) { wait = true; no('GitHub has not worked out yet whether it can merge'); }
    if (pull.changed_files > listed || listed >= 3000 || listed === 0) no('more files changed than could be listed (or none)');

    if (diff !== null) {
      const s = classify({ files, diff });
      if (!s.safe) s.reasons.forEach((r) => no(`not safe to merge by itself: ${r}`));
    }

    const runs = cr.check_runs || [];
    if (cr.total_count > runs.length) no('there are more checks than could be listed');
    required.forEach((name) => {
      const mine = runs.filter((r) => r.name === name);
      if (!mine.length) { wait = true; no(`required check "${name}" has not reported on this commit`); }
      else if (!mine.every((r) => r.status === 'completed' && r.conclusion === 'success')) no(`required check "${name}" did not succeed`);
    });
    const running = runs.filter((r) => r.status !== 'completed').map((r) => r.name);
    if (running.length) { wait = true; no(`checks still running: ${running.join(', ')}`); }
    runs.filter((r) => r.status === 'completed' && BAD.has(r.conclusion)).forEach((r) => no(`check "${r.name}" ${r.conclusion}`));
    (st.statuses || []).forEach((s) => {
      if (s.state === 'pending') { wait = true; no(`status "${s.context}" is pending`); }
      else if (s.state !== 'success') no(`status "${s.context}" is ${s.state}`);
    });
    return { ok: why.length === 0, wait, why, files: files.filter((f, i) => files.indexOf(f) === i), url: pull.html_url };
  } catch (e) {
    return { ok: false, wait: false, why: [`could not read GitHub (${String(e && e.message || e).split('\n')[0]}), so nothing merges`], files: [], url: '' };
  }
}

function run(env, io) {
  const d = Object.assign({ gh: (a) => execFileSync('gh', a, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 90000, maxBuffer: 64 * 1024 * 1024 }), write: (k, v) => { if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`); else console.log(`${k}=${v}`); }, log: (m) => console.log(m) }, io || {});
  const repo = String(env.REPO || ''); const sha = String(env.HEAD_SHA || '');
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) { d.log('autoMerge: REPO is not owner/name'); return 1; }
  if (!/^[0-9a-f]{40}$/.test(sha)) { d.log('autoMerge: HEAD_SHA is not a commit id'); return 1; }
  const required = String(env.REQUIRED || 'gitleaks,guard').split(',').map((s) => s.trim()).filter(Boolean);
  d.write('merged', 'false');

  let pulls;
  try { pulls = JSON.parse(d.gh(['api', `repos/${repo}/commits/${sha}/pulls`])); } catch (e) { d.log('autoMerge: could not ask GitHub which pull request this commit belongs to; nothing merges'); return 0; }
  const open = pulls.filter((p) => p.state === 'open');
  if (!open.length) { d.log('autoMerge: no open pull request for this commit'); return 0; }
  const mine = open.filter((p) => p.base && p.base.ref === 'main' && p.head && p.head.repo && p.head.repo.full_name === repo && /^claude\//.test(p.head.ref) && !/^claude\/wip-/.test(p.head.ref));
  if (mine.length !== 1) {
    const p = open[0];
    const reason = open.length > 1 ? 'more than one open pull request for this commit' : !(p.base && p.base.ref === 'main') ? 'it is not into main' : !(p.head && p.head.repo && p.head.repo.full_name === repo) ? 'it comes from a fork or another repository (this repository only)' : 'it is not from a claude/ branch (claude/wip- backups never merge)';
    d.log(`autoMerge: skipped: ${reason}`);
    return 0;
  }
  const number = String(mine[0].number);
  if (!/^[0-9]{1,9}$/.test(number)) { d.log('autoMerge: odd pull request number'); return 1; }

  const first = evaluate({ gh: d.gh, repo, sha, number, required });
  if (!first.ok) { d.log(`autoMerge: #${number} not merged${first.wait ? ' yet' : ''}: ${first.why.join('; ')}`); return 0; }
  // Look again right before merging: a push or a check can change in the seconds between.
  const second = evaluate({ gh: d.gh, repo, sha, number, required });
  if (!second.ok) { d.log(`autoMerge: #${number} not merged, it changed while checking: ${second.why.join('; ')}`); return 0; }

  try {
    d.gh(['pr', 'merge', number, '--repo', repo, '--squash', '--match-head-commit', sha]);
  } catch (e) {
    d.log(`autoMerge: GitHub refused to merge #${number} (${String(e && e.message || e).split('\n')[0]}); nothing was forced`);
    return 1;
  }
  d.write('merged', 'true');
  d.write('pr', number);
  d.write('url', second.url);
  d.write('files', second.files.slice(0, 50).join(','));
  d.log(`autoMerge: merged #${number} (squash, ${sha.slice(0, 7)}): ${second.files.join(', ')}`);
  return 0;
}

if (require.main === module) {
  let code = 1;
  try { code = run(process.env); } catch (e) { console.log('autoMerge: failed unexpectedly: ' + String(e && e.message || e)); }
  process.exit(code);
}
module.exports = { run, evaluate };
