#!/usr/bin/env node
/* The Digest note rule, the plain-words check and the one digest Peter reads at the end of a long run.
 * Plan: docs/plans/long-runs.md, section 8 (build step 1). Plain Node, no packages, no LLM, no network.
 *
 * What it does:
 *   digestRule()   the rule the engine adds to every long-run item: end the pull request body with a short
 *                  "Digest note" block of four plain lines.
 *   parseNote()    reads that block back out of a pull request body. A missing note is { found: false }, never an error.
 *   plainLine()    a banned-word check (rebase, SHA, regex, workflow, endpoint ...). A line that fails is replaced by
 *                  the fallback "open the pull request to read it", so jargon never reaches Peter's phone.
 *   buildDigest()  from the ledger's view of a run: the digest text (the last comment on the ledger issue), the ntfy
 *                  headline (counts and a link only, never Claude's words, because the public ntfy topic is the only
 *                  password), and one JSON body for the "work ready" webhook (the same shape as the done ping).
 *
 * A missing note or a missing pull request must never stop the digest: the item shows its title, its state and a
 * link, and a line "no summary written, open it". The builder never throws on a half-filled item.
 *
 * Times are shown in Detroit time (Intl, so daylight saving is handled by the time zone data).
 */
'use strict';
const ping = require('./workReadyPing.js');

const FALLBACK = 'open the pull request to read it';
const MAX_LINE = 300;
const MAX_WEBHOOK_TEXT = 6000;
/* The four files npm run bump edits. Two pull requests that share only these are expected to overlap. */
const VERSION_FILES = ['app/plumb.html', 'app/plumb.js', 'app/sw.js', 'app/sim.js'];

/* Words a builder would not say. Whole words only, so "shallow" and "apiary" pass. */
const BANNED = ['rebase', 'rebased', 'rebasing', 'sha', 'regex', 'regexp', 'workflow', 'workflows', 'endpoint', 'endpoints', 'webhook', 'lint', 'linter',
  'refactor', 'refactored', 'refactoring', 'commit', 'commits', 'cherry-pick', 'stash', 'diff', 'yaml', 'json', 'api', 'npm', 'async', 'callback',
  'dependency', 'dependencies', 'jsdom', 'sim', 'mutex', 'null', 'undefined', 'stderr', 'stdout', 'cli', 'ci'];
const BANNED_RE = new RegExp('(?<![A-Za-z0-9-])(?:' + BANNED.join('|') + ')(?![A-Za-z0-9-])', 'i');

const clean = (s) => String(s == null ? '' : s).replace(/\s+/g, ' ').trim();

/* One line for Peter: jargon becomes the fallback, a very long line is cut at a word. */
function plainLine(text) {
  const x = clean(text);
  if (!x || BANNED_RE.test(x)) return { text: FALLBACK, replaced: true };
  if (x.length <= MAX_LINE) return { text: x, replaced: false };
  const cut = x.slice(0, MAX_LINE - 1).replace(/\s+\S*$/, '');
  return { text: cut + '…', replaced: false };
}

/* ---------------- the rule for the run ---------------- */
function digestRule() {
  return [
    'Digest note (for a long run): end the pull request body with a short block under the heading "Digest note", four plain lines, written the way a builder would say it.',
    'No code words. Do not say rebase, workflow, endpoint, regex, commit, API or the like.',
    'What changed: one or two sentences about what is different for the builder, crew or homeowner.',
    'Why: the root cause, or the benefit to the builder, crew or homeowner.',
    'Recommendation: merge, do not merge, or look first, with the reason.',
    'Your decision: one sentence, usually "Merge yes or no".',
  ].join('\n');
}

