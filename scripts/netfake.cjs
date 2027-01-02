/* scripts/netfake.cjs (2.576.0) — a fake Firestore for break-it run 4 (offline and flaky network). Evaluated inside the app's window.
   It applies set / merge / deleteField like the server, runs listeners (with the where filters the app asks for), and
   models the network: F.net=false holds every write (pending, like the real SDK offline) until F.online(); F.lostAck=n
   applies the next n writes on the server but rejects them 'unavailable' (the ack never came back); F.dup=n delivers the
   next n writes twice. F.rules ('old' | 'new') models the note and house rules for crews and homeowners (firestore.rules
   before and after 2.575.0), and the positional payment rule (pmKept) for sent invoices. 2.580.0: an empty map in a merge
   write replaces the field (as the emulator does), and a homeowner may not change the builder's sign-off (clientSignoffOk).
   2.580.0 pass 2: F.offline / F.online tell the house-list listeners "from cache" / "from the server" as the SDK does;
   F.online({writesFirst:true}) is a slow tower (queued writes land before the pull); F.os overrides what the phone's
   navigator.onLine says (the phone shows signal before Firestore gets through); F.putDoc is another phone's house write.
   C4 (2.626.0): F.silent=true is one bar of signal: the phone and Firestore think they are connected, but the server never
   answers. A read waits (F.hung), a plain write waits in the outbox (F.held, kept across F.phone like the SDK's saved queue),
   and F.online() answers them all. A transaction is never queued, as in the SDK: with no network it fails 'unavailable', on
   one bar its read and its commit wait in F.hung, and closing the app (F.park) drops them. Its writes are marked tx:true.
   S2 (audit 2026-12-25): F.later(fn) runs another phone's write (F.put, F.putDoc) that this phone, on one bar, hears only
   when the signal returns. A record change that waited arrives as the server has it THEN, as house docs already did: the
   SDK never hands a listener an older copy after a newer write, so a queued write that landed first is all it sees.
   A delete follows the same network as a save: plain, it waits in the outbox; in a transaction it goes now or not at all.
   12/27: a transaction commits only over the copies it read, as in the SDK: a record that changed since is read again (the
   function runs again, five tries at most). F.silent=false without F.online() is a signal that came back after a request was
   lost: that request stays in F.hung, never answered, and new ones are.
   S5 (audit 2026-12-25): F.phone opens a closed phone's sync notes through Sync._loadBase, from its saved copy.
   Jan 1 2027 (money saves that meet): a transaction whose record changed since it was read is checked by the rules against the copy
   on the server NOW, and a refusal there is 'permission-denied', which the SDK does not try again; only a save the rules would
   take comes back as 'aborted' and is run again. F.before=fn runs once, between a transaction's reads and its writes (another
   phone's save that lands in between). A batch is all or nothing, and this phone's own listeners show it before the server
   answers: refused, it is taken back (removed, or the server's copy again). F.hang=true: the next batch or transaction reaches the
   server, and the phone is closed before the answer. The invoice rules: a sent one never goes back to a draft, approved only by
   the homeowner at the total the server has, void stays void, and a number (numbers/inv-N) is made once.
   2.783.0: crew links: F.pk holds them by their token, F.putLink(tok,doc) is the crew's own write, and only the phone that made one
   (createdBy) changes more than the answer and the questions on it, as packetPublisher in firestore.rules. One that is closed or
   has run out is refused to everyone, a read too (packetLive).
   12/29: F.refuseRead(sid,sub) true refuses a listener on one record list, as the rules do: it hears an error and is over. */
