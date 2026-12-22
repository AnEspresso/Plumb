#!/usr/bin/env node
/* Turns a labeled issue into the model, effort and brief for a Claude run.
 * claude-issue.yml runs this, then hands the result to claude-run.yml.
 *
 *   label `hard`  -> opus / high      label `small` -> sonnet / medium      otherwise sonnet / high
 *   (both on: hard wins.) The brief is the issue title and body plus a pointer to the repo's own rules.
 *
 * The body may also say it on lines of their own (any case, at the very start of a line, nothing else on the line):
 *   Model: <one of MODELS>    Effort: low|medium|high    these two win over the labels and over Tier
 *   Tier: hard|normal|small   read only with no Model or Effort line and no hard or small label:
 *                             hard -> claude-opus-5-6 / high, normal -> sonnet / high, small -> sonnet / medium
 * A value that is not on the list is ignored, as if the line were not there. So is a line inside an HTML comment.
 *
 * As a command it reads ISSUE_NUMBER, ISSUE_TITLE, ISSUE_BODY and ISSUE_LABELS (JSON) from the
 * environment, never from the command line, so issue text can never be run as shell. It writes
 * model, effort, issue and prompt to $GITHUB_OUTPUT (or to the screen when that is not set).
 */
'use strict';
const fs = require('fs');
const crypto = require('crypto');
// The lists claude-run.yml accepts, kept once (claudeIssuePlan.test.js holds them to the workflow).
const { MODELS, EFFORTS } = require('./lib/longRunLedger.js');

const MAX_BODY = 20000;
const TIERS = { hard: ['claude-opus-5-6', 'high'], normal: ['sonnet', 'high'], small: ['sonnet', 'medium'] };

/* The first `Key: value` line whose value is allowed, else ''. */
function bodyLine(body, key, allowed) {
  const re = new RegExp(`^${key}:[ \\t]*([A-Za-z0-9-]+)[ \\t\\r]*$`, 'gim');
  return Array.from(body.matchAll(re), (m) => m[1].toLowerCase()).find((v) => allowed.includes(v)) || '';
}

function plan(issue) {
  const number = String(issue.number);
  if (!/^[0-9]{1,9}$/.test(number)) throw new Error('the issue number is not a number');
  const names = (issue.labels || []).map((l) => String(l && l.name !== undefined ? l.name : l).toLowerCase());
  let model = 'sonnet';
  let effort = 'high';
  // Read from the whole body, before it is cut for the prompt.
  const meta = String(issue.body || '').replace(/<!--[\s\S]*?-->/g, '');
  const askedModel = bodyLine(meta, 'Model', MODELS);
  const askedEffort = bodyLine(meta, 'Effort', EFFORTS);
  const tier = bodyLine(meta, 'Tier', Object.keys(TIERS));
  if (names.includes('hard')) { model = 'opus'; effort = 'high'; }
  else if (names.includes('small')) { model = 'sonnet'; effort = 'medium'; }
  else if (tier && !askedModel && !askedEffort) [model, effort] = TIERS[tier];
  model = askedModel || model;
  effort = askedEffort || effort;
  const title = String(issue.title || '').replace(/\s+/g, ' ').trim() || `Issue ${number}`;
  let body = String(issue.body || '').trim();
  if (body.length > MAX_BODY) body = body.slice(0, MAX_BODY) + '\n\n[The issue text was cut here. Read the issue on GitHub if you need the rest.]';
  const prompt = [
    `Issue #${number}: ${title}`,
    '',
    `This brief is GitHub issue #${number}, which the repo owner labeled for you. Do what it asks, and only that.`,
    "Read the repo's standing rules first (HANDOFF.md, TOOLS.md and CLAUDE.md where they exist) and follow them.",
    'If the work touches payments or billing, Firestore data or sync, security rules, auth, or offline,',
    'stop before coding and say ESCALATE with one line why, in the pull request or your final message.',
    `End the pull request body with the line: Closes #${number}`,
    '',
    '--- the issue ---',
    `Title: ${title}`,
    '',
    body || '(The issue has no description. The title is the whole brief.)',
  ].join('\n');
  return { model, effort, issue: number, prompt };
}

function main(env) {
  let labels;
  try { labels = JSON.parse(env.ISSUE_LABELS || '[]'); } catch (e) { throw new Error('ISSUE_LABELS is not JSON'); }
  const p = plan({ number: env.ISSUE_NUMBER, title: env.ISSUE_TITLE, body: env.ISSUE_BODY, labels });
  let delim;
  do { delim = 'EOF_' + crypto.randomBytes(12).toString('hex'); } while (p.prompt.includes(delim));
  const out = `model=${p.model}\neffort=${p.effort}\nissue=${p.issue}\nprompt<<${delim}\n${p.prompt}\n${delim}\n`;
  if (env.GITHUB_OUTPUT) fs.appendFileSync(env.GITHUB_OUTPUT, out); else process.stdout.write(out);
}

if (require.main === module) {
  try { main(process.env); } catch (e) { process.stderr.write(`claudeIssuePlan: ${e.message}\n`); process.exit(1); }
}
module.exports = { plan };
