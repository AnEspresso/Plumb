'use strict';
/* scripts/ledger-props.test.js: property tests for the money ledger (integer cents; audit section 2.4, target 2).

   The ledger functions are copied out of app/plumb.js by money-checks/ledger.cjs (the same extraction the type check
   and the mutation test use), with the few page helpers they call, and run in a sandbox. fast-check makes up 1,000 random
   cases for each promise:

     1. totals equal the sum of the lines, in whole cents: an invoice's total, what is paid on it (voided payments left
        out), what is left, and a house's paid total, for amounts typed as numbers or as text;
     2. toC round-trips: whole cents to dollars and back is the same cents; a printed amount ($1,234.56) read back with
        parseMoney is the same cents; csvMoney and fmtPlain read back the same;
     3. no operation changes a sent invoice's earlier lines: merging this phone's copy with the server's (invMergeServer,
        the merge every push and pull of a sent invoice uses) keeps every server payment in its place, unchanged except a
        void this phone made; adds this phone's new payments once, after them; never drops a void; keeps the server's
        lines first; and merging the result again changes nothing (a replayed merge gives the same invoice).

   A failure prints the shrunk case and the seed:  PROPS_RUNS=5000 PROPS_SEED=42 node scripts/ledger-props.test.js
   APP_HTML=/path/to/plumb.html checks another copy of the app (an old version, or a planted bug). */
const vm = require('vm');
const fc = require('fast-check');
const { LEDGER, ledgerSpans } = require('../money-checks/ledger.cjs');

const RUNS = Number(process.env.PROPS_RUNS || 1000);
const SEED = process.env.PROPS_SEED ? Number(process.env.PROPS_SEED) : undefined;
const HTML = process.env.APP_HTML || undefined;

/* the ledger, plus the helpers invMergeServer and the paid figures call; the rest of the page is not needed */
const HELPERS = ['_syncHash', 'invPayPrint', 'invPayNoId', 'invAdjMine'];
const spans = ledgerSpans(HTML, LEDGER.concat(HELPERS));
const box = {
  state: { session: { role: 'builder' }, projects: [] },
  moneyStampWho: () => ({ sel: true, inv: true, pay: true, cost: true }),
  invOverdue: () => false,
};
vm.createContext(box);
vm.runInContext(spans.map(s => s.text).join('\n\n'), box, { filename: 'ledger-from-plumb.js' });
const L = box;

/* ---------- generators ---------- */
const MAXC = 1e11;                                     /* parseMoney's ceiling: under one billion dollars */
const cents = fc.integer({ min: 0, max: 5e9 });        /* one line or one payment: up to fifty million dollars */
const signedCents = fc.integer({ min: -5e9, max: 5e9 });
/* an amount as the app may hold it: dollars as a number, or as text from an older phone, or empty */
const amountOf = c => fc.constantFrom('num', 'text', 'text2').map(k => (k === 'num' ? c / 100 : k === 'text' ? String(c / 100) : (c / 100).toFixed(2)));
const amount = signedCents.chain(c => amountOf(c).map(a => ({ c, a })));
const maybeAmount = fc.oneof({ weight: 9, arbitrary: amount }, { weight: 1, arbitrary: fc.constantFrom({ c: 0, a: null }, { c: 0, a: undefined }, { c: 0, a: '' }) });

