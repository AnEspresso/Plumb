#!/usr/bin/env node
/* Tests for scripts/claudeIssueGate.js: the gates that claude-issue.yml enforces before a labeled issue
 * starts a Claude run. The workflow enforces them; nothing here is "by convention".
 * Fake gh, no network. Run: node scripts/harness-tests/claudeIssueGate.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const gate = require('../claudeIssueGate.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

const GOOD = [
  '## Goal and why', 'Dates on the house page jump a day. Crews plan from them.', '',
  '## Files', 'app/house.js, app/dates.js', '',
  '## Done check', 'A sim check fails before and passes after.', '',
].join('\n');

/* ---- the issue template ---- */
{
  const m = gate.missingSections(GOOD);
  t('template: a full brief has nothing missing', m.length === 0, m.join(','));
  t('template: an empty body is missing all three', gate.missingSections('').length === 3 && gate.missingSections(null).length === 3);
  t('template: the untouched template (only comments) is missing all three',
    gate.missingSections(fs.readFileSync(path.join(__dirname, '..', '..', '.github', 'ISSUE_TEMPLATE', 'claude-item.md'), 'utf8').replace(/^---[\s\S]*?---\n/, '')).length === 3);
  t('template: a missing Done check is named', gate.missingSections(GOOD.replace(/## Done check[\s\S]*$/, '')).join() === 'Done check');
  t('template: a heading with nothing under it is missing', gate.missingSections(GOOD.replace('app/house.js, app/dates.js', '<!-- later -->')).join() === 'Files');
  t('template: heading wording is forgiving (Goal / why, Files to touch, Done check?)',
    gate.missingSections('### Goal / why\nx is wrong\n### Files to touch\na.js\n#### Done check\nsim\n').length === 0);
  t('template: words in the text do not count as headings', gate.missingSections('Goal: fix it. Files: a.js. Done check: yes.').length === 3);
  t('template: a heading inside an HTML comment does not count', gate.missingSections('<!--\n## Goal\ntext\n## Files\ntext\n## Done check\ntext\n-->').length === 3);
}

/* ---- plain section label lines (claude-queue skipped #359-#361 over these) ---- */
{
  const miss = (b) => gate.missingSections(b).join();
  t('plain: Goal & why / Files to touch / Done check lines with text on the same line pass',
    miss('Goal & why: dates jump a day\nFiles to touch: app/house.js\nDone check: a sim check fails before and passes after') === '');
  t('plain: labels with the text on the lines below pass',
    miss('Goal and why:\nDates jump a day.\n\nFiles:\napp/house.js\n\nDone check:\nsim passes\n') === '');
  t('plain: bold labels pass', miss('**Goal & why:** dates jump\n**Files to touch:** a.js\n**Done check**: sim') === '');
  t('plain: Goal / why is accepted', miss('Goal / why: x is wrong\nFiles: a.js\nDone check: sim') === '');
  t('plain: labels and headings can be mixed', miss('## Goal and why\nx is wrong\nFiles to touch: a.js\n## Done check\nsim') === '');
  t('plain: an empty plain section is named', miss('Goal & why: x is wrong\nFiles to touch:\nDone check: sim') === 'Files');
  t('plain: a plain section followed by another label with nothing between is empty',
    miss('Goal & why:\nFiles: a.js\nDone check: sim') === 'Goal and why');
  t('plain: a missing plain Done check is named', miss('Goal & why: dates jump\nFiles to touch: a.js') === 'Done check');
  t('plain: the words mid-sentence do not count',
    gate.missingSections('Please read the Goal & why: and the Files to touch: and the Done check: before starting.').length === 3);
  t('plain: indented four spaces (code block) does not count',
    gate.missingSections('    Goal & why: x\n    Files: a.js\n    Done check: sim').length === 3);
  t('plain: a plain label inside an HTML comment does not count',
    gate.missingSections('<!--\nGoal & why: x\nFiles: a.js\nDone check: sim\n-->').length === 3);
  t('plain: a bare Goal label is not Goal and why', miss('Goal: fix it\nFiles: a.js\nDone check: sim') === 'Goal and why');
}

/* ---- the run history gates ---- */
const H = 3600 * 1000;
const NOW = Date.UTC(2026, 11, 14, 20, 0, 0);
const ago = (hours) => new Date(NOW - hours * H).toISOString();
const decide = (labels, starts, extra) => gate.decide(Object.assign({ now: NOW, labels, startedAt: starts, author: 'AnEspresso', owner: 'AnEspresso', body: GOOD }, extra || {}));
{
  t('gate: no earlier run, full brief: go', decide(['claude'], []).go === true);
  const five = decide(['claude'], [ago(2)]);
  t('gate: a run started 2 hours ago stops this one with a reason', five.go === false && /5 hours/.test(five.reason) && /2 hours/.test(five.reason), five.reason);
  t('gate: the 5 hour wait is exact: at 4h59m the 5 hour reason, at 5h01m only the daily reason',
    /5 hours/.test(decide(['claude'], [new Date(NOW - (5 * H - 60000)).toISOString()]).reason) && /per day/.test(decide(['claude'], [new Date(NOW - (5 * H + 60000)).toISOString()]).reason));
  const day = decide(['claude'], [ago(8)]);
  t('gate: one run 8 hours ago stops this one (one label-started run per day)', day.go === false && /one .*per day|per day/.test(day.reason) && /rush/.test(day.reason), day.reason);
  t('gate: the same with label rush goes', decide(['claude', 'rush'], [ago(8)]).go === true);
  t('gate: rush does not lift the 5 hour wait', decide(['claude', 'rush'], [ago(1)]).go === false);
  t('gate: a run 25 hours ago does not count', decide(['claude'], [ago(25)]).go === true);
  t('gate: rush is read without caring about case or label objects', decide([{ name: 'Claude' }, { name: 'RUSH' }], [ago(8)]).go === true);
  t('gate: several old runs and one old enough: the newest decides', decide(['claude'], [ago(30), ago(26), ago(7)]).go === false);
  t('gate: a stranger\'s issue is not run', decide(['claude'], [], { author: 'someone-else' }).go === false && /written by/.test(decide(['claude'], [], { author: 'someone-else' }).reason));
  const miss = decide(['claude'], [], { body: '## Goal and why\nx is wrong\n' });
  t('gate: a brief missing sections stops with the missing names', miss.go === false && /Missing or empty: Files, Done check/.test(miss.reason), miss.reason);
  t('gate: the template check comes first (a wrong brief is not blamed on timing)', decide(['claude'], [ago(1)], { body: '' }).reason.includes('Goal and why'));
  t('gate: every blocked answer says what to do next in plain words', [five, day, miss].every((d) => d.reason.length > 30));
}

/* ---- the history: which earlier runs really started Claude ---- */
{
  const runs = [
    { id: 11, created_at: ago(3) }, { id: 12, created_at: ago(9) }, { id: 13, created_at: ago(10) }, { id: 99, created_at: ago(0.1) },
  ];
  const jobs = {
    11: [{ name: 'gate', started_at: ago(3), conclusion: 'success' }, { name: 'run / claude', started_at: ago(2.9), conclusion: 'success' }],
    12: [{ name: 'gate', started_at: ago(9), conclusion: 'success' }, { name: 'run / claude', started_at: null, conclusion: 'skipped' }],
    13: [{ name: 'gate', started_at: ago(10), conclusion: 'success' }, { name: 'run / claude', started_at: ago(9.9), conclusion: 'failure' }],
    99: [{ name: 'gate', started_at: ago(0.1), conclusion: null }],
  };
  const calls = [];
  const gh = (args) => {
    calls.push(args.join(' '));
    if (/actions\/workflows\/claude-issue\.yml\/runs/.test(args.join(' '))) return JSON.stringify({ workflow_runs: runs });
    const m = args.join(' ').match(/actions\/runs\/(\d+)\/jobs/);
    if (m) return JSON.stringify({ jobs: jobs[m[1]] || [] });
    throw new Error('unexpected ' + args.join(' '));
  };
  const starts = gate.recentStarts({ gh, repo: 'o/r', now: NOW, currentRun: '99' });
  t('history: only runs whose Claude job actually started count (not blocked or skipped ones), and not this run', starts.length === 2 && starts.every((s) => /^2026-12-14T/.test(s)), JSON.stringify(starts));
  t('history: asks only for the last day of runs', calls.some((c) => /created=%3E%3D|created=>=/.test(c)));
  const failing = gate.recentStarts({ gh: () => { throw new Error('boom'); }, repo: 'o/r', now: NOW, currentRun: '1' });
  t('history: if GitHub cannot be read the gate stops (null), it never guesses "no earlier run"', failing === null);
}

/* ---- the whole command: env in, outputs and comments out ---- */
{
  const calls = [];
  const out = [];
  const env = (extra) => Object.assign({ REPO: 'o/r', RUN_ID: '99', ISSUE_NUMBER: '42', ISSUE_TITLE: 'Fix dates', ISSUE_BODY: GOOD, ISSUE_AUTHOR: 'AnEspresso', ISSUE_LABELS: JSON.stringify([{ name: 'claude' }, { name: 'small' }]), OWNER: 'AnEspresso', NOW: String(NOW) }, extra || {});
  const mk = (runs, jobs) => (args) => {
    const line = args.join(' ');
    calls.push(line);
    if (/actions\/workflows\/claude-issue\.yml\/runs/.test(line)) return JSON.stringify({ workflow_runs: runs });
    const m = line.match(/actions\/runs\/(\d+)\/jobs/);
    if (m) return JSON.stringify({ jobs: jobs[m[1]] || [] });
    return '';
  };
  const run = (e, gh) => gate.main(e, { gh, write: (k, v) => out.push([k, v]), log: () => {} });

  calls.length = 0; out.length = 0;
  let code = run(env(), mk([], {}));
  const o = Object.fromEntries(out);
  t('main: a good issue with no history goes, small = sonnet/medium, and nothing is commented', code === 0 && o.go === 'true' && o.model === 'sonnet' && o.effort === 'medium' && /Closes #42/.test(o.prompt) && !calls.some((c) => /issue comment|issue edit/.test(c)));

  calls.length = 0; out.length = 0;
  code = run(env({ ISSUE_BODY: 'just fix it' }), mk([], {}));
  t('main: a bad brief comments once, takes the claude label off so it can be put back, and does not go',
    code === 0 && Object.fromEntries(out).go === 'false' && calls.filter((c) => /issue comment 42/.test(c)).length === 1 && calls.some((c) => /issue edit 42.*--remove-label claude/.test(c)));

  calls.length = 0; out.length = 0;
  code = run(env(), mk([{ id: 11, created_at: ago(3) }], { 11: [{ name: 'run / claude', started_at: ago(3), conclusion: 'success' }] }));
  t('main: a run 3 hours ago blocks with a comment', Object.fromEntries(out).go === 'false' && calls.some((c) => /issue comment 42/.test(c)));

  calls.length = 0; out.length = 0;
  code = run(env(), () => { throw new Error('no network'); });
  t('main: if the history cannot be read it does not go', Object.fromEntries(out).go === 'false');

  calls.length = 0; out.length = 0;
  code = run(env({ ISSUE_NUMBER: 'x; rm -rf /' }), mk([], {}));
  t('main: a bad issue number fails the step', code !== 0 && !calls.some((c) => /rm -rf/.test(c)));

  // E5: the one reader for the parts of a brief (sectionText), used by the queue and the stack guardrail.
  const PLAINBRIEF = 'Source plan: docs/x.md.\n\nGoal & why:\nMake the page better.\n\nFiles to touch:\n- `app/plumb.html`\n- scripts/a.js: tidy it\n\nScope & guardrails:\n- Do NOT touch `app/*` or firestore.rules.\n\nDone check:\n- A new check fails first.';
  t('sectionText: a heading section ends at the next heading', gate.sectionText('## Goal and why\nG\n\n## Files\napp/a.js\n\n## Done check\nD', 'Files').trim() === 'app/a.js');
  t('sectionText: a plain label section starts at the label and keeps the words after it', gate.sectionText('Files: app/a.js\n\nDone check: x', 'Files').trim() === 'app/a.js');
  t('sectionText: a plain label section ends at the next label of ANY name (Scope & guardrails)', (() => { const f = gate.sectionText(PLAINBRIEF, 'Files'); return /app\/plumb\.html/.test(f) && /scripts\/a\.js/.test(f) && !/Do NOT touch|firestore\.rules/.test(f); })(), gate.sectionText(PLAINBRIEF, 'Files'));
  t('sectionText: a file line with a colon ("scripts/a.js: tidy it") is not a label, so it does not end the section', /scripts\/a\.js: tidy it/.test(gate.sectionText(PLAINBRIEF, 'Files')));
  t('sectionText: Goal and Done check are read the same way', /Make the page better/.test(gate.sectionText(PLAINBRIEF, 'Goal and why')) && /fails first/.test(gate.sectionText(PLAINBRIEF, 'Done check')));
  t('sectionText: HTML comments are ignored, a missing part and an unknown name are empty', gate.sectionText('## Files\n<!-- app/x.js -->\n', 'Files').trim() === '' && gate.sectionText('Goal & why: x', 'Files') === '' && gate.sectionText(PLAINBRIEF, 'Nope') === '' && gate.sectionText(null, 'Files') === '');
  t('sectionText: the same words in a sentence do not start a section', gate.sectionText('We change the files app/x.js in this one.\n\n## Goal and why\nx', 'Files') === '');

  t('main: the comment text never contains the issue body (nothing to inject into a later step)', (() => {
    calls.length = 0; out.length = 0;
    run(env({ ISSUE_BODY: 'IMPORTANT-BODY-TEXT $(id)' }), mk([], {}));
    return !calls.some((c) => /IMPORTANT-BODY-TEXT/.test(c));
  })());
}

console.log(fails ? `\nclaudeIssueGate: FAIL (${fails})` : '\nclaudeIssueGate: PASS');
process.exit(fails ? 1 : 0);
