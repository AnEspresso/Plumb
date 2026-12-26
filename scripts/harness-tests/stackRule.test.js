#!/usr/bin/env node
/* Tests for the stack guardrail (Peter, 12/20/2026, 8:40 AM ET): only well-scoped, already-decided items are stacked
 * together. Payments or billing, auth, Firestore or Storage rules and copy Peter has not approved each stay in a pull
 * request of their own (scripts/lib/stackRule.js, used by the long-run engine scripts/claudeQueue.js).
 *
 * Proves:
 *   1. standaloneWhy: each of the four kinds is caught by its label and by the files its brief names, approved copy is
 *      not, and a plain app item is not;
 *   2. canStack: a standalone item may be its own pull request but never shares one or a stack with another item;
 *   3. the engine: a standalone app item starts from main (never on top of another item), and the next app item stacks
 *      on the last ordinary ready item, never on the standalone one;
 *   4. the ledger keeps the reason, the digest says to merge a standalone item on its own, in plain words;
 *   5. the rule is written where Peter and the bots read it (PLATFORM.md, docs/plans/long-runs.md).
 * Pure Node, no network, no GitHub. Run: node scripts/harness-tests/stackRule.test.js
 */
'use strict';
const fs = require('fs');
const path = require('path');
const S = require('../lib/stackRule.js');
const q = require('../claudeQueue.js');
const L = require('../lib/longRunLedger.js');
const D = require('../longRunDigest.js');

let fails = 0;
const t = (label, ok, extra) => { console.log((ok ? 'ok   ' : 'FAIL ') + label + (ok || extra === undefined ? '' : '  -> ' + extra)); if (!ok) fails++; };
const ROOT = path.resolve(__dirname, '..', '..');
const read = (f) => fs.readFileSync(path.join(ROOT, f), 'utf8');
const brief = (files, extra) => `## Goal and why\nMake the house page better.\n\n## Files\n${files}\n\n## Done check\nA new check fails before and passes after.${extra ? '\n\n' + extra : ''}`;
const lab = (...n) => n.map((name) => ({ name }));

/* ---------------- 1. standaloneWhy ---------------- */
const plain = { title: 'Next inspection date', body: brief('app/plumb.html, app/sim.js'), labels: lab('small') };
t('a plain app item may stack', S.standaloneWhy(plain) === '', S.standaloneWhy(plain));
t('a docs item may stack', S.standaloneWhy({ body: brief('docs/x.md'), labels: [] }) === '');
['billing', 'payments', 'payment', 'stripe'].forEach((n) => t(`label ${n}: standalone, payments or billing`, /payments or billing/.test(S.standaloneWhy({ body: brief('app/plumb.html'), labels: lab(n) }))));
t('label names are read case-blind and as plain strings too', /payments or billing/.test(S.standaloneWhy({ body: brief('app/plumb.html'), labels: ['Billing'] })));
['functions/billingPay.test.js', 'functions/lib/stripe.js', 'app/payment-sheet.js'].forEach((f) => t(`files name ${f}: standalone, payments or billing`, /payments or billing/.test(S.standaloneWhy({ body: brief(f), labels: [] })), S.standaloneWhy({ body: brief(f) })));
['auth', 'login', 'signin'].forEach((n) => t(`label ${n}: standalone, sign-in`, /sign-in/.test(S.standaloneWhy({ body: brief('app/plumb.html'), labels: lab(n) }))));
['app/signinswap.js', 'functions/lib/auth.js'].forEach((f) => t(`files name ${f}: standalone, sign-in`, /sign-in/.test(S.standaloneWhy({ body: brief(f), labels: [] }))));
t('a path that only contains the letters "author" is not sign-in', S.standaloneWhy({ body: brief('docs/authoring-notes.md'), labels: [] }) === '');
['rules', 'firestore-rules', 'storage-rules'].forEach((n) => t(`label ${n}: standalone, rules`, /Firestore or Storage rules/.test(S.standaloneWhy({ body: brief('app/plumb.html'), labels: lab(n) }))));
['firestore.rules', 'storage.rules', 'firestore-next.rules', '`firestore.rules` and rulescheck.js'].forEach((f) => t(`files name ${f}: standalone, rules`, /Firestore or Storage rules/.test(S.standaloneWhy({ body: brief(f), labels: [] })), S.standaloneWhy({ body: brief(f) })));
t('a rules test file alone (rulescheck.js) is not a rules change', S.standaloneWhy({ body: brief('rulescheck.js'), labels: [] }) === '');
t('label copy without approval: standalone, unapproved copy', /copy Peter has not approved/.test(S.standaloneWhy({ body: brief('app/plumb.html'), labels: lab('copy') })));
['app/terms.html', 'app/privacy.html'].forEach((f) => t(`files name ${f} without approval: standalone, unapproved copy`, /copy Peter has not approved/.test(S.standaloneWhy({ body: brief(f), labels: [] }))));
t('copy with the line "copy approved by Peter" may stack', S.standaloneWhy({ body: brief('app/terms.html', 'Copy approved by Peter on 12/20.'), labels: lab('copy') }) === '');
t('"copy approved by Peter" does not clear billing on the same item', /payments or billing/.test(S.standaloneWhy({ body: brief('app/plumb.html', 'copy approved by Peter'), labels: lab('copy', 'billing') })));
t('a file named outside the Files part (in the goal) does not count', S.standaloneWhy({ body: '## Goal and why\nLike we did in firestore.rules last week.\n\n## Files\napp/plumb.html\n\n## Done check\nok', labels: [] }) === '');
t('the reason is one plain sentence that says it stands alone', /^It [^\n]+ so it is its own pull request and nothing is stacked on it\.$/.test(S.standaloneWhy({ body: brief('app/plumb.html'), labels: lab('auth') })));
t('no input at all is not standalone and does not throw', S.standaloneWhy() === '' && S.standaloneWhy({ body: null, labels: null }) === '');

