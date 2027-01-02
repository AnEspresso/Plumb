'use strict';
/* scripts/lib/appRoleWrites.cjs: every save a homeowner's or a crew's phone makes on a house, exactly as the app sends it (plan A2).

   The rules let a homeowner and a crew change a short list of fields. rulescheck.js proved that with saves typed by hand, and
   the one for a homeowner's answers left out a field the app sends (updatedByUid). So the suite passed while no homeowner could
   ever answer a question: the phone said "submitted", then "Not saved", and the builder never heard. This boots the real app
   (app/plumb.html in jsdom, on the fake server of scripts/netfake.cjs), taps what each person taps, and hands back what went to
   the server. rulescheck.js sends those to the real rules. A save the app makes and the rules refuse now fails there.

   roleWrites({ site, client, sub, builder, html }) -> Promise<{ seed, steps }>
     site: the house id; client, sub, builder: the three uids
     seed: [{ path, data }] the house and its records, each last saved by the builder (how a homeowner finds them)
     steps: [{ who: 'client' | 'sub', name, writes: [{ path, data, dels, merge, del }] }] in the order they were made
       dels: dotted paths the write deletes; 'SERVER_TS' as a value is the server's clock */
const { boot, run } = require('./appclock.cjs');
const NET = require('../netfake.cjs');

const CREW = 'Clearwater Plumbing', HOME = 'Ana Ruiz';

