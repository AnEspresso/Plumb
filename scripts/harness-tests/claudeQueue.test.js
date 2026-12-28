#!/usr/bin/env node
/* Tests for scripts/claudeQueue.js, the long-run engine (docs/plans/long-runs.md, sections 2 to 6; build step 2).
 * Part A tests the pure decision (`step`): order, the window and the 60 minute rule, the budget, the one retry on
 * Opus, the stop on a Claude limit, stacking and the overlap check, the digest. Part B (claudeQueueRun.test.js) runs the whole engine
 * against a fake `gh` (no network, no real GitHub). Run: node scripts/harness-tests/claudeQueue.test.js
 */
'use strict';
const q = require('../claudeQueue.js');
const L = require('../lib/longRunLedger.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const MIN = 60000;
const NOW = Date.parse('2026-12-16T03:00:00Z');        // 10:00 PM Detroit on 12/15
const END = Date.parse('2026-12-16T11:00:00Z');        // 6:00 AM Detroit on 12/16

/* ---------------- part A: the pure decision ---------------- */
const item = (n, o) => Object.assign({ n, issue: 200 + n, title: 'Item ' + n, state: 'waiting', kind: 'other', model: 'sonnet', effort: 'high', attempt: 0, reason: '', retried: false, files: [], stackedOn: 0, version: '', minutes: 0 }, o || {});
const ledger = (items, o) => Object.assign({ v: 1, id: 300, title: 'Long run 12/15 overnight', kind: 'overnight', status: 'open', createdAt: NOW, windowEnd: END, quietStartHour: 22, weeklyMinutes: 1000, lastActivityAt: NOW, limit: null, overlaps: [], items }, o || {});
const usage = (used, est) => () => ({ used: used == null ? 100 : used, estimate: est == null ? 40 : est });
const facts = (o) => Object.assign({ active: undefined, queueBusy: () => false, usage: usage() }, o || {});
const pr = (n, o) => Object.assign({ number: 400 + n, url: `https://github.com/o/r/pull/${400 + n}`, title: `2.59${n}.0: Thing ${n}`, headRefName: `claude/item-${n}-9${n}`, checks: 'pass', draft: false, files: ['scripts/x.js'] }, o || {});
const done = (o) => Object.assign({ found: true, status: 'completed', conclusion: 'success', reason: 'ok', stop: '', until: 0, completedAt: NOW, minutes: 20, wip: '', failedChecks: [], failLines: [], pr: null }, o || {});
const starts = (r) => r.actions.filter((a) => a.type === 'start');
const has = (r, type) => r.actions.some((a) => a.type === type);

/* order */
let s = ledger([item(1), item(2), item(3)]);
let r = q.step(s, facts(), NOW);
t('A1 order: the first item starts first, with its own model, and only one starts', starts(r).length === 1 && starts(r)[0].n === 1 && r.state.items[0].state === 'starting' && r.state.items[1].state === 'waiting', JSON.stringify(r.actions));
r = q.step(r.state, facts({ active: { found: false } }), NOW + MIN);
t('A2 one at a time: while item 1 is starting or running nothing else starts', starts(r).length === 0 && !has(r, 'finalize'));
r.state.items[0].state = 'running'; r.state.items[0].runId = '901';
r = q.step(r.state, facts({ active: done({ status: 'in_progress', conclusion: '' }) }), NOW + 5 * MIN);
t('A3 a run still in progress changes nothing', starts(r).length === 0 && r.state.items[0].state === 'running');
r = q.step(r.state, facts({ active: done({ pr: pr(1) }) }), NOW + 30 * MIN);
t('A4 item 1 done with green checks becomes ready, then item 2 starts (Peter\'s order)', r.state.items[0].state === 'ready' && r.state.items[0].pr.number === 401 && starts(r).length === 1 && starts(r)[0].n === 2, JSON.stringify(r.state.items.map((i) => i.state)));
t('A4b a ready item keeps its version, from the pull request title', r.state.items[0].version === '2.591.0', r.state.items[0].version);

/* the window and the 60 minute rule (lowered from 90 on 12/28/2026 so a 10 to 15 minute item is not stranded at the end of a window) */
s = ledger([item(1), item(2)], { windowEnd: NOW + 60 * MIN });
r = q.step(s, facts(), NOW);
t('A5 exactly 60 minutes left: the item starts', starts(r).length === 1);
r = q.step(s, facts(), NOW + MIN);
t('A6 59 minutes left: nothing starts, every waiting item is "not started" with the reason, and the digest is built', starts(r).length === 0 && r.state.items.every((i) => i.state === 'not_started') && /59 minutes left, and an item needs 60/.test(r.state.items[0].reason) && has(r, 'finalize'), JSON.stringify(r.state.items.map((i) => i.state + ':' + i.reason)));
t('A6b the 60 minute number is one constant in the ledger library', L.RULES.minLeftMin === 60);

/* the run still going at the window end */
s = ledger([item(1, { state: 'running', runId: '901', attempt: 1 }), item(2)], { windowEnd: NOW });
r = q.step(s, facts({ active: done({ status: 'in_progress', conclusion: '' }) }), NOW + 29 * MIN);
t('A7 29 minutes after the window end a running item is still given time', !has(r, 'finalize') && r.state.items[0].state === 'running');
r = q.step(s, facts({ active: done({ status: 'in_progress', conclusion: '' }) }), NOW + 30 * MIN);
t('A8 30 minutes after the window end the digest is built and the item is listed as still running; the next item is not started', has(r, 'finalize') && r.state.items[0].state === 'still_running' && r.state.items[1].state === 'not_started' && starts(r).length === 0, JSON.stringify(r.state.items.map((i) => i.state)));

/* the budget */
s = ledger([item(1), item(2, { model: 'opus' })], { weeklyMinutes: 1000 });
r = q.step(s, facts({ usage: usage(809, 40) }), NOW);
t('A9 85 percent of 1000 is 850: 809 used plus an item of 40 minutes (849) starts', starts(r).length === 1);
r = q.step(s, facts({ usage: usage(811, 40) }), NOW);
t('A10 811 used plus 40 (851) is past 85 percent: the item and the ones after it are not started, the reason says the reserve stays', starts(r).length === 0 && r.state.items.every((i) => i.state === 'not_started') && /reserve/.test(r.state.items[0].reason) && has(r, 'finalize'), r.state.items[0].reason);
s = ledger([item(1, { model: 'opus' })], { weeklyMinutes: 1000 });
r = q.step(s, facts({ usage: usage(740, 40) }), NOW);
t('A11 an Opus item counts three times: 740 + 3 x 40 = 860 is refused', starts(r).length === 0 && r.state.items[0].state === 'not_started');
r = q.step(s, facts({ usage: usage(720, 40) }), NOW);
t('A12 720 + 3 x 40 = 840 starts', starts(r).length === 1);
t('A12b the 85 percent and the 3 times are single constants', L.RULES.budgetPct === 85 && L.RULES.opusWeight === 3);

/* another run is waiting in the queue */
r = q.step(ledger([item(1)]), facts({ queueBusy: () => true }), NOW);
t('A13 another Claude run is waiting in the queue: nothing starts and nothing is closed (the next pass tries again)', starts(r).length === 0 && !has(r, 'finalize') && r.state.items[0].state === 'waiting');

/* the one retry, on Opus */
const running = (o) => ledger([item(1, { state: 'running', runId: '901', attempt: 1, branch: 'claude/item-1-901' }), item(2)], o);
r = q.step(running(), facts({ active: done({ conclusion: 'failure', reason: 'already_a_retry', wip: 'claude/wip-item-1-901' }) }), NOW + 20 * MIN);
t('A14 a failed run is retried once, on Opus with high effort, from its saved work branch', starts(r).length === 1 && starts(r)[0].n === 1 && starts(r)[0].attempt === 2 && starts(r)[0].model === 'claude-opus-5-6' && starts(r)[0].effort === 'high' && starts(r)[0].base === 'claude/wip-item-1-901', JSON.stringify(r.actions));
t('A14b the retry brief gets what failed', /failed|ended without/i.test(r.state.items[0].failure) && r.state.items[0].retried === true && r.state.items[0].model === 'claude-opus-5-6');
r = q.step(running(), facts({ active: done({ pr: pr(1, { checks: 'fail' }), failedChecks: ['guard'], failLines: ['Error: the rule failed'] }) }), NOW + 20 * MIN);
t('A15 a pull request with a red required check is retried from the pull request branch, and the brief names the check', starts(r).length === 1 && starts(r)[0].base === 'claude/item-1-91' && /guard/.test(r.state.items[0].failure) && /rule failed/.test(r.state.items[0].failure) && r.state.items[0].prevPr.number === 401, JSON.stringify(starts(r)));
t('A15b the retry is the second and last try', /second and last/.test(q.retryPrompt('BRIEF', r.state.items[0].failure)) && /^BRIEF/.test(q.retryPrompt('BRIEF', 'x')));
r = q.step(running(), facts({ active: done({ conclusion: 'failure', reason: 'already_a_retry' }) }), NOW + 20 * MIN);
t('A15c a failed run with no saved branch is retried from the base it started from', starts(r)[0].base === 'main', JSON.stringify(starts(r)));
let s2 = ledger([item(1, { state: 'running', runId: '902', attempt: 2, retried: true, model: 'opus', prevPr: { number: 499, url: 'https://github.com/o/r/pull/499', title: 'x' } }), item(2)]);
r = q.step(s2, facts({ active: done({ conclusion: 'failure', reason: 'already_a_retry' }) }), NOW + 40 * MIN);
t('A16 if the retry fails too the item "needs you" and the chain moves on: item 2 starts, a third try never happens', r.state.items[0].state === 'needs_you' && starts(r).length === 1 && starts(r)[0].n === 2 && !starts(r).some((a) => a.n === 1), JSON.stringify(r.actions));
r = q.step(s2, facts({ active: done({ pr: pr(1) }) }), NOW + 40 * MIN);
t('A17 a retry that works is ready, and the first (red) pull request is closed with a note that points to the fix', r.state.items[0].state === 'ready' && r.actions.some((a) => a.type === 'close_pr' && a.number === 499 && /replaced/i.test(a.comment) && /#401/.test(a.comment)), JSON.stringify(r.actions));
['usage_limit', 'auth', 'cancelled', 'timed_out'].forEach((why) => {
  const rr = q.step(running(), facts({ active: done({ conclusion: why === 'cancelled' ? 'cancelled' : why === 'timed_out' ? 'timed_out' : 'failure', reason: why, stop: why === 'usage_limit' || why === 'auth' ? why : '', until: NOW + 3 * 3600000 }) }), NOW + 20 * MIN);
  t(`A18 ${why}: never retried (item 1 is not started a second time)`, !starts(rr).some((a) => a.n === 1 && a.attempt === 2), JSON.stringify(rr.actions));
});
r = q.step(running({ weeklyMinutes: 1000 }), facts({ active: done({ conclusion: 'failure', reason: 'already_a_retry' }), usage: usage(740, 40) }), NOW + 20 * MIN);
t('A19 the retry counts at the Opus rate and is skipped when the budget says no (the item needs you, with the reason)', starts(r).every((a) => a.n !== 1) && r.state.items[0].state === 'needs_you' && /budget|reserve/.test(r.state.items[0].reason), JSON.stringify([r.state.items[0].state, r.state.items[0].reason]));
t('A19b the retry model, effort and attempt count are single constants', L.RULES.retryModel === 'claude-opus-5-6' && L.RULES.retryEffort === 'high' && L.RULES.maxAttempts === 2);

/* stop on a Claude limit */
r = q.step(running(), facts({ active: done({ conclusion: 'failure', reason: 'usage_limit', stop: 'usage_limit', until: NOW + 3 * 3600000 }) }), NOW + 20 * MIN);
t('A20 a usage limit stops the chain: the item is stopped at the limit, the rest wait, nothing starts, the digest is built with the reset time', r.state.items[0].state === 'limit' && r.state.items[1].state === 'waiting_limit' && starts(r).length === 0 && has(r, 'finalize') && r.state.stoppedForLimit.resumesAt === NOW + 3 * 3600000 && r.state.limit.resumesAt === NOW + 3 * 3600000, JSON.stringify(r.state.items.map((i) => i.state)));
r = q.step(running(), facts({ active: done({ conclusion: 'failure', reason: 'usage_limit_no_time', stop: 'usage_limit', until: 0 }) }), NOW + 20 * MIN);
t('A21 a limit with no reset time is treated as the 5-hour window, so nothing is promised sooner', r.state.limit.resumesAt === NOW + 20 * MIN + 5 * 3600000);
r = q.step(running(), facts({ active: done({ conclusion: 'failure', reason: 'auth', stop: 'auth' }) }), NOW + 20 * MIN);
t('A22 a sign-in error stops the whole run: nothing else starts, the rest are not started, the digest is built', starts(r).length === 0 && r.state.items[1].state === 'not_started' && /sign in/i.test(r.state.items[1].reason) && has(r, 'finalize'));
r = q.step(running(), facts({ active: done({ conclusion: 'timed_out', reason: 'timed_out', wip: 'claude/wip-item-1-901' }) }), NOW + 20 * MIN);
t('A23 a timeout is "needs you" (the work is saved), not retried, and the chain moves on', r.state.items[0].state === 'needs_you' && /time/i.test(r.state.items[0].reason) && starts(r).length === 1 && starts(r)[0].n === 2);
r = q.step(running(), facts({ active: done({ conclusion: 'cancelled', reason: 'cancelled' }) }), NOW + 20 * MIN);
t('A24 a run a person cancelled is "needs you" and the chain moves on', r.state.items[0].state === 'needs_you' && /cancel/i.test(r.state.items[0].reason) && starts(r)[0].n === 2);
r = q.step(running(), facts({ active: done({ reason: 'ok', pr: null }) }), NOW + 20 * MIN);
t('A25 a run that ended with a Blocked line and no pull request is "needs you", not retried', r.state.items[0].state === 'needs_you' && /Blocked/.test(r.state.items[0].reason) && starts(r)[0].n === 2);
r = q.step(running(), facts({ active: done({ pr: pr(1, { draft: true }) }) }), NOW + 20 * MIN);
t('A26 a held draft (Claude pushed, no real pull request) is "needs you"', r.state.items[0].state === 'needs_you' && /draft/i.test(r.state.items[0].reason));
r = q.step(running(), facts({ active: done({ pr: pr(1, { checks: 'pending' }), completedAt: NOW + 10 * MIN }) }), NOW + 20 * MIN);
t('A27 a pull request whose checks are still running is waited for (not ready, not failed)', r.state.items[0].state === 'running' && starts(r).length === 0);
r = q.step(running(), facts({ active: done({ pr: pr(1, { checks: 'pending' }), completedAt: NOW }) }), NOW + 46 * MIN);
t('A28 checks pending for over 45 minutes are written off as "needs you"', r.state.items[0].state === 'needs_you' && /checks/i.test(r.state.items[0].reason));
r = q.step(ledger([item(1, { state: 'starting', label: 'lr300-i201-a1-sonnet', dispatchedAt: NOW })]), facts({ active: { found: false } }), NOW + 16 * MIN);
t('A29 a dispatched run that never showed up after 15 minutes is "needs you"', r.state.items[0].state === 'needs_you' && /never|did not appear/i.test(r.state.items[0].reason));
r = q.step(ledger([item(1, { state: 'starting', label: 'lr300-i201-a1-sonnet', dispatchedAt: NOW })]), facts({ active: { found: false } }), NOW + 5 * MIN);
t('A30 ...and is waited for before that', r.state.items[0].state === 'starting');

/* the end: all done */
r = q.step(ledger([item(1, { state: 'running', runId: '901', attempt: 1 })]), facts({ active: done({ pr: pr(1) }) }), NOW + 30 * MIN);
t('A31 the last item done: the digest is built and nothing starts', r.state.items[0].state === 'ready' && has(r, 'finalize') && starts(r).length === 0);
r = q.step(ledger([item(1, { state: 'ready' })], { status: 'done' }), facts(), NOW);
t('A32 a finished run does nothing more', r.actions.length === 0);

/* stacking */
s = ledger([item(1, { kind: 'app', state: 'ready', headBranch: 'claude/a-91', attempt: 1, pr: { number: 401, url: 'https://github.com/o/r/pull/401', title: 'x' } }), item(2, { kind: 'other' }), item(3, { kind: 'app' }), item(4, { kind: 'app' })]);
r = q.step(s, facts(), NOW);
t('A33 an item that is not under app/ starts from main', starts(r)[0].n === 2 && starts(r)[0].base === 'main' && !starts(r)[0].stackedOn);
s = r.state; s.items[1].state = 'ready'; r = q.step(s, facts(), NOW);
t('A34 the next app item starts from the previous app item\'s branch and says it sits on top of it', starts(r)[0].n === 3 && starts(r)[0].base === 'claude/a-91' && starts(r)[0].stackedOn === 1, JSON.stringify(starts(r)));
s = r.state; s.items[2].state = 'ready'; s.items[2].headBranch = 'claude/c-93'; r = q.step(s, facts(), NOW);
t('A35 and the one after that starts from the one before it', starts(r)[0].base === 'claude/c-93' && starts(r)[0].stackedOn === 3);
s = ledger([item(1, { kind: 'app', state: 'needs_you' }), item(2, { kind: 'app' })]);
r = q.step(s, facts(), NOW);
t('A36 an app item never stacks on an item that did not finish ready', starts(r)[0].base === 'main');

/* overlap */
const ov = q.computeOverlaps([item(1, { files: ['app/plumb.html', 'app/sw.js', 'app/a.js'], pr: { number: 1 } }), item(2, { files: ['app/plumb.html', 'app/sw.js'], stackedOn: 1, pr: { number: 2 } }), item(3, { files: ['app/a.js', 'docs/x.md'], pr: { number: 3 } }), item(4, { files: ['docs/y.md'], pr: { number: 4 } }), item(5, { files: ['app/plumb.html', 'app/sw.js'], pr: { number: 5 } })]);
const pair = (a, b) => ov.find((o) => o.a === a && o.b === b) || {};
t('A37 overlap: "shares only the version files" is told apart from "shares app/a.js" and "no shared files"', pair(2, 5).verdict === 'version' && pair(1, 3).verdict === 'shares' && pair(1, 3).files.join() === 'app/a.js' && pair(3, 4).verdict === 'none', JSON.stringify(ov));
t('A38 overlap: a stacked pair is marked stacked, the others are not', pair(1, 2).stacked === true && pair(1, 3).stacked === false);

/* items need a pull request to count: no pull request, no pair */
t('A39 overlap: an item with no pull request makes no pair', q.computeOverlaps([item(1, { files: ['a'] }), item(2, { files: ['a'], pr: { number: 2 } })]).length === 0);

/* the ledger keeps everything the next pass needs (a retry that has to wait for the queue must not lose what failed) */
const rt = L.decode(L.encode(ledger([item(1, { state: 'waiting', attempt: 1, retried: true, model: 'opus', failure: 'The first try ended like this: a check failed.', headBranch: 'claude/x-91', base: 'main', wip: 'claude/wip-x-91', branch: 'claude/x-91', runId: '901', label: 'lr300-i201-a1-sonnet', prevPr: { number: 499, url: 'https://github.com/o/r/pull/499', title: 'x' }, pr: { number: 400, url: 'https://github.com/o/r/pull/400', title: 'y' }, version: '2.600.0' })])));
t('L1 the ledger round trip keeps the failure text, the saved branches, the run, the label and both pull requests', rt && rt.items[0].failure === 'The first try ended like this: a check failed.' && rt.items[0].headBranch === 'claude/x-91' && rt.items[0].wip === 'claude/wip-x-91' && rt.items[0].runId === '901' && rt.items[0].label === 'lr300-i201-a1-sonnet' && rt.items[0].prevPr.number === 499 && rt.items[0].pr.number === 400 && rt.items[0].version === '2.600.0', JSON.stringify(rt && rt.items[0]));
t('L2 a ledger body with a broken or hostile block is refused, never half read', L.decode('<!-- long-run-ledger {nope -->') === null && L.decode('x') === null && L.decode(L.encode(Object.assign(ledger([item(1)]), { items: [item(1, { runId: '1; rm -rf' })] }))) === null && L.decode(L.encode(Object.assign(ledger([item(1)]), { items: [item(1, { base: '--force' })] }))).items[0].base === undefined);
t('L3 a title that tries to close the hidden block cannot (--> is escaped)', (() => { const x = L.decode(L.render(ledger([item(1, { title: 'a --> <script> b' })]))); return x && x.items[0].title === 'a --> <script> b'; })());

/* ---------------- parsing and the window ---------------- */
t('P1 the item list: "212, 214 215 #216" in order, no repeats', JSON.stringify(q.parseItems('212, 214 215 #216, 212').items) === '[212,214,215,216]');
t('P2 more than 10 items is refused', q.parseItems('1,2,3,4,5,6,7,8,9,10,11').ok === false);
t('P3 an empty list or a word is refused', q.parseItems('').ok === false && q.parseItems('abc').ok === false && q.parseItems('12, x').ok === false);
const at = (iso) => Date.parse(iso);
let w = q.resolveWindow({ window: 'overnight (until 6 AM)', now: at('2026-12-16T03:00:00Z') });
t('W1 overnight started at 10 PM ends at the next 6 AM Detroit', w.ok && w.windowEnd === at('2026-12-16T11:00:00Z') && w.kind === 'overnight', JSON.stringify(w));
w = q.resolveWindow({ window: 'overnight (until 6 AM)', now: at('2026-12-16T06:30:00Z') });
t('W2 overnight started at 1:30 AM ends at 6 AM the same morning', w.windowEnd === at('2026-12-16T11:00:00Z'));
w = q.resolveWindow({ window: 'overnight (until 6 AM)', now: at('2026-12-16T16:00:00Z') });
t('W3 overnight started at 11 AM ends at 6 AM tomorrow', w.windowEnd === at('2026-12-17T11:00:00Z'));
w = q.resolveWindow({ window: 'overnight (until 6 AM)', now: at('2027-03-14T03:00:00Z') });
t('W4 daylight saving: 10 PM the night before the spring change ends at 6 AM EDT (10:00 UTC)', w.windowEnd === at('2027-03-14T10:00:00Z'), new Date(w.windowEnd).toISOString());
w = q.resolveWindow({ window: 'overnight (until 6 AM)', now: at('2026-11-01T03:00:00Z') });
t('W5 daylight saving: the night before the fall change ends at 6 AM EST (11:00 UTC)', w.windowEnd === at('2026-11-01T11:00:00Z'), new Date(w.windowEnd).toISOString());
w = q.resolveWindow({ window: '4 hours', now: NOW });
t('W6 "4 hours" ends 4 hours from now', w.windowEnd === NOW + 4 * 3600000 && w.kind === '4 hours');
w = q.resolveWindow({ window: 'until a time I type', endsAt: '05:30', now: NOW });
t('W7 a typed time ends at the next 5:30 AM Detroit', w.ok && w.windowEnd === at('2026-12-16T10:30:00Z') && w.kind === 'timed', JSON.stringify(w));
w = q.resolveWindow({ window: 'until a time I type', endsAt: '5:30 am', now: NOW });
t('W8 "5:30 am" works too', w.ok && w.windowEnd === at('2026-12-16T10:30:00Z'));
t('W9 a typed time that is not a time is refused', q.resolveWindow({ window: 'until a time I type', endsAt: 'soon', now: NOW }).ok === false && q.resolveWindow({ window: 'until a time I type', endsAt: '', now: NOW }).ok === false);
t('W10 a window shorter than 60 minutes is refused (no item could start)', q.resolveWindow({ window: 'until a time I type', endsAt: '22:59', now: NOW }).ok === false);
t('W10b a window of exactly 60 minutes is allowed now', q.resolveWindow({ window: 'until a time I type', endsAt: '23:00', now: NOW }).ok === true);
t('W11 an unknown window is refused', q.resolveWindow({ window: 'forever', now: NOW }).ok === false);
/* Claude 5.6 (12/21/2026): any model id with opus in it is an Opus item for the budget, the explicit ids included */
['claude-opus-5-6', 'claude-opus-5-5'].forEach((id) => {
  s = ledger([item(1, { model: id })], { weeklyMinutes: 1000 });
  r = q.step(s, facts({ usage: usage(740, 40) }), NOW);
  t(`A11c an explicit ${id} item counts three times: 740 + 3 x 40 = 860 is refused`, starts(r).length === 0 && r.state.items[0].state === 'not_started');
  r = q.step(s, facts({ usage: usage(720, 40) }), NOW);
  t(`A11d an explicit ${id} item at 720 + 3 x 40 = 840 starts`, starts(r).length === 1 && starts(r)[0].model === id);
});
s = ledger([item(1, { model: 'claude-sonnet-5-6' })], { weeklyMinutes: 1000 });
r = q.step(s, facts({ usage: usage(740, 40) }), NOW);
t('A11e an explicit claude-sonnet-5-6 item counts once: 740 + 40 = 780 starts', starts(r).length === 1 && starts(r)[0].model === 'claude-sonnet-5-6');
const keep = L.decode(L.encode(ledger(['claude-sonnet-5-6', 'claude-opus-5-6', 'claude-sonnet-5-5', 'claude-opus-5-5', 'opus', 'sonnet', 'gpt-9'].map((m, i) => item(i + 1, { model: m })))));
t('A11f the ledger keeps an explicit model id as it is and reads an unknown one back as sonnet', keep && keep.items.map((i) => i.model).join(',') === 'claude-sonnet-5-6,claude-opus-5-6,claude-sonnet-5-5,claude-opus-5-5,opus,sonnet,sonnet');
const lowKept = L.decode(L.encode(ledger([item(1, { effort: 'low' }), item(2, { effort: 'medium' }), item(3, { effort: 'bogus' })])));
t('A11g the ledger keeps low effort and reads an unknown effort back as high', lowKept && lowKept.items.map((i) => i.effort).join(',') === 'low,medium,high');

/* ---------------- minutes ---------------- */
const runsList = [
  { id: 1, run_started_at: '2026-12-15T10:00:00Z', updated_at: '2026-12-15T10:30:00Z', display_title: 'Claude run' },
  { id: 2, run_started_at: '2026-12-15T12:00:00Z', updated_at: '2026-12-15T12:10:00Z', display_title: 'Claude run lr300-i201-a2-opus' },
  { id: 4, run_started_at: '2026-12-15T14:00:00Z', updated_at: '2026-12-15T14:10:00Z', display_title: 'Claude run lr300-i202-a2-claude-opus-5-6' },
  { id: 5, run_started_at: '2026-12-15T15:00:00Z', updated_at: '2026-12-15T15:10:00Z', display_title: 'Claude run lr300-i203-a1-claude-sonnet-5-6' },
  { id: 3, run_started_at: '2026-12-01T12:00:00Z', updated_at: '2026-12-01T13:00:00Z', display_title: 'Claude run' },
];
const wm = q.weightedMinutes(runsList, NOW);
t('M1 minutes: runs from the last 7 days only, an Opus run counted 3 times (30 + 3 x 10 = 60), the explicit claude-opus-5-6 id too (+ 30), claude-sonnet-5-6 once (+ 10)', wm.used === 100, JSON.stringify(wm));
t('M2 the estimate for one item is the median of recent runs, between 15 and 90 minutes', wm.estimate >= 15 && wm.estimate <= 90 && q.weightedMinutes([], NOW).estimate === 45);

console.log(fails ? `\nclaudeQueue: FAIL (${fails})` : '\nclaudeQueue: PASS');
process.exit(fails ? 1 : 0);
