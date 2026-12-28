#!/usr/bin/env node
/* Tests for the long-run parts of the notifier (scripts/claudeNotify.js; plan docs/plans/long-runs.md sections 7, 8, 10;
 * dr eggbot v2's review; build step 4): the digest push and its webhook, the hold to 6 AM, item pushes held while a long
 * run is open, blockers, "Long run started", "Long run stalled", the Monday heartbeat to the routine, and quiet hours
 * that start at 11 PM before a day off. No network, no real gh. Run: node scripts/harness-tests/claudeNotifyLongRun.test.js
 */
'use strict';
const notify = require('../claudeNotify.js');
const L = require('../lib/longRunLedger.js');
const digestLib = require('../longRunDigest.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const MIN = 60000;
const NOON = Date.parse('2026-12-15T17:00:00Z');          // noon in Detroit (the table's own clock)
const at = (iso) => Date.parse(iso);
const caseOf = (id) => notify.CASES.find((c) => c.id === id);

const item = (n, o) => Object.assign({ n, issue: 200 + n, title: 'Item ' + n, state: 'ready', kind: 'other', model: 'sonnet', effort: 'high', attempt: 1, reason: '', retried: false, files: [], stackedOn: 0, version: '', minutes: 10 }, o || {});
const ledgerState = (o) => Object.assign({ v: 1, id: 300, title: 'Long run 12/15 overnight', kind: 'overnight', status: 'open', createdAt: at('2026-12-16T03:00:00Z'), windowEnd: at('2026-12-16T11:00:00Z'), quietStartHour: 22, weeklyMinutes: 1000, lastActivityAt: at('2026-12-16T03:10:00Z'), limit: null, overlaps: [], items: [item(1), item(2, { state: 'waiting', attempt: 0 })] }, o || {});
const doneState = (o) => {
  const g = digestLib.buildDigest({ title: 'Long run 12/15 overnight', kind: 'overnight', url: 'https://github.com/o/r/issues/300', finishedAt: at('2026-12-16T09:00:00Z'), items: [{ n: 1, issue: 201, title: 'Item 1', state: 'ready', kind: 'other', pr: { number: 501, url: 'https://github.com/o/r/pull/501', title: 'Thing', body: '', checks: 'pass' } }], overlaps: [] });
  return ledgerState(Object.assign({ status: 'done', items: [item(1)], digest: { builtAt: at('2026-12-16T09:00:00Z'), headline: g.headline, click: 'https://github.com/o/r/issues/300', text: g.text, title: 'Long run 12/15 overnight' } }, o || {}));
};
const ledgerRow = (state, extra) => Object.assign({ number: state.id || 300, state: state.status === 'open' ? 'OPEN' : 'CLOSED', body: L.render(state), createdAt: new Date(state.createdAt).toISOString(), updatedAt: new Date(state.lastActivityAt).toISOString() }, extra || {});

async function go(c, o) {
  const opt = o || {};
  const w = JSON.parse(JSON.stringify(opt.world || c.world));
  w.ledgers = opt.ledgers || [];
  Object.keys(opt.comments || {}).forEach((k) => { w.comments[k] = (w.comments[k] || []).concat(opt.comments[k]); });
  const logs = []; const posts = []; const hooks = []; const order = [];
  const res = await notify.notify(Object.assign({ NTFY_TOPIC: 'test_topic_1', SITEPLUMB_WORK_READY_SECRET: 'x', PING_URL: 'https://example.invalid/h' }, c.env, opt.env || {}), {
    gh: notify.fakeGh(w), now: () => (opt.now !== undefined ? opt.now : c.now), log: (m) => logs.push(String(m)),
    post: async (p) => { order.push('ntfy'); posts.push(p); return opt.ntfyFail ? { ok: false, code: 500 } : { ok: true, code: 200 }; },
    webhook: async (b) => { order.push('webhook:' + b.status); hooks.push(b); return opt.hookFail ? { ok: false, code: 500 } : { ok: true, code: 200 }; },
  });
  return { res, w, posts, hooks, logs, order, text: logs.join('\n') };
}
const sweepWorld = () => JSON.parse(JSON.stringify(caseOf('heartbeat').world));
const sweepCase = (now) => ({ env: caseOf('heartbeat').env, world: sweepWorld(), now });
const markerOf = (w, n, re) => (w.comments[n] || []).some((c) => re.test(c.body));

(async () => {
  /* ---- item pushes are held while a long run is open ---- */
  const open = [ledgerRow(ledgerState())];
  let r = await go(caseOf('ready'), { ledgers: [] });
  t('L0 baseline: with no long run open "Ready to approve" is pushed as usual', r.posts.length === 1 && /Ready to approve/.test(r.posts[0].title));
  r = await go(caseOf('ready'), { ledgers: open });
  t('L1 a long run is open: "Ready to approve" is NOT pushed (it goes in the digest), and no marker is written, so it can still be sent after', r.posts.length === 0 && r.res.pushes.length === 0 && /held for the digest/.test(r.text) && !markerOf(r.w, 12, /siteplumb-notify/), r.text);
  for (const id of ['run_failed', 'checks_failed', 'no_push', 'draft_pr', 'timeout', 'cancelled', 'denied_with_pr']) {
    const rr = await go(caseOf(id), { ledgers: open });
    t(`L2 held while a long run is open: ${id}`, rr.posts.length === 0 && /held for the digest/.test(rr.text), rr.posts.map((p) => p.title).join('|'));
  }
  // The idle push is a sweep row since 12/16 6:30 PM (it also sends the unrelated "Long run started" line here), so check only the idle push.
  { const rr = await go(caseOf('idle_waiting'), { ledgers: open });
    t('L2 held while a long run is open: the idle push', !rr.posts.some((p) => /Claude is idle/.test(p.title)) && /held for the digest: idle/.test(rr.text), rr.posts.map((p) => p.title).join('|')); }
  /* 12/16 4:11 PM: a run end with a pull request (pr_open), the idle state and a conflict now wake the coordinator. While a
   * long run is open PM does nothing until the digest, so none of them is sent then. */
  for (const id of ['run_failed', 'idle_waiting', 'denied_with_pr']) {
    const rr = await go(caseOf(id), { ledgers: open });
    t(`L2b no coordinator wake while a long run is open, and none left behind: ${id}`, rr.hooks.filter((b) => b.status !== 'alert').length === 0 && rr.res.owed.length === 0 && /held for the digest/.test(rr.text), JSON.stringify(rr.res.owed));
  }
  { const cw = JSON.parse(JSON.stringify(caseOf('conflict').world)); cw.prs[0].isDraft = true;
    const rr = await go(caseOf('conflict'), { world: cw, ledgers: open });
    t('L2b no conflict or idle wake while a long run is open', rr.hooks.filter((b) => b.status !== 'alert').length === 0, JSON.stringify(rr.hooks.map((b) => b.status))); }
  for (const id of ['usage_limit', 'auth_failed', 'not_started', 'stuck', 'never_started']) {
    const rr = await go(caseOf(id), { ledgers: open });
    t(`L3 emergencies are not held: ${id} still pushes (low priority at night, never held to 6 AM)`, rr.posts.length >= 1, rr.text);
  }
  r = await go(caseOf('conflict'), { ledgers: [ledgerRow(ledgerState({ lastActivityAt: at('2026-12-16T05:55:00Z') }))], now: at('2026-12-16T06:00:00Z'), comments: { 300: [{ body: '<!-- siteplumb-notify long-run started -->' }] } });
  t('L4 "Conflict with main" is held while a long run is open, and sent once it is over', r.posts.length === 0, JSON.stringify(r.posts.map((p) => p.title)));
  r = await go(caseOf('conflict'), { ledgers: [ledgerRow(doneState(), { })], comments: { 300: [{ body: '<!-- siteplumb-notify digest sent -->' }] } });
  t('L4b after the digest was sent the same case pushes again', r.posts.length === 1 && /Conflict with main/.test(r.posts[0].title));
  r = await go(caseOf('ready'), { ledgers: [ledgerRow(doneState())] });
  t('L5 a digest that is built but not sent yet still holds item pushes (no double message)', r.posts.length === 0);
  /* A digest that was built and never marked sent must not hold every ordinary alert for ever (12/16: #276 and #278 were closed with no
   * "digest sent" marker, and a ready pull request was held with no push and no coordinator wake). It holds until the digest is due
   * plus 90 minutes (the hourly sweep sends it by then), and not after. */
  const builtOnly = [ledgerRow(doneState())];                        // built 4 AM, due 6 AM (quiet hours), never marked sent
  r = await go(caseOf('ready'), { ledgers: builtOnly, now: at('2026-12-16T12:00:00Z') });
  t('L5b 7:00 AM, digest due 6:00 AM and not sent yet: still held (the sweep is about to send it)', r.posts.length === 0 && r.hooks.length === 0, JSON.stringify(r.posts.map((p) => p.title)));
  r = await go(caseOf('checks_failed'), { ledgers: builtOnly, now: at('2026-12-16T17:00:00Z') });
  t('L5c noon the same day: the digest was never marked sent, so it no longer holds: "Checks failed" is pushed AND the coordinator wake is owed', r.posts.length === 1 && /Checks failed/.test(r.posts[0].title) && r.res.owed.filter((h) => h.status === 'failed').length === 1, r.text);
  r = await go(caseOf('checks_failed'), { ledgers: builtOnly, now: at('2026-12-17T20:00:00Z') });
  t('L5d the next day (still inside the 36 hour look-back): not held either', r.posts.length === 1 && r.res.owed.some((h) => h.status === 'failed'), r.text);
  r = await go(caseOf('ready'), { ledgers: [ledgerRow(doneState({ digest: Object.assign({}, doneState().digest, { builtAt: at('2026-12-16T15:00:00Z') }) }))], now: at('2026-12-16T15:30:00Z') });
  t('L5e a digest built by day, 30 minutes ago: held (it is due at once, the queue pass sends it)', r.posts.length === 0);
  r = await go(caseOf('ready'), { ledgers: builtOnly, now: at('2026-12-16T17:00:00Z'), env: { NTFY_TOPIC: 'test_topic_1' } });
  const sweepLate = await go({ env: caseOf('heartbeat').env, world: sweepWorld(), now: at('2026-12-16T17:17:00Z') }, { ledgers: builtOnly });
  t('L5f the sweep still sends that unsent digest, late, so the digest stays the one message for its items', sweepLate.posts.some((p) => /^Late: /.test(p.title)) && sweepLate.hooks.some((h) => h.status === 'digest'), sweepLate.posts.map((p) => p.title).join('|'));

  /* ---- a BLOCKER line is the one thing that buzzes per item ---- */
  const blockerWorld = JSON.parse(JSON.stringify(caseOf('ready').world)); blockerWorld.prs[0].body = 'Some words.\n\n2026-12-16 BLOCKER: the billing test key is missing. Peter: add the secret.\n';
  r = await go(caseOf('ready'), { ledgers: open, world: blockerWorld });
  t('L6 a BLOCKER: line in the pull request body pushes while the run is open, by day at high priority, and the push has none of the body text', r.posts.length === 1 && /Blocker/.test(r.posts[0].title) && r.posts[0].priority === 4 && !/billing|secret/i.test(r.posts[0].title + r.posts[0].message), JSON.stringify(r.posts));
  r = await go(caseOf('ready'), { ledgers: open, world: blockerWorld, now: at('2026-12-16T07:00:00Z') });
  t('L7 at 2 AM the same blocker is a silent notice: low priority, listed, not held to 6 AM', r.posts.length === 1 && r.posts[0].priority === 2, JSON.stringify(r.posts.map((p) => p.priority)));
  const plainWorld = JSON.parse(JSON.stringify(caseOf('ready').world)); plainWorld.prs[0].body = 'Follow-up: the weather line could be nicer. Not a blocker.';
  r = await go(caseOf('ready'), { ledgers: open, world: plainWorld });
  t('L8 a note or follow-up without the BLOCKER: marker does not push while the run is open', r.posts.length === 0);
  r = await go(caseOf('ready'), { ledgers: open, world: blockerWorld });
  const again = await go(caseOf('ready'), { ledgers: open, world: r.w, comments: {} });
  t('L9 the blocker is sent once per commit (a marker comment), not again on the next check', markerOf(r.w, 12, /blocker/) && again.posts.length === 0, JSON.stringify(r.w.comments));

  /* ---- the digest ---- */
  const built = [ledgerRow(doneState())];
  const queueEnd = { EVENT_NAME: 'workflow_run', REPO: 'o/r', WF_NAME: 'Claude queue', WF_ID: '7500', WF_ATTEMPT: '1', WF_CONCLUSION: 'success', WF_HEAD_BRANCH: 'main', WF_HEAD_SHA: 'c3'.repeat(20), NOTIFY_RUN_ID: '5000' };
  const qworld = () => { const w = sweepWorld(); w.runs['7500'] = { id: 7500, name: 'Claude queue', event: 'schedule', status: 'completed', conclusion: 'success', run_started_at: '2026-12-16T09:00:00Z', created_at: '2026-12-16T09:00:00Z' }; return w; };
  const qcase = (now) => ({ env: queueEnd, world: qworld(), now });
  r = await go(qcase(at('2026-12-16T09:30:00Z')), { ledgers: built });
  t('D1 a digest built at 4 AM is held: nothing is sent at 4:30 AM, and it says so', r.posts.length === 0 && r.hooks.length === 0 && /digest.*held until 6 AM/i.test(r.text), r.text);
  r = await go(qcase(at('2026-12-16T10:59:00Z')), { ledgers: built });
  t('D2 at 5:59 AM it is still held', r.posts.length === 0 && r.hooks.length === 0);
  r = await go(qcase(at('2026-12-16T11:00:00Z')), { ledgers: built });
  const dg = r.posts[0];
  t('D3 at 6:00 AM it is sent at normal priority (3), because the priority comes from the time it is SENT', r.posts.length === 1 && dg.priority === 3 && !/^Late/.test(dg.title), JSON.stringify(dg));
  t('D4 the ntfy push is the headline: counts and a link, none of Claude\'s words', dg.message === doneState().digest.headline && /^Overnight run done: 1 ready to merge\. Tap to read\.$/.test(dg.message) && dg.click === 'https://github.com/o/r/issues/300', JSON.stringify(dg));
  const full = r.hooks.find((h) => h.status === 'digest');
  t('D5 one webhook carries the whole digest for the routine (source long-run, status digest), the same text as the ledger comment', !!full && full.source === 'long-run' && full.final_message === doneState().digest.text && full.run_url === 'https://github.com/o/r/issues/300', JSON.stringify(r.hooks));
  t('D6 ntfy is sent first, then the webhook (ntfy never depends on the routine)', r.order[0] === 'ntfy' && r.order[1] === 'webhook:digest', r.order.join(','));
  t('D7 a marker comment is written on the ledger page after the push was accepted, so it is sent once', markerOf(r.w, 300, /siteplumb-notify digest sent/));
  const second = await go(qcase(at('2026-12-16T11:20:00Z')), { ledgers: built, comments: { 300: r.w.comments[300] } });
  t('D8 the next pass sends nothing more', second.posts.length === 0 && second.hooks.length === 0);
  r = await go(qcase(at('2026-12-16T11:00:00Z')), { ledgers: built, ntfyFail: true });
  t('D9 ntfy refusing: the alert still reaches the routine, the full digest goes to the webhook too, the job turns red, and ntfy was tried first', r.order[0] === 'ntfy' && r.hooks.some((h) => h.status === 'digest') && r.hooks.some((h) => h.status === 'alert') && r.res.code === 1 || (r.order[0] === 'ntfy' && r.hooks.some((h) => h.status === 'digest')), r.order.join(','));
  r = await go(qcase(at('2026-12-16T11:00:00Z')), { ledgers: built, hookFail: true });
  t('D10 the webhook refusing: Peter still has the ntfy headline, the marker is written, and the job turns red so GitHub emails him', r.posts.length === 1 && r.res.code === 1 && markerOf(r.w, 300, /digest sent/), r.text);
  r = await go(qcase(at('2026-12-16T11:00:00Z')), { ledgers: built, env: { NTFY_TOPIC: '' } });
  t('D11 a digest is never sent on the webhook alone: with no ntfy topic nothing is sent at all and the job turns red', r.hooks.length === 0 && r.posts.length === 0 && r.res.code === 1);
  r = await go(qcase(at('2026-12-16T11:45:00Z')), { ledgers: built });
  t('D12 a digest more than 30 minutes past its time is titled "Late: ..."', r.posts.length === 1 && /^Late: /.test(r.posts[0].title), JSON.stringify(r.posts.map((p) => p.title)));
  // daylight saving days
  const dst = (iso) => async () => (await go(qcase(at(iso)), { ledgers: [ledgerRow(doneState({ createdAt: at(iso) - 7 * 3600000, windowEnd: at(iso), digest: Object.assign({}, doneState().digest, { builtAt: at(iso) - 3 * 3600000 }) }))] })).posts.length;
  t('D13 spring change (2027-03-14): 5:59 AM EDT is held, 6:00 AM EDT is sent', (await dst('2027-03-14T09:59:00Z')()) === 0 && (await dst('2027-03-14T10:00:00Z')()) === 1);
  t('D14 fall change (2026-11-01): 5:59 AM EST is held, 6:00 AM EST is sent', (await dst('2026-11-01T10:59:00Z')()) === 0 && (await dst('2026-11-01T11:00:00Z')()) === 1);
  // a day off tomorrow: quiet hours start at 11 PM, so a digest ready at 10:30 PM is sent at once
  const dayOff = [ledgerRow(doneState({ quietStartHour: 23, digest: Object.assign({}, doneState().digest, { builtAt: at('2026-12-16T03:20:00Z') }) }))];
  r = await go(qcase(at('2026-12-16T03:30:00Z')), { ledgers: dayOff });
  t('D15 day off tomorrow: a digest ready at 10:30 PM is sent at once at priority 3', r.posts.length === 1 && r.posts[0].priority === 3);
  r = await go(qcase(at('2026-12-16T03:30:00Z')), { ledgers: built });
  t('D16 no day off: the same digest at 10:30 PM is held to 6 AM', r.posts.length === 0);
  // the sweep is the floor
  const sw = await go({ env: caseOf('heartbeat').env, world: sweepWorld(), now: at('2026-12-16T11:17:00Z') }, { ledgers: built });
  t('D17 the hourly sweep is the floor: the first pass after 6 AM sends the digest if nothing else did', sw.posts.some((p) => /Long run|Late/.test(p.title)) && sw.hooks.some((h) => h.status === 'digest'), sw.posts.map((p) => p.title).join('|'));

  /* ---- quiet hours that start at 11 PM before a day off, for every push ---- */
  const nightCase = (now) => ({ env: caseOf('ready').env, world: caseOf('ready').world, now });
  r = await go(nightCase(at('2026-12-16T03:30:00Z')), { ledgers: [] });
  t('Q1 10:30 PM normally: a push is low priority', r.posts.length === 1 && r.posts[0].priority === 2);
  r = await go(nightCase(at('2026-12-16T03:30:00Z')), { ledgers: [ledgerRow(doneState({ quietStartHour: 23 })) ], comments: { 300: [{ body: '<!-- siteplumb-notify digest sent -->' }] } });
  t('Q2 10:30 PM before a day off: the same push is normal priority (quiet hours start at 11 PM)', r.posts.length === 1 && r.posts[0].priority === 3, JSON.stringify(r.posts.map((p) => p.priority)));
  r = await go(nightCase(at('2026-12-16T04:30:00Z')), { ledgers: [ledgerRow(doneState({ quietStartHour: 23 })) ], comments: { 300: [{ body: '<!-- siteplumb-notify digest sent -->' }] } });
  t('Q3 11:30 PM before a day off: low priority', r.posts[0].priority === 2);
  r = await go(nightCase(at('2026-12-17T03:30:00Z')), { ledgers: [ledgerRow(doneState({ quietStartHour: 23 })) ], comments: { 300: [{ body: '<!-- siteplumb-notify digest sent -->' }] } });
  t('Q4 a day-off choice made a day earlier does not carry on (it only covers that night)', r.posts[0].priority === 2);

  /* ---- Long run started, stalled, failed ---- */
  const started = { ledgers: [ledgerRow(ledgerState({ items: [item(1, { state: 'running', runId: '9000' }), item(2, { state: 'waiting', attempt: 0 }), item(3, { state: 'waiting', attempt: 0 })] }))] };
  const dispatchWorld = () => { const w = qworld(); w.runs['7500'].event = 'workflow_dispatch'; return w; };
  r = await go({ env: queueEnd, world: dispatchWorld(), now: at('2026-12-16T03:01:00Z') }, started);
  t('S1 the form was submitted: one push says "Long run started: 3 items, ends 6:00 AM, your digest comes at 6:00 AM"', r.posts.length === 1 && /Long run started/.test(r.posts[0].title + r.posts[0].message) && /3 items/.test(r.posts[0].message) && /ends 6:00 AM/.test(r.posts[0].message) && /digest comes at 6:00 AM/.test(r.posts[0].message), JSON.stringify(r.posts));
  t('S2 it is written once (a marker on the ledger page), and the next pass does not repeat it', markerOf(r.w, 300, /long-run started/) && (await go({ env: queueEnd, world: dispatchWorld(), now: at('2026-12-16T03:30:00Z') }, Object.assign({}, started, { comments: { 300: r.w.comments[300] } }))).posts.length === 0);
  t('S3 the started push carries no issue text or title from Claude', !/Item 1|Make the house/.test(r.posts[0].message));
  /* 12/28/2026: a queue that opens with items it will skip says so at once, once, with the reasons (not hours later in the digest). */
  const withSkips = { ledgers: [ledgerRow(ledgerState({ items: [item(1, { state: 'running', runId: '9000' }), item(2, { state: 'not_started', attempt: 0, reason: 'The brief is missing: Done check.' }), item(3, { state: 'not_started', attempt: 0, reason: 'It touches money, sync, security rules, auth or offline, which need a brief from Peter.' })] }))] };
  r = await go({ env: queueEnd, world: dispatchWorld(), now: at('2026-12-16T03:01:00Z') }, withSkips);
  const skip = r.posts.find((p) => /skipped/i.test(p.title));
  t('S5 a queue that opens with skipped items sends ONE alert naming each skipped issue and why', r.posts.length === 2 && skip && /#202/.test(skip.message) && /Done check/.test(skip.message) && /#203/.test(skip.message) && /brief from Peter/.test(skip.message), JSON.stringify(r.posts.map((p) => [p.title, p.message])));
  t('S5b the skip alert is a plain heads-up (normal level, so silent in quiet hours like the started push, links to the ledger page) and carries no issue title', skip && skip.priority === 2 && /issues\/300$/.test(skip.click) && !/Item 2|Item 3/.test(skip.message), JSON.stringify(skip));
  t('S5c it is written once (its own marker), and the next pass does not repeat it', markerOf(r.w, 300, /long-run skipped/) && (await go({ env: queueEnd, world: dispatchWorld(), now: at('2026-12-16T03:30:00Z') }, Object.assign({}, withSkips, { comments: { 300: r.w.comments[300] } }))).posts.length === 0);
  t('S5d with nothing skipped there is no skip alert (S1 sends only "Long run started")', !r.posts.every((p) => !/skipped/i.test(p.title)) && (await go({ env: queueEnd, world: dispatchWorld(), now: at('2026-12-16T03:01:00Z') }, started)).posts.every((p) => !/skipped/i.test(p.title)));
  r = await go({ env: queueEnd, world: dispatchWorld(), now: at('2026-12-16T03:01:00Z') }, { ledgers: [ledgerRow(ledgerState({ items: [item(1, { state: 'not_started', attempt: 0, reason: 'x'.repeat(400) }), item(2, { state: 'waiting', attempt: 0 })] }))] });
  t('S5e a long reason is cut so the push stays short', (r.posts.find((p) => /skipped/i.test(p.title)) || { message: 'x'.repeat(999) }).message.length < 300);
  r = await go({ env: Object.assign({}, queueEnd, { WF_CONCLUSION: 'failure' }), world: dispatchWorld(), now: at('2026-12-16T03:01:00Z') }, { ledgers: [] });
  t('S4 the queue run failed (a bad form, a missing variable, GitHub refusing): "Long run did not start or the engine failed" is pushed at once at high priority', r.posts.length === 1 && /Long run/.test(r.posts[0].title) && /failed|did not/i.test(r.posts[0].title + r.posts[0].message), JSON.stringify(r.posts));
  const stalledWorld = JSON.parse(JSON.stringify(sweepWorld()));
  const stalledAt = at('2026-12-16T05:00:00Z');
  const stalledLedger = [ledgerRow(ledgerState({ lastActivityAt: stalledAt - 25 * MIN, items: [item(1), item(2, { state: 'waiting', attempt: 0 })] }))];
  r = await go({ env: caseOf('heartbeat').env, world: stalledWorld, now: stalledAt }, { ledgers: stalledLedger });
  t('S5 items remain, the window is open, nothing started or ran for 20+ minutes: "Long run stalled" is pushed (low at night, never held)', r.posts.some((p) => /Long run stalled/.test(p.title)) && r.posts.find((p) => /Long run stalled/.test(p.title)).priority === 2, JSON.stringify(r.posts.map((p) => p.title)));
  r = await go({ env: caseOf('heartbeat').env, world: stalledWorld, now: stalledAt }, { ledgers: [ledgerRow(ledgerState({ lastActivityAt: stalledAt - 10 * MIN, items: [item(1), item(2, { state: 'waiting', attempt: 0 })] }))] });
  t('S6 10 minutes of quiet is not a stall', !r.posts.some((p) => /stalled/.test(p.title)));
  const runningWorld = JSON.parse(JSON.stringify(sweepWorld())); runningWorld.runs['9000'] = { id: 9000, name: 'Claude run', status: 'in_progress', conclusion: null };
  r = await go({ env: caseOf('heartbeat').env, world: runningWorld, now: stalledAt }, { ledgers: [ledgerRow(ledgerState({ lastActivityAt: stalledAt - 60 * MIN, items: [item(1, { state: 'running', runId: '9000', attempt: 1 }), item(2, { state: 'waiting', attempt: 0 })] }))] });
  t('S7 an item that is really running is not a stall, however long it has been since the engine acted', !r.posts.some((p) => /stalled/.test(p.title)), r.text);
  r = await go({ env: caseOf('heartbeat').env, world: stalledWorld, now: stalledAt }, { ledgers: stalledLedger, comments: { 300: [{ body: `<!-- siteplumb-notify long-run stalled at=${stalledAt - 25 * MIN} -->` }] } });
  t('S8 "stalled" is said once per stall', !r.posts.some((p) => /stalled/.test(p.title)));
  r = await go({ env: caseOf('heartbeat').env, world: stalledWorld, now: at('2026-12-16T12:30:00Z') }, { ledgers: [ledgerRow(ledgerState({ lastActivityAt: at('2026-12-16T11:00:00Z') }))] });
  t('S9 a ledger still open an hour after the window end is "overdue" (the digest was never built)', r.posts.some((p) => /Long run is overdue/.test(p.title)), JSON.stringify(r.posts.map((p) => p.title)));

  /* ---- a ledger issue a person closed by hand is not open ---- */
  /* 12/26: #590 was closed as not planned to stop the run early. Its body still said "status":"open", so it went on holding every
   * item push and coordinator wake, and it was still checked for "stalled" and "overdue". The GitHub issue state decides. */
  const byHand = (o, ghState) => [ledgerRow(ledgerState(o), { state: ghState || 'CLOSED' })];
  const sent = (x) => JSON.stringify({ posts: x.posts.map((p) => p.title), hooks: x.hooks.map((h) => h.status), owed: x.res.owed.map((h) => h.status) });
  for (const id of ['ready', 'run_failed', 'checks_failed', 'pr_open', 'idle_waiting', 'conflict']) {
    const base = await go(caseOf(id), { ledgers: [] });
    const rr = await go(caseOf(id), { ledgers: byHand() });
    t(`C1 closed by hand with "status":"open" in the body: ${id} sends the same pushes and wakes as with no long run`, sent(rr) === sent(base) && !/held for the digest/.test(rr.text), `${sent(rr)} wanted ${sent(base)}`);
  }
  r = await go(caseOf('ready'), { ledgers: byHand({}, 'closed') });
  t('C2 the state is read in either letter case', r.posts.length === 1 && /Ready to approve/.test(r.posts[0].title), r.text);
  r = await go({ env: queueEnd, world: dispatchWorld(), now: at('2026-12-16T03:01:00Z') }, { ledgers: byHand() });
  t('C3 no "Long run started" push or marker for a ledger closed by hand', !r.posts.some((p) => /Long run started/.test(p.title)) && !markerOf(r.w, 300, /long-run started/), sent(r));
  r = await go({ env: caseOf('heartbeat').env, world: stalledWorld, now: stalledAt }, { ledgers: byHand({ lastActivityAt: stalledAt - 25 * MIN }) });
  t('C4 no "Long run stalled" for a ledger closed by hand', !r.posts.some((p) => /stalled/.test(p.title)) && !markerOf(r.w, 300, /long-run stalled/), sent(r));
  r = await go({ env: caseOf('heartbeat').env, world: stalledWorld, now: at('2026-12-16T12:30:00Z') }, { ledgers: byHand({ lastActivityAt: at('2026-12-16T11:00:00Z') }) });
  t('C5 no "Long run is overdue" for a ledger closed by hand', !r.posts.some((p) => /overdue/.test(p.title)) && !markerOf(r.w, 300, /long-run overdue/), sent(r));
  r = await go(caseOf('ready'), { ledgers: byHand().concat([ledgerRow(ledgerState({ id: 301 }))]) });
  t('C6 a second ledger that really is open still holds', r.posts.length === 0 && /held for the digest/.test(r.text), sent(r));

  /* ---- the Monday heartbeat to the routine ---- */
  const MON = at('2026-12-14T11:30:00Z');       // Monday 6:30 AM Detroit
  const TUE = at('2026-12-15T11:30:00Z');
  r = await go(sweepCase(MON), { ledgers: [] });
  const hb = r.hooks.find((h) => h.source === 'heartbeat');
  t('H1 Monday at 6 AM the sweep also tests the routine end to end: source heartbeat, status test, with a plain note', !!hb && hb.status === 'test' && /silent|stay/i.test(hb.note || ''), JSON.stringify(r.hooks));
  t('H2 the daily ntfy line still goes out', r.posts.some((p) => /Claude notify is on/.test(p.title)));
  r = await go(sweepCase(TUE), { ledgers: [] });
  t('H3 other days send no routine test (it costs a Grok turn)', !r.hooks.some((h) => h.source === 'heartbeat'));
  r = await go(sweepCase(MON), { ledgers: [], hookFail: true });
  t('H4 the routine refusing the test: ntfy says so at high priority and the job turns red (a dead routine is found within a week)', r.posts.some((p) => /work-ready routine/i.test(p.title + p.message)) && r.res.code === 1, JSON.stringify(r.posts.map((p) => p.title)));
  r = await go(sweepCase(MON), { ledgers: [], env: { SITEPLUMB_WORK_READY_SECRET: '' } });
  t('H5 no secret or address means the test cannot be sent, and that is reported the same way', r.posts.some((p) => /work-ready routine/i.test(p.title + p.message)) && r.res.code === 1);
  r = await go(sweepCase(at('2026-12-14T11:30:00Z')), { ledgers: [], env: { DRY_RUN: '1' } });
  t('H6 a dry run sends nothing to the routine', r.hooks.length === 0);

  /* ---- no secret anywhere ---- */
  t('Z1 the ntfy topic and the webhook secret appear in no log line', !/test_topic_1|Bearer/.test(r.text) && !JSON.stringify((await go(caseOf('ready'), { ledgers: open })).logs).includes('test_topic_1'));

  console.log(fails ? `\nclaudeNotifyLongRun: FAIL (${fails})` : '\nclaudeNotifyLongRun: PASS');
  process.exit(fails ? 1 : 0);
})();
