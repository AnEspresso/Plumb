#!/usr/bin/env node
/* Tests for scripts/claudeRunFinalMessage.js: what a GitHub Claude run says it ended with.
 * The action hides Claude's output, so the last result entry is read from the execution file, masked,
 * cut to 1500 characters and sent in the done ping as final_message.
 * Run: node scripts/harness-tests/claudeRunFinalMessage.test.js
 */
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const m = require('../claudeRunFinalMessage.js');

let fails = 0;
const t = (label, ok) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) fails++; };

const FAKE_KEY = 'sk-ant-oat01-' + 'Ab9'.repeat(14);
const FAKE_GH = 'ghp_' + 'Zx7'.repeat(12);
const sampleRun = (extra) => [
  { type: 'system', subtype: 'init', session_id: 's1' },
  { type: 'assistant', message: { content: [{ type: 'text', text: 'working' }] } },
  Object.assign({
    type: 'result', subtype: 'success', is_error: false, num_turns: 42, total_cost_usd: 1.2345,
    result: 'I fixed K1 but could not push: the branch name was refused.',
    permission_denials: [
      { tool_name: 'Bash', tool_use_id: 't1', tool_input: { command: 'npm run sim', description: 'run the sim' } },
      { tool_name: 'Write', tool_use_id: 't2', tool_input: { file_path: '/x/y.js', content: 'SECRET FILE BODY' } },
    ],
  }, extra || {}),
];
const withFiles = (exec, problems, fn) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'finalmsg-'));
  const e = path.join(dir, 'exec.json');
  const p = path.join(dir, 'claude-problems.md');
  if (exec !== null) fs.writeFileSync(e, typeof exec === 'string' ? exec : JSON.stringify(exec));
  if (problems !== null) fs.writeFileSync(p, problems);
  return fn({ dir, e, p });
};

/* ---- the last result entry ---- */
{
  const text = withFiles(sampleRun(), null, (f) => m.build({ execFile: f.e, problemsFile: f.p, env: {} }));
  t('result text is in the message', text.includes('I fixed K1 but could not push'));
  t('turns and cost are in the message', /42 turns/.test(text) && /\$1\.23\b/.test(text));
  t('a denied Bash command shows its tool name and command', /Bash/.test(text) && text.includes('npm run sim'));
  t('a denied Write shows the tool name but never the file body', /Write/.test(text) && !text.includes('SECRET FILE BODY'));
}
{
  const two = sampleRun().concat([{ type: 'result', num_turns: 7, result: 'second and last', permission_denials: [] }]);
  const text = withFiles(two, null, (f) => m.build({ execFile: f.e, problemsFile: f.p, env: {} }));
  t('the LAST result entry wins', text.includes('second and last') && !text.includes('I fixed K1') && /7 turns/.test(text));
}
{
  const nd = sampleRun().map((x) => JSON.stringify(x)).join('\n') + '\n';
  const text = withFiles(nd, null, (f) => m.build({ execFile: f.e, problemsFile: f.p, env: {} }));
  t('one-JSON-per-line output is read too', text.includes('I fixed K1'));
}

/* ---- nothing to read ---- */
{
  const text = withFiles(sampleRun().slice(0, 2), null, (f) => m.build({ execFile: f.e, problemsFile: f.p, env: {} }));
  t('no result entry says so plainly', /no result entry/i.test(text));
}
{
  const text = withFiles(null, null, (f) => m.build({ execFile: f.e, problemsFile: f.p, env: {} }));
  t('a missing execution file says so plainly', /not found|missing|no execution/i.test(text));
}
{
  const text = withFiles('{ this is not json', null, (f) => m.build({ execFile: f.e, problemsFile: f.p, env: {} }));
  t('a broken execution file says so and does not throw', /no result entry|could not be read/i.test(text));
}

