#!/usr/bin/env node
/* Tests for scripts/lib/usageLedger.js: the unified Claude usage ledger (issue #655).
 * One JSON line per Claude run, from a GitHub run or a box run, with the minutes and the tokens filled in where the run
 * gave them and left empty (never 0) where it did not, and the weekly usage per merged item computed from those lines.
 * Run: node scripts/harness-tests/usageLedger.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const L = require('../lib/usageLedger.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const at = (iso) => Date.parse(iso);

/* ---- one line per run, with minutes and tokens ---- */
{
  const line = L.formatLine({ source: 'actions', run: '50123', at: at('2026-12-22T15:00:00Z'), model: 'claude-sonnet-5-6', ms: 1830000, input: 1200, output: 3400, cacheRead: 900000, cacheWrite: 45000, item: 'claude/issue-655-tooling-x-50123' });
  t('a run is one line, no line break inside', !/[\r\n]/.test(line));
  const back = L.parseLedger(line + '\n').entries;
  t('the line reads back as one entry', back.length === 1);
  const e = back[0] || {};
  t('minutes come from the duration', e.minutes === 30.5, e.minutes);
  t('tokens are kept (in, out, cache read, cache write)', e.input === 1200 && e.output === 3400 && e.cacheRead === 900000 && e.cacheWrite === 45000);
  t('source, run id, model and item are kept', e.source === 'actions' && e.run === '50123' && e.model === 'claude-sonnet-5-6' && e.item === 'claude/issue-655-tooling-x-50123');
  t('the issue number is read from the branch name', e.issue === 655, e.issue);
}
{
  const lines = [
    L.formatLine({ source: 'actions', run: '1', at: at('2026-12-22T15:00:00Z'), ms: 60000, input: 1, output: 2 }),
    L.formatLine({ source: 'box', run: 'box-7', at: at('2026-12-23T15:00:00Z'), minutes: 12, input: 3, output: 4 }),
  ].join('\n') + '\n';
  const r = L.parseLedger(lines);
  t('actions and box runs sit in one ledger', r.entries.length === 2 && r.entries[0].source === 'actions' && r.entries[1].source === 'box');
  t('a box run keeps the minutes it gave', r.entries[1].minutes === 12);
}

/* ---- missing values ---- */
{
  const e = L.normalize({ source: 'actions', run: '2', at: at('2026-12-22T15:00:00Z') });
  t('no minutes and no tokens stay empty, not 0', e.minutes === null && e.input === null && e.output === null && e.cacheRead === null && e.cacheWrite === null, JSON.stringify(e));
}
{
  const e = L.normalize({ source: 'actions', run: '3', at: at('2026-12-22T15:00:00Z'), ms: 0, startedAt: at('2026-12-22T14:00:00Z') });
  t('a zero duration is missing, so the minutes fill in from start and end', e.minutes === 60, e.minutes);
}
{
  const e = L.normalize({ source: 'actions', run: '4', at: at('2026-12-22T15:00:00Z'), ms: 120000, startedAt: at('2026-12-22T14:00:00Z') });
  t('a real duration wins over start and end', e.minutes === 2, e.minutes);
}
{
  const e = L.normalize({ source: 'box', run: '5', at: at('2026-12-22T15:00:00Z'), input: 'many', output: -5, cacheRead: NaN, minutes: -3 });
  t('junk and negative numbers read as missing', e.input === null && e.output === null && e.cacheRead === null && e.minutes === null, JSON.stringify(e));
}
{
  const e = L.normalize({ source: 'cron', run: '6', at: at('2026-12-22T15:00:00Z'), model: 'a model; rm -rf /' });
  t('an unknown source reads as actions and a model that is not a plain id reads as unknown', e.source === 'actions' && e.model === 'unknown', JSON.stringify(e));
}
{
  const good = L.formatLine({ source: 'actions', run: '7', at: at('2026-12-22T15:00:00Z'), ms: 60000 });
  const r = L.parseLedger(['', 'not json', '{"v":2,"run":"x"}', '{"v":1,"source":"actions"}', good, '[1,2]'].join('\n'));
  t('blank, broken and unfinished lines are skipped, and counted', r.entries.length === 1 && r.skipped === 4, `${r.entries.length} ${r.skipped}`);
}
{
  const twice = L.formatLine({ source: 'actions', run: '8', at: at('2026-12-22T15:00:00Z'), ms: 60000 });
  const r = L.parseLedger(twice + '\n' + twice + '\n');
  t('a run written twice counts once', r.entries.length === 1);
}

