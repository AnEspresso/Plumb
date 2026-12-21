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
 *   7. claude-run.yml still carries --disallowedTools and still allows node and npm run (the hook needs both).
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
{
  const long = Array.from({ length: 500 }, (_, i) => 'line ' + i).join('\n');
  const input = { session_id: sid() };
  const r = H.decide(input, mk({ work: true, guard: { code: 1, output: long } }).deps);
  t('a long guard output is cut to its tail', r.code === 2 && /line 499/.test(r.stderr) && !/line 100\b/.test(r.stderr));
  cleanup(input);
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
  fs.mkdirSync(path.join(dir, 'scripts'));
  fs.copyFileSync(path.join(ROOT, 'scripts/claudeStopHook.js'), path.join(dir, 'scripts/claudeStopHook.js'));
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
  const noInput = spawnSync('node', [hook], { cwd: dir, input: '', encoding: 'utf8', env: cleanGitEnv() });
  t('empty stdin does not crash the hook', noInput.status === 0 || noInput.status === 2, String(noInput.status));
  fs.rmSync(dir, { recursive: true, force: true });
}

// 7. claude-run.yml keeps its deny list and the commands the hook needs.
const run = read('.github/workflows/claude-run.yml');
t('claude-run.yml still has --disallowedTools with the push, rebase and firebase denials', /--disallowedTools "[^"]*Bash\(git push --force:\*\)[^"]*Bash\(git rebase:\*\)[^"]*Bash\(firebase:\*\)/.test(run));
t('claude-run.yml still allows node and npm run (the hook and the guard)', /--allowedTools "[^"]*Bash\(node:\*\)[^"]*Bash\(npm run:\*\)/.test(run));

process.exit(fails ? 1 : 0);