/* ---- the problem log ---- */
{
  const lines = Array.from({ length: 30 }, (_, i) => `line ${i + 1}`).join('\n') + '\n';
  const text = withFiles(sampleRun(), lines, (f) => m.build({ execFile: f.e, problemsFile: f.p, env: {} }));
  t('only the last 20 lines of claude-problems.md are included', text.includes('line 30') && text.includes('line 11') && !text.includes('line 10'));
}
{
  const text = withFiles(sampleRun(), null, (f) => {
    const target = path.join(f.dir, 'secret.txt');
    fs.writeFileSync(target, 'TOP SECRET FROM SOMEWHERE ELSE\n');
    fs.symlinkSync(target, f.p);
    return m.build({ execFile: f.e, problemsFile: f.p, env: {} });
  });
  t('a claude-problems.md that is a link is never followed', !text.includes('TOP SECRET'));
}

/* ---- masking ---- */
{
  const FAKE_AWS = 'AKIA' + 'ABCDEFGH'.repeat(2).slice(0, 16);
  const run = sampleRun({ result: `token ${FAKE_KEY} and ${FAKE_GH} and Authorization: Bearer abc.def.ghi and password=hunter2hunter2 and ${FAKE_AWS} and ENVVAL-${'q'.repeat(3)}` });
  const text = withFiles(run, `note ${FAKE_KEY}\n`, (f) => m.build({ execFile: f.e, problemsFile: f.p, env: { GH_TOKEN: 'envvalue-1234567890', OTHER: 'harmless' } }));
  t('a Claude token is masked', !text.includes(FAKE_KEY) && !text.includes('Ab9Ab9Ab9'));
  t('a GitHub token is masked', !text.includes(FAKE_GH));
  t('a Bearer value is masked', !text.includes('abc.def.ghi'));
  t('a key=value password is masked', !text.includes('hunter2hunter2'));
  t('an AWS-style key id is masked', !text.includes(FAKE_AWS));
  t('the same token in the problem log is masked', (text.match(/\*\*\*/g) || []).length >= 5);
  const t2 = withFiles(sampleRun({ result: 'the value was envvalue-1234567890 here' }), null, (f) => m.build({ execFile: f.e, problemsFile: f.p, env: { GH_TOKEN: 'envvalue-1234567890' } }));
  t('the exact value of a secret-named env var is masked', !t2.includes('envvalue-1234567890'));
  const t3 = withFiles(sampleRun({ result: 'branch claude/harness-final-message-49537166227 and PR https://github.com/o/r/pull/12' }), null, (f) => m.build({ execFile: f.e, problemsFile: f.p, env: {} }));
  t('a branch name and a PR link are left readable', t3.includes('claude/harness-final-message-49537166227') && t3.includes('/pull/12'));
  const t4 = withFiles(sampleRun({ result: 'a long blob ' + 'Q1w2E3r4'.repeat(8) + ' end' }), null, (f) => m.build({ execFile: f.e, problemsFile: f.p, env: {} }));
  t('a long unbroken letters-and-digits blob is masked', !t4.includes('Q1w2E3r4Q1w2E3r4'));
  t('masking twice changes nothing', m.mask(m.mask(`x ${FAKE_KEY}`, {}), {}) === m.mask(`x ${FAKE_KEY}`, {}));
}

/* ---- truncation ---- */
{
  const text = withFiles(sampleRun({ result: 'word '.repeat(2000) }), 'log\n'.repeat(10), (f) => m.build({ execFile: f.e, problemsFile: f.p, env: {} }));
  t('the combined text is at most 1500 characters', text.length <= 1500 && text.length > 1400);
  const ex = m.truncate('a'.repeat(5000));
  t('truncate cuts to the limit and shows it was cut', ex.length === 1500 && /\.\.\.$|…$/.test(ex));
  t('truncate leaves a short text alone', m.truncate('short') === 'short');
}

