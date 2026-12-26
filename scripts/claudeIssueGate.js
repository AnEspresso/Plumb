#!/usr/bin/env node
/* The gates in front of a label-started Claude run. claude-issue.yml runs this before it calls
 * claude-run.yml; if it says go=false the workflow comments and stops, no Claude run starts.
 *
 *   1. the issue was written by the repo owner (a stranger's text is never a Claude brief);
 *   2. the body follows .github/ISSUE_TEMPLATE/claude-item.md: Goal and why, Files, Done check,
 *      each with words under it;
 *   3. no label-started run began in the last 5 hours (always);
 *   4. at most one label-started run per day, unless the issue has the label `rush`.
 * Between 2 and 3: the brief must not contradict the release check (bumpRefusal below).
 * "Started" means the Claude job of an earlier claude-issue.yml run really began (a blocked or skipped
 * run does not count). If the history cannot be read, it stops rather than guess.
 *
 * Reads ISSUE_NUMBER, ISSUE_TITLE, ISSUE_BODY, ISSUE_AUTHOR, ISSUE_LABELS (JSON), OWNER, REPO, RUN_ID and
 * GH_TOKEN from the environment, never the command line. Writes go, reason, model, effort, issue and
 * prompt to $GITHUB_OUTPUT. A blocked issue gets one comment (never containing the issue text) and the
 * `claude` label taken off, so putting it back starts the check again. Exit 0 = decided, 1 = bad input.
 *
 * With --brief it checks one brief and nothing else: claude-run.yml runs that before Claude starts, so a brief
 * typed into the run form is checked too. Reads PROMPT, REPO and GH_TOKEN. Exit 0 = may start, 1 = refused.
 */
'use strict';
const fs = require('fs');
const crypto = require('crypto');
const { execFileSync } = require('child_process');
const { plan } = require('./claudeIssuePlan.js');
const { isShipped } = require('./releaseCheck.js');

const HOUR = 3600 * 1000;
const SECTIONS = [['Goal and why', /^goal\b/i], ['Files', /^files?\b/i], ['Done check', /^done\b/i]];

const labelNames = (labels) => (labels || []).map((l) => String(l && l.name !== undefined ? l.name : l).toLowerCase());

/* Plain label lines, for an issue written without markdown headings. Stricter than the heading wording,
 * because a bare "Goal:" or "Files:" is easy to write inside a sentence. */
const PLAIN = [['Goal and why', /^goal\s*(?:and|&|\/)\s*why$/i], ['Files', /^files?(?:\s+to\s+touch)?$/i], ['Done check', /^done\s+check$/i]];
const PLAIN_LINE = /^\s{0,3}(?:\*\*|__)?([^:*_\n]{1,30}?)\s*(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*)$/;

/* The parts of a brief: { lines, heads }. HTML comments are ignored. A section starts at a markdown heading
 * (## Files) or at a plain label line (Files to touch: ...) at the start of a line, not the same words in a sentence. */
function readBrief(body) {
  const lines = String(body == null ? '' : body).replace(/<!--[\s\S]*?-->/g, '').replace(/\r\n/g, '\n').split('\n');
  const heads = [];
  lines.forEach((l, i) => {
    const m = l.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (m) { heads.push({ i, title: m[1].trim(), rest: '' }); return; }
    const p = l.match(PLAIN_LINE);
    const hit = p && PLAIN.find(([, re]) => re.test(p[1]));
    if (hit) heads.push({ i, title: hit[0], rest: p[2], plain: true });
  });
  return { lines, heads };
}

const isSection = (head, name, re) => (head.plain ? head.title === name : re.test(head.title));
function headText({ lines, heads }, head) {
  const next = heads.find((x) => x.i > head.i);
  return head.rest + '\n' + lines.slice(head.i + 1, next ? next.i : undefined).join('\n');
}

/* Names of the template sections that are missing or empty, so the untouched template (only comments) counts as empty. */
function missingSections(body) {
  const brief = readBrief(body);
  return SECTIONS.filter(([name, re]) => {
    const h = brief.heads.find((x) => isSection(x, name, re));
    return !h || headText(brief, h).replace(/\s+/g, '').length < 3;
  }).map(([name]) => name);
}

/* A plain label line of any name ("Scope & guardrails:", "Done check:", "Tier: normal"): a short run of words at the start
 * of a line, then a colon. Words only, so a file line such as "scripts/x.js: change it" or "- app/plumb.js: fix" is not one.
 * This is what ends a section, so a later label line ("Scope: do NOT touch app/") is never read as part of Files. */
