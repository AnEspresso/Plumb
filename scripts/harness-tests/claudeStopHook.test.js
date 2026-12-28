#!/usr/bin/env node
/* Tests for the Claude Code Stop hook (scripts/claudeStopHook.js, registered in .claude/settings.json).
 *
 * Why (Peter, 12/21/2026): a run ended with a failing guard step and a whole retry run was spent. The hook runs the fast guard before a
 * run may finish and exits 2 on failure so Claude fixes it in the same run. It must never trap a run that has nothing to check,
 * and never loop forever.
 *
 * Proves:
 *   1. .claude/settings.json registers the hook as a Stop command and it points at an existing script;
 *   2. no work (nothing uncommitted, no commit beyond origin/main) exits 0 and never runs the guard (ESCALATE, Blocked:, comment-only);
 *   3. a failing guard exits 2 with the failing output on stderr; a passing guard exits 0;
 *   4. the cap: 3 blocked stops, the 4th exits 0 with a note, and a pass clears the count;
 *   5. a hook that cannot judge (no base, guard cannot start) exits 0;
 *   6. end to end in a throwaway git repo with a deliberately broken guard: exit 2 and the feedback message; clean tree: exit 0;
 *   7. claude-run.yml still carries --disallowedTools and still allows node and npm run (the hook needs both);
 *   8. a long guard output never loses the failure (issue 639): the summary leads, each failing line keeps the whole warning or
 *      stack under it, the message says what was left out, and the full output is saved to a file it names. The guard's normal
 *      and error output stay in the order they were printed.
 * Run: node scripts/harness-tests/claudeStopHook.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawnSync } = require('child_process');
const H = require('../claudeStopHook.js');
const { cleanGitEnv } = require('../lib/cleanGitEnv.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const ROOT = path.resolve(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
let n = 0;
const sid = () => `test-${process.pid}-${Date.now()}-${n++}`;
const cleanup = (input) => { fs.rmSync(H.counterFile(input, '/x'), { force: true }); };
const mk = (o) => { const calls = { guard: 0 }; return { calls, deps: { cwd: '/x', hasWork: () => o.work, guard: () => { calls.guard++; return o.guard; } } }; };

// 1. The registration.
const cfg = JSON.parse(read('.claude/settings.json'));
const stop = ((cfg.hooks || {}).Stop || []).flatMap((g) => g.hooks || []);
t('.claude/settings.json registers a Stop command hook', stop.length === 1 && stop[0].type === 'command');
t('the Stop hook runs scripts/claudeStopHook.js from the project dir', /\$CLAUDE_PROJECT_DIR\/scripts\/claudeStopHook\.js/.test(stop[0].command) && fs.existsSync(path.join(ROOT, 'scripts/claudeStopHook.js')));
t('the Stop hook has a timeout long enough for the harness tests', stop[0].timeout >= 300);
t('the hook asks the guard for every line it prints (--verbose), so the log it names is the whole output', /'prePush\.js'\), '--verbose'\]/.test(read('scripts/claudeStopHook.js')));
t('the hook runs the fast guard and never the sim', /prePush\.js/.test(read('scripts/claudeStopHook.js')) && !/npm run sim|simShard|'sim'/.test(read('scripts/claudeStopHook.js').replace(/^\/\*[\s\S]*?\*\//, '')));

// 2. Early stop: nothing to check.
{
  const input = { session_id: sid() }; const m = mk({ work: false, guard: { code: 1, output: 'x' } });
  const r = H.decide(input, m.deps);
  t('no work: exit 0, guard never run, note says why', r.code === 0 && m.calls.guard === 0 && /nothing to check/.test(r.stderr), JSON.stringify(r));
  cleanup(input);
}

// 3. Failure and pass.
{
  const input = { session_id: sid() };
  const m = mk({ work: true, guard: { code: 1, output: 'one\ntwo\nFAIL  Release check (version bumped, sw.js in step)\nprepush: 1 step(s) failed.' } });
  const r = H.decide(input, m.deps);
  t('failing guard: exit 2 with the failed step and the fix instruction on stderr', r.code === 2 && /FAIL {2}Release check/.test(r.stderr) && /Fix every step marked FAIL/.test(r.stderr) && /block 1 of 3/.test(r.stderr), JSON.stringify(r));
  const p = mk({ work: true, guard: { code: 0, output: 'ok' } });
  const r2 = H.decide(input, p.deps);
  t('passing guard: exit 0', r2.code === 0 && p.calls.guard === 1, JSON.stringify(r2));
  t('a pass clears the count', !fs.existsSync(H.counterFile(input, '/x')));
  cleanup(input);
}

// 8. A long output never loses the failure.
const block = (output) => { const input = { session_id: sid() }; const r = H.decide(input, mk({ work: true, guard: { code: 1, output } }).deps); const log = H.logFile(input, '/x'); const saved = fs.existsSync(log) ? fs.readFileSync(log, 'utf8') : ''; cleanup(input); fs.rmSync(log, { force: true }); return { r, log, saved }; };
const many = (n, f) => Array.from({ length: n }, (_, i) => f(i));
const summary = (...lines) => ['', 'prepush summary', ...lines, '', 'prepush: 1 step(s) failed. Fix them, commit, and run it again before you push.'];
{
  // The shape of a real failure: a harness test fails early, then hundreds of passing lines and a later step follow it.
  const out = ['prepush: 3 file(s) differ from origin/main', '', '== Harness tests', '== a.test.js',
    'FAIL the early check that broke  -> got 1 want 2',
    ...many(400, (i) => 'ok   passing check number ' + i),
    '', '== Release check', ...many(150, (i) => 'release line ' + i),
    ...summary('FAIL  Harness tests', 'pass  Release check')].join('\n');
  const { r, log, saved } = block(out);
  t('a failure far above the last 80 lines is still shown', r.code === 2 && /FAIL the early check that broke {2}-> got 1 want 2/.test(r.stderr), r.stderr.slice(0, 600));
  t('the summary naming the failed step is shown, ahead of the detail', /FAIL {2}Harness tests/.test(r.stderr) && r.stderr.indexOf('FAIL  Harness tests') < r.stderr.indexOf('FAIL the early check'));
  t('the message stays short, says lines were left out and names the file with all of it', r.stderr.length < 12000 && /lines left out/.test(r.stderr) && r.stderr.includes(log), r.stderr.length + ' ' + log);
  t('that file holds the whole output', saved === out, saved.length + ' of ' + out.length);
}
{
  // A warning with many lines under it stays whole, wherever the end of the output falls.
  const warning = ['FAIL the sheet fits the phone', 'Error: the button is off the screen', ...many(12, (i) => '    at frame' + i + ' (app.js:' + i + ')'), '    width 47, wanted 48'];
  const out = ['== Workflow guard', ...many(300, (i) => 'ok   before ' + i), ...warning, ...many(75, (i) => 'ok   after ' + i + ' ' + 'x'.repeat(100)), ...summary('FAIL  Workflow guard')].join('\n');
  const { r } = block(out);
  t('a warning with a stack under it is shown whole, never cut in the middle', warning.every((l) => r.stderr.includes(l)), warning.filter((l) => !r.stderr.includes(l)).join(' / '));
}
{
  // The guard broke before it could print a summary.
  const out = ['TypeError: boom in the guard itself', '    at main (prePush.js:1:1)', ...many(2000, (i) => 'noise line ' + i)].join('\n');
  const { r } = block(out);
  t('with no summary, the error and the last lines are both shown', /TypeError: boom in the guard itself/.test(r.stderr) && /noise line 1999/.test(r.stderr) && !/noise line 100\b/.test(r.stderr), r.stderr.slice(0, 400));
}
{
  // More failures than fit: the message is still bounded and says where the rest is.
  const out = ['== Harness tests', ...many(900, (i) => 'FAIL check ' + i + ' ' + 'y'.repeat(80)), ...summary('FAIL  Harness tests')].join('\n');
  const { r, log } = block(out);
  t('hundreds of failures: the first one and the summary are shown, bounded, with the full file named', /FAIL check 0 /.test(r.stderr) && /FAIL {2}Harness tests/.test(r.stderr) && r.stderr.length < 12000 && r.stderr.includes(log), String(r.stderr.length));
}
{
  const out = many(100, (i) => 'short ' + i).join('\n');
  const { r } = block(out);
  t('an output that fits is shown whole, more than 80 lines included', many(100, (i) => i).every((i) => r.stderr.includes('short ' + i + '\n')) && !/left out/.test(r.stderr));
}

// 4. The cap.
{
  const input = { session_id: sid() };
  const m = mk({ work: true, guard: { code: 1, output: 'FAIL  x' } });
  const codes = [1, 2, 3, 4, 5].map(() => H.decide(input, m.deps));
  t('three blocks, then the 4th stop exits 0 with a cap note', codes.slice(0, 3).every((r) => r.code === 2) && codes[3].code === 0 && /cap/.test(codes[3].stderr), JSON.stringify(codes.map((r) => r.code)));
  t('the guard is not run on the capped stop', m.calls.guard === 3 + 1, String(m.calls.guard));
  t('the block message counts down', /block 3 of 3; 0 more blocks/.test(codes[2].stderr));
  cleanup(input);
  const other = mk({ work: true, guard: { code: 1, output: 'FAIL  x' } });
  const input2 = { session_id: sid() };
  t('another session starts its own count', H.decide(input2, other.deps).code === 2);
  cleanup(input2);
}

// 5. Cannot judge.
{
  const a = H.decide({ session_id: sid() }, mk({ work: null, guard: { code: 1, output: '' } }).deps);
  t('no origin/main to compare with: exit 0 with a note', a.code === 0 && /cannot compare/.test(a.stderr));
  const b = H.decide({ session_id: sid() }, mk({ work: true, guard: { code: null, output: 'spawn node ENOENT' } }).deps);
  t('the guard cannot start: exit 0 with a note', b.code === 0 && /could not start/.test(b.stderr));
}

// 6. End to end in a throwaway repo, with the guard deliberately broken.
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'stophook-'));
  const sh = (args, cwd) => spawnSync(args[0], args.slice(1), { cwd: cwd || dir, encoding: 'utf8', env: cleanGitEnv() });
  fs.mkdirSync(path.join(dir, 'scripts', 'lib'), { recursive: true });
  ['scripts/claudeStopHook.js', 'scripts/lib/guardOutput.js'].forEach((f) => fs.copyFileSync(path.join(ROOT, f), path.join(dir, f)));
  fs.writeFileSync(path.join(dir, 'scripts/prePush.js'), "console.log('== Release check');console.log('FAIL  Release check (version bumped, sw.js in step)');process.exit(1);\n");
  sh(['git', 'init', '-q', '-b', 'main']);
  sh(['git', 'config', 'user.email', 't@t']); sh(['git', 'config', 'user.name', 't']);
  sh(['git', 'add', '-A']); sh(['git', 'commit', '-q', '-m', 'base']);
  sh(['git', 'update-ref', 'refs/remotes/origin/main', 'HEAD']);
  const hook = path.join(dir, 'scripts/claudeStopHook.js');
  const input = JSON.stringify({ session_id: sid(), cwd: dir });
  const go = () => spawnSync('node', [hook], { cwd: dir, input, encoding: 'utf8', env: cleanGitEnv() });
  const clean = go();
  t('throwaway repo, clean tree: exit 0, guard not run', clean.status === 0 && !/FAIL/.test(clean.stderr), clean.stderr);
  fs.writeFileSync(path.join(dir, 'change.txt'), 'x');
  const dirty = go();
  t('throwaway repo, uncommitted change, broken guard: exit 2 and the feedback message', dirty.status === 2 && /FAIL {2}Release check/.test(dirty.stderr) && /Do not stop yet/.test(dirty.stderr), dirty.status + ' ' + dirty.stderr);
  sh(['git', 'add', '-A']); sh(['git', 'commit', '-q', '-m', 'work']);
  const committed = go();
  t('throwaway repo, committed change, broken guard: exit 2 again (block 2)', committed.status === 2 && /block 2 of 3/.test(committed.stderr), committed.stderr);
  go();
  const capped = go();
  t('throwaway repo, 4th stop: exit 0 with the cap note', capped.status === 0 && /cap/.test(capped.stderr), capped.status + ' ' + capped.stderr);
  // The guard's error noise is printed after its summary in real time order, not moved below it in one lump.
  fs.writeFileSync(path.join(dir, 'scripts/prePush.js'), "console.error('early warning on the error stream');console.log('FAIL the real problem');for(let i=0;i<300;i++)console.error('deprecation noise '+i);console.log('prepush summary');console.log('FAIL  Harness tests');process.exit(1);\n");
  const noisyInput = JSON.stringify({ session_id: sid(), cwd: dir });
  const noisy = spawnSync('node', [hook], { cwd: dir, input: noisyInput, encoding: 'utf8', env: cleanGitEnv() });
  t('noise on the error stream cannot push the failure or the summary out of the message', noisy.status === 2 && /FAIL the real problem/.test(noisy.stderr) && /FAIL {2}Harness tests/.test(noisy.stderr), noisy.status + ' ' + noisy.stderr.slice(-600));
  const logPath = (noisy.stderr.match(/(\S+claude-stop-hook-\w+\.log)/) || [])[1];
  const full = logPath && fs.existsSync(logPath) ? fs.readFileSync(logPath, 'utf8') : '';
  t('the saved file keeps both streams in the order they were printed', full.indexOf('early warning') >= 0 && full.indexOf('early warning') < full.indexOf('FAIL the real problem') && full.indexOf('deprecation noise 299') < full.indexOf('prepush summary'), logPath);
  if (logPath) fs.rmSync(logPath, { force: true });
  const noInput = spawnSync('node', [hook], { cwd: dir, input: '', encoding: 'utf8', env: cleanGitEnv() });
  t('empty stdin does not crash the hook', noInput.status === 0 || noInput.status === 2, String(noInput.status));
  fs.rmSync(dir, { recursive: true, force: true });
}

// 7. claude-run.yml keeps its deny list and the commands the hook needs.
const run = read('.github/workflows/claude-run.yml');
t('claude-run.yml still has --disallowedTools with the push, rebase and firebase denials', /--disallowedTools "[^"]*Bash\(git push --force:\*\)[^"]*Bash\(git rebase:\*\)[^"]*Bash\(firebase:\*\)/.test(run));
t('claude-run.yml still allows node and npm run (the hook and the guard)', /--allowedTools "[^"]*Bash\(node:\*\)[^"]*Bash\(npm run:\*\)/.test(run));

process.exit(fails ? 1 : 0);
