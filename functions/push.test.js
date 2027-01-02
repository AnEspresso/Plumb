'use strict';
/* 2.483.0: money and flag pushes (pure parts). */
const assert = require('assert');
const P = require('./lib/push');
const SITE = { street: '12 Elm', members: { uO: 'builder', uM: { role: 'builder' }, uN: 'builder', uH: 'client', uC: 'sub' },
  meta: { memberInfo: { uM: { gates: { moneyJob: true } }, uN: { gates: {} } } } };
assert.deepStrictEqual(P.moneyBuilderUids(SITE).sort(), ['uM', 'uO'], 'owner and money-gated builders only');
assert.deepStrictEqual(P.audUids(SITE, 'client'), ['uH']);
assert.ok(!P.audUids(SITE, 'builder').includes('uC') && !P.audUids(SITE, 'builder').includes('uN'), 'crew and non-money builders never get money pushes');
const R = (d) => ({ data: d });
const iv = (o) => Object.assign({ id: 'i1', no: 'INV-007', title: 'Draw 2', status: 'sent', total: 250, items: [{ label: 'Tile', amount: 250 }], payments: [{ id: 'p1', amount: 100 }] }, o || {});
let n = P.moneyNotices('inv', R(iv()), R(iv({ items: iv().items.concat([{ label: 'Chipped tile', amount: -50, adj: true }]), total: 200 })), '12 Elm');
assert.deepStrictEqual(n.map(x => [x.aud, x.key]), [['client', 'inv:i1:adj:2']]); assert.ok(n[0].title.startsWith('Credit added to your invoice') && n[0].body.includes('$50.00') && n[0].body.includes('now $200.00'));
n = P.moneyNotices('inv', R(iv()), R(iv({ items: iv().items.concat([{ label: 'Trim', amount: 80, adj: true }]), total: 330 })), '12 Elm');
assert.ok(n[0].title.startsWith('Charge added to your invoice'));
/* #513: the total keeps its direction and its exact cents, the same words as the app's own notice */
n = P.moneyNotices('inv', R(iv({ total: -200, items: [{ label: 'Refund', amount: -200 }] })), R(iv({ total: -150, items: [{ label: 'Refund', amount: -200 }, { label: 'Trim', amount: 50, adj: true }] })), '12 Elm');
assert.ok(n[0].body.endsWith('Trim $50.00 · now $150.00 credit'), '#513 a credit invoice never reads as money owed: ' + n[0].body);
n = P.moneyNotices('inv', R(iv()), R(iv({ items: iv().items.concat([{ label: 'Trim', amount: 1.005, amountC: 101, adj: true }]), total: 1251.005, totalC: 125101 })), '12 Elm');
assert.ok(n[0].body.endsWith('Trim $1.01 · now $1,251.01'), '#513 whole cents, rounded as the invoice shows them: ' + n[0].body);
n = P.moneyNotices('inv', R(iv()), R(iv({ status: 'void', voidReason: 'Wrong house' })), '12 Elm');
assert.deepStrictEqual(n.map(x => [x.aud, x.key]), [['client', 'inv:i1:void']]); assert.ok(n[0].body.includes('Wrong house'));
assert.deepStrictEqual(P.moneyNotices('inv', R(iv({ status: 'draft' })), R(iv({ status: 'void' })), 'x'), [], 'a draft voided tells nobody');
n = P.moneyNotices('inv', R(iv()), R(iv({ status: 'approved' })), '12 Elm');
assert.deepStrictEqual(n.map(x => [x.aud, x.key]), [['builder', 'inv:i1:ok']], 'G5: the builder hears the approval');
n = P.moneyNotices('inv', R(iv()), R(iv({ payments: [{ id: 'p1', amount: 100, voidedAt: 5, voidReason: 'Bounced' }] })), '12 Elm');
assert.deepStrictEqual(n.map(x => x.key), ['pmv:p1']); assert.ok(n[0].body.includes('Bounced') && n[0].body.includes('INV-007'));
n = P.moneyNotices('pmts', R({ id: 'pz', amount: 2000, label: 'Deposit' }), R({ id: 'pz', amount: 2000, label: 'Deposit', voidedAt: 6, voidReason: 'Twice' }), '12 Elm');
assert.deepStrictEqual(n.map(x => [x.aud, x.key]), [['client', 'pmv:pz']]);
assert.deepStrictEqual(P.moneyNotices('inv', null, R(iv({ status: 'draft' })), 'x'), [], 'a new draft is not news');
assert.deepStrictEqual(P.moneyNotices('inv', null, R(iv()), 'x').map(x => [x.aud, x.key]), [['client', 'inv:i1:sent']], '#636 N1: a new sent invoice is');
assert.deepStrictEqual(P.moneyNotices('inv', R(iv()), R(iv()), 'x'), [], 'no change, no push');
const f = P.flagNotice({ kind: 'flag', targetType: 'sel', targetId: 's9', note: 'Price is off', byUid: 'uH' }, 'fl_1', '12 Elm');
assert.deepStrictEqual([f.key, f.title], ['flag:fl_1', 'Something\u2019s wrong — 12 Elm']); assert.strictEqual(f.body, 'Selection price: Price is off', 'Agency final words');
assert.strictEqual(P.flagNotice({ kind: 'flag', targetType: 'inv', targetId: 'i1', note: 'x' }, 'f2', 'y').body, 'On an invoice: x', 'other targets unchanged');
assert.strictEqual(P.flagNotice({ kind: 'resolve' }, 'x', 'y'), null, 'a resolve is not pushed');
assert.strictEqual(P.streetOf({ street: '12 Elm · Lot 4' }, 's'), '12 Elm');
/* 10/22 decision: homeowner pushes regardless of the switch; builder pushes only with it */
assert.deepStrictEqual(P.moneyRecipients(SITE, 'client', false), ['uH'], 'switch off: the homeowner still gets G1-G3');
assert.deepStrictEqual(P.moneyRecipients(SITE, 'builder', false).sort(), ['uM', 'uO'], 'switch off: G5 still reaches money builders (10/22)');
assert.ok(!P.moneyRecipients(SITE, 'builder', false).includes('uN') && !P.moneyRecipients(SITE, 'builder', false).includes('uC'), 'never a non-money builder or crew');
assert.deepStrictEqual(P.moneyRecipients(SITE, 'builder', true).sort(), ['uM', 'uO']);
assert.deepStrictEqual(P.flagRecipients(SITE, 'uO', false), ['uH'], 'switch off: a flag reaches the homeowner only');
assert.deepStrictEqual(P.flagRecipients(SITE, 'uO', true).sort(), ['uH', 'uM']);
assert.deepStrictEqual(P.flagRecipients(SITE, 'uH', false), [], 'the raiser never gets their own flag');
/* Item 4 (Peter 12/12): an in-app report reaches SitePlumb's owners */
const rn = P.reportNotice({ uid: 'uC', type: 'bug', desc: '  The Send button did nothing  ', name: 'Mike Chen', role: 'subs' }, 'uC_fb1');
assert.deepStrictEqual(rn, { key: 'report:uC_fb1', title: 'New problem report from a crew', body: 'The Send button did nothing' });
assert.ok(!JSON.stringify(rn).includes('Mike'), 'the push names the role, never the person');
assert.strictEqual(P.reportNotice({ type: 'feature', desc: 'Dark mode', role: 'builder' }, 'u_fb2').title, 'New idea from a builder');
assert.strictEqual(P.reportNotice({ type: 'bug', desc: 'x', role: 'client' }, 'u_fb3').title, 'New problem report from a homeowner');
assert.strictEqual(P.reportNotice({ type: 'bug', desc: 'x' }, 'u_fb4').title, 'New problem report from someone');
assert.strictEqual(P.reportNotice({ type: 'bug', desc: 'y'.repeat(500) }, 'u_fb5').body.length, 160, 'the push carries the start of a long report');
assert.strictEqual(P.reportNotice({ type: 'bug', desc: '   ' }, 'u_fb6'), null, 'an empty report is not pushed');
assert.strictEqual(P.reportNotice(null, 'u_fb7'), null);
{
  const IDX = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
  const m = IDX.match(/exports\.onReportCreated = onDocumentCreated\('reports\/\{reportId\}'[\s\S]*?\n\}\);/);
  assert.ok(m && /push\.reportNotice\(/.test(m[0]) && /ownerUids\(\)/.test(m[0]) && /deliver\(uids, n\)/.test(m[0]), 'onReportCreated pushes the SitePlumb owners on the existing push path');
}
{
  /* F12 (Dec 19 2026): "A change order needs a check" is a money notice, so only the owner and builders with Money get it. */
  const IDX = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
  const m = IDX.match(/notify: async \(siteId, line\) => \{[\s\S]*?A change order needs a check[\s\S]*?\n    \},/);
  assert.ok(m, 'F12 found the change order check notice');
  assert.ok(/push\.moneyBuilderUids\(/.test(m[0]) && !/push\.builderUids\(/.test(m[0]), 'F12 the change order check notice goes to Money builders only');
}
/* C9 (launch audit 2026-12-16): a push names its house, so a tap opens that house and the item the key names */
{
  const m = P.pushMessage(['t'.repeat(30)], { key: 'inv:i1:void', title: 'T', body: 'B', site: 'site_9' });
  assert.strictEqual(m.data.site, 'site_9', 'the push data carries the house');
  assert.strictEqual(m.data.key, 'inv:i1:void', 'and still the key');
  assert.strictEqual(m.webpush.fcmOptions.link, 'https://siteplumb.com/app/?nk=inv%3Ai1%3Avoid&ns=site_9', 'the tap link carries the key and the house');
  const n0 = P.pushMessage(['t'.repeat(30)], { key: 'report:u1', title: 'T', body: 'B' });
  assert.strictEqual(n0.data.site, '', 'no house: empty, never a guess');
  assert.strictEqual(n0.webpush.fcmOptions.link, 'https://siteplumb.com/app/?nk=report%3Au1', 'no house: the link carries the key only');
  const IDX = require('fs').readFileSync(require('path').join(__dirname, 'index.js'), 'utf8');
  assert.ok(/async function deliver\(uids, notice, siteId\)/.test(IDX), 'deliver takes the house');
  /* onPacketReply runs lib/push.js packetReply, which sends with the house itself (punchPush.test.js checks data.site) */
  assert.ok(/exports\.onPacketReply = onDocumentWritten\([^\n]*push\.packetReply\(db, admin, event\)/.test(IDX), 'onPacketReply runs packetReply');
  {
    const PSRC = require('fs').readFileSync(require('path').join(__dirname, 'lib', 'push.js'), 'utf8');
    const seg = PSRC.slice(PSRC.indexOf('async function packetReply'), PSRC.indexOf('/* 2.483.0'));
    assert.ok(/sendPush\(admin, tokens, Object\.assign\(\{\}, notice, \{ site: String\(siteId\) \}\), \{ db, uids \}\)/.test(seg), 'onPacketReply passes its house to the push');
  }
  ['flagPush'].forEach(name => {   /* the money pushes: homeownerPush.test.js checks data.site on what is sent */
    const i = IDX.indexOf(name); const seg = IDX.slice(i, i + 1800);
    assert.ok(/deliver\(uids, n(otice)?, (String\(siteId\)|event\.params\.siteId)\)/.test(seg), name + ' passes its house to deliver');
  });
  assert.ok(/deliver\(uids, \{ key: 'pcheck:'[\s\S]{0,300}\}, siteId\)/.test(IDX), 'the change order check passes its house');
}
console.log('push: all checks passed (money notices G1-G3 and G5, flag push, money audience, problem reports)');
