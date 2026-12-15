#!/usr/bin/env node
/* Turns a labeled issue into the model, effort and brief for a Claude run.
 * claude-issue.yml runs this, then hands the result to claude-run.yml.
 *
 *   label `hard`  -> opus / high      label `small` -> sonnet / medium      otherwise sonnet / high
 *   (both on: hard wins.) The brief is the issue title and body plus a pointer to the repo's own rules.
 *
 * As a command it reads ISSUE_NUMBER, ISSUE_TITLE, ISSUE_BODY and ISSUE_LABELS (JSON) from the
 * environment, never from the command line, so issue text can never be run as shell. It writes
 * model, effort, issue and prompt to $GITHUB_OUTPUT (or to the screen when that is not set).
 */
'use strict';
const fs = require('fs');
const crypto = require('crypto');

const MAX_BODY = 20000;

function plan(issue) {
  const number = String(issue.number);
  if (!/^[0-9]{1,9}$/.test(number)) throw new Error('the issue number is not a number');
  const names = (issue.labels || []).map((l) => String(l && l.name !== undefined ? l.name : l).toLowerCase());
  let model = 'sonnet';
  let effort = 'high';
  if (names.includes('hard')) { model = 'opus'; effort = 'high'; }
  else if (names.includes('small')) { model = 'sonnet'; effort = 'medium'; }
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
