#!/usr/bin/env node
/* Tests for scripts/claudeRunFinalMessage.js: what a GitHub Claude run says it ended with.
 * The action hides Claude's output, so the last result entry is read from the execution file, masked,
 * kept whole up to 4000 characters (the run page gets all of it), else cut at a sentence end with a link to the run page.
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
  const RUN = 'https://github.com/o/r/actions/runs/49681598533';
  const text = withFiles(sampleRun({ result: 'word '.repeat(2000) }), 'log\n'.repeat(10), (f) => m.build({ execFile: f.e, problemsFile: f.p, env: { RUN_URL: RUN } }));
  t('the combined text is at most 4000 characters and says where the full text is', text.length <= 4000 && text.length > 3000 && text.endsWith(`The full text is on the run page: ${RUN}]`));
  const ex = m.truncate('a'.repeat(5000), 100);
  t('truncate cuts to the limit and shows it was cut', ex.length <= 100 && /\[Cut here\./.test(ex));
  t('truncate leaves a short text alone', m.truncate('short') === 'short' && m.truncate('x'.repeat(4000)) === 'x'.repeat(4000));
  // Run 49681598533: the final message ended "A harness test pushed toward GitHub main. This runner sets *** through ..."
  // (cut in the middle of a warning, nothing to say it was cut). A cut now falls at the end of a sentence and links to the full text.
  const warning = 'Done. ' + 'A harness test pushed toward GitHub main. '.repeat(3) + 'This runner sets the push address through the environment, so a test that pushes goes to the real repository. '.repeat(40);
  const cutW = m.truncate(warning, 600, RUN);
  t('a cut falls at the end of a sentence, never mid-sentence', /(\.|!|\?)\n\[Cut here\./.test(cutW) && !/\.\.\.$/.test(cutW));
  t('a cut text is within the limit and links to the run page', cutW.length <= 600 && cutW.endsWith(RUN + ']'));
  t('a cut text without a run link still says it was cut and where to look', /\[Cut here\. The full text is on the run page\.\]$/.test(m.truncate(warning, 600)));
  t('a cut with a link that is not https is not trusted', !m.truncate(warning, 600, 'javascript:alert(1)').includes('javascript'));
  t('a long text with no sentence end or space still gets a pointer', /\[Cut here\./.test(m.truncate('b'.repeat(900), 300, RUN)) && m.truncate('b'.repeat(900), 300, RUN).length <= 300);
  const long = 'First line.\n' + 'Second sentence that goes on. '.repeat(300);
  const whole = withFiles(sampleRun({ result: long }), null, (f) => m.compose({ execFile: f.e, problemsFile: f.p, env: {} }));
  t('compose keeps the whole note, so the run page has the full text', whole.includes('Final message: First line.') && whole.length > 8000);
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
    const outLines = outText.trimEnd().split('\n');
    t('the message is ONE output line, so the text cannot add another output', outLines.filter((l) => l.startsWith('final_message=')).length === 1 && outText.startsWith('final_message='));
    t('every other output line is a fixed key with a plain value (no free text)', outLines.length === 11 && outLines.slice(1).every((l) => /^(denials|stop_reason|blocked_until|has_blocker|resolved_model|input_tokens|output_tokens|cache_read_tokens|cache_write_tokens|duration_ms)=[A-Za-z0-9:._-]*$/.test(l)), outText);
    t('the sample run reports 2 denials, no stop reason and no blocker line', /^denials=2$/m.test(outText) && /^stop_reason=$/m.test(outText) && /^has_blocker=false$/m.test(outText), outText);
    const parsed = JSON.parse(outLines[0].slice('final_message='.length));
    t('the step output is the message as one JSON string', typeof parsed === 'string' && parsed.includes('line two') && parsed.includes('\n'));
  });
  // A long final message: the run page gets all of it, the job output (the done ping) gets a clean cut that links to the page.
  const RUN = 'https://github.com/o/r/actions/runs/49681598533';
  const longMsg = 'Warning one. ' + 'A harness test pushed toward GitHub main. This runner sets the push address through the environment. '.repeat(60) + 'LAST SENTENCE.';
  withFiles(sampleRun({ result: longMsg }), null, (f) => {
    const sum = path.join(f.dir, 'summary.md');
    const out = path.join(f.dir, 'output.txt');
    fs.writeFileSync(sum, ''); fs.writeFileSync(out, '');
    m.main({ CLAUDE_EXECUTION_FILE: f.e, CLAUDE_PROBLEMS_FILE: f.p, GITHUB_STEP_SUMMARY: sum, GITHUB_OUTPUT: out, GITHUB_SERVER_URL: 'https://github.com', GITHUB_REPOSITORY: 'o/r', GITHUB_RUN_ID: '49681598533' }, () => {});
    const parsed = JSON.parse(fs.readFileSync(out, 'utf8').split('\n')[0].slice('final_message='.length));
    t('a long message: the run page has all of it', fs.readFileSync(sum, 'utf8').includes('LAST SENTENCE.'));
    t('a long message: the job output is cut at a sentence end and links to the run page', parsed.length <= 4000 && !parsed.includes('LAST SENTENCE.') && parsed.endsWith(`The full text is on the run page: ${RUN}]`) && /\.\n\[Cut here\./.test(parsed));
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

/* ---- item 2 and 7 and 11: denials, usage limits, sign-in errors and the blocker line ---- */
{
  const NOW = Date.parse('2026-12-15T20:30:00Z'); // 3:30 PM in Detroit
  const stop = (result, extra) => withFiles(sampleRun(Object.assign({ result, is_error: true, subtype: 'success', permission_denials: [] }, extra || {})), null, (f) => m.classify({ execFile: f.e, now: NOW }));
  const none = withFiles(sampleRun(), null, (f) => m.classify({ execFile: f.e, now: NOW }));
  t('classify: counts the permission denials', none.denials === 2 && none.stop === '' && none.blocker === false);
  t('classify: a missing execution file gives zero denials and no stop', withFiles(null, null, (f) => m.classify({ execFile: f.e, now: NOW })).denials === 0);
  const epoch = Math.floor(Date.parse('2026-12-15T23:00:00Z') / 1000);
  const a = stop(`Claude AI usage limit reached|${epoch}`);
  t('usage limit: "limit reached|epoch" is a usage limit with that reset time', a.stop === 'usage_limit' && a.blockedUntil === '2026-12-15T23:00:00.000Z', JSON.stringify(a));
  const b = stop('5-hour limit reached ∙ resets 7pm (America/Detroit)');
  t('usage limit: "resets 7pm (America/Detroit)" is 7 PM Detroit the same day (00:00Z next day in winter)', b.stop === 'usage_limit' && b.blockedUntil === '2026-12-16T00:00:00.000Z', JSON.stringify(b));
  const c = stop('Weekly limit reached ∙ resets Dec 19 at 9:30am (America/New_York)');
  t('usage limit: a weekly limit with a date and a time zone', c.stop === 'usage_limit' && c.blockedUntil === '2026-12-19T14:30:00.000Z', JSON.stringify(c));
  const d = stop('Usage limit reached. Try again later.');
  t('usage limit: no reset time given means blocked for the 5 hour window, never "now"', d.stop === 'usage_limit' && d.blockedUntil === new Date(NOW + 5 * 3600000).toISOString(), JSON.stringify(d));
  const e = stop(`Claude AI usage limit reached|${Math.floor((NOW - 3600000) / 1000)}`);
  t('usage limit: a reset time already in the past is not trusted (5 hour window instead)', e.blockedUntil === new Date(NOW + 5 * 3600000).toISOString(), JSON.stringify(e));
  const g = stop(`Claude AI usage limit reached|${Math.floor((NOW + 40 * 86400000) / 1000)}`);
  t('usage limit: a reset time more than 8 days away is not trusted', g.blockedUntil === new Date(NOW + 5 * 3600000).toISOString(), JSON.stringify(g));
  const h = stop('resets 3pm: usage limit reached', {});
  t('usage limit: "resets 3pm" with no zone and 3 PM already past in UTC rolls to the next day', h.stop === 'usage_limit' && Date.parse(h.blockedUntil) > NOW && Date.parse(h.blockedUntil) <= NOW + 24 * 3600000, JSON.stringify(h));
  const fine = withFiles(sampleRun({ result: 'I explained that the usage limit reached message means the plan is full.', is_error: false }), null, (f) => m.classify({ execFile: f.e, now: NOW }));
  t('usage limit: a normal finished run that merely says "limit reached" is not a stop', fine.stop === '');
  t('auth: an expired sign-in token is an auth stop', stop('OAuth token has expired. Please run /login').stop === 'auth');
  t('auth: invalid API key is an auth stop', stop('Invalid API key · Please run /login').stop === 'auth');
  t('auth: a 401 authentication error is an auth stop', stop('API Error: 401 {"type":"error","error":{"type":"authentication_error"}}').stop === 'auth');
  t('a plain error is neither', stop('The build failed.').stop === '');
  t('blocker: a final message that has a line starting "Blocked:" has a blocker', withFiles(sampleRun({ result: 'Tried the sim.\nBlocked: the brief says to stop.' }), null, (f) => m.classify({ execFile: f.e, now: NOW })).blocker === true);
  t('blocker: "blocked" in the middle of a sentence is not a blocker line', withFiles(sampleRun({ result: 'The merge was blocked by a check.' }), null, (f) => m.classify({ execFile: f.e, now: NOW })).blocker === false);
  t('blocker: a first line "Blocker - missing key" counts', withFiles(sampleRun({ result: 'Blocker - missing key\nmore' }), null, (f) => m.classify({ execFile: f.e, now: NOW })).blocker === true);
  const cmd = [];
  withFiles(sampleRun({ result: 'Claude AI usage limit reached|' + epoch + '\n::error::injected', is_error: true, permission_denials: [{ tool_name: 'Bash', tool_input: { command: 'git merge origin/main' } }] }), null, (f) => {
    const out = path.join(f.dir, 'output.txt'); fs.writeFileSync(out, '');
    m.main({ CLAUDE_EXECUTION_FILE: f.e, CLAUDE_PROBLEMS_FILE: f.p, GITHUB_OUTPUT: out, CLAUDE_NOW: String(NOW) }, (x) => cmd.push(x));
    const outText = fs.readFileSync(out, 'utf8');
    t('main: writes denials, stop_reason and blocked_until as their own plain output lines', /^denials=1$/m.test(outText) && /^stop_reason=usage_limit$/m.test(outText) && /^blocked_until=2026-12-15T23:00:00\.000Z$/m.test(outText) && /^has_blocker=false$/m.test(outText), outText);
  });
  const notice = cmd.filter((l) => /^::notice /.test(l));
  t('main: prints exactly one fixed-format notice line (a job annotation the notifier reads), with no free text', notice.length === 1 && /^::notice title=siteplumb-run::denials=1 stop=usage_limit until=2026-12-15T23:00:00\.000Z blocker=false model=unknown in=0 out=0 cache_read=0 cache_write=0 ms=0$/.test(notice[0]), JSON.stringify(cmd));
  t('main: the injected ::error:: in the message is still never printed', !cmd.join('\n').includes('::error::injected'));
}