/* ---------- 1 · totals are the sum of the lines, in whole cents ---------- */
const sumOf = xs => xs.reduce((s, x) => s + x, 0);
const pTotals = fc.property(fc.array(maybeAmount, { maxLength: 30 }), fc.array(fc.record({ x: amount, voided: fc.boolean() }), { maxLength: 20 }), fc.array(fc.record({ x: amount, voided: fc.boolean() }), { maxLength: 8 }), (lines, pays, loose) => {
  const items = lines.map(l => ({ label: 'line', amount: l.a }));
  const want = sumOf(lines.map(l => l.c));
  if (L.sumC(lines.map(l => l.a)) !== want) return fail('sumC', want, L.sumC(lines.map(l => l.a)));
  const tot = L.invTotalOf(items);
  if (tot !== L.fromC(want) || L.toC(tot) !== want) return fail('invTotalOf', L.fromC(want), tot);
  const inv = { id: 'i1', status: 'sent', items, payments: pays.map((p, i) => Object.assign({ id: 'pm' + i, amount: p.x.a }, p.voided ? { voidedAt: 5, voidReason: 'Wrong amount' } : {})) };
  L.invSetTotal({ id: 'h' }, inv);
  if (inv.totalC !== want || inv.total !== L.fromC(want)) return fail('invSetTotal (total, totalC)', want, [inv.total, inv.totalC]);
  const paidC = sumOf(pays.filter(p => !p.voided).map(p => p.x.c));
  if (L.toC(L.invPaidAmt(inv)) !== paidC) return fail('invPaidAmt (voided payments left out)', paidC, L.invPaidAmt(inv));
  if (L.toC(L.invBalance(inv)) !== Math.max(0, want - paidC)) return fail('invBalance', Math.max(0, want - paidC), L.invBalance(inv));
  const house = { id: 'h', invoices: [inv, null, { id: 'i2', status: 'sent', items: [], payments: [{ id: 'q', amount: 12.34 }] }], payments: loose.map((p, i) => Object.assign({ id: 'lp' + i, amount: p.x.a }, p.voided ? { voidedAt: 5 } : {})) };
  const siteC = paidC + 1234 + sumOf(loose.filter(p => !p.voided).map(p => p.x.c));
  if (L.toC(L.sitePaidTotal(house)) !== siteC) return fail('sitePaidTotal', siteC, L.sitePaidTotal(house));
  return true;
});
function fail(what, want, got) { throw new Error(what + ': wanted ' + JSON.stringify(want) + ' (cents or dollars), got ' + JSON.stringify(got)); }

/* ---------- 2 · toC round-trips ---------- */
const pRound = fc.property(fc.integer({ min: -MAXC + 1, max: MAXC - 1 }), c => {
  if (L.toC(L.fromC(c)) !== c) return fail('toC(fromC(c))', c, L.toC(L.fromC(c)));
  if (L.toC(String(L.fromC(c))) !== c) return fail('toC of the amount as text', c, L.toC(String(L.fromC(c))));
  if (L.toC(L.r2(L.fromC(c))) !== c) return fail('r2 keeps whole cents', c, L.toC(L.r2(L.fromC(c))));
  if (L.toC(Number(L.csvMoney(L.fromC(c)))) !== c) return fail('csvMoney read back', c, L.csvMoney(L.fromC(c)));
  if (L.toC(Number(L.fmtPlain(L.fromC(c)))) !== c) return fail('fmtPlain read back', c, L.fmtPlain(L.fromC(c)));
  if (c >= 0) {
    const shown = L.fmtMoney(L.fromC(c)), back = L.parseMoney(shown);
    if (!back.ok || back.cents !== c) return fail('parseMoney(fmtMoney) (what the screen shows, typed back in)', c, [shown, back]);
    if (back.text !== shown) return fail('parseMoney gives the same printed text', shown, back.text);
  }
  return true;
});
/* what a person types (1234.5, $1,234.50, .5): read once, printed, read again: the same cents */
const typed = fc.integer({ min: 0, max: MAXC - 1 }).chain(c => fc.constantFrom('plain', 'dollar', 'commas', 'one-decimal').map(k => {
  const d = Math.floor(c / 100), f = c % 100, fs = String(f).padStart(2, '0');
  const whole = k === 'commas' ? String(d).replace(/\B(?=(\d{3})+(?!\d))/g, ',') : String(d);
  const frac = k === 'one-decimal' && f % 10 === 0 ? '.' + fs[0] : '.' + fs;
  return { c, s: (k === 'dollar' ? '$' : '') + whole + frac };
}));
const pTyped = fc.property(typed, ({ c, s }) => {
  const r = L.parseMoney(s);
  if (!r.ok || r.cents !== c) return fail('parseMoney(' + JSON.stringify(s) + ')', c, r);
  const again = L.parseMoney(r.text);
  if (!again.ok || again.cents !== c) return fail('parseMoney of its own printed text', c, again);
  return true;
});