['Standalone: yes', 'standalone: YES\r', 'Standalone: it changes the offline queue', 'Standalone: nothing else may sit on it'].forEach((line) => t(`body line "${line.trim()}": standalone with no labels`, /^It is marked Standalone [^\n]+ so it is its own pull request and nothing is stacked on it\.$/.test(S.standaloneWhy({ body: brief('app/plumb.html', line), labels: [] })), S.standaloneWhy({ body: brief('app/plumb.html', line) })));
['Standalone: no', 'Standalone: false', 'Standalone: none', 'Standalone: n/a', 'Standalone:', 'Standalone:\nyes', 'This is not Standalone: yes', '<!--\nStandalone: yes\n-->'].forEach((line) => t(`body ${JSON.stringify(line)}: may still stack`, S.standaloneWhy({ body: brief('app/plumb.html', line), labels: [] }) === ''));
t('a label reason still wins over the body line', /payments or billing/.test(S.standaloneWhy({ body: brief('app/plumb.html', 'Standalone: yes'), labels: lab('billing') })));
t('canStack honors the body line', S.canStack([plain, { body: brief('docs/x.md', 'Standalone: yes') }]).ok === false);

/* A brief written with plain label lines (no markdown headings), as #359 to #361 were. */
const labelBrief = (files, scope) => `Goal & why:\nMake the house page better.\n\nFiles to touch:\n${files}\n\n${scope ? 'Scope & guardrails:\n' + scope + '\n\n' : ''}Done check:\n- A new check fails before and passes after.`;
t('a plain-label brief naming firestore.rules stands alone', /Firestore or Storage rules/.test(S.standaloneWhy({ body: labelBrief('- `firestore.rules`'), labels: [] })), S.standaloneWhy({ body: labelBrief('- `firestore.rules`') }));
t('a plain-label brief naming auth or billing files stands alone', /sign-in/.test(S.standaloneWhy({ body: labelBrief('- functions/lib/auth.js'), labels: [] })) && /payments or billing/.test(S.standaloneWhy({ body: labelBrief('- functions/billingPay.js'), labels: [] })));
t('a plain-label brief for ordinary files may stack, and a later "do NOT touch" line is not read as its Files', S.standaloneWhy({ body: labelBrief('- scripts/a.js', '- Do NOT touch firestore.rules, functions/lib/auth.js or functions/billingPay.js.'), labels: [] }) === '');
t('a plain-label brief ends Files at a label line of any name, not only the three template names', S.standaloneWhy({ body: 'Files:\n- scripts/a.js\n\nTier: normal\nOff limits: firestore.rules\n\nDone check:\n- x', labels: [] }) === '');

/* ---------------- 2. canStack ---------------- */
t('two plain items may be stacked or combined', S.canStack([plain, { body: brief('docs/x.md') }]).ok === true);
t('one billing item on its own is fine (it is its own pull request)', S.canStack([{ body: brief('app/plumb.html'), labels: lab('billing') }]).ok === true);
const mixed = S.canStack([Object.assign({ ref: 343 }, plain), { ref: 346, body: brief('firestore.rules'), labels: [] }]);
t('a plain item with a rules item: refused, naming the rules item', mixed.ok === false && mixed.standalone.length === 1 && mixed.standalone[0].ref === 346, JSON.stringify(mixed));