module.exports = `(function(){
  var DEL={__r4del:1};window.firebase={firestore:{FieldValue:{delete:function(){return DEL;},serverTimestamp:function(){return 'SERVER_TS';}}}};   /* C4: a selection OK's proof carries the server time */
  var F=window.__F={srv:{},writes:[],L:[],uid:null,net:true,held:[],hung:[],silent:false,lostAck:0,dup:0,rules:'new',refusals:[]};
  /* 12/27: closing the app (F.park) ends its long waits, as on a real phone. Before, the 20 second limit or the 8 second retry
     of a phone already closed ran out later and pushed on whichever phone was open by then. */
  F.timers=[];var realSet=window.setTimeout;window.setTimeout=function(f,ms){var t=realSet.apply(window,arguments);if(ms>=5000)F.timers.push(t);return t;};
  var cl=function(x){return x===undefined?undefined:JSON.parse(JSON.stringify(x));};
  /* a value as text with its keys in one order: the same fields listed differently are the same */
  var stable=function(x){return JSON.stringify(x,function(k,v){if(!v||typeof v!=='object'||Array.isArray(v))return v;var o={};Object.keys(v).sort().forEach(function(y){o[y]=v[y];});return o;});};
  var isObj=function(x){return !!x&&typeof x==='object'&&!Array.isArray(x)&&x!==DEL;};
  var strip=function(o){var r={};Object.keys(o).forEach(function(k){if(o[k]===DEL)return;r[k]=isObj(o[k])?strip(o[k]):cl(o[k]);});return r;};
  /* 2.580.0: as on the real server (Firestore emulator): an EMPTY map in a merge write replaces the field with {} */
  var merge=function(t,d){Object.keys(d).forEach(function(k){if(d[k]===DEL){delete t[k];return;}if(isObj(d[k])&&isObj(t[k])&&Object.keys(d[k]).length)merge(t[k],d[k]);else t[k]=isObj(d[k])?strip(d[k]):cl(d[k]);});return t;};
  /* 2.580.0: the field deletes a write carries, as dotted paths (the write itself, not the result) */
  var delPaths=function(d,pre){var out=[];Object.keys(d||{}).forEach(function(k){if(d[k]===DEL)out.push(pre+k);else if(isObj(d[k]))out=out.concat(delPaths(d[k],pre+k+'.'));});return out;};
  F.site=function(sid){return F.srv[sid]||(F.srv[sid]={doc:null,colls:{}});};
  var snap=function(ch,docs,cache){return {metadata:{fromCache:!!cache},docs:docs,size:docs.length,empty:!docs.length,docChanges:function(){return ch;}};};
  var ds=function(id,d){return {id:id,exists:d!=null,data:function(){return cl(d);},metadata:{hasPendingWrites:false}};};
  var mine=function(d){return !!d&&(d.memberUids||[]).indexOf(F.uid)>=0;};
  var siteDocs=function(){return Object.keys(F.srv).filter(function(s){return mine(F.srv[s].doc);}).map(function(s){return ds(s,F.srv[s].doc);});};
  var collDocs=function(sid,sub){var c=F.site(sid).colls[sub]||{};return Object.keys(c).map(function(id){return ds(id,c[id]);});};
  var fval=function(d,f){var v=d;String(f).split('.').forEach(function(k){v=(v&&typeof v==='object')?v[k]:undefined;});return v;};
  var fok=function(flt,d){if(!flt)return true;if(!d)return false;var v=fval(d,flt[0]);return flt[1]==='in'?flt[2].indexOf(v)>=0:flt[1]==='not-in'?(v!==undefined&&v!==null&&flt[2].indexOf(v)<0):flt[1]==='array-contains'?(Array.isArray(v)&&v.indexOf(flt[2])>=0):v===flt[2];};
  var fdocs=function(l,dd){return l.flt?dd.filter(function(x){return fok(l.flt,x.data());}):dd;};
  var fire=function(path,type,id,d){F.L.forEach(function(l){if(l.dead||l.path!==path)return;if(path==='sites'&&!mine(d)&&type!=='removed')return;
    var ty=(type!=='removed'&&!fok(l.flt,d))?'removed':type;
    var go=function(){if(!l.dead)l.h(snap([{type:ty,doc:ds(id,ty==='removed'?null:d)}],path==='sites'?siteDocs():fdocs(l,collDocs(l.sid,l.sub))));};
    /* with no signal the change waits, and arrives when it returns; a house doc arrives as the server has it THEN (the SDK
       never hands a listener an older copy after a newer write, 2.580.0 pass 2), and so does a record (S2) */
    var now=function(){d=(F.site(l.sid).colls[l.sub]||{})[id]||null;ty=!d?'removed':fok(l.flt,d)?(type==='removed'?'added':type):'removed';go();};
    if(!F.net){F.waitNet.push(path==='sites'?function(){d=F.site(id).doc;go();}:now);return;}setTimeout(go,0);});};
  var listen=function(path,sid,sub,o,h,flt,err){if(typeof o==='function'){if(typeof h==='function')err=h;h=o;}var l={path:path,sid:sid,sub:sub,h:h,flt:flt||null};F.L.push(l);
    var first=function(){if(l.dead)return;if(!F.net){F.waitNet.push(first);return;}if(sub&&F.refuseRead&&F.refuseRead(sid,sub)){l.dead=true;if(err)err({code:'permission-denied'});return;}var dd=path==='sites'?siteDocs():fdocs(l,collDocs(sid,sub));l.h(snap(dd.map(function(d){return {type:'added',doc:d};}),dd));};
    setTimeout(first,0);return function(){l.dead=true;};};
  F.waitNet=[];
  /* ---- the rules this run cares about ---- */
  var role=function(sid){var d=F.site(sid).doc;return d&&d.members?d.members[F.uid]:null;};
  var nameOf=function(sid){var d=F.site(sid).doc;return ((((d||{}).meta||{}).memberInfo||{})[F.uid]||{}).name||'';};
  var CLIENT_META=['buildBrief','packetSignoff','packetSpecAt','packetStale','packetPrevSpec','t','updatedAt','members','memberInfo'],CREW_META=['packetWork','t','updatedAt','members','memberInfo'];
  F.rulesCheck=function(sid,sub,id,before,after){if(!sub&&!F.site(sid).doc)return after&&after.members&&after.members[F.uid]==='builder'?null:'permission-denied';var r=role(sid);   /* a house made in this visit: its maker creates it */
    if(!r)return 'permission-denied';
    if(!sub){if(r==='builder')return null;var okK=r==='client'?CLIENT_META:CREW_META;var bm=(before&&before.meta)||{},am=(after&&after.meta)||{};
      var ch=Object.keys(Object.assign({},bm,am)).filter(function(k){return JSON.stringify(bm[k])!==JSON.stringify(am[k]);});
      var bad=ch.filter(function(k){return okK.indexOf(k)<0;});
      /* 2.580.0: clientSignoffOk: a homeowner never changes the builder's own sign-off on a trade */
      if(!bad.length&&r==='client'){var bs=bm.packetSignoff||{},as=am.packetSignoff||{};Object.keys(Object.assign({},bs,as)).forEach(function(t){if(JSON.stringify((bs[t]||{}).builder||{})!==JSON.stringify((as[t]||{}).builder||{}))bad.push('packetSignoff.'+t+'.builder');});}
      return bad.length?('permission-denied'):null;}
    if(sub==='items'||sub==='logs'){if(r==='builder')return null;
      var n=(after&&after.data)||{},o=before?(before.data||{}):null;var nm=nameOf(sid);
      if(!o){if(r==='client'&&sub!=='items')return 'permission-denied';
        if(F.rules==='new')return (n.byUid===F.uid&&n.by===nm&&nm)?null:'permission-denied';
        return (r==='client'?(n.by===nm&&nm):true)?null:'permission-denied';}
      if(F.rules==='new'){var own=o.byUid===F.uid&&n.byUid===F.uid&&n.by===o.by;
        var old=!('byUid' in o)&&!('byUid' in n)&&before.updatedByUid===F.uid&&o.by===nm&&nm&&n.by===o.by;return (own||old)?null:'permission-denied';}
      return (o.by===nm&&nm&&n.by===o.by)?null:'permission-denied';}
    if(sub==='numbers'&&before)return 'permission-denied';
    if(sub==='inv'&&r==='client'){var cn=(after&&after.data)||{},co=(before&&before.data)||{};
      return co.status==='sent'&&cn.status==='approved'&&Math.abs((cn.approvedTotal||0)-(co.total||0))<0.005&&JSON.stringify(cn.payments||[])===JSON.stringify(co.payments||[])?null:'permission-denied';}
    /* A2: clientSelOk: on a selection a homeowner changes only data, updatedAt and updatedBy beside the record, and in it only the
       approval and the answers. Before, this fake took any save of one, so nothing noticed that the real rules refused them all. */
    if(sub==='sel'&&r!=='builder'){if(r!=='client'||!before)return 'permission-denied';
      var moved=function(a,b){return Object.keys(Object.assign({},a,b)).filter(function(k){return stable(a[k])!==stable(b[k]);});};
      return moved(before,after).some(function(k){return ['data','updatedAt','updatedBy'].indexOf(k)<0;})||moved(before.data||{},after.data||{}).some(function(k){return ['approved','approvedAt','signed','spec','specAnswers'].indexOf(k)<0;})?'permission-denied':null;}
    if(sub==='inv'&&before&&before.data&&before.data.status&&before.data.status!=='draft'){
      var ns=(after.data||{}).status||'draft',os=before.data.status,na=(after.data||{}).approvedAt||null,oa=before.data.approvedAt||null;
      if(ns==='draft'||(os==='void'&&ns!=='void')||(ns==='approved'&&os!=='approved'&&!oa)||na!==oa||(oa&&ns==='sent'))return 'permission-denied';
      /* the lines it was sent with stay as they are, cents twins too; one credit or charge may follow them (invItemsOk) */
      var ni=(after.data||{}).items||[],oi=before.data.items||[];if(ni.length>oi.length+1||JSON.stringify(ni.slice(0,oi.length))!==JSON.stringify(oi)||(ni.length>oi.length&&!ni[oi.length].adj))return 'permission-denied';
      /* the total moves only by the line added in the same write (invTotalOk) */
      if(Math.round((after.data||{}).total*100)!==Math.round(before.data.total*100)+(ni.length>oi.length?Math.round(ni[oi.length].amount*100):0))return 'permission-denied';
      var np=(after.data||{}).payments||[],op=before.data.payments||[];if(np.length<op.length||np.length>20)return 'permission-denied';
      for(var i=0;i<op.length;i++){if(JSON.stringify(np[i])===JSON.stringify(op[i]))continue;
        var a=Object.assign({},np[i]),b=Object.assign({},op[i]);['voidedAt','voidReason','voidedBy'].forEach(function(k){delete a[k];delete b[k];});
        if(op[i].voidedAt!=null||np[i].voidedAt==null||!np[i].voidReason||JSON.stringify(a)!==JSON.stringify(b))return 'permission-denied';}}
    return null;};
  /* ---- one write, through the network ---- */
  var apply=function(path,sid,sub,id,d,o,res,rej){
    var cur=sub?((F.site(sid).colls[sub]||{})[id]||null):F.site(sid).doc;
    var nd=(o&&o.merge&&cur)?merge(cl(cur),d):strip(d);
    var rf=(F.refuse&&F.refuse(path,d))||(F.rulesOn===false?null:F.rulesCheck(sid,sub,id,cur,nd));
    var w={kind:'set',path:path,data:strip(d),dels:delPaths(d,''),merge:!!(o&&o.merge),uid:F.uid};if(F._tx)w.tx=true;F.writes.push(w);
    if(rf){w.refused=true;F.refusals.push(path);return rej({code:rf,message:'refused by the fake'});}
    var t=cur?'modified':'added';
    if(sub){var c=F.site(sid).colls[sub]||(F.site(sid).colls[sub]={});c[id]=nd;fire(sid+'/'+sub,t,id,nd);}else{F.site(sid).doc=nd;fire('sites',t,sid,nd);}
    if(F.dup>0){F.dup--;w.dup=true;F.writes.push({kind:'set',path:path,data:strip(d),merge:!!(o&&o.merge),uid:F.uid,dupOf:true});
      var cur2=sub?F.site(sid).colls[sub][id]:F.site(sid).doc;var nd2=(o&&o.merge)?merge(cl(cur2),d):strip(d);if(sub)F.site(sid).colls[sub][id]=nd2;else F.site(sid).doc=nd2;}
    if(F.lostAck>0){F.lostAck--;w.lostAck=true;return rej({code:'unavailable',message:'ack lost'});}
    res();};
  var send=function(path,sid,sub,id,d,o){return new Promise(function(res,rej){var go=function(){apply(path,sid,sub,id,d,o,res,rej);};if(!F.net||F.silent){F.held.push(go);return;}go();});};
  /* a delete, through the same network: queued like a plain write, or inside a transaction (_txDel); its ack can be lost and
     it can be delivered twice, as a save can */
  var drop=function(path,sid,sub,id,res,rej){var w={kind:'del',path:path,uid:F.uid};if(F._tx)w.tx=true;F.writes.push(w);
    var c=F.site(sid).colls[sub]||{};var had=!!c[id];delete c[id];if(had)fire(sid+'/'+sub,'removed',id,null);
    if(F.dup>0){F.dup--;w.dup=true;}
    if(F.lostAck>0){F.lostAck--;w.lostAck=true;return rej({code:'unavailable',message:'ack lost'});}
    res();};
  /* C4: a transaction's write goes now or not at all: never into the outbox */
  var MOVED={code:'aborted',message:'changed since it was read'};
  var DENIED={code:'permission-denied',message:'refused by the fake'};
  var wouldRefuse=function(path,sid,sub,id,d,o){var cur=sub?((F.site(sid).colls[sub]||{})[id]||null):F.site(sid).doc;
    return (F.refuse&&F.refuse(path,d))||(F.rulesOn===false?null:F.rulesCheck(sid,sub,id,cur,(o&&o.merge&&cur)?merge(cl(cur),d):strip(d)));};
  var sendTx=function(path,sid,sub,id,d,o,same){return new Promise(function(res,rej){var go=function(){if(same){var no=same();if(no)return rej(no);}F._tx=true;try{apply(path,sid,sub,id,d,o,res,rej);}finally{F._tx=false;}};
    if(!F.net)return rej({code:'unavailable',message:'the client is offline'});if(F.silent){F.hung.push(go);return;}go();});};
  /* signal back: what the server changed meanwhile arrives first (the listeners), then the writes this phone queued */
  /* 2.580.0 pass 2: like the SDK, a house-list listener hears "from cache only" when the server is lost, and "from the server"
     again when it is back (a metadata change, even if nothing on the server changed) */
  var meta=function(cache){F.L.forEach(function(l){if(l.dead||l.path!=='sites')return;l.h(snap([],siteDocs(),cache));});};
  F.online=function(o){F.net=true;F.silent=false;F.os=undefined;var hg=F.hung;F.hung=[];hg.forEach(function(g){g();});var wn=F.waitNet;F.waitNet=[];var h=F.held;F.held=[];
    /* writesFirst: a slow tower; the writes the SDK queued reach the server before the listeners catch up (the real race) */
    if(o&&o.writesFirst){h.forEach(function(g){g();});wn.forEach(function(g){g();});}else{wn.forEach(function(g){g();});h.forEach(function(g){g();});}
    meta(false);};
  /* another phone's write to a house doc, straight to the server (no rules) */
  F.putDoc=function(sid,doc){var had=!!F.site(sid).doc;F.site(sid).doc=cl(doc);fire('sites',had?'modified':'added',sid,F.site(sid).doc);};
  /* another phone's write, straight to the server (no rules): the listeners hear it now, or when the signal returns */
  F.put=function(sid,sub,id,doc){var c=F.site(sid).colls[sub]||(F.site(sid).colls[sub]={});var t=c[id]?'modified':'added';c[id]=cl(doc);fire(sid+'/'+sub,t,id,c[id]);};
  F.offline=function(){F.net=false;meta(true);};
  /* S2: another phone's write while this phone is on one bar: this phone's listeners hear it only when the signal returns */
  F.later=function(fn){var n=F.net;F.net=false;try{fn();}finally{F.net=n;}return true;};
  var docRef=function(sid,sub,id){var path=sub?sid+'/'+sub+'/'+id:'sites/'+sid;return {id:id||sid,_p:path,
    get:function(){if(!F.net)return Promise.reject({code:'unavailable'});var rd=function(){var v=sub?(F.site(sid).colls[sub]||{})[id]:F.site(sid).doc;return ds(id||sid,v||null);};
      if(F.silent)return new Promise(function(res){F.hung.push(function(){res(rd());});});return Promise.resolve(rd());},
    set:function(d,o){return send(path,sid,sub,id,d,o);},
    _now:function(){return JSON.stringify((sub?(F.site(sid).colls[sub]||{})[id]:F.site(sid).doc)||null);},
    _txSet:function(d,o,same){return sendTx(path,sid,sub,id,d,o,same);},_no:function(d,o){return wouldRefuse(path,sid,sub,id,d,o);},_sid:sid,_sub:sub,_id:id,
    update:function(d){return send(path,sid,sub,id,d,{merge:true});},
    delete:function(){return new Promise(function(res,rej){var go=function(){drop(path,sid,sub,id,res,rej);};if(!F.net||F.silent){F.held.push(go);return;}go();});},
    _txDel:function(same){return new Promise(function(res,rej){var go=function(){if(same){var no=same();if(no)return rej(no);}F._tx=true;try{drop(path,sid,sub,id,res,rej);}finally{F._tx=false;}};
      if(!F.net)return rej({code:'unavailable',message:'the client is offline'});if(F.silent){F.hung.push(go);return;}go();});},
    collection:function(s2){return collRef(sid,s2);}};};
  var collRef=function(sid,sub){var C={where:function(f,op,v){var C2=Object.assign({},C);C2.where=function(){return C2;};C2.onSnapshot=function(o,h,e){return listen(sid+'/'+sub,sid,sub,o,h,[f,op,v],e);};return C2;},
    get:function(){if(!F.net||F.silent)return Promise.reject({code:'unavailable'});var dd=collDocs(sid,sub);return Promise.resolve(snap([],dd));},onSnapshot:function(o,h,e){return listen(sid+'/'+sub,sid,sub,o,h,null,e);},doc:function(id){return docRef(sid,sub,String(id));}};return C;};
  /* this phone's own listeners hear a batch at once, before the server has answered, as the SDK shows a plain write */
  var echo=function(w,pend){F.L.forEach(function(l){if(l.dead||l.path!==w.r._sid+'/'+w.r._sub)return;var cur=(F.site(w.r._sid).colls[w.r._sub]||{})[w.r._id]||null;
    var d=pend?((w.o&&w.o.merge&&cur)?merge(cl(cur),w.d):strip(w.d)):cur;if(d&&!fok(l.flt,d))d=null;if(!d&&pend)return;
    l.h(snap([{type:d?(cur?'modified':'added'):'removed',doc:{id:w.r._id,exists:!!d,data:function(){return cl(d);},metadata:{hasPendingWrites:!!pend}}}],[]));});};
  var batchGo=function(W){return new Promise(function(res,rej){W.forEach(function(w){echo(w,true);});
    var go=function(){var no=W.filter(function(w){return w.r._no(w.d,w.o);});
      if(no.length){no.forEach(function(w){F.refusals.push(w.r._p);});W.forEach(function(w){echo(w,false);});return rej(DENIED);}
      var h=F.hang;F.hang=false;W.reduce(function(a,w){return a.then(function(){return w.r._txSet(w.d,w.o);});},Promise.resolve()).then(h?function(){}:res,rej);};
    if(!F.net||F.silent){F.held.push(go);return;}setTimeout(go,0);});};
  F.pk={};
  F.putLink=function(tok,doc){F.pk[tok]=cl(doc);F.L.forEach(function(l){if(l.dead||l.path!=='packets/'+tok)return;var go=function(){if(!l.dead)l.h(ds(tok,F.pk[tok]));};if(!F.net)F.waitNet.push(go);else setTimeout(go,0);});return true;};
  var pkRef=function(tok){var path='packets/'+tok,now=function(){return F.pk[tok]||null;};
    var over=function(){var c=now();return !!c&&(c.revoked===true||c.siteDeleted===true||Number(c.expires)<=Date.now());};
    var read=function(res,rej){if(over())return rej({code:'permission-denied',message:'refused by the fake'});res(ds(tok,now()));};
    var no=function(d){var c=now();return over()?'permission-denied':!c?'not-found':(F.uid!==c.createdBy&&Object.keys(d).some(function(k){return k!=='resp'&&k!=='q';}))?'permission-denied':null;};
    var land=function(d,res,rej){var c=no(d);F.writes.push({kind:'set',path:path,data:strip(d),uid:F.uid,refused:!!c});if(c){F.refusals.push(path);return rej({code:c,message:'refused by the fake'});}F.putLink(tok,Object.assign(cl(now()),strip(d)));res();};
    return {id:tok,_p:path,_now:function(){return JSON.stringify(now());},_no:no,
      get:function(){if(!F.net)return Promise.reject({code:'unavailable'});return new Promise(function(res,rej){if(F.silent)F.hung.push(function(){read(res,rej);});else read(res,rej);});},
      update:function(d){return new Promise(function(res,rej){var go=function(){land(d,res,rej);};if(!F.net||F.silent){F.held.push(go);return;}go();});},
      _txSet:function(d,o,same){return new Promise(function(res,rej){var go=function(){var c=same&&same();if(c)return rej(c);land(d,res,rej);};if(!F.net)return rej({code:'unavailable',message:'the client is offline'});if(F.silent){F.hung.push(go);return;}go();});},
      onSnapshot:function(h,err){var l={path:path,h:h};F.L.push(l);var first=function(){if(l.dead)return;if(!F.net){F.waitNet.push(first);return;}read(h,function(e){l.dead=true;if(err)err(e);});};setTimeout(first,0);return function(){l.dead=true;};}};};
  F.db={runTransaction:function(fn,left){var ps=[],read=[],W=[],same=function(){var moved=!read.every(function(x){return x[0]._now()===x[1];});
        return moved?(W.some(function(w){return w[0]._no&&w[0]._no(w[1],w[2]);})?DENIED:MOVED):null;};
      /* only the first write looks: the ones after it land with it */
      var tx={get:function(r){return r.get().then(function(s){if(r._now)read.push([r,JSON.stringify(s.data()||null)]);return s;});},
        set:function(r,d,o){var c=ps.length?null:same;W.push([r,d,o]);ps.push(function(){return r._txSet?r._txSet(d,o,c):r.set(d,o);});return tx;},update:function(r,d){return tx.set(r,d,{merge:true});},delete:function(r){var c=ps.length?null:same;ps.push(function(){return r._txDel?r._txDel(c):r.delete();});return tx;}};
      /* all of a transaction's writes land together, so a lost ack is heard only after the last of them */
      var lost=null,one=function(f){return function(){return f().catch(function(e){if(!e||e.message!=='ack lost')throw e;lost=e;});};};
      return Promise.resolve(fn(tx)).then(function(v){if(F.before&&ps.length){var bf=F.before;F.before=null;bf();}var h=ps.length&&F.hang;if(h)F.hang=false;return ps.reduce(function(a,f){return a.then(one(f));},Promise.resolve()).then(function(){if(h)return new Promise(function(){});if(lost)throw lost;return v;});})
        .catch(function(e){if(e!==MOVED||left===0)throw e;return F.db.runTransaction(fn,(left===undefined?4:left)-1);});},
    batch:function(){var ops=[],W=[];var b={set:function(r,d,o){W.push({r:r,d:d,o:o});ops.push(function(){return r.set(d,o);});return b;},update:function(r,d){ops.push(function(){return r.update(d);});return b;},delete:function(r){ops.push(function(){return r.delete();});return b;},commit:function(){if(W.length===ops.length&&W.every(function(w){return w.r._sub;}))return batchGo(W);return ops.reduce(function(a,f){return a.then(f);},Promise.resolve());}};return b;},
    collection:function(n){if(n==='packets')return {doc:function(tok){return pkRef(String(tok));}};return {where:function(){return {onSnapshot:function(o,h){return listen('sites',null,null,o,h);}};},doc:function(sid){return docRef(String(sid));}};},
    terminate:function(){return Promise.resolve();},clearPersistence:function(){return Promise.resolve();}};
  /* a phone: its own device id, its own houses and sync base (kept across F.phone calls, like a real phone that is closed and opened) */
  F.phones={};
  F.stop=function(){F.L.forEach(function(l){l.dead=true;});F.L=[];F.waitNet=[];F.hung=[];try{(Sync.unsub||[]).forEach(function(u){try{u&&u();}catch(e){}});}catch(e){}Sync.unsub=[];};
  F.park=function(){if(!F.cur)return;var k=F.cur;try{clearTimeout(Sync._baseT);}catch(e){}
    F.timers.splice(0).forEach(function(t){clearTimeout(t);});try{_syncBusy=false;_syncAgain=false;_stuckN=0;}catch(e){}
    var out={};(state.projects||[]).forEach(function(p){var id=String(p.id);if(Sync._shadow[id])out[id]=Sync._shadow[id];});
    F.phones[k]={state:JSON.stringify(state),base:JSON.stringify(out)};F.stop();F.cur=null;};
  F.phone=function(key,uid,sess){F.park();F.cur=key;F.uid=uid;F.writes=[];F.refusals=[];
    var saved=F.phones[key];
    if(saved){state=JSON.parse(saved.state);}else{state.projects=[];state.activeId=null;}
    state.session=sess;try{_syncDirty.clear();}catch(e){}
    Object.assign(Sync,{db:F.db,mode:'live',uid:uid,authKind:'account',deviceId:'dev_'+key,on:true,_listening:{},_collGen:{},_reArmed:{},_notifReady:{},unsub:[],_held:{},_gateDelays:[0],_shadow:{},_selNoteMs:0,_refused:{},_pushing:{},_pushAgain:{}});
    /* S5 (audit 2026-12-25): the sync notes come back the way the app opens them, from its saved copy through Sync._loadBase,
       never copied back whole (that hid a load that dropped pp, mkp and gone). A phone with none starts with none. */
    if(saved)localStorage.setItem(Sync._baseKey(),saved.base);else localStorage.removeItem(Sync._baseKey());
    Sync._shadow={};Sync._loadBase();
    Sync.subscribe();return true;};
  return true;})()`;
