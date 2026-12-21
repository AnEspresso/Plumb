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

/* Peter's decisions (12/15) are numbers in one place, the ledger library, and the engine never repeats them. */
const ledger = require('../lib/longRunLedger.js');
const R = ledger.RULES;
t('Peter\'s decisions are pinned: 90 minutes left to start, 85 percent budget (15 percent reserve), Opus counted 3 times, one retry on Opus with high effort, 30 minutes of grace, at most 10 items',
  R.minLeftMin === 90 && R.budgetPct === 85 && R.opusWeight === 3 && R.maxAttempts === 2 && R.retryModel === 'claude-opus-5-6' && R.retryEffort === 'high' && R.graceMin === 30 && R.maxItems === 10, JSON.stringify(R));
const engine = read('scripts/claudeQueue.js');
if (engine !== null) {
  const code = engine.split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n');
  t('the engine never repeats a rule number (90, 85, 0.85) outside the ledger library', !/(?<![\w.])(90|85|0\.85)(?![\w.])/.test(code), (code.match(/.*(?<![\w.])(90|85|0\.85)(?![\w.]).*/) || [''])[0].trim());
  t('the engine starts a run only through claude-run.yml, one item at a time (no queueing ahead)', (code.match(/'workflow', 'run'/g) || []).length === 1 && /RUN_WORKFLOW = 'claude-run\.yml'/.test(code));
  t('the engine holds no secret and sends no alert itself (the notifier sends the digest)', !/process\.env\.(NTFY|SITEPLUMB_WORK_READY_SECRET)|ntfyPost|Bearer/.test(code));
}
t('the plan\'s rules each have a check in claudeQueue.test.js: order, the 90 minute rule, budget, one retry, stop on a limit, digest built',
  (() => { const x = read('scripts/harness-tests/claudeQueue.test.js') + read('scripts/harness-tests/claudeQueueRun.test.js'); return ['A1 order', 'A6 89 minutes', 'A10 811', 'A14 a failed run is retried once', 'A16 if the retry fails', 'A20 a usage limit stops the chain', 'B6b the digest'].every((k) => x.includes(k)); })());

/* The engine finds the run it started by its title, so claude-run.yml must carry the `label` input into run-name, and the
 * label the engine builds must be a plain token (it appears in a title and in the ledger). */
const crun = read('.github/workflows/claude-run.yml') || '';
const inputsOf = (trigger) => { const m = crun.match(new RegExp('\\n  ' + trigger + ':\\n    inputs:\\n([\\s\\S]*?)(?=\\n  [a-z_]+:|\\n[a-z-]+:)')); return m ? m[1] : ''; };
t('claude-run.yml takes a `label` input by hand and by call, and shows it in the run title (the engine finds its run by it)', /^\s{6}label:/m.test(inputsOf('workflow_dispatch')) && /^\s{6}label:/m.test(inputsOf('workflow_call')) && /^run-name:.*inputs\.label/m.test(crun));
t('claude-run.yml never uses the label inside a run: line (it is a title only)', !crun.split('\n').some((l) => /^\s*run:/.test(l) && /inputs\.label/.test(l)));
const notifySrc = read('scripts/claudeNotify.js') || '';
t('no coordinator wake for a long-run item (its label starts with lr): the digest is the one message, the Grok routine is not told per item. The ping job is gone; claude-notify.yml sends and skips an lr run title', !/^  ping:/m.test(crun) && /LONG_RUN_TITLE = \/\^Claude run lr\//.test(notifySrc) && /LONG_RUN_TITLE\.test\(/.test(notifySrc) && /^run-name:.*inputs\.label/m.test(crun))
t('the label the engine builds is a plain token: lr<ledger>-i<issue>-a<try>-<model>', /^lr\d+-i\d+-a[12]-(sonnet|opus)$/.test('lr300-i201-a1-sonnet') && /`lr\$\{state\.id\}-i\$\{it\.issue\}-a\$\{a\.attempt\}-\$\{a\.model\}`/.test(read('scripts/claudeQueue.js') || ''));

/* The rule is written down where Peter and the bots read it. */
const platform = read('PLATFORM.md') || '';
const plan = read('docs/plans/long-runs.md') || '';
t('PLATFORM.md says GitHub to ntfy is the main channel and the Grok routine is the backup', /GitHub to ntfy is the main alert channel/.test(platform) && /backup/.test(platform));
t('PLATFORM.md says no alert path may depend on WakeParent or an agent\'s next turn', /No alert path may depend on WakeParent or on an agent's next turn/.test(platform));
t('the plan carries the same rule and the build order step 5 (one 1-hour run with 2 small items first)', /No alert path may depend on WakeParent/.test(plan) && /one 1-hour run with 2 small items/.test(plan));
t('PLATFORM.md names this test, so the rule points at its check', /longRunRules\.test\.js/.test(platform));

console.log(fails ? `\nlongRunRules: FAIL (${fails})` : '\nlongRunRules: PASS');
process.exit(fails ? 1 : 0);