async function roleWrites(o) {
  const w = boot({ html: o.html || process.env.APP_HTML || undefined, start: Date.now() });
  const S = JSON.stringify, $ = (c) => w.$eval(c), SID = S(o.site);
  const steps = [];
  try {
    await run(w, 1500);
    w.localStorage.setItem('plumb.mode', 'real');
    $(NET);
    Object.defineProperty(w.navigator, 'onLine', { configurable: true, get: () => true });
    $("clearTimeout(Sync._retryT);Sync.init=function(){return Promise.resolve(false);};Sync.startHeartbeat=function(){};toast=function(){};appMode=function(){return 'real';};__F.rulesOn=false;true");
    const seed = JSON.parse($(`(function(){var F=__F,day=864e5,t0=Date.now()-9*day,U={b:${S(o.builder)},c:${S(o.client)},s:${S(o.sub)}},mem={};
      mem[U.b]='builder';mem[U.c]='client';mem[U.s]='sub';var info={};info[U.b]={name:'Dean Walsh',rpRole:'owner'};info[U.c]={name:${S(HOME)}};info[U.s]={name:${S(CREW)},trade:'plumb',subId:'s1'};
      var out=[],put=function(sub,id,d){var r={data:d,updatedAt:t0,updatedBy:'dev_builder',updatedByUid:U.b};out.push({path:'sites/'+${SID}+'/'+sub+'/'+id,data:r});(F.site(${SID}).colls[sub]=F.site(${SID}).colls[sub]||{})[id]=JSON.parse(JSON.stringify(r));};
      var sels=[{id:41,item:'Hex floor',cat:'Tile',room:'Primary Bath',status:'selected',approved:false,note:'',spec:{},
          specCustom:[{id:'cs_sealer1',label:'Sealer brand',who:'homeowner',required:true,value:''},{label:'Niche height',who:'homeowner',required:true,value:''},{id:'cs_thinset',label:'Thinset',who:'builder',required:true,value:'Flexible, white'}]},
        {id:42,item:'Kitchen faucet',cat:'Plumbing Fixtures',room:'Kitchen',status:'selected',approved:true,note:'',spec:{finish:'Brushed brass',height:'36 in',roughin:'8 in'},specCustom:[]}];
      var house={id:${SID},name:'12 Payload Ln',street:'12 Payload Ln',nextId:60,t:1,phase:'framing',stageDone:{},subs:[{id:'s1',name:${S(CREW)},specialty:'plumb'}],members:mem,memberInfo:info,
        selections:sels,docs:[],bookings:[]};
      /* the plumbing instructions are signed by both, so the crew can confirm them; the tile ones only by the builder */
      var so={plumb:{builder:{by:'Dean Walsh',at:t0},homeowner:{by:${S(HOME)},at:t0}}},at={plumb:tradeSpecFingerprint(house,'plumb')},tile=tradesForSelCat('Tile');
      tile.forEach(function(x){so[x]={builder:{by:'Dean Walsh',at:t0}};at[x]=tradeSpecFingerprint(house,x);});
      var meta={};Object.keys(house).forEach(function(k){if(['selections','docs','bookings'].indexOf(k)<0)meta[k]=house[k];});meta.packetSignoff=so;meta.packetSpecAt=at;meta.packetStale={plumb:false};
      F.site(${SID}).doc={mode:'live',id:${SID},meta:meta,members:mem,memberUids:Object.keys(mem),updatedAt:t0,updatedBy:'dev_builder',updatedByUid:U.b};out.push({path:'sites/'+${SID},data:F.site(${SID}).doc});
      sels.forEach(function(s){put('sel',String(s.id),s);});
      put('items','7',{id:7,cap:'Caulk the tub',area:'Primary Bath',crew:'Plumbing',issue:true,status:'open',fieldKind:'punch',by:'Dean Walsh',t:t0,day:0,share:true,sw:'dove',see:['crew:'+${S(CREW)},'ho']});
      put('bk','bk1',{id:'bk1',subName:${S(CREW)},trade:'plumb',start:t0,end:t0+2*day,note:'',status:'pending',t:t0,by:'Dean Walsh'});
      put('inv','inv1',{id:'inv1',no:'INV-0001',title:'Cabinet deposit',status:'sent',items:[{label:'Cabinets',amount:500}],total:500,t:t0,sentBy:'Dean Walsh',payments:[]});
      return JSON.stringify(out);})()`));
    const P = `state.projects.find(function(x){return String(x.id)===${SID};})`;
    const phone = async (key, uid, sess) => { $(`__F.phone(${S(key)},${S(uid)},${S(sess)});true`); await run(w, 4000); $(`state.activeId=${SID};true`); if (!$(`!!${P}`)) throw new Error('the house did not open on the ' + key + ' phone'); };
    /* one thing a person does, and every save that came of it */
    const act = async (who, name, code) => {
      $('__F.writes.length=0;true');
      $(`(function(){var p=${P};${code};return true;})()`);
      await run(w, 6000);
      const writes = JSON.parse($('JSON.stringify(__F.writes)')).map((x) => ({ path: x.path.indexOf('sites/') === 0 ? x.path : 'sites/' + x.path, data: x.data, dels: x.dels || [], merge: !!x.merge, del: x.kind === 'del' }));
      if (!writes.length) throw new Error('the app saved nothing for: ' + name + ' ' + w.__clk.errs.concat(w.__thrown || []).slice(0, 2).join(' | '));
      steps.push({ who, name, writes });
    };

    await phone('home', o.client, { role: 'client', site: o.site, name: HOME, auth: { uid: o.client } });
    await act('client', 'answers the questions on a selection', `clientTab='specs';renderClient();var n=0;
      document.querySelectorAll('#clBody input[data-sid="41"]').forEach(function(i){i.value='Answer '+(++n);});if(n<4)throw new Error('only '+n+' questions were asked');clientSaveSpec(41)`);
    await act('client', 'answers again after the builder clears one', `var s=p.selections.find(function(x){return x.id===41;});delete s.spec.grout;renderClient();
      document.querySelector('#clBody input[data-sid="41"][data-key="grout"]').value='Bone';clientSaveSpec(41)`);
    await act('client', 'approves a selection', '_clientSignoffGo(41)');
    await act('client', 'takes that approval back', '_clientSignoffGo(41)');
    await act('client', 'approves an invoice', `invApprove(p.id,'inv1')`);
    await act('client', 'raises a concern', `openConcern();document.getElementById('cNote').value='Scratch on the door';concernPhotoId=null;submitConcern()`);
    await act('client', 'edits their own note', `var n=p.items.find(function(i){return i.byUid===${S(o.client)};});Data.updateItem(p.id,n.id,{cap:'Scratch on the front door'})`);
    await act('client', 'saves what matters most on this house', `openBuildBrief(p.id);document.getElementById('briefPriorities').value='Quiet bedrooms';saveBuildBrief()`);
    await act('client', 'signs the crew instructions', `setPacketSignoff(p,tradesForSelCat('Tile')[0],'homeowner',true)`);

    await phone('crew', o.sub, { role: 'subs', name: CREW, auth: { uid: o.sub }, member: { role: 'sub', siteId: o.site, name: CREW, trade: 'plumb', subId: 's1' } });
    await act('sub', 'says a punch item is finished', `if(!punchCrewDone(p.id,7,'Done, dry to the touch',['phOne']))throw new Error('could not finish the item')`);
    await act('sub', 'writes a note', `resetSheet();openSheet(false);_fieldNote=false;document.getElementById('caption').value='Rough-in done';save()`);
    await act('sub', 'edits their own note', `var n=p.items.find(function(i){return i.byUid===${S(o.sub)};});Data.updateItem(p.id,n.id,{cap:'Rough-in done, tested'})`);
    await act('sub', 'writes a daily log', `Data.saveLog(todayStr(),'Set the tub',false)`);
    await act('sub', 'adds to that daily log', `Data.saveLog(todayStr(),'Set the tub and the valve',false)`);
    await act('sub', 'suggests other dates for a booking', `var b=p.bookings[0];updateBooking(p,b.id,{status:'modified',start:b.start+864e5,end:b.end+864e5,note:'Need a day'})`);
    await act('sub', 'confirms the crew instructions', `if(!pktSetWork(p.id,'plumb','ack'))throw new Error('could not confirm')`);
    await act('sub', 'blocks time off', `addAvail(p,{subName:${S(CREW)},trade:'plumb',start:Date.now(),end:Date.now()+864e5,note:'Away'})`);
    await act('sub', 'takes the time off back', 'deleteAvail(p,p.crewOff[0].id)');
    return { seed, steps };
  } finally { w.close(); }
}

module.exports = { roleWrites };

if (require.main === module) {
  /* node scripts/lib/appRoleWrites.cjs: list each save and the fields it sends beside the record */
  roleWrites({ site: 'liveW', client: 'uid-home', sub: 'uid-crew', builder: 'uid-builder' }).then((r) => {
    r.steps.forEach((s) => s.writes.forEach((x) => console.log([s.who, s.name, x.path, x.del ? 'delete' : Object.keys(x.data).join(',')].join(' | '))));
  }, (e) => { console.error(e); process.exit(1); });
}