/* ---- the command line: step summary and step output ---- */
{
  withFiles(sampleRun({ result: 'line one\nline two\n::set-output name=x::y\nGITHUB_OUTPUT=evil' }), null, (f) => {
    const sum = path.join(f.dir, 'summary.md');
    const out = path.join(f.dir, 'output.txt');
    fs.writeFileSync(sum, ''); fs.writeFileSync(out, '');
    const code = m.main({ CLAUDE_EXECUTION_FILE: f.e, CLAUDE_PROBLEMS_FILE: f.p, GITHUB_STEP_SUMMARY: sum, GITHUB_OUTPUT: out }, () => {});
    const outText = fs.readFileSync(out, 'utf8');
    t('main exits 0', code === 0);
    t('the step summary has the message', fs.readFileSync(sum, 'utf8').includes('line two'));
    t('the step output is ONE line, so the text cannot add another output', outText.trimEnd().split('\n').length === 1 && outText.startsWith('final_message='));
    const parsed = JSON.parse(outText.trimEnd().slice('final_message='.length));
    t('the step output is the message as one JSON string', typeof parsed === 'string' && parsed.includes('line two') && parsed.includes('\n'));
  });
  const logs = [];
  withFiles(null, null, (f) => {
    const out = path.join(f.dir, 'output.txt'); fs.writeFileSync(out, '');
    const code = m.main({ CLAUDE_EXECUTION_FILE: f.e, CLAUDE_PROBLEMS_FILE: f.p, GITHUB_OUTPUT: out }, (x) => logs.push(x));
    t('main never fails the job, even with nothing to read', code === 0 && fs.readFileSync(out, 'utf8').startsWith('final_message='));
  });
  const stdout = [];
  withFiles(sampleRun({ result: '::error::injected command' }), null, (f) => {
    m.main({ CLAUDE_EXECUTION_FILE: f.e, CLAUDE_PROBLEMS_FILE: f.p }, (x) => stdout.push(x));
    t('the message is never printed to the job log, where a :: line would be a command', !stdout.join('\n').includes('::error::injected'));
  });
}

/* ---- the ping side re-cleans what the Claude job handed over ---- */
{
  const cleaned = m.fromOutput(JSON.stringify(`kept ${FAKE_GH} ${'z '.repeat(2000)}`), {});
  t('fromOutput masks and cuts again', !cleaned.includes(FAKE_GH) && cleaned.length <= 1500);
  t('fromOutput of nothing or of non-JSON gives an empty string', m.fromOutput('', {}) === '' && m.fromOutput('{not json', {}) === '' && m.fromOutput(JSON.stringify({ a: 1 }), {}) === '');
}

/* ---- lever: no file under scripts/ may hold an AWS-key-shaped literal ----
 * gitleaks scans every commit, so one such literal in a test fixture fails CI for the whole branch even after a
 * later commit removes it, and force-push is forbidden. Build fake keys at runtime instead (for example 'AK' + 'IA' + ...).
 * The pattern below has brackets, so it cannot match its own source line. */
{
  const AWS_KEY = /AKIA[0-9A-Z]{16}/;
  const findAwsKeyLiterals = (dir) => {
    const hits = [];
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      if (e.name === 'node_modules' || e.name === '.git') continue;
      const p = path.join(dir, e.name);
      if (e.isDirectory()) hits.push(...findAwsKeyLiterals(p));
      else if (e.isFile() && AWS_KEY.test(fs.readFileSync(p, 'latin1'))) hits.push(p);
    }
    return hits;
  };
  const probe = fs.mkdtempSync(path.join(os.tmpdir(), 'awskey-'));
  try {
    fs.mkdirSync(path.join(probe, 'sub'));
    fs.writeFileSync(path.join(probe, 'sub', 'bad.js'), "const k = '" + 'AK' + 'IA' + 'ABCDEFGHIJKLMNOP' + "';\n");
    fs.writeFileSync(path.join(probe, 'ok.js'), "const k = 'AK' + 'IA' + 'x';\n");
    const found = findAwsKeyLiterals(probe);
    t('the AWS key scan finds a literal in a nested file', found.length === 1 && found[0].endsWith('bad.js'));
  } finally { fs.rmSync(probe, { recursive: true, force: true }); }
  const real = findAwsKeyLiterals(path.join(__dirname, '..'));
  t('no file under scripts/ holds an AWS-key-shaped literal' + (real.length ? ': ' + real.join(', ') : ''), real.length === 0);
}

console.log(fails ? `\nclaudeRunFinalMessage: FAIL (${fails})` : '\nclaudeRunFinalMessage: PASS');
process.exit(fails ? 1 : 0);
