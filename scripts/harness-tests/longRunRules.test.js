#!/usr/bin/env node
/* The rules of the long-run build that must never drift (docs/plans/long-runs.md, section 11a, dr eggbot v2's review).
 * Pure Node, reads files as text. Run: node scripts/harness-tests/longRunRules.test.js
 *
 * Rule 2: no alert path may depend on WakeParent or on an agent's next turn. Every alert Peter needs is sent from
 * GitHub (ntfy first), and the Grok routine only adds context. Why a test and not a note: the first version of the
 * routine delivered to no one on 12/15 and three ready pull requests went unreported, so the alert path must stay
 * free of anything that needs a bot to wake.
 *
 * This file grows with the build: a file in the alert path is checked as soon as it exists, and the ones a step
 * adds are named in ALERT_FILES so a rename cannot hide them (a missing required file fails).
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (f) => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (e) { return null; } };

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };

/* Files that send or decide an alert. `required` ones must exist now; `later` ones are checked once their step lands. */
const ALERT_FILES = {
  required: ['.github/workflows/claude-notify.yml', 'scripts/claudeNotify.js', 'scripts/lib/ntfy.js', 'scripts/workReadyPing.js', 'scripts/longRunDigest.js'],
  later: ['.github/workflows/claude-queue.yml', 'scripts/claudeQueue.js', 'scripts/lib/longRunLedger.js'],
};
/* What an alert path may never lean on: a coordinator wake, or a bot answering on its next turn. */
const FORBIDDEN = /WakeParent|wake_parent|SendMessage|next[ -]turn|wait(s|ing)? for (the )?(agent|bot|coordinator|PM)|ScheduleWakeup/i;

function problemsFor(name, text) {
  const out = [];
  if (text === null) { out.push(`${name} is missing`); return out; }
  text.split('\n').forEach((l, i) => { if (FORBIDDEN.test(l)) out.push(`${name}:${i + 1} depends on a wake or an agent's next turn: ${l.trim().slice(0, 90)}`); });
  return out;
}

ALERT_FILES.required.forEach((f) => { const p = problemsFor(f, read(f)); t(`alert path: ${f} has no WakeParent and no wait for an agent's next turn`, p.length === 0, p.join(' | ')); });
ALERT_FILES.later.forEach((f) => { const x = read(f); if (x !== null) { const p = problemsFor(f, x); t(`alert path: ${f} has no WakeParent and no wait for an agent's next turn`, p.length === 0, p.join(' | ')); } });

/* The checker must catch what it is for. */
t('self-test: WakeParent in an alert file is caught', problemsFor('x.js', "wake(WakeParent, 'alert')").length === 1);
t('self-test: waiting for an agent next turn is caught', problemsFor('x.js', '// the alert goes out on the agent next turn').length === 1);
t('self-test: waiting for the coordinator is caught', problemsFor('x.js', '// waits for the coordinator to wake').length === 1);
t('self-test: a clean alert file passes', problemsFor('x.js', "await ntfyPost({ topic, push });").length === 0);

/* The rule is written down where Peter and the bots read it. */
const platform = read('PLATFORM.md') || '';
const plan = read('docs/plans/long-runs.md') || '';
t('PLATFORM.md says GitHub to ntfy is the main channel and the Grok routine is the backup', /GitHub to ntfy is the main alert channel/.test(platform) && /backup/.test(platform));
t('PLATFORM.md says no alert path may depend on WakeParent or an agent\'s next turn', /No alert path may depend on WakeParent or on an agent's next turn/.test(platform));
t('the plan carries the same rule and the build order step 5 (one 1-hour run with 2 small items first)', /No alert path may depend on WakeParent/.test(plan) && /one 1-hour run with 2 small items/.test(plan));
t('PLATFORM.md names this test, so the rule points at its check', /longRunRules\.test\.js/.test(platform));

console.log(fails ? `\nlongRunRules: FAIL (${fails})` : '\nlongRunRules: PASS');
process.exit(fails ? 1 : 0);