/* ---- weekly usage per merged item ---- */
{
  // Detroit weeks run Monday to Sunday. 2026-12-21 is a Monday.
  t('the week key is the Detroit Monday', L.weekStart(at('2026-12-23T12:00:00Z')) === '2026-12-21' && L.weekStart(at('2026-12-28T03:00:00Z')) === '2026-12-21' && L.weekStart(at('2026-12-28T06:00:00Z')) === '2026-12-28');
  const run = (id, iso, o) => Object.assign({ source: 'actions', run: id, at: at(iso), model: 'claude-sonnet-5-6', minutes: 10, input: 100, output: 200, cacheRead: 1000, cacheWrite: 50 }, o || {});
  const entries = L.parseLedger([
    run('a', '2026-12-22T15:00:00Z', { item: 'claude/issue-10-tooling-a-1' }),
    run('b', '2026-12-22T16:00:00Z', { item: 'claude/issue-11-tooling-b-2', model: 'claude-opus-5-6', minutes: 20 }),
    run('c', '2026-12-23T16:00:00Z', { item: 'claude/issue-12-tooling-c-3', minutes: null, input: null, output: null }),
    run('d', '2026-12-29T16:00:00Z', { item: 'claude/issue-13-tooling-d-4', source: 'box' }),
  ].map(L.formatLine).join('\n')).entries;
  const merged = [
    { number: 100, mergedAt: '2026-12-23T20:00:00Z', headRefName: 'claude/issue-10-tooling-a-1' },
    { number: 101, mergedAt: '2026-12-24T20:00:00Z', headRefName: 'claude/issue-11-tooling-b-2' },
    { number: 102, mergedAt: '2026-12-30T20:00:00Z', headRefName: 'claude/issue-13-tooling-d-4' },
    { number: 103, mergedAt: '2026-12-31T20:00:00Z', headRefName: 'someone-else' },
  ];
  const weeks = L.weeklyUsage(entries, merged);
  t('two weeks, oldest first', weeks.length === 2 && weeks[0].week === '2026-12-21' && weeks[1].week === '2026-12-28', weeks.map((w) => w.week).join());
  const w1 = weeks[0], w2 = weeks[1];
  t('week 1 counts its runs and its merged items', w1.runs === 3 && w1.merged === 2, JSON.stringify(w1));
  t('week 1 adds the minutes it knows and counts the runs that gave none', w1.minutes === 30 && w1.minutesMissing === 1, `${w1.minutes} ${w1.minutesMissing}`);
  t('week 1 adds the tokens it knows and counts the runs that gave none', w1.input === 200 && w1.output === 400 && w1.tokensMissing === 1, `${w1.input} ${w1.output} ${w1.tokensMissing}`);
  t('week 1 counts an Opus minute three times, as the weekly budget does', w1.weightedMinutes === 10 + 60, w1.weightedMinutes);
  t('week 1 minutes per merged item is the weighted minutes over the merged items', w1.weightedMinutesPerMerged === 35, w1.weightedMinutesPerMerged);
  t('week 1 tokens per merged item is input plus output over the merged items', w1.tokensPerMerged === 300, w1.tokensPerMerged);
  t('week 2 has one box run and one merged item that run belongs to', w2.runs === 1 && w2.merged === 2 && w2.bySource.box === 1 && w2.bySource.actions === 0, JSON.stringify(w2));
  t('minutes on merged items are told apart from the rest', w1.minutesOnMerged === 30 && w1.minutesOnOther === 0 && w2.minutesOnMerged === 10, `${w1.minutesOnMerged} ${w2.minutesOnMerged}`);
}
{
  const weeks = L.weeklyUsage(L.parseLedger(L.formatLine({ source: 'actions', run: 'z', at: at('2026-12-22T15:00:00Z'), minutes: 5 })).entries, []);
  t('a week with runs and no merged item has no per-item number (not zero, not infinity)', weeks.length === 1 && weeks[0].merged === 0 && weeks[0].weightedMinutesPerMerged === null && weeks[0].tokensPerMerged === null, JSON.stringify(weeks[0]));
  t('a week with no tokens at all says null, not 0', weeks[0].input === null && weeks[0].output === null && weeks[0].tokensMissing === 1, JSON.stringify(weeks[0]));
  t('nothing at all gives no weeks', L.weeklyUsage([], []).length === 0);
}
{
  const weeks = L.weeklyUsage([], [{ number: 5, mergedAt: '2026-12-22T15:00:00Z', headRefName: 'x' }]);
  t('a week with a merged item and no runs is still shown', weeks.length === 1 && weeks[0].runs === 0 && weeks[0].merged === 1 && weeks[0].weightedMinutesPerMerged === null);
}

