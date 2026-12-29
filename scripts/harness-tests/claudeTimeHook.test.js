#!/usr/bin/env node
/* Tests for the Claude Code time hook (scripts/claudeTimeHook.js, registered in .claude/settings.json as a PostToolUse hook).
 *
 * Why (docs/audits/2026-12-25-failure-evals.md, E7): some runs hit the 75 minute limit with nothing committed. The Claude App sign-in
 * that `gh` uses also stops working 60 minutes after a run starts. So at 40 minutes the hook tells Claude, once, to commit, push
 * and open the pull request. It must block nothing and say nothing anywhere else.
 *
 * Proves:
 *   1. .claude/settings.json registers the hook as a PostToolUse command next to the Stop hook, and the script exists;
 *   2. a saved start time 40 minutes old fires the message once, as additionalContext with exit 0 (never exit 2);
 *   3. quiet under 40 minutes, on a second call after it fired, and when the run is not on a GitHub runner;
 *   4. the first call only saves the start time;
 *   5. end to end as a real process: stdin JSON in, JSON out, exit 0, once.
 * Run: node scripts/harness-tests/claudeTimeHook.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const ROOT = path.resolve(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };

// 1. The registration.
const cfg = JSON.parse(read('.claude/settings.json'));
const post = ((cfg.hooks || {}).PostToolUse || []).flatMap((g) => g.hooks || []);
t('.claude/settings.json registers one PostToolUse command hook', post.length === 1 && post[0].type === 'command');
t('it runs scripts/claudeTimeHook.js from the project dir', post.length === 1 && /\$CLAUDE_PROJECT_DIR\/scripts\/claudeTimeHook\.js/.test(post[0].command) && fs.existsSync(path.join(ROOT, 'scripts/claudeTimeHook.js')));
t('the Stop hook is still registered', ((cfg.hooks || {}).Stop || []).flatMap((g) => g.hooks || []).length === 1);

const H = require('../claudeTimeHook.js');
const MIN = 60 * 1000;
const T0 = 1800000000000;
const RUNNER = { GITHUB_ACTIONS: 'true' };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-time-hook-test-'));
let n = 0;
const fresh = () => path.join(dir, `state-${n++}.json`);
const seed = (file, ageMin, fired) => fs.writeFileSync(file, JSON.stringify({ start: T0 - ageMin * MIN, fired: !!fired }));
const run = (file, env, nowMin) => H.decide({ session_id: 's' }, { env, now: T0 + (nowMin || 0) * MIN, cwd: '/x', file });
const MSG = '40 of 75 minutes used. Commit now, push, and open the pull request. List anything unfinished in the body. For a report, write the file with what you have.';

// 2. Fires at 40 minutes, once.
{
  const f = fresh(); seed(f, 40);
  const r = run(f, RUNNER);
  let j = null; try { j = JSON.parse(r.stdout); } catch (e) { j = null; }
  t('a start time 40 minutes old fires the message', !!j && j.hookSpecificOutput.additionalContext === MSG, r.stdout);
  t('the message is the audit text word for word', H.MESSAGE === MSG);
  t('it names the PostToolUse event and has no decision that blocks', !!j && j.hookSpecificOutput.hookEventName === 'PostToolUse' && !('decision' in j) && !('continue' in j));
  t('a second call after it fired is quiet', run(f, RUNNER).stdout === '');
  t('and a call much later is still quiet', run(f, RUNNER, 30).stdout === '');
}
{
  const f = fresh(); seed(f, 70);
  t('a start time well past 40 minutes still fires', run(f, RUNNER).stdout !== '');
}

// 3. Quiet cases.
{
  const f = fresh(); seed(f, 39.9);
  t('under 40 minutes: quiet', run(f, RUNNER).stdout === '');
  const g = fresh(); seed(g, 0);
  t('at 0 minutes: quiet', run(g, RUNNER).stdout === '');
  const q = fresh(); seed(q, 39);
  t('quiet at 39, then fires at 40 as the clock moves', run(q, RUNNER).stdout === '' && run(q, RUNNER, 1).stdout !== '');
}
{
  const f = fresh(); seed(f, 60);
  t('not on a GitHub runner (no variable): quiet', run(f, {}).stdout === '');
  t('GITHUB_ACTIONS set to something else: quiet', run(f, { GITHUB_ACTIONS: 'false' }).stdout === '');
  t('a quiet call off a runner leaves the message for later (state untouched)', JSON.parse(fs.readFileSync(f, 'utf8')).fired === false);
  const g = fresh();
  run(g, {});
  t('not on a runner: it does not even save a start time', !fs.existsSync(g));
}

// 4. The first call saves the start time and says nothing.
{
  const f = fresh();
  const r = run(f, RUNNER);
  const s = fs.existsSync(f) ? JSON.parse(fs.readFileSync(f, 'utf8')) : null;
  t('the first call is quiet and saves the start time', r.stdout === '' && !!s && s.start === T0 && s.fired === false, JSON.stringify(s));
  t('a second call 41 minutes later fires, from that saved start', run(f, RUNNER, 41).stdout !== '');
}
{
  const f = fresh(); fs.writeFileSync(f, 'not json');
  t('a damaged state file is treated as a first call: quiet', run(f, RUNNER).stdout === '');
  const g = fresh(); fs.writeFileSync(g, JSON.stringify({ start: 'soon' }));
  t('a state file with no usable start is a first call: quiet', run(g, RUNNER).stdout === '');
}
{
  const f = path.join(dir, 'no-such-folder', 'state.json'); // cannot be written
  t('an unwritable state file stays quiet and does not throw', run(f, RUNNER, 90).stdout === '');
}

// 5. As a real process, the way Claude Code calls it.
{
  const input = JSON.stringify({ session_id: `e2e-${process.pid}-${Date.now()}`, cwd: dir, hook_event_name: 'PostToolUse' });
  const file = H.stateFile(JSON.parse(input), dir);
  const call = (env) => spawnSync('node', [path.join(ROOT, 'scripts/claudeTimeHook.js')], { input, encoding: 'utf8', env: Object.assign({ PATH: process.env.PATH, TMPDIR: os.tmpdir() }, env) });
  fs.rmSync(file, { force: true });
  const first = call(RUNNER);
  t('process: the first call exits 0 and prints nothing', first.status === 0 && first.stdout === '', first.stdout + first.stderr);
  fs.writeFileSync(file, JSON.stringify({ start: Date.now() - 41 * MIN, fired: false }));
  const second = call(RUNNER);
  let j = null; try { j = JSON.parse(second.stdout); } catch (e) { j = null; }
  t('process: at 41 minutes it exits 0 with the message as additionalContext', second.status === 0 && !!j && j.hookSpecificOutput.additionalContext === MSG, second.stdout + second.stderr);
  const third = call(RUNNER);
  t('process: the next call exits 0 and prints nothing', third.status === 0 && third.stdout === '', third.stdout);
  fs.writeFileSync(file, JSON.stringify({ start: Date.now() - 41 * MIN, fired: false }));
  const off = call({});
  t('process: off a runner it exits 0 and prints nothing', off.status === 0 && off.stdout === '', off.stdout);
  // Unreadable input has no session id, so the hook keys its state file by the folder it runs in. Give that child its own
  // TMPDIR so it cannot leave a state file in the shared temp folder, and prove nothing landed there.
  const strayFile = H.stateFile({}, process.cwd());
  const strayBefore = fs.existsSync(strayFile);
  const badTmp = fs.mkdtempSync(path.join(os.tmpdir(), 'claude-time-hook-bad-'));
  const bad = spawnSync('node', [path.join(ROOT, 'scripts/claudeTimeHook.js')], { input: '{broken', encoding: 'utf8', env: Object.assign({ PATH: process.env.PATH, TMPDIR: badTmp }, RUNNER) });
  t('process: unreadable input exits 0 and prints nothing', bad.status === 0 && bad.stdout === '', bad.stdout + bad.stderr);
  t('process: unreadable input writes no state file in the shared temp folder', strayBefore || !fs.existsSync(strayFile), strayFile);
  t('process: unreadable input saved its start time only in its own temp folder', fs.readdirSync(badTmp).length === 1, fs.readdirSync(badTmp).join(','));
  fs.rmSync(badTmp, { recursive: true, force: true });
  fs.rmSync(file, { force: true });
}

fs.rmSync(dir, { recursive: true, force: true });
console.log(fails ? `\n${fails} FAILED` : '\nall ok');
process.exit(fails ? 1 : 0);