/* ---- run telemetry (12/21/2026, the holiday 2-arm test): the model that really ran, the tokens and the duration ---- */
{
  const withTele = (extra, init) => [
    { type: 'system', subtype: 'init', session_id: 's1', model: init === undefined ? 'claude-opus-5-6' : init },
    Object.assign({ type: 'result', subtype: 'success', is_error: false, num_turns: 9, duration_ms: 754321, result: 'Done.', permission_denials: [],
      usage: { input_tokens: 1200, output_tokens: 3400, cache_read_input_tokens: 56000, cache_creation_input_tokens: 7800 } }, extra || {}),
  ];
  const tele = (run) => withFiles(run, null, (f) => m.telemetryFromFile(f.e));
  const a = tele(withTele());
  t('telemetry: the resolved model id, the four token counts and the duration come from the execution file', a.model === 'claude-opus-5-6' && a.input === 1200 && a.output === 3400 && a.cacheRead === 56000 && a.cacheWrite === 7800 && a.ms === 754321, JSON.stringify(a));
  t('telemetry: a model id with a context suffix is the same model', tele(withTele(null, 'claude-sonnet-5-6[1m]')).model === 'claude-sonnet-5-6');
  const b = tele(withTele({ usage: undefined, modelUsage: { 'claude-sonnet-5-6': { inputTokens: 10, outputTokens: 20, cacheReadInputTokens: 30, cacheCreationInputTokens: 40 }, 'claude-haiku-5-5': { inputTokens: 1, outputTokens: 2, cacheReadInputTokens: 3, cacheCreationInputTokens: 4 } } }, ''));
  t('telemetry: with no init model and no usage block, the model and the sums come from modelUsage', b.model === 'claude-sonnet-5-6' && b.input === 11 && b.output === 22 && b.cacheRead === 33 && b.cacheWrite === 44, JSON.stringify(b));
  const c = tele(withTele({ usage: { input_tokens: -5, output_tokens: 'many', cache_read_input_tokens: null }, duration_ms: 'soon' }, 'bad model; rm -rf /'));
  t('telemetry: junk becomes unknown and zero, never free text', c.model === 'unknown' && c.input === 0 && c.output === 0 && c.cacheRead === 0 && c.cacheWrite === 0 && c.ms === 0, JSON.stringify(c));
  const d = m.telemetryFromFile('/nonexistent/exec.json');
  t('telemetry: no execution file is unknown and zero', d.model === 'unknown' && d.input === 0 && d.ms === 0);
  const noRes = tele([{ type: 'system', subtype: 'init', model: 'claude-opus-5-6' }]);
  t('telemetry: a run with no result entry still names its model', noRes.model === 'claude-opus-5-6' && noRes.ms === 0);
  const cmd = [];
  withFiles(withTele(), null, (f) => {
    const out = path.join(f.dir, 'output.txt'); fs.writeFileSync(out, '');
    const sum = path.join(f.dir, 'summary.md'); fs.writeFileSync(sum, '');
    m.main({ CLAUDE_EXECUTION_FILE: f.e, CLAUDE_PROBLEMS_FILE: f.p, GITHUB_OUTPUT: out, GITHUB_STEP_SUMMARY: sum, CLAUDE_NOW: '1797000000000' }, (x) => cmd.push(x));
    const outText = fs.readFileSync(out, 'utf8'); const sumText = fs.readFileSync(sum, 'utf8');
    t('main: the notice line carries the model, tokens and duration as fixed keys', cmd.filter((l) => /^::notice /.test(l)).length === 1 && cmd.some((l) => /^::notice title=siteplumb-run::denials=0 stop=none until=none blocker=false model=claude-opus-5-6 in=1200 out=3400 cache_read=56000 cache_write=7800 ms=754321$/.test(l)), JSON.stringify(cmd));
    t('main: the telemetry is also its own plain output lines', /^resolved_model=claude-opus-5-6$/m.test(outText) && /^input_tokens=1200$/m.test(outText) && /^output_tokens=3400$/m.test(outText) && /^cache_read_tokens=56000$/m.test(outText) && /^cache_write_tokens=7800$/m.test(outText) && /^duration_ms=754321$/m.test(outText), outText);
    t('main: the step summary has a Run telemetry section with the model, tokens and minutes', /### Run telemetry/.test(sumText) && /Model: claude-opus-5-6/.test(sumText) && /Tokens: 1200 in, 3400 out, 56000 cache read, 7800 cache write/.test(sumText) && /Duration: 12\.6 minutes \(754321 ms\)/.test(sumText), sumText);
  });
  const parsed = (() => { const n = require('../claudeNotify.js'); return n.parseNotice([{ title: 'siteplumb-run', message: 'denials=0 stop=none until=none blocker=false model=claude-opus-5-6 in=1200 out=3400 cache_read=56000 cache_write=7800 ms=754321' }], 'siteplumb-run'); })();
  t('the notifier still reads the longer notice (same fixed keys first, every value a plain token)', parsed !== null && (parsed.denials === '0' && parsed.stop === 'none' && parsed.blocker === 'false' && parsed.model === 'claude-opus-5-6' && parsed.ms === '754321'), JSON.stringify(parsed));
}

/* ---- the ping side re-cleans what the Claude job handed over ---- */
{
  const cleaned = m.fromOutput(JSON.stringify(`kept ${FAKE_GH} ${'z '.repeat(4000)}`), { RUN_URL: 'https://github.com/o/r/actions/runs/7' });
  t('fromOutput masks and cuts again, with a pointer to the run page', !cleaned.includes(FAKE_GH) && cleaned.length <= 4000 && /\[Cut here\. The full text is on the run page: https:\/\/github\.com\/o\/r\/actions\/runs\/7\]$/.test(cleaned));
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
