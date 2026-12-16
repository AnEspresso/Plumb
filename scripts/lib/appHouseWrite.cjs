'use strict';
/* scripts/lib/appHouseWrite.cjs: the house record exactly as the app writes it (issue 283).

   The rules suite (rulescheck.js) proves what a crew or homeowner reads on a house record. A house seeded by hand only
   proves what the seed holds, so "the new version no longer writes the contract total there" would pass on any version.
   This boots the real app (app/plumb.html in jsdom, the sync-props boot) and asks it for the house write a builder
   phone makes: the meta of the first house write diffSiteOps builds from a house holding every builders-only detail.
   APP_HTML=/path/to/plumb.html runs it on another copy of the app (an old version), which is how the check is shown to
   fail before the fix.

   houseWriteMeta(house, session) -> Promise<meta object> */
const { boot, run } = require('./appclock.cjs');

async function houseWriteMeta(house, session, opts) {
  const w = boot({ html: (opts && opts.html) || process.env.APP_HTML || undefined });
  try {
    await run(w, 1500);
    const out = w.$eval(`(function(){var sess=${JSON.stringify(session)};state.session=sess;
      var p=JSON.parse(${JSON.stringify(JSON.stringify(house))});
      var op=diffSiteOps({meta:'',colls:{}},p).filter(function(o){return o.kind==='meta';})[0];
      return JSON.stringify(op?op.data:null);})()`);
    const meta = JSON.parse(out);
    if (!meta || typeof meta !== 'object') throw new Error('the app built no house write');
    return meta;
  } finally {
    try { w.close(); } catch (e) { /* the page is thrown away either way */ void e; }
  }
}

module.exports = { houseWriteMeta };

if (require.main === module) {
  /* node scripts/lib/appHouseWrite.cjs: print which builders-only details the app's house write still carries */
  const house = { id: 'h1', name: '1 Test Ln', street: '1 Test Ln', members: { uB: 'builder' }, contractC: 45000000, billers: ['Pat'],
    memberInfo: { uH: { name: 'Ana Ruiz', email: 'ana@example.com' } } };
  houseWriteMeta(house, { role: 'builder', name: 'Dean', owner: true, auth: { uid: 'uB' } }).then((m) => {
    const left = ['contractC', 'billers'].filter((k) => k in m).concat(m.memberInfo && m.memberInfo.uH && m.memberInfo.uH.email ? ['memberInfo.uH.email'] : []);
    console.log(left.length ? 'the house write carries: ' + left.join(', ') : 'the house write carries no builders-only detail');
    process.exit(left.length ? 1 : 0);
  }, (e) => { console.error(e); process.exit(2); });
}
