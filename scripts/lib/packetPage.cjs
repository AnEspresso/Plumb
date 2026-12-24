'use strict';
/* scripts/lib/packetPage.cjs: the real packet page (app/p.html) on a real Firestore client (#494).

   The rules suite types its packet writes by hand, so it could not see that the page itself sent a stale list and wiped out an
   answer. This opens the page in jsdom with the emulator's signed-out client behind it, so what reaches the rules is what a
   trade's phone sends.

   openPacketPage({ token, db, FieldValue, waitMs }) -> Promise<window>. `db` is a compat Firestore client (what
   rules-unit-testing hands out). Close the window when done. */
const { JSDOM } = require('jsdom');
const { packetSource } = require('../../app/appfile.js');

async function openPacketPage(o) {
  /* the page's objects belong to the jsdom window, and Firestore takes only plain objects of its own realm */
  const plain = (d) => { const r = {}; for (const k of Object.keys(d)) r[k] = d[k] instanceof o.FieldValue ? d[k] : JSON.parse(JSON.stringify(d[k])); return r; };
  const html = packetSource();
  const real = o.db.collection('packets').doc(o.token);
  const ref = { get: (x) => real.get(x), onSnapshot: (f) => real.onSnapshot(f, (e) => console.warn('packet page listener:', e.code)), update: (d) => real.update(plain(d)) };
  const store = () => ({
    collection: () => ({ doc: () => ref }),
    runTransaction: (fn) => o.db.runTransaction((tx) => fn({ get: () => tx.get(real), update: (_, d) => tx.update(real, plain(d)) })),
  });
  store.FieldValue = { arrayUnion: (x) => o.FieldValue.arrayUnion(JSON.parse(JSON.stringify(x))) };
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://sim.test/p.html?packet=' + o.token, pretendToBeVisual: true,
    beforeParse(w) {
      w.matchMedia = () => ({ matches: false, addListener() {}, addEventListener() {} });
      w.scrollTo = () => {};
      w.firebase = { apps: [1], firestore: store };
    } });
  const w = dom.window;
  for (let i = 0; i < 100 && !w.document.getElementById('gpAsk'); i++) await new Promise((r) => setTimeout(r, 50));
  if (!w.document.getElementById('gpAsk')) { w.close(); throw new Error('the packet page did not open'); }
  return w;
}

module.exports = { openPacketPage };