/* ---------- 3 · a sent invoice's earlier lines never change ---------- */
const VOID = ['voidedAt', 'voidReason', 'voidedBy'];
const noVoid = x => { const o = Object.assign({}, x); VOID.forEach(k => delete o[k]); return o; };
const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);
/* the payments the invoice had when this phone last synced; some old ones (before 2.387.0) have no id */
const payGen = (prefix) => fc.array(fc.record({ c: cents, noId: fc.boolean(), withC: fc.boolean(), note: fc.constantFrom('', 'deposit', 'check 104'), voided: fc.boolean() }), { maxLength: 6 })
  .map(xs => xs.map((x, i) => {
    const p = { amount: x.c / 100, date: '2031-0' + (1 + (i % 9)) + '-01' };
    if (!(prefix === 'b' && x.noId)) p.id = prefix + i;
    if (x.withC) p.amountC = x.c;
    if (x.note) p.note = x.note;
    if (x.voided) Object.assign(p, { voidedAt: 100 + i, voidReason: 'Bounced', voidedBy: 'Pat' });
    return p;
  }));
const linesGen = fc.array(fc.record({ c: cents, withC: fc.boolean() }), { minLength: 1, maxLength: 5 }).map(xs => xs.map((x, i) => Object.assign({ label: 'Line ' + i, amount: x.c / 100 }, x.withC ? { amountC: x.c } : {})));
const sideGen = prefix => fc.record({
  add: fc.array(cents, { maxLength: 3 }).map(cs => cs.map((c, i) => ({ id: prefix + 'new' + i, amount: c / 100, amountC: c, date: '2031-05-0' + (1 + i) }))),
  voids: fc.array(fc.nat(), { maxLength: 2 }),
  lines: fc.array(fc.record({ c: cents }), { maxLength: 2 }).map(xs => xs.map((x, i) => ({ id: prefix + 'adj' + i, label: prefix + ' extra ' + i, amount: x.c / 100, amountC: x.c, adj: true }))),
  status: fc.constantFrom('sent', 'approved', 'paid'),
});
const invCase = fc.record({ base: payGen('b'), items: linesGen, mine: sideGen('m'), theirs: sideGen('s'), srvVoid: fc.boolean() });
function evolve(base, items, side, who) {
  const pays = base.map(p => Object.assign({}, p));
  side.voids.forEach(n => { const live = pays.filter(p => !p.voidedAt); if (!live.length) return; const p = live[n % live.length]; Object.assign(p, { voidedAt: 900, voidReason: who + ' voided it', voidedBy: who }); });
  const all = items.concat(side.lines), tc = all.reduce((a, it) => a + Math.round(it.amount * 100), 0);
  return { id: 'i1', no: 'INV-001', title: 'Draw 2', status: side.status, items: all, total: tc / 100, totalC: tc, payments: pays.concat(side.add) };
}
const pAppend = fc.property(invCase, ({ base, items, mine, theirs, srvVoid }) => {
  const loc = evolve(base, items, mine, 'Dean');
  const srv = evolve(base, items, theirs, 'Pat');
  if (srvVoid) Object.assign(srv, { status: 'void', voidedAt: 999, voidReason: 'Sent twice' });
  const strays = [];
  const out = L.invMergeServer(JSON.parse(JSON.stringify(loc)), JSON.parse(JSON.stringify(srv)), strays);
  const op = srv.payments, np = out.payments || [];
  /* the server's payments, in their places: unchanged, or voided here (the only change a sent invoice's payment may take) */
  if (np.length < op.length) return fail('the merge dropped server payments', op.length, np.length);
  for (let i = 0; i < op.length; i++) {
    if (same(np[i], op[i])) continue;
    if (op[i].voidedAt == null && np[i].voidedAt != null && np[i].voidReason && same(noVoid(np[i]), noVoid(op[i]))) continue;
    return fail('the merge changed the server payment in place ' + i + ' (not only a void)', op[i], np[i]);
  }
  /* this phone's new payments: once each, after the server's (or handed back as strays when the server voided the invoice) */
  for (const a of mine.add) {
    const n = np.filter(p => p.id === a.id).length, s = strays.filter(p => p.id === a.id).length;
    if (srvVoid ? n + s !== 1 : n !== 1) return fail("this phone's new payment " + a.id + ' kept once', 1, { onInvoice: n, strays: s });
    if (!srvVoid && np.findIndex(p => p.id === a.id) < op.length) return fail("this phone's new payment " + a.id + " comes after the server's", '>= ' + op.length, np.findIndex(p => p.id === a.id));
  }
  /* a void this phone made is never lost */
  loc.payments.forEach((p, i) => {
    if (p.voidedAt == null || (i < base.length && base[i].voidedAt != null)) return;
    const k = p.id != null ? np.find(x => x.id === p.id) : np[i];
    if (k && k.voidedAt == null) fail("this phone's void of " + (p.id || 'payment ' + i) + ' was lost in the merge', 'voided', k);
  });
  /* the lines: the server's first, unchanged (the cents twin aside) */
  const bare = it => Object.assign({}, it, { amountC: undefined });
  const si = srv.items, li = out.items || [];
  if (li.length < si.length || !same(li.slice(0, si.length).map(bare), si.map(bare))) return fail("the merge changed the server's invoice lines", si, li);
  /* this phone's own credits and charges: once each, after the server's (none go on an invoice the server voided) */
  for (const a of mine.lines) {
    const n = li.filter(x => x.id === a.id).length, at = li.findIndex(x => x.id === a.id);
    if (srvVoid ? n > 1 : n !== 1 || at < si.length) return fail("this phone's own line " + a.id + " kept once, after the server's", 1, { n, at, server: si.length });
  }
  /* the total is the sum of the lines it kept, in whole cents */
  const linesC = L.sumC(out.items.map(x => x.amount));
  if (L.toC(out.total) !== linesC || (out.totalC != null && out.totalC !== linesC)) return fail('merged total = sum of its lines', linesC, [out.total, out.totalC]);
  /* replayed: merging the result with the same server copy again changes nothing */
  const again = L.invMergeServer(JSON.parse(JSON.stringify(out)), JSON.parse(JSON.stringify(srv)), []);
  if (!same(again.payments, out.payments) || !same(again.items, out.items) || again.status !== out.status) return fail('merging twice gives the same invoice', out, again);
  return true;
});

