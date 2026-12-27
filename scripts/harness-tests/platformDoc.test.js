#!/usr/bin/env node
/* Tests for PLATFORM.md and the line in CLAUDE.md that points a run at it when its task needs it (notify-build-2, items 12 and 13).
 * Pure Node. Run: node scripts/harness-tests/platformDoc.test.js   (also runs in workflow-guard.yml's harness loop)
 *
 * Why: PLATFORM.md explains the whole Grok Bot + Claude + GitHub workflow, app-neutral, so a new app's repo can copy
 * it unchanged. It costs about 10,000 tokens, so a run reads it only when its task touches the harness, alerts, workflows or the Grok side (usage audit 12/20/2026, section 6 option b). CLAUDE.md must keep pointing at it with that conditional wording, and it only stays true if
 * it covers every Claude workflow in .github/workflows and every way a run stalls. This fails instead of rotting.
 *
 * Fails when:
 *  1. CLAUDE.md tells every run to read PLATFORM.md first (too costly), drops the conditional wording, or leaves out the Grok-side rule.
 *  2. PLATFORM.md is missing, loses a required section, or has no Grok Bot section with its five parts.
 *  3. PLATFORM.md names this app, shows a secret value or a webhook address (names only), or names a repo file that is gone.
 *  4. A claude-*.yml workflow exists that PLATFORM.md does not name.
 */
'use strict';
const fs = require('fs');
const path = require('path');

const ROOT = path.resolve(__dirname, '..', '..');
const read = (f) => { try { return fs.readFileSync(path.join(ROOT, f), 'utf8'); } catch (e) { return null; } };

/* What CLAUDE.md must say. */
function claudePointer(text) {
  const head = String(text || '').split('\n').slice(0, 12).join('\n');
  const line = head.split('\n').find((l) => /read\s+`PLATFORM\.md`/i.test(l)) || '';
  if (!line) return false;
  /* Conditional: only when the task touches these four things, and never "first" for every run. */
  const cond = /read\s+`PLATFORM\.md`\s+only\s+when/i.test(line);
  const topics = /harness/i.test(line) && /alerts/i.test(line) && /workflows/i.test(line) && /Grok/.test(line);
  return cond && topics && !/read\s+`PLATFORM\.md`\s+first/i.test(line);
}
function claudeGrokRule(text) {
  return String(text || '').split('\n').some((l) => /`PLATFORM\.md`/.test(l) && /Grok/.test(l) && /small Claude PR/i.test(l) && /same change/i.test(l));
}