/* ---------------- 3. the engine ---------------- */
const NOW = Date.parse('2026-12-16T03:00:00Z');
const END = Date.parse('2026-12-16T11:00:00Z');
const item = (n, o) => Object.assign({ n, issue: 200 + n, title: 'Item ' + n, state: 'waiting', kind: 'other', model: 'sonnet', effort: 'high', attempt: 0, reason: '', retried: false, files: [], stackedOn: 0, version: '', minutes: 0 }, o || {});
const ledger = (items) => ({ v: 1, id: 300, title: 'Long run 12/15 overnight', kind: 'overnight', status: 'open', createdAt: NOW, windowEnd: END, quietStartHour: 22, weeklyMinutes: 1000, lastActivityAt: NOW, limit: null, overlaps: [], items });
const facts = () => ({ active: undefined, queueBusy: () => false, usage: () => ({ used: 100, estimate: 40 }) });
const starts = (r) => r.actions.filter((a) => a.type === 'start');
const why = S.standaloneWhy({ body: brief('app/plumb.html'), labels: lab('billing') });
let s = ledger([item(1, { kind: 'app', state: 'ready', headBranch: 'claude/a-91', attempt: 1 }), item(2, { kind: 'app', standalone: why }), item(3, { kind: 'app' })]);
let r = q.step(s, facts(), NOW);
t('a standalone app item after a ready app item starts from main, not stacked', starts(r).length === 1 && starts(r)[0].n === 2 && starts(r)[0].base === 'main' && starts(r)[0].stackedOn === 0, JSON.stringify(starts(r)));
s = r.state; s.items[1].state = 'ready'; s.items[1].headBranch = 'claude/b-92'; r = q.step(s, facts(), NOW);
t('the next app item stacks on the last ordinary ready item (1), never on the standalone one (2)', starts(r)[0].n === 3 && starts(r)[0].base === 'claude/a-91' && starts(r)[0].stackedOn === 1, JSON.stringify(starts(r)));
s = ledger([item(1, { kind: 'app', state: 'ready', headBranch: 'claude/a-91', attempt: 1, standalone: why }), item(2, { kind: 'app' })]);
r = q.step(s, facts(), NOW);
t('an app item after only a standalone item starts from main', starts(r)[0].base === 'main' && starts(r)[0].stackedOn === 0, JSON.stringify(starts(r)));
s = ledger([item(1, { kind: 'app', state: 'ready', headBranch: 'claude/a-91', attempt: 1 }), item(2, { kind: 'app' })]);
r = q.step(s, facts(), NOW);
t('without the guardrail flag the old stacking still holds (item 2 on item 1)', starts(r)[0].base === 'claude/a-91' && starts(r)[0].stackedOn === 1);
s = ledger([item(1, { kind: 'app', state: 'running', attempt: 1, runId: '901', base: 'main', standalone: why })]);
r = q.step(s, { active: { found: true, status: 'completed', conclusion: 'failure', reason: 'fail', stop: '', until: 0, completedAt: NOW, minutes: 20, wip: 'claude/wip-a-91', failedChecks: [], failLines: [], pr: null }, queueBusy: () => false, usage: () => ({ used: 100, estimate: 40 }) }, NOW + 30 * 60000);
t('the one retry of a standalone item starts from its own saved work, still not on another item', starts(r).length === 1 && starts(r)[0].stackedOn === 0 && !/claude\/a-9[02-9]/.test(starts(r)[0].base), JSON.stringify(starts(r)));

/* ---------------- 4. the ledger and the digest ---------------- */
const back = L.decode(L.render(ledger([item(1, { kind: 'app', standalone: why }), item(2)])));
t('the ledger keeps the standalone reason, and leaves it off an ordinary item', back && back.items[0].standalone === why && back.items[1].standalone === undefined, JSON.stringify(back && back.items.map((i) => i.standalone)));
const g = D.buildDigest({ title: 'Long run', kind: 'overnight', finishedAt: NOW, overlaps: [], items: [
  { n: 1, issue: 201, title: 'A', state: 'ready', kind: 'app', stackedOn: 0, pr: { number: 401, url: 'https://github.com/o/r/pull/401', title: 'A', body: '', checks: 'pass', version: '2.700.0', files: [] } },
  { n: 2, issue: 202, title: 'B', state: 'ready', kind: 'app', stackedOn: 0, standalone: why, pr: { number: 402, url: 'https://github.com/o/r/pull/402', title: 'B', body: '', checks: 'pass', version: '2.700.0', files: [] } },
] });
t('the digest says item 2 is not stacked and is merged by itself, with the reason', /\*\*On its own:\*\* item 2 is not stacked\. It touches payments or billing/.test(g.text) && /Merge it by itself/.test(g.text), g.text);
t('the digest line uses only plain words', !D.BANNED_RE.test((g.text.match(/On its own[^\n]*/) || [''])[0]));
t('an ordinary item gets no "On its own" line', !/item 1 is not stacked/.test(g.text));

/* ---------------- 5. where it is written ---------------- */
const platform = read('PLATFORM.md');
const plan = read('docs/plans/long-runs.md');
t('PLATFORM.md states the stack guardrail with its four kinds and names this test', /Stack guardrail/.test(platform) && /payments or billing/i.test(platform) && /auth/.test(platform) && /rules/.test(platform) && /unapproved copy/i.test(platform) && /stackRule\.test\.js/.test(platform));
t('PLATFORM.md tells PM the same rule for a combined "Replaces" rebuild run', /Replaces #/.test(platform) && /canStack|stands alone|standalone/.test(platform.slice(platform.indexOf('### Grok usage'))));
t('the long-runs plan carries the guardrail next to the stacking rule', /Stack guardrail/.test(plan) && /stackRule\.js/.test(plan));
t('the engine reads the rule from the one library, not a copy', /require\('\.\/lib\/stackRule\.js'\)/.test(read('scripts/claudeQueue.js')));

console.log(fails ? `\nstackRule: FAIL (${fails})` : '\nstackRule: PASS');
process.exit(fails ? 1 : 0);
