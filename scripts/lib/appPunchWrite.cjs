'use strict';
/* scripts/lib/appPunchWrite.cjs: the punch list writes exactly as the app makes them (#461).

   The rules (#460) take one exact write from a crew and one exact line from a packet link, and only six named fields on the
   list a builder sends. The rules suite proved that with writes typed by hand, and the sim proves the app with a copy of the
   rule typed by hand, so neither would notice the two drifting apart. This boots the real app (app/plumb.html) and the real
   packet page (app/p.html) and returns what they write, and rulescheck.js sends those to the emulator.

   punchWrites({ house, item, builder, crew, token }) -> Promise<{ crew, create, update, copy, line }>
     house: the house as a phone holds it; item: the open item as the server has it; builder, crew: { uid, name }
     crew: the item record a signed-in crew's phone sends after I finished this (with a note and 3 photos)
     create, update: the packet a builder phone makes and later brings up to date, with 45 open items on the house
     line: the entry the packet page adds to punchDone, with a photo; copy: the item record a builder phone sends for it */
const fs = require('fs');
const path = require('path');
const { JSDOM } = require('jsdom');
const { boot, run } = require('./appclock.cjs');

async function linePageWrites(packet, token) {
  let line = null;
  const html = fs.readFileSync(path.join(__dirname, '..', '..', 'app', 'p.html'), 'utf8');
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://sim.test/p.html?packet=' + token, pretendToBeVisual: true,
    beforeParse(w) {
      w.matchMedia = () => ({ matches: false, addListener() {}, addEventListener() {} });
      w.URL.createObjectURL = () => 'blob:x'; w.URL.revokeObjectURL = () => {};
      w.Image = function () { this.width = 100; this.height = 100; setTimeout(() => this.onload(), 0); };
      w.HTMLCanvasElement.prototype.getContext = () => ({ drawImage() {} });
      w.HTMLCanvasElement.prototype.toBlob = function (cb, type) { cb(new w.Blob(['jpg'], { type })); };
      const ref = { get: () => Promise.resolve({ exists: true, data: () => JSON.parse(JSON.stringify(packet)) }), onSnapshot: () => () => {},
        update(d) { line = JSON.parse(JSON.stringify(d.punchDone)); return Promise.resolve(); } };
      const store = () => ({ collection: () => ({ doc: () => ref }) }); store.FieldValue = { arrayUnion: (x) => x };
      w.firebase = { apps: [1], firestore: store, storage: () => ({ ref: () => ({ put: () => Promise.resolve() }) }) };
    } });
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  try {
    const w = dom.window, id = packet.ctx.punch[0].id;
    await wait(200);
    w.gpDoneOpen(id); w.document.getElementById('pn_' + id).value = 'L'.repeat(60); w.document.getElementById('pt_' + id).value = 'x'.repeat(600);
    w.gpDonePic(id, { files: [{}] }); await wait(50);
    w.gpDone(id); await wait(100);
  } finally { dom.window.close(); }
  if (!line) throw new Error('the packet page wrote no line');
  return line;
}

async function punchWrites(o) {
  const w = boot({ html: process.env.APP_HTML || undefined, start: Date.now() });
  let out;
  try {
    await run(w, 1500);
    const J = (x) => JSON.stringify(JSON.stringify(x));
    out = JSON.parse(w.$eval(`(function(){
      var H=function(){var h=JSON.parse(${J(o.house)});h.items=[JSON.parse(${J(o.item)})];h.bookings=[{id:'b1',subName:${JSON.stringify(o.crew.name)},trade:'plumb',start:Date.now()-40*864e5,end:Date.now()-38*864e5,status:'confirmed',pkToken:${JSON.stringify(o.token)},pkSent:1}];return h;};
      var rec=function(p,role){var r=seeRow(p,'items',p.items[0],role,role==='builder'?'':noteByName(p));return JSON.parse(JSON.stringify(fbClean(r)));};
      appMode=function(){return 'real';};toast=function(){};
      state.projects=[H()];state.activeId=state.projects[0].id;state.session={role:'subs',name:${JSON.stringify(o.crew.name)},auth:{uid:${JSON.stringify(o.crew.uid)}}};
      if(!punchCrewDone(state.activeId,state.projects[0].items[0].id,'y'.repeat(600),['phOne','phTwo','phThree']))throw new Error('the crew could not finish the item');
      var R={crew:rec(state.projects[0],'sub')};
      state.projects=[H()];state.session={role:'builder',name:${JSON.stringify(o.builder.name)},owner:true,auth:{uid:${JSON.stringify(o.builder.uid)}}};
      var p=state.projects[0];for(var i=0;i<44;i++)p.items.push(Object.assign({},p.items[0],{id:5000+i,cap:'Item '+i,punch:{state:['ready','back','partial',''][i%4],at:1,by:'x',note:'n'.repeat(400),photos:[],left:[{text:'t'.repeat(400),done:false}]}}));
      R.create=JSON.parse(JSON.stringify(_pkCreateDoc(packetSnapshot(p,p.bookings[0],true),${JSON.stringify(o.builder.uid)})));
      R.update=JSON.parse(JSON.stringify(Object.assign(pkPatchOf(packetSnapshot(p,p.bookings[0])),{createdBy:${JSON.stringify(o.builder.uid)}})));
      window.__pw=H;window.__rec=rec;return JSON.stringify(R);})()`));
    out.line = await linePageWrites(out.create, o.token);
    out.copy = JSON.parse(w.$eval(`(function(){state.projects=[__pw()];var p=state.projects[0],l=JSON.parse(${J(out.line)});l.itemId=String(p.items[0].id);
      if(punchCopyDone(p,p.bookings[0],{sub:${JSON.stringify(o.crew.name)},punchDone:[l]})!==1)throw new Error('the builder phone copied nothing');return JSON.stringify(__rec(p,'builder'));})()`));
  } finally { w.close(); }
  return out;
}

module.exports = { punchWrites };
