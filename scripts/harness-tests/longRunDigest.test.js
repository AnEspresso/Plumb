#!/usr/bin/env node
/* Tests for scripts/longRunDigest.js: the Digest note rule, the plain-words check and the one digest Peter reads
 * at the end of a long run (docs/plans/long-runs.md, section 8; build step 1).
 * No network, no gh, no LLM. Run: node scripts/harness-tests/longRunDigest.test.js
 */
'use strict';
const d = require('../longRunDigest.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };

const NOTE = [
  'Some pull request text above.',
  '',
  '## Digest note',
  'What changed: the house page now shows the next inspection date under the address.',
  'Why: homeowners kept asking when the framing inspection was.',
  'Recommendation: merge. Small and well tested.',
  'Your decision: merge yes or no.',
  '',
  'Closes #212',
].join('\n');

/* ---- the note ---- */
let n = d.parseNote(NOTE);
t('a Digest note with four lines is read: what, why, recommendation, decision', n.found && /inspection date/.test(n.what) && /framing/.test(n.why) && /^merge\./.test(n.recommendation) && /yes or no/.test(n.decision), JSON.stringify(n));
t('the text after the note (Closes #212) is not part of the last line', !/Closes/.test(n.decision));
n = d.parseNote('No note in this body.\n\nCloses #5');
t('a body with no Digest note is reported as not found, never a crash', n.found === false);
t('a null body is not found', d.parseNote(null).found === false && d.parseNote(undefined).found === false);
n = d.parseNote('### Digest note\nWhat changed: one thing.\nYour decision: merge yes or no.');
t('a note with only some lines keeps those and leaves the rest empty', n.found && n.what === 'one thing.' && n.why === '' && n.recommendation === '' && /yes or no/.test(n.decision), JSON.stringify(n));
n = d.parseNote('**Digest note**\r\nWhat changed: bold heading.\r\nWhy: it works.\r\n');
t('a bold heading and Windows line ends work too', n.found && n.what === 'bold heading.' && n.why === 'it works.', JSON.stringify(n));
t('a line that says Digest note inside a sentence is not a heading', d.parseNote('Please write a Digest note later.').found === false);

/* ---- the rule given to every long-run item ---- */
const rule = d.digestRule();
t('the rule tells Claude the heading and all four labels', /Digest note/.test(rule) && /What changed:/.test(rule) && /Why:/.test(rule) && /Recommendation:/.test(rule) && /Your decision:/.test(rule));
t('the rule is written in plain words (it passes its own check)', d.plainLine(rule.split('\n').filter((l) => !/^No code words/.test(l)).join(' ').replace(/Digest note|What changed:|Why:|Recommendation:|Your decision:/g, '')).replaced === false);

/* ---- plain words ---- */
t('plain words: ordinary builder language passes', d.plainLine('Homeowners now see the date. Merge yes or no.').replaced === false);
['I rebased the branch', 'fixed the SHA mismatch', 'a regex for the date', 'the workflow now runs', 'a new endpoint', 'the webhook fires', 'a lint rule', 'refactored the loader', 'parses the JSON', 'calls the API'].forEach((s) => {
  const r = d.plainLine(s);
  t('plain words: "' + s + '" is replaced by the fallback', r.replaced === true && r.text === d.FALLBACK && d.FALLBACK === 'open the pull request to read it', JSON.stringify(r));
});
t('plain words: a banned word inside a longer word is fine (a "shallow" fix, "apiary")', d.plainLine('A shallow fix at the apiary.').replaced === false);
t('plain words: a very long line is cut and still readable', (() => { const r = d.plainLine('Word '.repeat(200)); return r.text.length <= 320 && /…$/.test(r.text); })());
t('plain words: an empty line gives the fallback', d.plainLine('').text === d.FALLBACK);

/* ---- the digest ---- */
const T = (iso) => Date.parse(iso);
const pr = (o) => Object.assign({ number: 301, url: 'https://github.com/o/r/pull/301', title: '2.594.0: Next inspection date on the house page', body: NOTE, checks: 'pass', version: '2.594.0', files: ['app/plumb.html'] }, o || {});
const run = () => ({
  title: 'Long run 12/16 overnight',
  kind: 'overnight',
  url: 'https://github.com/o/r/issues/300',
  finishedAt: T('2026-12-16T10:41:00Z'),   // 5:41 AM Detroit
  items: [
    { n: 1, issue: 212, title: 'Next inspection date on the house page', state: 'ready', kind: 'app', pr: pr() },
    { n: 2, issue: 214, title: 'Stop booking one sub twice on the same day', state: 'ready', kind: 'app', retried: true, stackedOn: 1,
      pr: pr({ number: 302, url: 'https://github.com/o/r/pull/302', title: '2.595.0: Stop double booking', version: '2.595.0', body: '## Digest note\nWhat changed: a warning shows when a sub is already booked.\nWhy: two bookings could land on one sub.\nRecommendation: merge, then try it once on your phone, because it touches booking.\nYour decision: merge yes or no, after the phone check.' }) },
    { n: 3, issue: 215, title: 'Daily log: weather line first', state: 'needs_you', kind: 'other', reason: 'Claude stopped because the issue did not say whether homeowners see the weather line.', pr: null },
    { n: 4, issue: 216, title: 'Plain wording on the change-order screen', state: 'ready', kind: 'other', pr: pr({ number: 303, url: 'https://github.com/o/r/pull/303', title: 'Reword the change-order screen', version: '', body: 'No note here at all.' }) },
    { n: 5, issue: 218, title: 'New-lead photo button', state: 'not_started', kind: 'app', reason: 'The window ended with 70 minutes left, and an item needs 90.' },
  ],
  overlaps: [],
  budget: { usedPct: 71, reservePct: 15 },
});

let g = d.buildDigest(run());
t('the digest names the run, the time and the counts', /Overnight run done at 5:41 AM/.test(g.text) && /4 of 5 items finished/.test(g.text) && /3 are ready to merge/.test(g.text) && /1 needs your decision/.test(g.text) && /1 was not started/.test(g.text), g.text.split('\n').slice(0, 3).join(' | '));
t('merge order lists the ready items in run order and says item 2 sits on item 1', /Merge in this order: 1, then 2, then 4/.test(g.text) && /item 2 sits on top of item 1/i.test(g.text), g.text.slice(0, 500));
t('a stack of ready app items says one merge of the top takes it all (recommended), and names what to close', /One merge takes the whole stack \(recommended\):\*\* item 2 already carries item 1\. Merge item 2 only, then close item 1: one merge, one version, no catch-up runs\./.test(g.text), g.text.slice(0, 900));
t('an item that is not stacked gets no one-merge line of its own', !/item 4 already carries/.test(g.text) && (g.text.match(/One merge takes the whole stack/g) || []).length === 1);
{
  const r3 = run(); r3.items[3] = Object.assign({}, r3.items[3], { kind: 'app', stackedOn: 2 });
  const g3 = d.buildDigest(r3);
  t('a stack of three names the top and both under it', /item 4 already carries items 1 and 2\. Merge item 4 only, then close items 1 and 2:/.test(g3.text) && (g3.text.match(/One merge takes the whole stack/g) || []).length === 1, g3.text.slice(0, 900));
}
t('the one-merge line uses only plain words', !d.BANNED_RE.test((g.text.match(/One merge takes[^\n]*/) || [''])[0]));
t('each item has its title, issue number, state and the four lines from its note', /1\. Next inspection date on the house page \(issue 212\)\. Ready, all checks green\./.test(g.text) && /What changed: the house page now shows/.test(g.text) && /Why: homeowners kept asking/.test(g.text) && /Claude recommends: merge\. Small and well tested\./.test(g.text) && /Your decision: merge yes or no\. Version 2\.594\.0\./.test(g.text));
t('an item fixed on the second try says so', /Ready after one fix/.test(g.text) && /second try, on the stronger model, fixed it/i.test(g.text));
t('an item that needs Peter says why and has no merge line', /3\. Daily log: weather line first \(issue 215\)\. Needs your decision\./.test(g.text) && /did not say whether homeowners see the weather line/.test(g.text));
t('a ready item with no Digest note still goes out with title and link and a "no summary" line', /Reword the change-order screen|Plain wording on the change-order screen/.test(g.text) && /no summary written, open it/.test(g.text) && /https:\/\/github\.com\/o\/r\/pull\/303/.test(g.text));
t('a not-started item says why', /5\. Not started: New-lead photo button \(issue 218\)\.\*{0,2} The window ended with 70 minutes left/.test(g.text));
t('the footer has the plan use and the link to the page', /about 71 percent of your weekly allowance used, by our count/.test(g.text) && /15 percent reserve/.test(g.text) && /https:\/\/github\.com\/o\/r\/issues\/300/.test(g.text));
t('about five lines per item (one page)', g.text.split('\n').filter((l) => l.trim()).length <= 40, String(g.text.split('\n').length));
t('the digest has no banned jargon anywhere', !d.BANNED_RE.test(g.text), (g.text.match(d.BANNED_RE) || [])[0]);

t('the headline has counts and a link only, never a title or a word of Claude', /^Overnight run done: 3 ready to merge, 1 needs you, 1 not started\. Tap to read\.$/.test(g.headline) && !/inspection|weather|booking|photo/i.test(g.headline), g.headline);
t('the headline link opens the ledger page', g.click === 'https://github.com/o/r/issues/300');
t('the webhook body is the full digest, shaped like the done ping, status digest', g.webhook.source === 'long-run' && g.webhook.status === 'digest' && g.webhook.final_message === g.text && g.webhook.run_url === 'https://github.com/o/r/issues/300' && g.webhook.checks === 'none' && Array.isArray(g.webhook.files), JSON.stringify(Object.keys(g.webhook)));

/* a long note line with jargon is replaced, the rest of the digest is intact */
const bad = run(); bad.items[0].pr.body = '## Digest note\nWhat changed: rebased the SHA.\nWhy: fine.\nRecommendation: merge.\nYour decision: merge yes or no.';
g = d.buildDigest(bad);
t('a note line with jargon shows the fallback and the other lines stay', /What changed: open the pull request to read it/.test(g.text) && /Why: fine\./.test(g.text) && !/rebase/i.test(g.text));

/* a stopped run */
const lim = run(); lim.stoppedForLimit = { resumesAt: T('2026-12-16T15:10:00Z') };
lim.items[3] = Object.assign({}, lim.items[3], { state: 'waiting_limit', pr: null });
lim.items[4] = Object.assign({}, lim.items[4], { state: 'waiting_limit', reason: '' });
g = d.buildDigest(lim);
t('a Claude limit says "stopped: Claude limit, resumes at X" and the time is Detroit time', /stopped: Claude limit, resumes at 10:10 AM/.test(g.text) && /^Overnight run stopped: Claude limit, resumes at 10:10 AM\./.test(g.headline), g.headline);
t('items waiting for the limit are listed as waiting, not as failed', /Waiting for the limit to reset/.test(g.text) && /2 waiting for the limit to reset/.test(g.text), g.text.split('\n').slice(0, 4).join(' | '));

/* a run that is still going at the end */
const still = run(); still.items[3] = Object.assign({}, still.items[3], { state: 'still_running', pr: null });
g = d.buildDigest(still);
t('a run still going is listed as still running, with a promise of a normal push', /still running/i.test(g.text) && /Ready to approve/.test(g.text));

/* overlaps */
const ov = run(); ov.overlaps = [{ a: 3, b: 4, verdict: 'shares', files: ['app/plumb.html', 'app/x.js'], stacked: false }, { a: 1, b: 2, verdict: 'shares', files: ['app/plumb.html'], stacked: true }];
g = d.buildDigest(ov);
t('two pull requests that are not stacked and share a file get a warning at the top', /Heads up:\*{0,2} items 3 and 4 both change app\/x\.js/.test(g.text.split('\n').slice(0, 8).join('\n')), g.text.split('\n').slice(0, 6).join(' | '));
t('a stacked pair sharing a file is expected and gets no warning', !/items 1 and 2 both change/.test(g.text));

/* nothing ready */
const none = { title: 'Long run 12/17 4 hours', kind: '4 hours', url: 'https://github.com/o/r/issues/310', finishedAt: T('2026-12-17T03:00:00Z'), items: [{ n: 1, issue: 9, title: 'A', state: 'not_started', kind: 'other', reason: 'The brief is missing its Done check.' }], overlaps: [] };
g = d.buildDigest(none);
t('a run with nothing ready has no merge order and the not-started reason is the first line of the items', !/Merge in this order/.test(g.text) && /missing its Done check/.test(g.text) && /^4-hour run done: 1 not started\. Tap to read\.$/.test(g.headline), g.headline);
t('no budget line when the budget is unknown', !/weekly allowance/.test(g.text));

/* a crash-proof builder */
t('a ready item whose pull request is missing does not crash the digest', (() => { const x = run(); x.items[0].pr = null; return /no summary written, open it/.test(d.buildDigest(x).text); })());
t('an empty run still builds', typeof d.buildDigest({ title: 'Long run', kind: 'overnight', url: 'https://github.com/o/r/issues/1', finishedAt: T('2026-12-16T10:00:00Z'), items: [], overlaps: [] }).text === 'string');

console.log(fails ? `\nlongRunDigest: FAIL (${fails})` : '\nlongRunDigest: PASS');
process.exit(fails ? 1 : 0);
