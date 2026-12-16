#!/usr/bin/env node
/* Tests for scripts/claudeResume.js: starts the one automatic retry, and starts a run that was blocked by a usage
 * limit once the reset time has passed (items 3, 7 and 11 of the notify-build-2 brief).
 * No network, no real gh. Run: node scripts/harness-tests/claudeResume.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const resume = require('../claudeResume.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const NOW = Date.parse('2026-12-15T20:30:00Z');
const PROMPT = 'Fix the thing.\nSecond line "quoted" $(not run)';
const req = (o) => Object.assign({ v: 1, kind: 'retry', prompt: PROMPT, model: 'sonnet', effort: 'high', branch: 'main', retry: true, from_run: '900' }, o || {});

/* A fake gh over a small world: artifacts (each with a request file), queued runs, and what was dispatched/deleted. */
function world(artifacts, o) {
  return Object.assign({ artifacts, queued: [], dispatched: [], deleted: [], downloads: [], failDispatch: false, failDelete: false, failList: false, counter: null, counterRun: 7000, failCounterList: false, failCounterDownload: false }, o || {});
}
function fakeGh(w) {
  return (args, input) => {
    const a = args.join(' ');
    let m;
    if ((m = a.match(/^api repos\/o\/r\/actions\/runs\/(\d+)\/artifacts/))) { if (w.failList) throw new Error('boom'); return JSON.stringify({ artifacts: w.artifacts.filter((x) => String(x.workflow_run.id) === m[1]).map(({ file, ...rest }) => rest) }); }
    if (/^api repos\/o\/r\/actions\/artifacts\?name=claude-resume-refusals/.test(a)) { if (w.failCounterList) throw new Error('boom'); return JSON.stringify({ artifacts: w.counter ? [{ id: 900, name: 'claude-resume-refusals', expired: false, created_at: new Date(NOW - 3600000).toISOString(), workflow_run: { id: w.counterRun } }] : [] }); }
    if (args[0] === 'run' && args[1] === 'download' && args.includes('claude-resume-refusals')) {
      if (w.failCounterDownload) throw new Error('boom');
      const dir = args[args.indexOf('-D') + 1];
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'refusals.json'), typeof w.counter === 'string' ? w.counter : JSON.stringify(w.counter));
      return '';
    }
    if (/^api repos\/o\/r\/actions\/artifacts\?name=claude-request/.test(a)) { if (w.failList) throw new Error('boom'); return JSON.stringify({ artifacts: w.artifacts.map(({ file, ...rest }) => rest) }); }
    if (/^api repos\/o\/r\/actions\/workflows\/(claude-run|claude-issue)\.yml\/runs/.test(a)) return JSON.stringify({ workflow_runs: w.queued });
    if (args[0] === 'run' && args[1] === 'download') {
      const id = args[2]; const dir = args[args.indexOf('-D') + 1];
      const art = w.artifacts.find((x) => String(x.workflow_run.id) === id);
      w.downloads.push(a);
      fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(path.join(dir, 'request.json'), typeof art.file === 'string' ? art.file : JSON.stringify(art.file));
      return '';
    }
    if (args[0] === 'workflow' && args[1] === 'run') { if (w.failDispatch) throw Object.assign(new Error('boom'), { stderr: 'HTTP 422: Unexpected inputs provided: [retry]\nsecond line' }); w.dispatched.push({ args: a, body: JSON.parse(input || '{}') }); return ''; }
    if (args[0] === 'api' && args[1] === '-X' && args[2] === 'DELETE') { if (w.failDelete) throw new Error('boom'); w.deleted.push(args[3]); w.artifacts = w.artifacts.filter((x) => args[3] !== `repos/o/r/actions/artifacts/${x.id}`); return ''; }
    throw new Error('unexpected gh call: ' + a);
  };
}
const art = (id, runId, file, o) => Object.assign({ id, name: 'claude-request', expired: false, created_at: new Date(NOW - 60000).toISOString(), workflow_run: { id: runId }, file }, o || {});
/* REFUSALS_DIR is where the workflow's upload step picks up the count between passes (the next pass reads it back). */
async function go(env, w) {
  const logs = [];
  const refusalsDir = fs.mkdtempSync(path.join(os.tmpdir(), 'resume-test-'));
  const code = await resume.run(Object.assign({ REPO: 'o/r', GH_TOKEN: 'x', REFUSALS_DIR: refusalsDir }, env), { gh: fakeGh(w), now: () => NOW, log: (m) => logs.push(String(m)) });
  let saved = null;
  try { saved = JSON.parse(fs.readFileSync(path.join(refusalsDir, 'refusals.json'), 'utf8')); } catch (e) { saved = null; }
  fs.rmSync(refusalsDir, { recursive: true, force: true });
  return { code, logs, saved };
}