/* ---- the plain report ---- */
{
  const entries = L.parseLedger(L.formatLine({ source: 'actions', run: 'r', at: at('2026-12-22T15:00:00Z'), minutes: 12, input: 5, output: 6, item: 'claude/issue-9-x-1' })).entries;
  const text = L.renderBaseline(L.weeklyUsage(entries, [{ number: 9, mergedAt: '2026-12-23T15:00:00Z', headRefName: 'claude/issue-9-x-1' }]));
  t('the report names the week, the runs, the merged items and the minutes', /2026-12-21/.test(text) && /\b1 run/.test(text) && /\b1 merged/.test(text) && /12(\.0)? min/.test(text), text);
  t('the report says unknown where nothing was recorded', /unknown/.test(L.renderBaseline(L.weeklyUsage(L.parseLedger(L.formatLine({ source: 'box', run: 'q', at: at('2026-12-22T15:00:00Z') })).entries, []))));
  t('no weeks reads as a plain sentence', /no runs/i.test(L.renderBaseline([])));
}

/* ---- the command line the workflow and the box use ---- */
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'usage-ledger-'));
  const file = path.join(dir, 'claude-usage.jsonl');
  const out = path.join(dir, 'out');
  const summary = path.join(dir, 'summary');
  const logs = [];
  const env = { USAGE_SOURCE: 'actions', GITHUB_RUN_ID: '777', USAGE_MODEL: 'claude-opus-5-6', USAGE_INPUT: '10', USAGE_OUTPUT: '20', USAGE_CACHE_READ: '30', USAGE_CACHE_WRITE: '40', USAGE_DURATION_MS: '0', USAGE_STARTED: String(Math.floor(at('2026-12-22T14:00:00Z') / 1000)), USAGE_NOW: String(at('2026-12-22T14:45:00Z')), USAGE_ITEM: 'claude/issue-655-tooling-a-777', USAGE_FILE: file, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: summary };
  const code = L.main(env, (m) => logs.push(m));
  t('the command exits 0', code === 0);
  const e = L.parseLedger(fs.readFileSync(file, 'utf8')).entries[0] || {};
  t('with no duration the minutes fill in from the start time', e.minutes === 45, e.minutes);
  t('the ledger line has the run id, the model and the tokens', e.run === '777' && e.model === 'claude-opus-5-6' && e.input === 10 && e.output === 20 && e.cacheRead === 30 && e.cacheWrite === 40);
  t('the line goes to the step output as one line', /^usage_line=\{.*\}\n$/.test(fs.readFileSync(out, 'utf8')));
  t('the line goes to the step summary', fs.readFileSync(summary, 'utf8').includes('"run":"777"'));
  L.main(env, () => {});
  t('running it twice for one run writes one line', fs.readFileSync(file, 'utf8').trim().split('\n').length === 1);
  const bare = L.main({ USAGE_SOURCE: 'box', USAGE_NOW: String(at('2026-12-22T14:45:00Z')), USAGE_FILE: file }, () => {});
  const all = L.parseLedger(fs.readFileSync(file, 'utf8')).entries;
  t('a box run with nothing but a source still writes a line, with empty values', bare === 0 && all.length === 2 && all[1].minutes === null && all[1].input === null && all[1].source === 'box', JSON.stringify(all[1]));
  t('it never throws on a bad file path', L.main({ USAGE_SOURCE: 'box', USAGE_FILE: path.join(dir, 'no', 'such', 'dir', 'x.jsonl') }, () => {}) === 0);
  const link = path.join(dir, 'link.jsonl');
  fs.symlinkSync(path.join(dir, 'elsewhere'), link);
  L.main({ USAGE_SOURCE: 'box', USAGE_FILE: link }, () => {});
  t('it never writes through a link', !fs.existsSync(path.join(dir, 'elsewhere')));
  fs.rmSync(dir, { recursive: true, force: true });
}

process.exit(fails ? 1 : 0);