const LABEL_LINE = /^\s{0,3}(?:\*\*|__)?([A-Za-z][A-Za-z0-9 &'-]{0,29}?)\s*(?:\*\*|__)?\s*:\s*(?:\*\*|__)?\s*(.*)$/;

/* The text of one part of a brief: 'Goal and why', 'Files' or 'Done check'. The one reader for every script that needs a part
 * of a brief (the queue's app or not kind, the stack guardrail), so they cannot disagree about where Files ends.
 * A section starts at a markdown heading (## Files) or at a plain label line (Files to touch:) and ends at the next heading or
 * the next label line of any name. HTML comments are ignored. Returns '' when the part is not in the brief; for a plain label
 * it starts with the words on the label line itself. */
function sectionText(body, name) {
  const found = SECTIONS.find(([n]) => n === name);
  if (!found) return '';
  const lines = String(body == null ? '' : body).replace(/<!--[\s\S]*?-->/g, '').replace(/\r\n/g, '\n').split('\n');
  const bounds = [];
  lines.forEach((l, i) => {
    const h = l.match(/^\s{0,3}#{1,6}\s+(.+?)\s*#*\s*$/);
    if (h) { bounds.push({ i, title: h[1].trim(), rest: '' }); return; }
    const p = l.match(LABEL_LINE);
    if (p) bounds.push({ i, title: p[1].trim(), rest: p[2], plain: true });
  });
  const plainRe = PLAIN.find(([n]) => n === name)[1];
  const start = bounds.find((b) => (b.plain ? plainRe.test(b.title) : found[1].test(b.title)));
  if (!start) return '';
  const next = bounds.find((b) => b.i > start.i);
  return (start.rest ? start.rest + '\n' : '') + lines.slice(start.i + 1, next ? next.i : undefined).join('\n');
}

/* ---- a brief that contradicts the release check (docs/audits/2026-12-25-failure-evals.md, E4) ----
 * "Do not bump" in a brief that changes a file phones download makes a pull request that cannot pass: the release
 * check fails every app change without a bump (#496, #497, #498, #499 and #500 went red that way). */
const NO_BUMP = /\b(?:do\s+not|don['’]t|never)\s+bump(?=\s*(?:[.,;:)!"”]|$)|\s+(?:(?:the|any|this|its|app(?:['’]s)?)\s+)*(?:version|number)\b)(?![^.\n]*\bby hand\b)/im;
/* A clause that says not to (or that none is needed) is taken out before looking for one that asks. */
const BUMP_TURNED_DOWN = /\b(?:do\s+not|don['’]t|never|not\s+to|no|without(?:\s+a)?)\s+(?:run\s+`?npm\s+run\s+)?(?:(?:a|the|any|app|version|release)(?:['’]s)?\s+)*(?:re)?bump[^.;\n]*/gi;
const BUMP_ASKED = /\bnpm\s+run\s+(?:re)?bump\b|\brebump\b|\b(?:re)?bump\s+(?:(?:the|app(?:['’]s)?|its)\s+)*(?:version\b|to\s+\d)|\b(?:add|make|do|run|include|approve[sd]?)\s+(?:(?:a|the|one|this)\s+)?(?:app\s+)?(?:version|release)\s+bump\b|^\s*(?:title:\s*)?(?:release|version)\s+bump\b/im;
const APP_PATH = /\bapp\/[\w./-]+|(?<![\w./-])(?:plumb\.(?:html|css|js)|p\.(?:html|css)|p-es\.js|p-sw\.js)\b/g;

/* The files a phone downloads that the brief's Files sections name. */
function shippedFilesNamed(text) {
  const brief = readBrief(text);
  const [name, re] = SECTIONS[1];
  const named = brief.heads.filter((h) => isSection(h, name, re)).flatMap((h) => headText(brief, h).match(APP_PATH) || []);
  return [...new Set(named.map((f) => f.replace(/\.+$/, '')).map((f) => (f.startsWith('app/') ? f : 'app/' + f)).filter(isShipped))];
}

/* The issues a brief says to implement, so their text is read with it. A number only mentioned is left alone. */
function issuesToImplement(text) {
  const re = /\b(?:implement(?:s|ing)?|closes)\s+(?:(?:GitHub\s+)?issue\s+)?#(\d{1,9})\b|\b(?:do|build|finish|redo|brief\s+(?:for|in|of))\s+(?:the\s+)?(?:GitHub\s+)?issue\s+#(\d{1,9})\b/gi;
  return [...new Set(Array.from(String(text || '').matchAll(re), (m) => Number(m[1] || m[2])))].slice(0, 5);
}

/* '' when the brief may start, else why not. issues: the text of each issue the brief says to implement. Either may
 * carry the "Do not bump" line and the Files section, but only the brief itself can ask for the bump after all. */
function bumpRefusal(brief, issues) {
  const own = String(brief == null ? '' : brief).replace(/<!--[\s\S]*?-->/g, '');
  const texts = [own, ...(issues || []).map((x) => String(x == null ? '' : x).replace(/<!--[\s\S]*?-->/g, ''))];
  if (!texts.some((x) => NO_BUMP.test(x)) || BUMP_ASKED.test(own.replace(BUMP_TURNED_DOWN, ' '))) return '';
  const files = [...new Set(texts.flatMap(shippedFilesNamed))];
  if (!files.length) return '';
  const names = files.length > 1 ? `${files.slice(0, -1).join(', ')} and ${files[files.length - 1]}` : files[0];
  return `This brief says not to bump the version, but it changes ${names}. The release check fails every app change without a bump. Take that line out: npm run bump picks the number, and Peter still approves the merge.`;
}

/* The text of the issues the brief names. One that cannot be read is reported and left out: the brief is still checked. */
function issueTexts({ gh, repo, brief, self, log }) {
  return issuesToImplement(brief).filter((n) => String(n) !== String(self || '')).map((n) => {
    try { return String(JSON.parse(gh(['issue', 'view', String(n), '--repo', repo, '--json', 'body'])).body || ''); }
    catch (e) { log(`::warning::gate: could not read issue #${n}, so its text was not checked`); return ''; }
  });
}

const hoursText = (ms) => { const h = Math.floor(ms / HOUR); const m = Math.floor((ms % HOUR) / 60000); return h > 0 ? `${h} hour${h === 1 ? '' : 's'}${m ? ` ${m} min` : ''}` : `${m} min`; };

/* Pure decision. startedAt: ISO times when earlier label-started Claude jobs began. */
function decide({ now, labels, startedAt, author, owner, title, body, issues }) {
  const names = labelNames(labels);
  if (String(author || '').toLowerCase() !== String(owner || '').toLowerCase()) {
    return { go: false, reason: `This issue was written by ${author || 'someone else'}, not the repo owner (${owner}), so Claude will not run on it. Copy the brief into a new issue of your own and label that.` };
  }
  const missing = missingSections(body);
  if (missing.length) {
    return { go: false, reason: `The brief needs these parts, each with your own words under it: Goal and why, Files, Done check. Missing or empty: ${missing.join(', ')}. Edit the issue (the Claude item template shows the shape), then put the \`claude\` label back.` };
  }
  const bump = bumpRefusal(`${title || ''}\n${body || ''}`, issues);
  if (bump) return { go: false, reason: `${bump} Edit the issue, then put the \`claude\` label back.` };
  const times = (startedAt || []).map((s) => Date.parse(s)).filter((n) => Number.isFinite(n));
  const newest = times.length ? Math.max(...times) : null;
  if (newest !== null && now - newest < 5 * HOUR) {
    return { go: false, reason: `A Claude run started ${hoursText(now - newest)} ago. A new one waits until 5 hours have passed since the last start (about ${hoursText(5 * HOUR - (now - newest))} from now). Put the \`claude\` label back then.` };
  }
  const inDay = times.filter((n) => now - n < 24 * HOUR);
  if (inDay.length && !names.includes('rush')) {
    return { go: false, reason: 'One label-started Claude run per day is the limit, and one already started today. Wait until tomorrow, or add the `rush` label and put the `claude` label back to allow a second one.' };
  }
  return { go: true, reason: '' };
}

/* Start times of earlier claude-issue.yml runs whose Claude job really began, within the last 30 hours.
 * Returns null when GitHub cannot be read (the caller stops instead of guessing). */
function recentStarts({ gh, repo, now, currentRun }) {
  try {
    const since = new Date(now - 30 * HOUR).toISOString();
    const runs = JSON.parse(gh(['api', `repos/${repo}/actions/workflows/claude-issue.yml/runs?per_page=50&created=%3E%3D${since}`])).workflow_runs || [];
    const starts = [];
    for (const r of runs) {
      if (String(r.id) === String(currentRun)) continue;
      const jobs = JSON.parse(gh(['api', `repos/${repo}/actions/runs/${r.id}/jobs?per_page=100`])).jobs || [];
      jobs.filter((j) => /\/ claude$/.test(j.name || '') && j.started_at && j.conclusion !== 'skipped').forEach((j) => starts.push(j.started_at));
    }
    return starts;
  } catch (e) { return null; }
}

function realGh(args) { return execFileSync('gh', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 60000 }); }

function realWrite(k, v) {
  const text = String(v);
  if (!process.env.GITHUB_OUTPUT) { process.stdout.write(`${k}=${text}\n`); return; }
  if (!text.includes('\n')) { fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${text}\n`); return; }
  let delim;
  do { delim = 'EOF_' + crypto.randomBytes(12).toString('hex'); } while (text.includes(delim));
  fs.appendFileSync(process.env.GITHUB_OUTPUT, `${k}<<${delim}\n${text}\n${delim}\n`);
}

function main(env, io) {
  const d = Object.assign({ gh: realGh, write: realWrite, log: (m) => console.log(m) }, io || {});
  const number = String(env.ISSUE_NUMBER || '');
  if (!/^[0-9]{1,9}$/.test(number)) { d.log('gate: the issue number is not a number'); return 1; }
  const repo = env.REPO || '';
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) { d.log('gate: REPO is not owner/name'); return 1; }
  let labels;
  try { labels = JSON.parse(env.ISSUE_LABELS || '[]'); } catch (e) { d.log('gate: ISSUE_LABELS is not JSON'); return 1; }
  const now = /^[0-9]+$/.test(env.NOW || '') ? Number(env.NOW) : Date.now();
  const base = { now, labels, author: env.ISSUE_AUTHOR, owner: env.OWNER, title: env.ISSUE_TITLE, body: env.ISSUE_BODY };

  const block = (reason) => {
    d.log(`gate: stopped (${reason.split('.')[0]}.)`);
    try { d.gh(['issue', 'comment', number, '--repo', repo, '--body', `Claude did not start on this issue.\n\n${reason}`]); } catch (e) { d.log('gate: could not comment'); }
    try { d.gh(['issue', 'edit', number, '--repo', repo, '--remove-label', 'claude']); } catch (e) { d.log('gate: could not take the label off'); }
    d.write('go', 'false');
    d.write('reason', reason);
    return 0;
  };

  // Cheap checks first: no GitHub calls for a brief that is wrong anyway.
  const first = decide(Object.assign({ startedAt: [] }, base));
  if (!first.go) return block(first.reason);
  // Now the text of any issue it says to implement (the owner's brief, so this is after the author check).
  base.issues = issueTexts({ gh: d.gh, repo, brief: env.ISSUE_BODY, self: number, log: d.log });
  const starts = recentStarts({ gh: d.gh, repo, now, currentRun: env.RUN_ID });
  if (starts === null) return block('GitHub could not be asked which runs started earlier, so Claude does not start (it never guesses). Put the `claude` label back to try again.');
  const second = decide(Object.assign({ startedAt: starts }, base));
  if (!second.go) return block(second.reason);

  const p = plan({ number, title: env.ISSUE_TITLE, body: env.ISSUE_BODY, labels });
  d.write('go', 'true');
  d.write('model', p.model);
  d.write('effort', p.effort);
  d.write('issue', p.issue);
  d.write('prompt', p.prompt);
  d.log(`gate: go (${p.model}, ${p.effort})`);
  return 0;
}

/* --brief: one brief, checked before Claude starts (claude-run.yml). */
function checkBrief(env, io) {
  const d = Object.assign({ gh: realGh, log: (m) => console.log(m) }, io || {});
  const repo = env.REPO || '';
  if (!/^[A-Za-z0-9._-]+\/[A-Za-z0-9._-]+$/.test(repo)) { d.log('gate: REPO is not owner/name'); return 1; }
  const brief = env.PROMPT || '';
  const why = bumpRefusal(brief, issueTexts({ gh: d.gh, repo, brief, log: d.log }));
  if (why) { d.log(`::error::${why}`); return 1; }
  d.log('gate: the brief does not contradict the release check');
  return 0;
}

if (require.main === module) {
  let code = 1;
  try { code = process.argv[2] === '--brief' ? checkBrief(process.env) : main(process.env); } catch (e) { console.log('gate: failed unexpectedly: ' + String(e && e.message || e)); }
  process.exit(code);
}
module.exports = { missingSections, sectionText, bumpRefusal, issuesToImplement, issueTexts, decide, recentStarts, main, checkBrief };