(async () => {
  /* ---- a run just ended (workflow_run) ---- */
  let w = world([art(11, 900, req())]);
  let r = await go({ EVENT_NAME: 'workflow_run', WF_ID: '900' }, w);
  t('a run ended with a retry request: starts claude-run.yml once from main with the same inputs and retry=true', r.code === 0 && w.dispatched.length === 1 && /^workflow run claude-run\.yml --repo o\/r --ref main --json$/.test(w.dispatched[0].args), JSON.stringify(w.dispatched));
  t('the dispatch body has prompt, model, effort, branch and retry=true, and the brief arrives intact', w.dispatched[0] && w.dispatched[0].body.prompt === PROMPT && w.dispatched[0].body.model === 'sonnet' && w.dispatched[0].body.effort === 'high' && w.dispatched[0].body.branch === 'main' && w.dispatched[0].body.retry === 'true', JSON.stringify(w.dispatched[0]));
  t('every input in the body is a string (a JSON true for retry is what GitHub refuses): retry is the text true', Object.values(w.dispatched[0].body).every((v) => typeof v === 'string') && w.dispatched[0].body.retry === 'true', JSON.stringify(w.dispatched[0].body));
  t('the brief is in no gh argument list (only on stdin) and not in the log', !w.dispatched[0].args.includes('Second line') && !r.logs.join('\n').includes('Second line'));
  t('the request is consumed (artifact deleted) after the dispatch', JSON.stringify(w.deleted) === JSON.stringify(['repos/o/r/actions/artifacts/11']), JSON.stringify(w.deleted));
  r = await go({ EVENT_NAME: 'workflow_run', WF_ID: '900' }, w);
  t('the same run ending again starts nothing (the request is gone)', w.dispatched.length === 1);

  w = world([art(12, 901, req({ kind: 'blocked', until: '2026-12-15T23:00:00.000Z', retry: false }))]);
  r = await go({ EVENT_NAME: 'workflow_run', WF_ID: '901' }, w);
  t('a blocked request is not started when the run ends (before its time)', r.code === 0 && w.dispatched.length === 0 && w.deleted.length === 0 && /blocked until 2026-12-15T23:00:00/.test(r.logs.join('\n')), r.logs.join('|'));

  w = world([art(13, 902, req({ retry: false, kind: 'retry' }))]);
  r = await go({ EVENT_NAME: 'workflow_run', WF_ID: '902' }, w);
  t('a request that does not carry retry=true is refused and deleted (it could never loop)', w.dispatched.length === 0 && w.deleted.length === 1, JSON.stringify(w));

  w = world([art(14, 903, '{ not json')]);
  r = await go({ EVENT_NAME: 'workflow_run', WF_ID: '903' }, w);
  t('a broken request file is dropped, nothing starts, exit 0', r.code === 0 && w.dispatched.length === 0 && w.deleted.length === 1);

  w = world([art(15, 904, req({ model: 'gpt', prompt: PROMPT }))]);
  r = await go({ EVENT_NAME: 'workflow_run', WF_ID: '904' }, w);
  t('a request with an unknown model is refused', w.dispatched.length === 0);

  w = world([art(16, 905, req())], { queued: [{ id: 1, status: 'queued', created_at: new Date(NOW - 60000).toISOString() }] });
  r = await go({ EVENT_NAME: 'workflow_run', WF_ID: '905' }, w);
  t('another Claude run already waiting: nothing starts (a new one would replace it), the request stays for the next hour', w.dispatched.length === 0 && w.deleted.length === 0 && /waiting/.test(r.logs.join('\n')) && r.code === 0, r.logs.join('|'));

  w = world([art(17, 906, req())], { failDispatch: true });
  r = await go({ EVENT_NAME: 'workflow_run', WF_ID: '906' }, w);
  t('GitHub refuses the dispatch: exit 0 (it is tried again next hour, so no red job and no false alarm), the request is kept, the log carries a warning with the reason GitHub gave', r.code === 0 && w.deleted.length === 0 && w.artifacts.length === 1 && r.logs.some((l) => /^::warning::/.test(l) && /HTTP 422: Unexpected inputs provided/.test(l) && /next pass/.test(l)), JSON.stringify([r.code, r.logs]));
  t('the log keeps only the first line of what GitHub said', !r.logs.join('\n').includes('second line'));

  w = world([art(18, 907, req())], { failDelete: true });
  r = await go({ EVENT_NAME: 'workflow_run', WF_ID: '907' }, w);
  t('the dispatch worked but the request could not be deleted: exit 1, says so', r.code === 1 && w.dispatched.length === 1 && /could not delete/.test(r.logs.join('\n')));

  w = world([], { failList: true });
  r = await go({ EVENT_NAME: 'workflow_run', WF_ID: '908' }, w);
  t('the artifact list cannot be read: exit 1', r.code === 1);

  w = world([]);
  r = await go({ EVENT_NAME: 'workflow_run', WF_ID: 'bad id' }, w);
  t('a bad run id from the event starts nothing and exits 1', r.code === 1 && w.dispatched.length === 0);

  w = world([art(19, 909, req(), { expired: true })]);
  r = await go({ EVENT_NAME: 'workflow_run', WF_ID: '909' }, w);
  t('an expired artifact is skipped', w.dispatched.length === 0 && r.code === 0);

  /* ---- the hourly sweep ---- */
  w = world([art(21, 910, req({ kind: 'blocked', until: '2026-12-15T20:00:00.000Z', retry: false })), art(22, 911, req({ kind: 'blocked', until: '2026-12-15T23:00:00.000Z', retry: false, prompt: 'later brief' }))]);
  r = await go({ EVENT_NAME: 'schedule' }, w);
  t('hourly: starts the blocked run whose time has passed, keeps the one still blocked', w.dispatched.length === 1 && w.dispatched[0].body.prompt === PROMPT && w.dispatched[0].body.retry === 'false' && JSON.stringify(w.deleted) === JSON.stringify(['repos/o/r/actions/artifacts/21']), JSON.stringify(w.dispatched.map((x) => x.body.retry)));
  w = world([art(23, 912, req({ kind: 'blocked', until: '2026-12-15T20:00:00.000Z', retry: true }))]);
  r = await go({ EVENT_NAME: 'schedule' }, w);
  t('hourly: a blocked run that was itself a retry resumes as retry=true', w.dispatched.length === 1 && w.dispatched[0].body.retry === 'true');
  w = world([art(24, 913, req())]);
  r = await go({ EVENT_NAME: 'schedule' }, w);
  t('hourly: a retry request that the run-end path missed is started now', w.dispatched.length === 1 && w.dispatched[0].body.retry === 'true');
  w = world([art(25, 914, req({ kind: 'blocked', until: '2026-12-15T20:00:00.000Z', retry: false })), art(26, 915, req({ kind: 'blocked', until: '2026-12-15T19:00:00.000Z', retry: false, prompt: 'second' }))]);
  r = await go({ EVENT_NAME: 'schedule' }, w);
  t('hourly: two due runs start only the oldest now (the other would replace it in the queue), the second next hour', w.dispatched.length === 1 && w.dispatched[0].body.prompt === 'second', JSON.stringify(w.dispatched.map((x) => x.body.prompt)));
  w = world([art(27, 916, req({ kind: 'blocked', until: '2026-12-15T20:00:00.000Z', retry: false }))]);
  r = await go({ EVENT_NAME: 'workflow_dispatch', MODE: 'dry' }, w);
  t('dry run: says what it would start and starts and deletes nothing', r.code === 0 && w.dispatched.length === 0 && w.deleted.length === 0 && /would start/.test(r.logs.join('\n')));
  w = world([]);
  r = await go({ EVENT_NAME: 'schedule' }, w);
  t('hourly with nothing waiting: exit 0, quiet', r.code === 0 && w.dispatched.length === 0);
  w = world([]);
  r = await go({ EVENT_NAME: 'push' }, w);
  t('an event it does not know does nothing', r.code === 0 && w.dispatched.length === 0);

  /* ---- refusals in a row: three strikes, the same rule as the queue (scripts/lib/longRunLedger.js) ---- */
  const MAX = require('../lib/longRunLedger.js').RULES.maxStartRefusals;
  t('the rule is the queue\'s own: three refusals in a row', MAX === 3);
  w = world([art(31, 920, req())], { failDispatch: true });
  const strikes = [];
  for (let i = 1; i <= MAX; i++) {
    r = await go({ EVENT_NAME: 'schedule' }, w);
    strikes.push(r);
    w.counter = r.saved; // the workflow uploads the file; the next pass downloads it
  }
  t('refusals 1 and 2 in a row: exit 0, a warning with the reason and the count, the request kept', strikes.slice(0, MAX - 1).every((x, i) => x.code === 0 && x.logs.some((l) => /^::warning::/.test(l) && /HTTP 422/.test(l) && new RegExp(`refusal ${i + 1} of ${MAX}`).test(l))) && w.deleted.length === 0 && w.artifacts.length === 1, JSON.stringify(strikes.map((x) => [x.code, x.logs])));
  t('the third refusal in a row: exit 1 (a red job), an error line that says Claude could not be started and gives the reason', strikes[MAX - 1].code === 1 && strikes[MAX - 1].logs.some((l) => /^::error::/.test(l) && /could not start a Claude run/.test(l) && /HTTP 422/.test(l)), JSON.stringify(strikes[MAX - 1]));
  t('the request is still kept after the third refusal (nothing is lost, the brief stays for Peter)', w.deleted.length === 0 && w.artifacts.length === 1);
  t('each pass saves the count for the next one, keyed by the request, and it stops at the limit', JSON.stringify(strikes.map((x) => x.saved)) === JSON.stringify([{ 31: 1 }, { 31: 2 }, { 31: 3 }]), JSON.stringify(strikes.map((x) => x.saved)));
  w.counter = { 31: MAX };
  r = await go({ EVENT_NAME: 'schedule' }, w);
  t('a fourth refusal is still red (the count stays at the limit)', r.code === 1 && JSON.stringify(r.saved) === JSON.stringify({ 31: MAX }), JSON.stringify(r));
  w.failDispatch = false;
  r = await go({ EVENT_NAME: 'schedule' }, w);
  t('GitHub accepts the start after refusals: exit 0 and the request is consumed', r.code === 0 && w.dispatched.length === 1 && w.deleted.length === 1);

  w = world([art(32, 921, req())], { failDispatch: true, counter: { 31: 2 } });
  r = await go({ EVENT_NAME: 'schedule' }, w);
  t('a count kept for another request does not carry over: this request is on its first refusal, exit 0, and the old entry is dropped', r.code === 0 && JSON.stringify(r.saved) === JSON.stringify({ 32: 1 }), JSON.stringify(r));
  w = world([art(33, 922, req())], { failDispatch: true, counter: '{ not json' });
  r = await go({ EVENT_NAME: 'schedule' }, w);
  t('a damaged count file is read as no count: first refusal, exit 0', r.code === 0 && JSON.stringify(r.saved) === JSON.stringify({ 33: 1 }), JSON.stringify(r));
  w = world([art(34, 923, req())], { failDispatch: true, failCounterList: true });
  r = await go({ EVENT_NAME: 'schedule' }, w);
  t('the count cannot be read after a refusal: exit 1 and it says so (never a silent green)', r.code === 1 && /could not read the refusal count/.test(r.logs.join('\n')), JSON.stringify(r));
  w = world([art(35, 924, req())], { failDispatch: true, counter: { 35: 2 }, failCounterDownload: true });
  r = await go({ EVENT_NAME: 'schedule' }, w);
  t('the saved count cannot be downloaded: exit 1 and it says so', r.code === 1 && /could not read the refusal count/.test(r.logs.join('\n')), JSON.stringify(r));
  w = world([art(36, 925, req())], { failDispatch: true });
  r = await resume.run({ REPO: 'o/r', GH_TOKEN: 'x', EVENT_NAME: 'schedule' }, { gh: fakeGh(w), now: () => NOW, log: () => {} });
  t('no place to save the count (REFUSALS_DIR missing): exit 1, never a count that silently restarts', r === 1);
  w = world([art(37, 926, req())], { failDispatch: true });
  r = await go({ EVENT_NAME: 'workflow_dispatch', MODE: 'dry' }, w);
  t('a dry run never counts a refusal', r.code === 0 && r.saved === null);

  console.log(fails ? `\nclaudeResume: FAIL (${fails})` : '\nclaudeResume: PASS');
  process.exit(fails ? 1 : 0);
})().catch((x) => { console.log('FAIL test crashed: ' + (x && x.stack || x)); process.exit(1); });
