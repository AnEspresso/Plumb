/* The stack guardrail (Peter, 12/20/2026, 8:40 AM ET): only well-scoped, already-decided items are stacked together.
 * Payments or billing, auth, Firestore or Storage rules, and copy Peter has not approved each go in a pull request of
 * their own, never stacked: a stack means one rejected item blocks every item on top of it, and these are the items
 * Peter is most likely to send back or merge on a different day (a rules change is even published separately).
 *
 * standaloneWhy(issue) -> '' when the item may stack, else the plain reason it stands alone. Pure, no GitHub, so the
 * test (scripts/harness-tests/stackRule.test.js) proves every case. The long-run engine (scripts/claudeQueue.js) uses it
 * twice: when the form is read (the ledger keeps the reason) and again just before the item starts (labels can change).
 * A standalone item starts from main and no later item stacks on it. canStack(items) is the same rule for a set of
 * items PM wants to combine in one "Replaces #A, #B" rebuild run (PLATFORM.md, Grok Bot section).
 *
 * What it reads, all deterministic:
 *   labels       billing, payments, payment, stripe | auth, login, signin | rules, firestore-rules, storage-rules |
 *                copy (unless the brief has the line "copy approved by Peter")
 *   Files part   firestore*.rules or storage*.rules | a path naming billing, stripe or payment | a path naming auth or
 *                signin | app/terms.html or app/privacy.html (legal copy; standalone unless the copy is approved)
 *   body line    "Standalone: yes" or "Standalone: <reason>" (any case, at the start of a line), for an item with no
 *                label or path that says so. "no", "false", "none" or nothing after the colon does not count, and neither
 *                does a line inside an HTML comment. The typed reason is not repeated in the ledger or the digest.
 * The Files part comes from the one brief reader, sectionText in scripts/claudeIssueGate.js: a heading or a plain label line
 * starts it, and the next heading or label line of any name ends it.
 * Plain Node, no packages.
 */
'use strict';

const { sectionText } = require('../claudeIssueGate.js');

const COPY_APPROVED = /copy approved by peter/i;
const CATEGORIES = [
  { key: 'billing', why: 'It touches payments or billing', labels: ['billing', 'payments', 'payment', 'stripe'], path: /(billing|stripe|payment)/i },
  { key: 'auth', why: 'It touches sign-in (auth)', labels: ['auth', 'login', 'signin'], path: /(^|[/_.-])(auth|signin)(?!or)/i },
  { key: 'rules', why: 'It changes the Firestore or Storage rules', labels: ['rules', 'firestore-rules', 'storage-rules'], path: /(^|\/)(firestore|storage)(-next)?\.rules$/i },
  { key: 'copy', why: 'It changes copy Peter has not approved', labels: ['copy'], path: /^app\/(terms|privacy)\.html$/i, unless: COPY_APPROVED },
];
const STANDALONE_LINE = /^Standalone:[ \t]*(?!(?:no|false|none|n\/a)\b)\S/im;
const PATH_RE = /[A-Za-z0-9._-]+(?:\/[A-Za-z0-9._-]+)+|[A-Za-z0-9_-]+\.rules\b/g;

const labelNames = (labels) => (Array.isArray(labels) ? labels : []).map((l) => String(l && typeof l === 'object' ? l.name : l).trim().toLowerCase()).filter(Boolean);
const filesPart = (body) => sectionText(body, 'Files');

/* '' or the reason, for one item: { title, body, labels }. The first matching category wins (billing, auth, rules, copy),
 * then the body line. */
function standaloneWhy(issue) {
  const it = issue || {};
  const body = String(it.body == null ? '' : it.body);
  const names = labelNames(it.labels);
  const paths = filesPart(body).match(PATH_RE) || [];
  for (const c of CATEGORIES) {
    if (c.unless && c.unless.test(body)) continue;
    const byLabel = names.find((n) => c.labels.includes(n));
    if (byLabel) return `${c.why} (label ${byLabel}), so it is its own pull request and nothing is stacked on it.`;
    const byPath = paths.find((p) => c.path.test(p));
    if (byPath) return `${c.why} (${byPath}), so it is its own pull request and nothing is stacked on it.`;
  }
  if (STANDALONE_LINE.test(body.replace(/<!--[\s\S]*?-->/g, ''))) return 'It is marked Standalone in the brief, so it is its own pull request and nothing is stacked on it.';
  return '';
}

/* For a set of items PM wants in one combined pull request or one stack: { ok, standalone: [{ ref, why }] }.
 * One standalone item alone is fine (it is its own pull request); a standalone item with any other item is not. */
function canStack(items) {
  const list = Array.isArray(items) ? items : [];
  const standalone = list.map((x, k) => ({ ref: x && x.ref != null ? x.ref : k + 1, why: standaloneWhy(x) })).filter((x) => x.why);
  return { ok: list.length <= 1 || standalone.length === 0, standalone };
}

module.exports = { standaloneWhy, canStack, CATEGORIES, COPY_APPROVED };
