#!/usr/bin/env node
/* Tests for the long-run engine as a whole (scripts/claudeQueue.js `run`) against a fake `gh`: the form, the chain,
 * the gates, the retry, the stop on a limit and the digest (docs/plans/long-runs.md; build step 2).
 * No network, no real gh, no real pushes. Run: node scripts/harness-tests/claudeQueueRun.test.js
 */
'use strict';
const q = require('../claudeQueue.js');
const L = require('../lib/longRunLedger.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const MIN = 60000;
const T0 = Date.parse('2026-12-16T03:00:00Z');   // 10:00 PM Detroit, 12/15

const brief = (files) => `## Goal and why\nMake the house page better for homeowners.\n\n## Files\n${files || 'app/plumb.html'}\n\n## Done check\nA new sim check fails before and passes after.`;

/* A small fake GitHub. Every gh call goes through `gh`, is recorded in `calls`, and answers from the world. */
function world(o) {
  const w = Object.assign({
    now: T0, issues: {}, ledgers: {}, nextIssue: 300, comments: [], closedIssues: [], labelsMade: [], runs: [], dispatched: [], calls: [], prs: {}, refs: [], checkRuns: {}, files: {}, closedPrs: [],
    nextRun: 9000, queued: [], failDispatch: false, hold: false,
  }, o || {});
  w.addIssue = (n, extra) => { w.issues[n] = Object.assign({ number: n, title: `Issue ${n} title`, body: brief(), labels: [], author: { login: 'owner' }, state: 'OPEN' }, extra || {}); };
  /* finish a run: spec { conclusion, reason, stop, until, wip, pr: { number, title, checks, files, draft }, branch } */
  w.finish = (label, spec) => {
    const r = w.runs.find((x) => x.display_title.includes(label));
    r.status = 'completed'; r.conclusion = spec.conclusion || 'success'; r.updated_at = new Date(w.now).toISOString();
    r.jobs = [{ id: r.id * 10 + 1, name: 'claude', ann: [{ title: 'siteplumb-run', message: `denials=0 stop=${spec.stop || 'none'} until=${spec.until ? new Date(spec.until).toISOString().replace(/\.\d+Z$/, 'Z') : 'none'} blocker=false` }] },
      { id: r.id * 10 + 2, name: 'retry', ann: [{ title: 'siteplumb-retry', message: `kind=none reason=${spec.reason || 'ok'}` }] }];
    if (spec.branch !== false) { const b = spec.branch || `claude/item-${r.id}`; if (spec.pr || spec.pushOnly) w.refs.push({ ref: `refs/heads/${b}-${r.id}` }); if (spec.pr) { const head = `claude/item-${r.id}-${r.id}`; w.prs[head] = { number: spec.pr.number, url: `https://github.com/o/r/pull/${spec.pr.number}`, title: spec.pr.title || `2.600.0: thing`, body: spec.pr.body === undefined ? '## Digest note\nWhat changed: a thing is better.\nWhy: builders asked.\nRecommendation: merge.\nYour decision: merge yes or no.' : spec.pr.body, isDraft: !!spec.pr.draft, state: 'OPEN', headRefName: head, headRefOid: 'a'.repeat(39) + String(spec.pr.number % 10) }; w.checkRuns[w.prs[head].headRefOid] = [{ id: spec.pr.number * 7, name: 'guard', status: spec.pr.checks === 'pending' ? 'in_progress' : 'completed', conclusion: spec.pr.checks === 'fail' ? 'failure' : 'success' }]; w.files[spec.pr.number] = spec.pr.files || ['scripts/x.js']; } }
    if (spec.wip) w.refs.push({ ref: `refs/heads/claude/wip-${r.id}-${r.id}`.replace(/wip-\d+-/, 'wip-item-') });
    return r;
  };
  w.gh = (args, input) => {
    const a = args.join(' '); w.calls.push({ a, input });
    let m;
    if (/^issue list .*--label long-run --state open/.test(a)) return JSON.stringify(Object.keys(w.ledgers).filter((n) => !w.closedIssues.includes(Number(n))).map((n) => ({ number: Number(n), title: 'x', body: w.ledgers[n] })));
    if ((m = a.match(/^issue view (\d+) /))) { const i = w.issues[m[1]]; if (!i) throw new Error('no such issue'); return JSON.stringify(i); }
    if (/^label create long-run/.test(a)) { w.labelsMade.push('long-run'); return ''; }
    if (/^issue create /.test(a)) { const n = w.nextIssue++; w.ledgers[n] = input; w.created = { title: args[args.indexOf('--title') + 1], label: args[args.indexOf('--label') + 1] }; return `https://github.com/o/r/issues/${n}\n`; }
    if ((m = a.match(/^issue edit (\d+) /))) { w.ledgers[m[1]] = input; return ''; }
    if ((m = a.match(/^issue comment (\d+) /))) { w.comments.push({ n: Number(m[1]), body: input }); return ''; }
    if ((m = a.match(/^issue close (\d+) /))) { w.closedIssues.push(Number(m[1])); return ''; }
    if (/^workflow run claude-run\.yml/.test(a)) {
      if (w.failDispatch) { w.refusals = (w.refusals || 0) + 1; throw Object.assign(new Error('refused'), { stderr: 'HTTP 403: Resource not accessible by integration' }); }
      const body = JSON.parse(input); const id = w.nextRun++;
      w.dispatched.push(body);
      w.runs.push({ id, display_title: `Claude run ${body.label}`, status: 'queued', conclusion: '', run_started_at: new Date(w.now).toISOString(), updated_at: new Date(w.now).toISOString(), run_attempt: 1, jobs: [] });
      return '';
    }
    if (/^run list .*--workflow claude-run\.yml/.test(a)) return JSON.stringify(w.runs.map((r) => ({ databaseId: r.id, displayTitle: r.display_title, status: r.status, conclusion: r.conclusion, createdAt: r.run_started_at })));
    if ((m = a.match(/^api repos\/o\/r\/actions\/runs\/(\d+)\/attempts\/\d+\/jobs/))) return JSON.stringify({ jobs: w.runs.find((r) => String(r.id) === m[1]).jobs.map((j) => ({ id: j.id, name: j.name })) });
    if ((m = a.match(/^api repos\/o\/r\/actions\/runs\/(\d+)$/))) return JSON.stringify(w.runs.find((r) => String(r.id) === m[1]));
    if ((m = a.match(/^api repos\/o\/r\/check-runs\/(\d+)\/annotations/))) {
      for (const r of w.runs) for (const j of r.jobs) if (String(j.id) === m[1]) return JSON.stringify(j.ann);
      const cr = Object.values(w.checkRuns).flat().find((c) => String(c.id) === m[1]);
      return JSON.stringify(cr && cr.conclusion === 'failure' ? [{ message: 'Error: the guard rule failed' }] : []);
    }
    if (/^api repos\/o\/r\/git\/matching-refs/.test(a)) return JSON.stringify(w.refs);
    if (/^pr list .*--head /.test(a)) { const b = args[args.indexOf('--head') + 1]; return JSON.stringify(w.prs[b] ? [w.prs[b]] : []); }
    if ((m = a.match(/^api repos\/o\/r\/commits\/([0-9a-f]+)\/check-runs/))) return JSON.stringify({ check_runs: w.checkRuns[m[1]] || [] });
    if ((m = a.match(/^pr diff (\d+) .*--name-only/))) return (w.files[m[1]] || []).join('\n') + '\n';
    if ((m = a.match(/^pr comment (\d+) /))) { (w.prComments = w.prComments || []).push({ n: Number(m[1]), body: input || args[args.indexOf('--body') + 1] }); return ''; }
    if ((m = a.match(/^pr close (\d+) /))) { w.closedPrs.push({ n: Number(m[1]), comment: args[args.indexOf('--comment') + 1] }); return ''; }
    if ((m = a.match(/^api repos\/o\/r\/actions\/workflows\/([a-z-]+\.yml)\/runs\?status=(queued|pending)/))) return JSON.stringify({ workflow_runs: m[2] === 'queued' ? w.queued.filter((x) => x.file === m[1]) : [] });
    if (/^api repos\/o\/r\/actions\/workflows\/[a-z-]+\.yml\/runs\?status=completed/.test(a)) return JSON.stringify({ workflow_runs: w.runs.filter((r) => r.status === 'completed').map((r) => ({ id: r.id, display_title: r.display_title, run_started_at: r.run_started_at, updated_at: r.updated_at })) });
    throw new Error('unexpected gh call: ' + a);
  };
  return w;
}
const ENV = (o) => Object.assign({ REPO: 'o/r', OWNER: 'owner', EVENT_NAME: 'workflow_dispatch', ITEMS: '201, 202', WINDOW: 'overnight (until 6 AM)', DAY_OFF: 'no', MODE: 'start', WEEKLY_MINUTES: '1000', PING_URL: 'https://example.invalid/hook' }, o || {});
async function go(w, env) {
  const logs = [];
  const code = await q.run(env, { gh: w.gh, now: () => w.now, log: (m) => logs.push(String(m)), sleep: async () => { w.now += 1000; } });
  return { code, logs, text: logs.join('\n') };
}
const ledgerOf = (w, n) => L.decode(w.ledgers[n || 300]);

(async () => {
  /* ---- plan only ---- */
  let w = world(); w.addIssue(201, { labels: [{ name: 'hard' }] }); w.addIssue(202, { body: brief('scripts/x.js') });
  let r = await go(w, ENV({ MODE: 'plan only' }));
  t('B1 plan only: prints the order, the model for each item, and the budget, and starts nothing', r.code === 0 && /plan only/.test(r.text) && /1\. issue 201.*opus/.test(r.text) && /2\. issue 202.*sonnet/.test(r.text) && /Budget:/.test(r.text) && w.dispatched.length === 0 && Object.keys(w.ledgers).length === 0, r.text);
  t('B1b plan only touches nothing in GitHub that writes (no issue, no label, no comment, no run)', !w.calls.some((c) => /^(issue (create|edit|comment|close)|label|workflow run|pr close)/.test(c.a)));

  /* ---- refusals ---- */
  w = world(); w.addIssue(201); w.addIssue(202);
  r = await go(w, ENV({ ITEMS: '' })); t('B2 no items: refused, nothing started', r.code === 1 && w.dispatched.length === 0 && !Object.keys(w.ledgers).length);
  r = await go(w, ENV({ WINDOW: 'forever' })); t('B2b an unknown window is refused', r.code === 1 && w.dispatched.length === 0);
  r = await go(w, ENV({ WEEKLY_MINUTES: '' })); t('B2c no weekly run minutes variable: refused with a plain line that tells Peter what to set, nothing started', r.code === 1 && /CLAUDE_WEEKLY_RUN_MINUTES/.test(r.text) && w.dispatched.length === 0);
  r = await go(w, ENV({ PING_URL: '' })); t('B2d no webhook address: refused before anything starts (the digest could not be delivered)', r.code === 1 && /SITEPLUMB_WORK_READY_URL/.test(r.text) && w.dispatched.length === 0);
  r = await go(w, ENV({ WINDOW: 'until a time I type', ENDS_AT: '22:30' })); t('B2e a window under 60 minutes is refused', r.code === 1 && /minutes/.test(r.text) && w.dispatched.length === 0);

  /* ---- start ---- */
  w = world(); w.addIssue(201, { title: 'Next inspection date', body: brief('app/plumb.html') }); w.addIssue(202, { title: 'Reword a screen', body: brief('docs/x.md') }); w.addIssue(203, { title: 'No done check', body: '## Goal and why\nSomething real here.\n\n## Files\napp/x.js\n\n## Done check\n' });
  r = await go(w, ENV({ ITEMS: '201, 203, 202' }));
  let st = ledgerOf(w);
  t('B3 start: one ledger issue is created with the label long-run, titled for the date and window', r.code === 0 && w.created.label === 'long-run' && w.created.title === 'Long run 12/15 overnight' && w.labelsMade.length === 1 && st && st.id === 300, JSON.stringify(w.created));
  t('B3b the window end is exact (6 AM Detroit) and quiet hours start at 10 PM', st.windowEnd === Date.parse('2026-12-16T11:00:00Z') && st.quietStartHour === 22);
  const w2 = world(); w2.addIssue(201); w2.addIssue(202); await go(w2, ENV({ DAY_OFF: 'yes' }));
  t('B3c day off tomorrow moves quiet hours to 11 PM', ledgerOf(w2).quietStartHour === 23);
  t('B3d only item 1 started, in the order given, with retry on, base main, and a label that says ledger, issue, try and model', w.dispatched.length === 1 && w.dispatched[0].retry === 'true' && w.dispatched[0].branch === 'main' && w.dispatched[0].label === 'lr300-i201-a1-sonnet' && w.dispatched[0].model === 'sonnet' && st.items[0].state === 'running', JSON.stringify(w.dispatched.map((x) => x.label)));
  t('B3e the brief reaches Claude with the digest rule, and appears in no gh argument list', /Digest note/.test(w.dispatched[0].prompt) && /Issue #201/.test(w.dispatched[0].prompt) && !w.calls.some((c) => /Make the house page better/.test(c.a)));
  t('B3f the run was found by its label, so the ledger holds its run id', st.items[0].runId === '9000', JSON.stringify(st.items[0]));
  t('B4 the item with no Done check is "not started" with the reason, and does not stop the chain', st.items[1].state === 'not_started' && /Done check/.test(st.items[1].reason) && st.items[2].state === 'waiting', JSON.stringify(st.items.map((i) => i.state + ':' + i.reason)));
  t('B4b the ledger page says what is running and until when, and lists every item', /Long run in progress until 12\/16, 6:00 AM/.test(w.ledgers[300]) && /\| 1 \| #201 \|/.test(w.ledgers[300]) && /\| 3 \| #202 \|/.test(w.ledgers[300]), w.ledgers[300].split('\n').slice(0, 4).join(' | '));
  t('B4c a second start while one is open is refused', (await go(w, ENV())).code === 1 && w.dispatched.length === 1);
  t('B4d a queue that opens with an item it will skip logs one line naming the issue and why (the notifier turns it into the phone alert)', /skipped at the start: #203 \(The brief is missing: Done check/.test(r.text) && (r.text.match(/skipped at the start/g) || []).length === 1, r.text);
  const wq = world(); wq.addIssue(201); wq.addIssue(202);
  r = await go(wq, ENV({ ITEMS: '201, 202' }));
  t('B4e a queue with nothing to skip logs no skip line', !/skipped at the start/.test(r.text), r.text);
  /* 60 minute rule: a window of 65 minutes still starts the item (it would have been refused at 90) */
  const w65 = world(); w65.addIssue(201);
  r = await go(w65, ENV({ ITEMS: '201', WINDOW: 'until a time I type', ENDS_AT: '23:05' }));
  t('B4f a window of 65 minutes starts the item now that 60 minutes is enough', r.code === 0 && w65.dispatched.length === 1, r.text);

  /* ---- the chain ---- */
  w.now += 30 * MIN; w.finish('lr300-i201-a1-sonnet', { pr: { number: 501, title: '2.600.0: Next inspection date', files: ['app/plumb.html', 'app/sw.js'] } });
  r = await go(w, ENV({ EVENT_NAME: 'workflow_run' }));
  st = ledgerOf(w);
  t('B5 a run ended (workflow_run): item 1 is ready with its pull request and version, and item 2 starts right away', st.items[0].state === 'ready' && st.items[0].pr.number === 501 && st.items[0].version === '2.600.0' && st.items[0].kind === 'app' && w.dispatched.length === 2 && w.dispatched[1].label === 'lr300-i202-a1-sonnet', r.text);
  t('B5b item 3 (not an app item) starts from main', w.dispatched[1].branch === 'main');
  t('B5c a ready pull request gets the "already reported" marker the daily sweep looks for, so the sweep never pings for it one by one', (w.prComments || []).some((c) => c.n === 501 && c.body.includes('<!-- siteplumb-ping sha=' + 'a'.repeat(39) + '1 -->')), JSON.stringify(w.prComments));
  w.now += 20 * MIN; w.finish('lr300-i202-a1-sonnet', { pr: { number: 502, title: 'Reword a screen', body: 'no note', files: ['docs/x.md'] } });
  r = await go(w, ENV({ EVENT_NAME: 'schedule' }));
  st = ledgerOf(w);
  t('B6 the hourly pass catches a run whose end event was lost, and with nothing left it builds the digest', st.status === 'done' && st.items[2].state === 'ready' && !!st.digest, r.text);
  const dig = w.comments.filter((c) => c.n === 300).pop();
  t('B6b the digest is the last comment on the ledger page, and it names the not-started item first reason and the merge order', dig && /Overnight run done/.test(dig.body) && /Merge in this order: 1, then 3/.test(dig.body) && /Not started: No done check/.test(dig.body) && /no summary written, open it/.test(dig.body), dig && dig.body);
  t('B6c the ledger issue is closed, and holds the headline (counts only) and the link for the notifier', w.closedIssues.includes(300) && /^Overnight run done: 2 ready to merge, 1 not started\. Tap to read\.$/.test(st.digest.headline) && st.digest.click === 'https://github.com/o/r/issues/300', st.digest && st.digest.headline);
  t('B6d the app item is listed with the version and the overlap is computed for the pull requests', st.overlaps.length === 1 && st.overlaps[0].verdict === 'none');
  const before = w.dispatched.length;
  r = await go(w, ENV({ EVENT_NAME: 'schedule' }));
  t('B7 after the digest the engine does nothing more (no open long run)', r.code === 0 && w.dispatched.length === before && /no long run is open/.test(r.text));

  /* ---- the retry, end to end ---- */
  w = world(); w.addIssue(201, { title: 'Fix the booking', body: brief('app/plumb.html'), labels: [{ name: 'small' }] }); w.addIssue(202, { title: 'Next', body: brief('app/plumb.html') });
  await go(w, ENV());
  w.now += 25 * MIN; w.finish('lr300-i201-a1-sonnet', { pr: { number: 510, title: '2.601.0: Fix the booking', checks: 'fail', files: ['app/plumb.html'] } });
  r = await go(w, ENV({ EVENT_NAME: 'workflow_run' }));
  st = ledgerOf(w);
  const rd = w.dispatched[1];
  t('B8 a red check: one retry on Opus with high effort, from the failed pull request\'s branch, the brief says what failed and "second and last try"', rd && rd.model === 'claude-opus-5-6' && rd.effort === 'high' && rd.branch === 'claude/item-9000-9000' && /guard/.test(rd.prompt) && /guard rule failed/.test(rd.prompt) && /second and last try/.test(rd.prompt) && rd.retry === 'true' && rd.label === 'lr300-i201-a2-claude-opus-5-6', JSON.stringify(rd && { m: rd.model, b: rd.branch, l: rd.label }));
  t('B8b the retry keeps the item in the same place: item 2 has not started', w.dispatched.length === 2 && st.items[1].state === 'waiting' && st.items[0].retried === true);
  w.now += 25 * MIN; w.finish('lr300-i201-a2-claude-opus-5-6', { pr: { number: 511, title: '2.601.0: Fix the booking', files: ['app/plumb.html'] } });
  r = await go(w, ENV({ EVENT_NAME: 'workflow_run' }));
  st = ledgerOf(w);
  t('B9 the retry works: the item is ready after one fix, the first pull request is closed with a note, and item 2 starts on top of it', st.items[0].state === 'ready' && st.items[0].pr.number === 511 && w.closedPrs.length === 1 && w.closedPrs[0].n === 510 && /replaced/.test(w.closedPrs[0].comment) && w.dispatched.length === 3 && w.dispatched[2].branch === 'claude/item-9001-9001' && st.items[1].stackedOn === 1, JSON.stringify([w.closedPrs.length, w.dispatched.map((x) => x.branch)]));
  w.now += 25 * MIN; w.finish('lr300-i202-a1-sonnet', { conclusion: 'failure', reason: 'already_a_retry', wip: true });
  await go(w, ENV({ EVENT_NAME: 'workflow_run' }));
  w.now += 5 * MIN;
  t('B10 a failed item gets its one retry (try 2 on Opus) and never a third', w.dispatched.length === 4 && w.dispatched[3].label === 'lr300-i202-a2-claude-opus-5-6');
  w.now += 25 * MIN; w.finish('lr300-i202-a2-claude-opus-5-6', { conclusion: 'failure', reason: 'already_a_retry' });
  r = await go(w, ENV({ EVENT_NAME: 'workflow_run' }));
  st = ledgerOf(w);
  t('B11 the retry fails too: "needs you", the digest is built, and nothing more starts', st.items[1].state === 'needs_you' && st.status === 'done' && w.dispatched.length === 4, r.text);
  const dg = w.comments.filter((c) => c.n === 300).pop();
  t('B11b the digest says the item needs a decision and that Claude tried twice', /Needs your decision/.test(dg.body) && /tried twice/i.test(dg.body) && /Ready after one fix/.test(dg.body), dg.body);

  /* ---- a Claude limit ---- */
  w = world(); w.addIssue(201); w.addIssue(202);
  await go(w, ENV());
  const resumes = T0 + 3 * 3600000;
  w.now += 10 * MIN; w.finish('lr300-i201-a1-sonnet', { conclusion: 'failure', reason: 'usage_limit', stop: 'usage_limit', until: resumes });
  r = await go(w, ENV({ EVENT_NAME: 'workflow_run' }));
  st = ledgerOf(w);
  t('B12 a Claude limit: item 2 waits, nothing more starts, the ledger says when it resumes, the digest says "stopped: Claude limit, resumes at 1:00 AM"', w.dispatched.length === 1 && st.items[0].state === 'limit' && st.items[1].state === 'waiting_limit' && st.limit.resumesAt === resumes && /stopped: Claude limit, resumes at 1:00 AM/.test(w.comments.pop().body), r.text);
  w.now = resumes + MIN;
  await go(w, ENV({ EVENT_NAME: 'schedule' }));
  t('B12b even after the reset the engine starts nothing by itself (the long run is over; the digest said what was waiting)', w.dispatched.length === 1);

  /* ---- the queue, the window, the budget ---- */
  w = world(); w.addIssue(201); w.addIssue(202); w.queued = [{ file: 'claude-run.yml', id: 1 }];
  r = await go(w, ENV());
  t('B13 another Claude run is waiting: nothing starts, the long run stays open for the next pass', w.dispatched.length === 0 && ledgerOf(w).status === 'open' && ledgerOf(w).items[0].state === 'waiting');
  w.queued = []; w.now += 60 * MIN;
  r = await go(w, ENV({ EVENT_NAME: 'schedule' }));
  t('B13b the next pass, with the queue clear, starts item 1', w.dispatched.length === 1);
  w = world(); w.addIssue(201, { labels: [{ name: 'hard' }] }); w.addIssue(202);
  r = await go(w, ENV({ WEEKLY_MINUTES: '60' }));
  t('B14 a week with no room (60 minutes): nothing starts, every item is "not started" for the reserve, and the digest goes out', w.dispatched.length === 0 && ledgerOf(w).items.every((i) => i.state === 'not_started') && /reserve/.test(ledgerOf(w).items[0].reason) && ledgerOf(w).status === 'done', r.text);
  w = world(); w.addIssue(201, { labels: [{ name: 'money' }] }); w.addIssue(202, { labels: [{ name: 'sync' }], body: brief() + '\n\nbrief approved by Peter' });
  await go(w, ENV());
  st = ledgerOf(w);
  t('B15 an issue labeled money is not queued without "brief approved by Peter"; one with the line is', st.items[0].state === 'not_started' && /brief from Peter/.test(st.items[0].reason) && w.dispatched.length === 1 && w.dispatched[0].label === 'lr300-i202-a1-sonnet', JSON.stringify(st.items.map((i) => i.state)));
  w = world(); w.addIssue(201, { author: { login: 'stranger' } }); w.addIssue(202);
  await go(w, ENV());
  t('B16 an issue written by someone other than the owner is not run', ledgerOf(w).items[0].state === 'not_started' && /owner/.test(ledgerOf(w).items[0].reason));
  w = world(); w.addIssue(201); w.failDispatch = true;
  r = await go(w, ENV({ ITEMS: '201' }));
  t('B17 GitHub refusing the first start: the item goes back to waiting to be tried again at the next pass, the job is not red, the log has a warning with the reason', ledgerOf(w).items[0].state === 'waiting' && ledgerOf(w).items[0].attempt === 0 && ledgerOf(w).status === 'open' && r.code === 0 && /::warning::/.test(r.text) && /HTTP 403: Resource not accessible/.test(r.text), r.text);
  w.failDispatch = false; w.now += 61 * MIN;
  r = await go(w, ENV({ EVENT_NAME: 'schedule' }));
  t('B17b the next pass starts it once GitHub accepts (the item is not lost and not started twice)', r.code === 0 && w.dispatched.length === 1 && ledgerOf(w).items[0].attempt === 1 && ledgerOf(w).items[0].state !== 'needs_you', r.text);
  w = world(); w.addIssue(201); w.failDispatch = true;
  r = await go(w, ENV({ ITEMS: '201' }));
  for (let k = 0; k < 2; k++) { w.now += 61 * MIN; r = await go(w, ENV({ EVENT_NAME: 'schedule' })); }
  t('B17c a start refused three times in a row (the form, then two hourly passes) stops retrying: the item "needs you", the digest is built, and only then does the job report it (red)', ledgerOf(w).items[0].state === 'needs_you' && /refused/.test(ledgerOf(w).items[0].reason) && ledgerOf(w).status === 'done' && r.code === 1 && w.refusals === 3, JSON.stringify([ledgerOf(w).items[0].state, ledgerOf(w).status, r.code, w.refusals]));
  w = world(); w.addIssue(201);
  await go(w, ENV({ ITEMS: '201' }));
  t('B17d every input sent to GitHub is a string (retry is the text true, never a JSON boolean)', w.dispatched.length === 1 && Object.values(w.dispatched[0]).every((v) => typeof v === 'string') && w.dispatched[0].retry === 'true', JSON.stringify(w.dispatched[0] && w.dispatched[0].retry));
  t('B18 no secret, topic or token is in any gh call or log (the engine holds none)', !JSON.stringify(w.calls).match(/ntfy|NTFY|ghp_|Bearer|SECRET/i) && !r.text.match(/ntfy|Bearer/i));

  /* ---- the stack guardrail (Peter, 12/20/2026, 8:40 AM ET; scripts/lib/stackRule.js) ---- */
  w = world(); w.addIssue(201, { body: brief('app/plumb.html') }); w.addIssue(202, { body: brief('app/plumb.html') + '\n\nbrief approved by Peter', labels: [{ name: 'billing' }] }); w.addIssue(203, { body: brief('app/plumb.html') });
  r = await go(w, ENV({ ITEMS: '201, 202, 203', MODE: 'plan only' }));
  t('B19 plan only names the billing item as standalone, starting from main', /2\. issue 202.*standalone, starts from main: It touches payments or billing/.test(r.text) && /3\. issue 203.*app item \(stacks/.test(r.text), r.text);
  await go(w, ENV({ ITEMS: '201, 202, 203' }));
  w.now += 30 * MIN; w.finish('lr300-i201-a1-sonnet', { pr: { number: 521, title: '2.610.0: One', files: ['app/plumb.html'] } });
  await go(w, ENV({ EVENT_NAME: 'workflow_run' }));
  st = ledgerOf(w);
  t('B19b a billing app item after a ready app item starts from main, not on top of it, and the ledger keeps why', w.dispatched.length === 2 && w.dispatched[1].branch === 'main' && st.items[1].stackedOn === 0 && /payments or billing/.test(st.items[1].standalone || ''), JSON.stringify([w.dispatched.map((x) => x.branch), st.items[1]]));
  w.now += 30 * MIN; w.finish('lr300-i202-a1-sonnet', { pr: { number: 522, title: '2.611.0: Two', files: ['app/plumb.html'] } });
  await go(w, ENV({ EVENT_NAME: 'workflow_run' }));
  st = ledgerOf(w);
  t('B19c the next app item stacks on item 1, never on the billing item', w.dispatched.length === 3 && w.dispatched[2].branch === 'claude/item-9000-9000' && st.items[2].stackedOn === 1, JSON.stringify([w.dispatched.map((x) => x.branch), st.items[2].stackedOn]));
  w.now += 30 * MIN; w.finish('lr300-i203-a1-sonnet', { pr: { number: 523, title: '2.612.0: Three', files: ['app/plumb.html'] } });
  await go(w, ENV({ EVENT_NAME: 'workflow_run' }));
  const sdg = w.comments.filter((c) => c.n === 300).pop();
  t('B19d the digest says the billing item is merged on its own', sdg && /\*\*On its own:\*\* item 2 is not stacked/.test(sdg.body), sdg && sdg.body);
  w = world(); w.addIssue(201, { body: brief('app/plumb.html') }); w.addIssue(202, { body: brief('app/plumb.html') });
  await go(w, ENV());
  w.issues[202].labels = [{ name: 'copy' }];   // Peter marks item 2 as copy he has not approved, after the form was read
  w.now += 30 * MIN; w.finish('lr300-i201-a1-sonnet', { pr: { number: 531, title: '2.610.0: One', files: ['app/plumb.html'] } });
  r = await go(w, ENV({ EVENT_NAME: 'workflow_run' }));
  st = ledgerOf(w);
  t('B19e a copy label added after the form: checked again at the start, so the item starts from main, not stacked', w.dispatched.length === 2 && w.dispatched[1].branch === 'main' && st.items[1].stackedOn === 0 && /copy Peter has not approved/.test(st.items[1].standalone || '') && /stands alone/.test(r.text), JSON.stringify([w.dispatched.map((x) => x.branch), st.items[1].stackedOn]));

  /* ---- tick: Peter advances an already-open ledger by hand (a lost end event, a skipped hourly pass) ---- */
  w = world(); w.addIssue(201, { body: brief('scripts/a.js') }); w.addIssue(202, { body: brief('scripts/b.js') });
  await go(w, ENV());
  w.now += 30 * MIN; w.finish('lr300-i201-a1-sonnet', { pr: { number: 541, title: '2.620.0: One', files: ['scripts/a.js'] } });
  r = await go(w, ENV({ MODE: 'tick', ITEMS: '' }));
  t('B20 a manual tick with no items advances the open ledger: item 1 recorded, item 2 started, no second ledger', r.code === 0 && w.dispatched.length === 2 && Object.keys(w.ledgers).length === 1 && ledgerOf(w).items[0].state !== 'running', r.text);
  w = world(); w.addIssue(201);
  r = await go(w, ENV({ MODE: 'tick', ITEMS: '' }));
  t('B20b a manual tick with no open ledger says so, starts nothing and creates nothing', r.code === 0 && /no long run is open/.test(r.text) && w.dispatched.length === 0 && !Object.keys(w.ledgers).length, r.text);
  r = await go(w, ENV({ MODE: 'tick', ITEMS: '201' }));
  t('B20c a tick never starts a new ledger even when items are typed', w.dispatched.length === 0 && !Object.keys(w.ledgers).length, r.text);
  r = await go(w, ENV({ MODE: 'start', ITEMS: '' })); t('B20d start with no items is still refused', r.code === 1 && w.dispatched.length === 0);
  r = await go(w, ENV({ MODE: 'plan only', ITEMS: '' })); t('B20e plan only with no items is still refused', r.code === 1 && w.dispatched.length === 0);

  /* ---- the dispatch token (B21): only the start of claude-run.yml uses it, and it is never logged ---- */
  w = world(); w.addIssue(201); w.addIssue(202);
  const viaDispatch = []; const SECRET = 'github_pat_SECRETVALUE123';
  const logs21 = [];
  const code21 = await q.run(ENV({ ITEMS: '201, 202', DISPATCH_TOKEN: SECRET }), { gh: w.gh, dispatch: (args, input) => { viaDispatch.push(args.join(' ')); return w.gh(args, input); }, now: () => w.now, log: (m) => logs21.push(String(m)), sleep: async () => { w.now += 1000; } });
  t('B21 the run start goes through the dispatch call, and nothing else does', code21 === 0 && viaDispatch.length === 1 && /^workflow run claude-run\.yml/.test(viaDispatch[0]) && w.dispatched.length === 1, logs21.join('\n'));
  t('B21b the dispatch token is never printed', !logs21.join('\n').includes(SECRET) && !JSON.stringify(w.calls).includes(SECRET));
  t('B21c the dispatch token replaces GH_TOKEN for that one call only; unset it and GH_TOKEN stays', q.ghEnv({ GH_TOKEN: 'job', X: '1' }, 'narrow').GH_TOKEN === 'narrow' && q.ghEnv({ GH_TOKEN: 'job', X: '1' }, 'narrow').X === '1' && q.ghEnv({ GH_TOKEN: 'job' }, '').GH_TOKEN === 'job' && q.ghEnv({ GH_TOKEN: 'job' }, undefined).GH_TOKEN === 'job');

  /* ---- E5: a brief written with plain label lines is read like one with headings ---- */
  const labelBrief = (files, scope) => `Goal & why:\nMake it better for the builder.\n\nFiles to touch:\n${files}\n\n${scope ? 'Scope & guardrails:\n' + scope + '\n\n' : ''}Done check:\n- A new check fails before and passes after.`;
  w = world(); w.addIssue(201, { body: labelBrief('- `app/plumb.html`', '- Keep it small.') }); w.addIssue(202, { body: labelBrief('- scripts/x.js', '- Do NOT touch `app/*`, sw.js or any app version.') }); w.addIssue(203, { body: labelBrief('- `firestore.rules`') });
  r = await go(w, ENV({ ITEMS: '201, 202, 203', MODE: 'plan only' }));
  t('B22 a plain-label brief naming app/ is an app item', /issue 201 [^\n]*high, app item \(stacks on the one before it\)/.test(r.text), r.text);
  t('B22b "Do NOT touch app/" in a later label line is not read as app work', /issue 202 [^\n]*not an app item/.test(r.text), r.text);
  t('B22c a plain-label brief naming firestore.rules stands alone', /issue 203 [^\n]*standalone, starts from main: It changes the Firestore or Storage rules/.test(r.text), r.text);

  /* ---- a brief that contradicts the release check (audit E4) ---- */
  w = world();
  w.addIssue(201, { body: brief('app/plumb.js') + '\n\nDo not bump the version.' });
  w.addIssue(202, { body: brief('docs/x.md') + '\n\nImplement issue #250.' }); w.addIssue(250, { body: brief('app/plumb.css') + '\n\nDo not bump the version.' });
  w.addIssue(203, { body: brief('docs/y.md') });
  await go(w, ENV({ ITEMS: '201, 202, 203' }));
  let items = ledgerOf(w).items;
  t('B23 a brief that says not to bump but changes a phone file is not started, and the chain goes on', items[0].state === 'not_started' && /says not to bump.*app\/plumb\.js/.test(items[0].reason) && items[1].state === 'not_started' && /app\/plumb\.css/.test(items[1].reason) && w.dispatched.length === 1 && /^lr300-i203-/.test(w.dispatched[0].label), JSON.stringify(items.map((i) => i.state + ':' + i.reason)));
  t('B23c the reason reaches the digest as written, not as "open the pull request to read it"', !require('../longRunDigest.js').plainLine(items[0].reason).replaced, items[0].reason);
  w = world(); w.addIssue(201, { body: brief('docs/x.md') }); w.addIssue(202, { body: brief('app/plumb.js') });
  await go(w, ENV());
  w.issues[202].body += '\n\nDo not bump the version.';   // edited after the list was read
  w.now += 20 * MIN; w.finish('lr300-i201-a1-sonnet', { pr: { number: 601, files: ['docs/x.md'] } });
  await go(w, ENV({ EVENT_NAME: 'workflow_run' }));
  items = ledgerOf(w).items;
  t('B23b the line added after the list was read is caught just before the item starts', items[1].state === 'not_started' && /says not to bump/.test(items[1].reason) && w.dispatched.length === 1, JSON.stringify(items.map((i) => i.state + ':' + i.reason)));

  console.log(fails ? `\nclaudeQueueRun: FAIL (${fails})` : '\nclaudeQueueRun: PASS');
  process.exit(fails ? 1 : 0);
})();