/* The sections PLATFORM.md must keep. Each is [label, pattern that must match a heading line]. */
const SECTIONS = [
  ['the three parts', /^#{1,3}\s+.*\b(three parts|the parts)\b/im],
  ['how a run is started and the done ping', /^#{1,3}\s+.*\bhow a run (is )?start/im],
  ['phone alerts (ntfy)', /^#{1,3}\s+.*\bntfy\b/im],
  ['every way a run stalls', /^#{1,3}\s+.*\bway[s]? a run stalls\b/im],
  ['Claude Pro limits', /^#{1,3}\s+.*\bClaude Pro\b.*\blimits?\b/im],
  ['Grok usage and box pauses', /^#{1,3}\s+.*\bGrok usage\b.*\bbox pauses?\b/im],
  ['PAT versus GITHUB_TOKEN', /^#{1,3}\s+.*\bCLAUDE_PUSH_TOKEN\b.*\bGITHUB_TOKEN\b/im],
  ['Actions minutes', /^#{1,3}\s+.*\bActions minutes\b/im],
  ['checks and the merge flow', /^#{1,3}\s+.*\bchecks and the merge flow\b/im],
  ['the hold label', /^#{1,3}\s+.*\bhold label\b/im],
  ['secrets, named only', /^#{1,3}\s+.*\bsecrets\b/im],
  ['the Grok Bot side', /^#{1,3}\s+.*\bthe Grok Bot side\b/im],
];
/* The five parts of the Grok Bot section (item 13). */
const GROK_PARTS = [
  ['Projects Manager', /^#{2,4}\s+.*\bProjects Manager\b/im],
  ['dr eggbot v2', /^#{2,4}\s+.*\bdr eggbot v2\b/im],
  ['the box', /^#{2,4}\s+.*\bthe box\b/im],
  ['pings and routines', /^#{2,4}\s+.*\bpings and routines\b/im],
  ['Grok usage', /^#{2,4}\s+.*\bGrok usage\b/im],
];
/* Facts that must be written down (a changed fact is a changed doc, not a missing one). */
const FACTS = [
  ['PM writes no code', /Projects Manager[^\n]*\bwrites? no code\b|\bwrites? no code\b/i],
  ['the done-ping name', /SitePlumb work ready/],
  ['quiet hours', /10 PM to 6 AM/],
  ['the 5-hour limit and the weekly limit', /5-hour[\s\S]*weekly|weekly[\s\S]*5-hour/i],
  ['the limits are shared with Peter', /shared with Peter/i],
  ['the PAT starts workflows and GITHUB_TOKEN does not', /GITHUB_TOKEN[^\n]*\b(does not|never|cannot)\b[^\n]*(start|trigger)|(start|trigger)[^\n]*GITHUB_TOKEN/i],
  ['the mutation job is nightly', /mutation[^\n]*nightly|nightly[^\n]*mutation/i],
  ['one automatic retry', /one automatic retry/i],
  ['the rule: Grok-side changes ship as a Claude PR', /small Claude PR/i],
  ['the box launcher is being retired', /retire/i],
  ['no polling, event driven', /no polling/i],
  ['one idle alert only', /exactly one idle alert/i],
  ['only a BLOCKER: line is a blocker alert', /starts with `BLOCKER:`/],
  ['the explicit Claude 5.6 model ids and the low effort', /claude-sonnet-5-6[\s\S]*claude-opus-5-6[\s\S]*`low`/],
  ['the run telemetry: model, tokens and duration', /Run telemetry[\s\S]*resolved_model[\s\S]*duration_ms/],
  ['Workflow guard wakes the queue', /Workflow guard[^\n]*(wakes?|wake)[^\n]*queue|queue[^\n]*Workflow guard/i],
  ['the box machinery to retire outside the repo is listed', /keep-alive[\s\S]*idle-on-box/i],
  ['box runs push no work in progress unless asked', /CLAUDE_LAUNCH_WIP_PUSH=1/],
  ['the box keep-awake script is read only and runs every 5 minutes', /read-only keep-awake script[^\n]*every 5 minutes/i],
  ['a box finish ping says ready only when the checks passed', /`ready` only when the checks passed/],
  ['a fix/ wake carries the number, title and verdict only', /carries only the pull request number, title and check verdict/i],
];
/* Names only: the secrets and variables a reader needs to know exist. */
const SECRET_NAMES = ['CLAUDE_CODE_OAUTH_TOKEN', 'CLAUDE_PUSH_TOKEN', 'NTFY_TOPIC', 'SITEPLUMB_WORK_READY_SECRET', 'SITEPLUMB_WORK_READY_URL'];
/* Used once as an example, so the doc stays app-neutral everywhere else. */
const ALLOWED_APP_WORDS = [/SITEPLUMB_WORK_READY_(SECRET|URL)/g, /SitePlumb work ready/g];

function problemsFor(doc, claudeMd, workflowFiles, exists) {
  const out = [];
  if (!claudePointer(claudeMd)) out.push('CLAUDE.md must say "Read `PLATFORM.md` only when" the task touches the harness, alerts, workflows or the Grok side, in its first lines, and not "first" for every run');
  if (!claudeGrokRule(claudeMd)) out.push('CLAUDE.md must carry the rule that a Grok-side change ships as a small Claude PR that updates `PLATFORM.md` in the same change');
  if (doc === null) { out.push('PLATFORM.md is missing'); return out; }
  SECTIONS.forEach(([label, re]) => { if (!re.test(doc)) out.push(`PLATFORM.md has no section for ${label}`); });
  GROK_PARTS.forEach(([label, re]) => { if (!re.test(doc)) out.push(`the Grok Bot section has no part for ${label}`); });
  FACTS.forEach(([label, re]) => { if (!re.test(doc)) out.push(`PLATFORM.md does not say: ${label}`); });
  SECRET_NAMES.forEach((n) => { if (!doc.includes(n)) out.push(`PLATFORM.md does not name the secret or variable ${n}`); });
  let neutral = doc;
  ALLOWED_APP_WORDS.forEach((re) => { neutral = neutral.replace(re, ''); });
  if (/plumb/i.test(neutral)) out.push('PLATFORM.md names this app (plumb); it must be app-neutral so a new repo can copy it unchanged');
  if (/\b(ghp_|github_pat_|sk-ant-|sk-[A-Za-z0-9]{20}|xox[abp]-|AKIA)/.test(doc)) out.push('PLATFORM.md shows what looks like a secret value; names only');
  if (/api2\.cursor\.sh|automations\/webhook|ntfy\.sh\/[A-Za-z0-9_-]{6,}/.test(doc)) out.push('PLATFORM.md shows a webhook address or an ntfy topic address; names only');
  if (/\b(secret|token|topic|password)\b\s*(is|=|:)\s*['"`][^'"`\s]{8,}['"`]/i.test(doc)) out.push('PLATFORM.md appears to give a secret a value; names only');
  const spans = [...doc.matchAll(/`([^`\n]+)`/g)].map((m) => m[1].trim());
  spans.filter((s) => /^(\.github\/workflows\/[\w.-]+\.yml|scripts\/[\w./-]+\.(js|mjs|cjs))$/.test(s)).forEach((s) => { if (!exists(s)) out.push(`PLATFORM.md names \`${s}\`, which does not exist in the repo`); });
  workflowFiles.filter((f) => /^claude-[\w-]+\.yml$/.test(f)).forEach((f) => { if (!doc.includes(f)) out.push(`PLATFORM.md does not name the workflow ${f}`); });
  return out;
}

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label); if (!ok) { fails++; if (extra) console.log('       ' + extra); } };

/* ---- the detectors, on made-up input ---- */
const COND = '**Read `PLATFORM.md` only when your task touches the harness, alerts, workflows or the Grok side:** the flow.';
t('the pointer is found', claudePointer('# Rules\n\n' + COND + '\n'));
t('the pointer is lost when the line is removed', !claudePointer('# Rules\n\nSomething else.\n'));
t('the pointer must be near the top, not buried', !claudePointer('x\n'.repeat(30) + COND));
t('the old "read first" wording for every run is refused', !claudePointer('# Rules\n\n**Read `PLATFORM.md` first:** the flow.\n'));
t('a pointer with no conditional is refused', !claudePointer('# Rules\n\nRead `PLATFORM.md` when you like (harness, alerts, workflows, Grok).\n'));
t('a pointer that leaves out a topic is refused', !claudePointer('# Rules\n\n**Read `PLATFORM.md` only when your task touches the harness or alerts:** the flow.\n'));
t('the Grok rule is found', claudeGrokRule('- A Grok-side change (a routine, a ping, a bot role or a box job) ships as a small Claude PR that updates `PLATFORM.md` in the same change.'));
t('the Grok rule is lost when it is removed', !claudeGrokRule('- Read `PLATFORM.md`.'));

/* ---- the real repo ---- */
const claudeMd = read('CLAUDE.md');
const doc = read('PLATFORM.md');
const wfDir = path.join(ROOT, '.github', 'workflows');
const workflowFiles = fs.readdirSync(wfDir);
const exists = (p) => fs.existsSync(path.join(ROOT, p));
const real = problemsFor(doc, claudeMd, workflowFiles, exists);
t('CLAUDE.md tells a run to read PLATFORM.md only when the task touches the harness, alerts, workflows or the Grok side', claudePointer(claudeMd));
t('CLAUDE.md carries the rule for Grok-side changes', claudeGrokRule(claudeMd));
t('PLATFORM.md exists', doc !== null);
t('PLATFORM.md keeps every required section, fact and secret name, stays app-neutral and names no secret value', real.length === 0, real.join('\n       '));

/* ---- each rule catches its own break ---- */
if (doc !== null && claudeMd !== null) {
  const brk = (d, c, w) => problemsFor(d, c, w || workflowFiles, exists);
  t('self-test: CLAUDE.md without the pointer is caught', brk(doc, claudeMd.replace(/Read `PLATFORM\.md` only when/i, 'Read the docs'), null).some((p) => /Read `PLATFORM\.md` only when/.test(p)));
  t('self-test: CLAUDE.md without the Grok rule is caught', brk(doc, claudeMd.split('\n').filter((l) => !/small Claude PR/i.test(l)).join('\n')).some((p) => /Grok-side change/.test(p)));
  t('self-test: PLATFORM.md deleted is caught', brk(null, claudeMd).some((p) => /missing/.test(p)));
  SECTIONS.forEach(([label, re]) => {
    t(`self-test: losing the "${label}" heading is caught`, brk(doc.split('\n').filter((l) => !(/^#/.test(l) && re.test(l))).join('\n'), claudeMd).some((p) => p.includes(label)));
  });
  GROK_PARTS.forEach(([label, re]) => {
    t(`self-test: losing the Grok Bot part "${label}" is caught`, brk(doc.split('\n').filter((l) => !(/^#/.test(l) && re.test(l))).join('\n'), claudeMd).some((p) => p.includes(label)));
  });
  t('self-test: naming this app is caught', brk(doc + '\nSitePlumb is the app.\n', claudeMd).some((p) => /app-neutral/.test(p)));
  t('self-test: a pasted GitHub token is caught', brk(doc + '\nghp_' + 'a'.repeat(30) + '\n', claudeMd).some((p) => /secret value/.test(p)));
  t('self-test: a pasted webhook address is caught', brk(doc + '\nhttps://api2.cursor' + '.sh/automations/webhook/abc\n', claudeMd).some((p) => /webhook address/.test(p)));
  t('self-test: a secret given a value is caught', brk(doc + '\nThe topic is "my-secret-topic-123".\n', claudeMd).some((p) => /secret a value/.test(p)));
  t('self-test: naming a script that is gone is caught', brk(doc + '\nSee `scripts/gone.js`.\n', claudeMd).some((p) => /does not exist/.test(p)));
  t('self-test: a new claude-*.yml workflow the doc does not name is caught', brk(doc, claudeMd, workflowFiles.concat(['claude-newthing.yml'])).some((p) => /claude-newthing\.yml/.test(p)));
  FACTS.forEach(([label, re]) => {
    t(`self-test: losing the fact "${label}" is caught`, brk(doc.split('\n').filter((l) => !re.test(l)).join('\n').replace(new RegExp(re.source, re.flags.replace('g', '') + 'g'), ''), claudeMd).some((p) => p.includes(label)));
  });
  SECRET_NAMES.forEach((n) => t(`self-test: not naming ${n} is caught`, brk(doc.split(n).join('X'), claudeMd).some((p) => p.includes(n))));
}

console.log(fails ? `\n${fails} FAILED` : '\nall passed');
process.exit(fails ? 1 : 0);