/* ---------------- reading the note back ---------------- */
const HEADING = /^\s{0,3}(?:#{1,6}\s*|\*\*\s*)Digest note\s*(?:\*\*)?\s*:?\s*#*\s*$/i;
const LABELS = [['what', /^What changed\s*:\s*(.*)$/i], ['why', /^Why\s*:\s*(.*)$/i], ['recommendation', /^Recommendation\s*:\s*(.*)$/i], ['decision', /^Your decision\s*:\s*(.*)$/i]];

function parseNote(body) {
  const out = { found: false, what: '', why: '', recommendation: '', decision: '' };
  const lines = String(body == null ? '' : body).replace(/\r\n/g, '\n').split('\n');
  const start = lines.findIndex((l) => HEADING.test(l));
  if (start < 0) return out;
  out.found = true;
  let cur = null;
  for (let i = start + 1; i < lines.length; i++) {
    const l = lines[i];
    if (/^\s{0,3}#{1,6}\s/.test(l)) break;                      // the next heading ends the note
    const hit = LABELS.map(([k, re]) => [k, l.trim().match(re)]).find((x) => x[1]);
    if (hit) { cur = hit[0]; out[cur] = clean(hit[1][1]); continue; }
    if (!l.trim()) { if (cur) break; continue; }                // a blank line after a label ends the note
    if (cur) out[cur] = clean(out[cur] + ' ' + l);              // a wrapped line continues the label above
    else break;
  }
  return out;
}

/* ---------------- time ---------------- */
function clock(ms) {
  return new Intl.DateTimeFormat('en-US', { timeZone: 'America/Detroit', hour: 'numeric', minute: '2-digit', hour12: true }).format(new Date(ms)).replace(/[  ]/g, ' ');
}
function runLabel(kind) {
  const k = clean(kind).toLowerCase();
  if (k === 'overnight') return 'Overnight run';
  const m = k.match(/^(\d+)\s*hours?$/);
  return m ? `${m[1]}-hour run` : 'Timed run';
}
const plural = (n, one, many) => (n === 1 ? one : many);

/* ---------------- the digest ---------------- */
const STATE_DONE = new Set(['ready', 'needs_you']);

function realShared(files) { return (files || []).filter((f) => !VERSION_FILES.includes(f)); }

function itemLines(it) {
  const title = clean(it.title) || `Issue ${it.issue}`;
  const pr = it.pr || null;
  const link = pr && pr.url ? ` ${pr.url}` : '';
  const head = (state) => `**${it.n}. ${title} (issue ${it.issue}). ${state}**${link}`;
  const L = [];
  const reason = it.reason ? plainLine(it.reason).text : '';
  switch (it.state) {
    case 'not_started':
      return [`**${it.n}. Not started: ${title} (issue ${it.issue}).** ${reason || 'It did not start.'}`];
    case 'waiting_limit':
      return [`**${it.n}. ${title} (issue ${it.issue}). Waiting for the limit to reset.** It stays in the list for the next run.`];
    case 'still_running':
      return [`**${it.n}. ${title} (issue ${it.issue}). Still running.**${link} Its result arrives as a normal "Ready to approve" message when it finishes.`];
    case 'limit':
      return [`**${it.n}. ${title} (issue ${it.issue}). Stopped at the Claude limit.** ${reason}`.trim()];
    default: break;
  }
  const ready = it.state === 'ready';
  L.push(head(ready ? (it.retried ? 'Ready after one fix, all checks green.' : 'Ready, all checks green.') : 'Needs your decision.'));
  const note = pr ? parseNote(pr.body) : { found: false };
  const line = (label, text) => { const p = plainLine(text); L.push(`${label} ${p.text}`); };
  if (note.found) {
    if (ready) {
      line('What changed:', note.what);
      line('Why:', note.why);
      if (it.retried) L.push('The first try failed one check. The second try, on the stronger model, fixed it.');
      line('Claude recommends:', note.recommendation);
      const dec = plainLine(note.decision);
      L.push(`Your decision: ${dec.text}${pr && pr.version ? ` Version ${pr.version}.` : ''}`);
    } else {
      L.push(`What changed: nothing is merged. ${reason || 'Claude stopped and needs you.'}`);
      line('Claude recommends:', note.recommendation);
      line('Your decision:', note.decision);
    }
  } else if (ready) {
    L.push(`What changed: no summary written, open it.${pr && pr.version ? ` Version ${pr.version}.` : ''}`);
    L.push('Your decision: merge yes or no, after you read it.');
  } else {
    L.push(`What changed: nothing is merged. ${reason || 'Claude stopped and needs you.'}`);
    if (it.retried) L.push('Claude tried twice, the second time on the stronger model.');
    L.push('Your decision: read it, then tell Claude what you want.');
  }
  return L;
}

/* The one JSON body for the "work ready" webhook: the same shape as the done ping, source long-run, status digest, the whole
 * digest as the final message (cut at a line if it is very long, with a pointer to the page). The notifier sends it. */
function webhookBody(title, url, text) {
  let hook = String(text || '');
  if (hook.length > MAX_WEBHOOK_TEXT) hook = hook.slice(0, MAX_WEBHOOK_TEXT).replace(/\n[^\n]*$/, '') + `\n(The rest is on the page: ${url})`;
  return ping.buildBody({ source: 'long-run', item: title, status: 'digest', prUrl: url || null, checks: 'none', files: [], runUrl: url || null, note: 'long run digest', finalMessage: hook });
}

function buildDigest(run) {
  const r = run || {};
  const items = Array.isArray(r.items) ? r.items : [];
  const label = runLabel(r.kind);
  const url = r.url || '';
  const limit = r.stoppedForLimit && Number.isFinite(r.stoppedForLimit.resumesAt) ? r.stoppedForLimit : null;
  const by = (s) => items.filter((i) => i.state === s);
  const ready = by('ready'); const needs = by('needs_you');
  const notStarted = by('not_started'); const waitingLimit = by('waiting_limit'); const still = by('still_running'); const limited = by('limit');
  const finished = items.filter((i) => STATE_DONE.has(i.state)).length;

  // The sentence under the title.
  const parts = [];
  if (ready.length) parts.push(`${ready.length} ${plural(ready.length, 'is', 'are')} ready to merge`);
  if (needs.length) parts.push(`${needs.length} ${plural(needs.length, 'needs', 'need')} your decision`);
  if (limited.length) parts.push(`${limited.length} stopped at the limit`);
  if (notStarted.length) parts.push(`${notStarted.length} ${plural(notStarted.length, 'was', 'were')} not started`);
  if (waitingLimit.length) parts.push(`${waitingLimit.length} waiting for the limit to reset`);
  if (still.length) parts.push(`${still.length} still running`);
  const stamp = Number.isFinite(r.finishedAt) ? r.finishedAt : Date.now();
  const title = limit ? `${label} stopped: Claude limit, resumes at ${clock(limit.resumesAt)}.` : `${label} done at ${clock(stamp)}.`;

  const text = [];
  text.push(`**${title}** ${finished} of ${items.length} ${plural(items.length, 'item', 'items')} finished.${parts.length ? ' ' + parts.join(', ') + '.' : ''}`);

  // Warnings: two pull requests that are not stacked and share a real file.
  (r.overlaps || []).filter((o) => o && !o.stacked && o.verdict === 'shares').forEach((o) => {
    const real = realShared(o.files);
    if (real.length) text.push('', `**Heads up:** items ${o.a} and ${o.b} both change ${real.slice(0, 3).join(', ')}. They are not stacked, so the second may need a catch-up after the first merges.`);
  });

  // Merge order.
  if (ready.length) {
    const order = ready.map((i) => i.n);
    const stacked = ready.filter((i) => i.stackedOn).map((i) => `item ${i.n} sits on top of item ${i.stackedOn}`);
    text.push('', `**Merge in this order: ${order.join(', then ')}.**${stacked.length ? ' ' + stacked.map((s, k) => (k === 0 ? s.charAt(0).toUpperCase() + s.slice(1) : s)).join('. ') + '.' : ''}`);
    // One merge for a stack (12/20/2026). The top of a stack already holds every item under it, so merging it alone lands
    // them all with one version. Merging them one at a time leaves each later one a version clash with main (a catch-up).
    const byN = new Map(ready.map((i) => [i.n, i]));
    ready.filter((i) => i.stackedOn && !ready.some((j) => j.stackedOn === i.n)).forEach((top) => {
      const under = []; let cur = byN.get(top.stackedOn);
      while (cur && under.length < 20) { under.unshift(cur.n); cur = cur.stackedOn ? byN.get(cur.stackedOn) : null; }
      if (!under.length) return;
      const them = `${plural(under.length, 'item', 'items')} ${under.join(' and ')}`;
      text.push('', `**One merge takes the whole stack (recommended):** item ${top.n} already carries ${them}. Merge item ${top.n} only, then close ${them}: one merge, one version, no catch-up runs. Merging them one at a time works too, and each later one then needs a short catch-up.`);
    });
    // The stack guardrail (12/20/2026, scripts/lib/stackRule.js): payments or billing, auth, rules, unapproved copy and briefs
    // marked Standalone are never stacked, so each of those is merged on its own, and after another merge it needs the short catch-up.
    ready.filter((i) => i.standalone).forEach((i) => {
      text.push('', `**On its own:** item ${i.n} is not stacked. ${plainLine(i.standalone).text} Merge it by itself. If another item merges first, it needs a short catch-up.`);
    });
  }
  if (r.warning) text.push('', `**Heads up:** ${plainLine(r.warning).text}`);

  items.forEach((it) => { text.push('', ...itemLines(it)); });

  const b = r.budget;
  if (b && Number.isFinite(b.usedPct)) {
    const reserve = Number.isFinite(b.reservePct) ? b.reservePct : 15;
    text.push('', `**Claude plan:** about ${Math.round(b.usedPct)} percent of your weekly allowance used, by our count. ${b.usedPct <= 100 - reserve ? `The ${reserve} percent reserve is untouched.` : `Part of the ${reserve} percent reserve is used.`}`);
  }
  if (url) text.push(`**Everything:** ${url}`);
  const full = text.join('\n');

  // The headline: counts and a link only.
  const hp = [];
  if (ready.length) hp.push(`${ready.length} ready to merge`);
  if (needs.length) hp.push(`${needs.length} ${plural(needs.length, 'needs', 'need')} you`);
  if (limited.length) hp.push(`${limited.length} stopped at the limit`);
  if (notStarted.length) hp.push(`${notStarted.length} not started`);
  if (waitingLimit.length) hp.push(`${waitingLimit.length} waiting for the limit`);
  if (still.length) hp.push(`${still.length} still running`);
  const headline = limit
    ? `${label} stopped: Claude limit, resumes at ${clock(limit.resumesAt)}.${hp.length ? ' ' + hp.join(', ') + '.' : ''} Tap to read.`
    : `${label} done${hp.length ? ': ' + hp.join(', ') : ''}. Tap to read.`;

  const webhook = webhookBody(clean(r.title) || label, url, full);
  return { text: full, headline, click: url, webhook, counts: { ready: ready.length, needs: needs.length, notStarted: notStarted.length, waitingLimit: waitingLimit.length, still: still.length, limited: limited.length } };
}

module.exports = { webhookBody, FALLBACK, BANNED, BANNED_RE, VERSION_FILES, digestRule, parseNote, plainLine, buildDigest, clock, runLabel, realShared };