/* ---------- run ---------- */
const PROPS = [
  ['1 · totals equal the sum of the lines, in whole cents', pTotals],
  ['2 · toC round-trips (cents, text, CSV, the printed amount)', pRound],
  ["2 · what a person types, read and printed, keeps its cents", pTyped],
  ["3 · no merge changes a sent invoice's earlier lines (append-only), and a replayed merge changes nothing", pAppend],
];
let bad = 0;
for (const [name, p] of PROPS) {
  const r = fc.check(p, { numRuns: RUNS, seed: SEED });
  if (r.failed) {
    bad++;
    console.log('FAIL ' + name + '\n  after ' + r.numRuns + ' cases (seed ' + r.seed + ', path "' + r.counterexamplePath + '"), shrunk ' + r.numShrinks + ' times to:\n  ' + JSON.stringify(r.counterexample).slice(0, 1500) +
      '\n  ' + String((r.errorInstance && r.errorInstance.message) || r.error || '').slice(0, 800));
  } else console.log('ok   ' + name + ' (' + r.numRuns + ' random cases, seed ' + r.seed + ')');
}
console.log('ledger-props: ' + (bad ? 'FAIL, ' + bad + ' of ' + PROPS.length + ' broken' : 'PASS, ' + PROPS.length + ' properties on ' + spans.length + ' functions from app/plumb.js'));
process.exit(bad ? 1 : 0);
