/* Plumb service worker — caches the app shell for offline use.
   Bump CACHE when you ship a new build so clients update. */
const CACHE = 'plumb-v2.772.0';
/* The page's styles and its code. The page asks for plumb.css and plumb.js with its own release number on the end, and so does this
   list, so a new page always gets its own styles and code, and the copies saved for offline are the ones it asks for.
   appCss.test.js and appJs.test.js check they match. */
const RELEASE = CACHE.replace('plumb-v', '');
const STYLES = 'plumb.css?v=' + RELEASE;
const SCRIPT = 'plumb.js?v=' + RELEASE;
const SHELL = [
  './',
  'index.html',
  STYLES,
  SCRIPT,
  'p.html',
  'p.css',
  'p-es.js',
  '../tokens.css',
  'manifest.json',
  '../icon-192.png',
  '../icon-512.png',
  '../icon-maskable-512.png',
  '../apple-touch-icon.png'
];
/* C5 (#266): the sign-in and sync scripts and the font stylesheet the page loads from other sites. The worker starts
   after the first visit has already loaded them, so before this they were saved only on a second open with signal, and
   a first open with no signal (once the phone's ordinary web cache had dropped them) started with no sign-in and no
   sync. Saved at install now. Each one is best effort: a slow font must never stop the app itself from being saved.
   The sim checks this list against the scripts plumb.html writes, so the two cannot drift. */
const SDK = 'https://www.gstatic.com/firebasejs/10.12.5/';
const CDN = [
  SDK + 'firebase-app-compat.js',
  SDK + 'firebase-auth-compat.js',
  SDK + 'firebase-firestore-compat.js',
  SDK + 'firebase-storage-compat.js',
  SDK + 'firebase-messaging-compat.js',
  SDK + 'firebase-app-check-compat.js',
  'https://fonts.googleapis.com/css2?family=Fraunces:opsz,wght@9,500&family=Source+Serif+4:ital,wght@0,400;0,500;0,600;1,400;1,500&family=Hanken+Grotesk:wght@400;500;600;700&display=swap'
];

/* F6 (#562): the app opens from the page saved here, for the whole release, so install asks past the phone's ordinary web cache for
   every file it saves. Otherwise a page the phone kept from the last release could become this release's saved page. */
const fresh = u => new Request(u, { cache: 'reload' });

self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(SHELL.map(fresh)).then(() => Promise.all(CDN.map(u => c.add(u).catch(err => console.warn('[SitePlumb] not saved for offline yet', u, err && err.message))))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys =>
      /* F3 (#563): the packet page's own copies (plumb-packet-...) belong to its worker, p-sw.js, and stay */
      Promise.all(keys.filter(k => k !== CACHE && k.indexOf('plumb-packet-') !== 0).map(k => caches.delete(k)))
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', e => {
  if (e.data === 'SKIP_WAITING') self.skipWaiting();
  if (e.data === 'VERSION' && e.ports && e.ports[0]) e.ports[0].postMessage(CACHE);
});

const SW_NO_CACHE_HOSTS = ['firebasestorage.googleapis.com', 'securetoken.googleapis.com', 'identitytoolkit.googleapis.com',
  'firestore.googleapis.com', 'firebaseinstallations.googleapis.com', 'fcmregistrations.googleapis.com',
  'us-central1-plumb-467a0.cloudfunctions.net'];   /* the server's answers, and the photos on the homeowner's look-only page: they must stop with the link */
function swNoCache(url) {
  return SW_NO_CACHE_HOSTS.indexOf(url.hostname) >= 0 || /\.firebasestorage\.app$/.test(url.hostname)
    || (url.origin !== self.location.origin && (url.searchParams.has('token') || url.searchParams.get('alt') === 'media'));
}

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // 2.519.0: storage files, download links and Firebase token or data calls go straight to the network and are
  // never kept: a document's bytes or a download token must not sit on the phone for the next account.
  if (swNoCache(url)) return;

  // Guest packet page (and its styles) is not the builder app shell. Never fall back to index.html.
  /* F3 (#563): newest first, but a network that never answers gets the saved copy after 3.5 seconds, the same limit as the app's other
     pages (it used to wait with no limit). The copy is kept under the plain address: the link's own address carries its token, the key
     to the packet, so it is never saved. A failed answer never replaces it. Once p.html has its own worker (p-sw.js) that worker serves
     the page; this is the first open, and a phone where it is not in yet. The homeowner's look-only page (h.html) is the same. */
  const guest = url.origin === location.origin && ['p.html', 'h.html', 'p.css'].find(f => url.pathname.endsWith('/' + f));
  if (guest) {
    const key = url.origin + url.pathname;
    const net = fetch(req, { cache: 'no-cache' });
    const copy = net.then(res => (res.ok ? res.clone() : null));
    e.waitUntil(copy.then(c => c && caches.open(CACHE).then(s => s.put(key, c))).catch(err => console.warn('[SitePlumb] ' + guest + ' not saved for offline yet', err && err.message)));
    e.respondWith((async () => {
      const saved = await caches.match(key, { cacheName: CACHE });
      const none = () => saved || new Response(guest === 'h.html' ? 'This link needs a connection.' : 'This crew link needs a connection.', { status: 503, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
      if (!saved) return net.catch(none);
      try {
        const res = await Promise.race([net, new Promise(r => setTimeout(() => r(saved), 3500))]);
        return res.ok ? res : saved;
      } catch (err) {
        console.warn('[SitePlumb] using the saved ' + guest, err && err.message);
        return none();
      }
    })());
    return;
  }

  const isShell = req.mode === 'navigate' || url.pathname.endsWith('/index.html') || url.pathname.endsWith('/');

  /* F6 (#562): the app page is the copy this release saved, at once. It used to be network first with a 3.5 second limit, so on
     bars with no data every open sat on a blank screen for a page the phone already had. A new release does not come through
     here: the app asks for a new worker (register and update()), the new worker saves its own page and code at install, takes
     over, and the app reloads once nobody is typing or has a photo open (S6). Behind the saved page the network copy is still
     asked for. The same release refreshes the saved copy. A newer one is never kept here, because the code it asks for is not in
     this release's saved copies, and it has the worker look for the new release at once. With no saved page (the first open)
     the page comes from the network. */
  if (url.origin === location.origin && isShell && /\/(index\.html)?$/.test(url.pathname)) {
    const key = url.origin + url.pathname;
    const net = fetch(req, { cache: 'no-cache' });
    e.waitUntil(net.then(res => res.clone()).then(async res => {
      if (!res.ok) return;
      if ((await res.clone().text()).indexOf('"' + SCRIPT + '"') >= 0) return (await caches.open(CACHE)).put(key, res);
      return self.registration.update();
    }).catch(err => console.warn('[SitePlumb] the app page was not checked for a new copy', err && err.message)));
    e.respondWith((async () => {
      const saved = (await caches.match(req, { ignoreSearch: true, ignoreVary: true, cacheName: CACHE })) || (await caches.match('index.html', { ignoreVary: true, cacheName: CACHE }));
      if (saved) return saved;
      return net.catch(async err => (await caches.match('index.html')) || Promise.reject(err));
    })());
    return;
  }

  // Any other page in the app folder (privacy, terms): NETWORK-FIRST with a short timeout, cache fallback.
  if (url.origin === location.origin && isShell) {
    e.respondWith((async () => {
      try {
        const net = await Promise.race([
          fetch(req, { cache: 'no-cache' }),
          new Promise((_, rej) => setTimeout(() => rej(new Error('slow')), 3500))
        ]);
        const copy = net.clone();
        caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        return net;
      } catch (_) {
        return (await caches.match(req)) || (await caches.match('index.html'));
      }
    })());
    return;
  }

  // The page's styles and its code: the saved copy of this release, else the network. If the network fails, or is still silent after
  // 3.5 seconds, the last saved copy is far better than a blank page or an app that does nothing, and
  // never index.html. A failed answer (a 404 while a release is going out) is never kept.
  if (url.origin === location.origin && /\/plumb\.(css|js)$/.test(url.pathname)) {
    const what = url.pathname.split('/').pop();
    e.respondWith((async () => {
      const hit = await caches.match(req);
      if (hit) return hit;
      const net = fetch(req).then(res => {
        if (!res.ok) throw new Error(what + ' answered ' + res.status);
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy)).catch(err => console.warn('[SitePlumb] ' + what + ' not saved for offline yet', err && err.message));
        return res;
      });
      const last = await caches.match(req, { ignoreSearch: true });
      if (!last) return net;
      return Promise.race([net, new Promise(r => setTimeout(() => r(last), 3500))]).catch(err => {
        console.warn('[SitePlumb] using the last saved ' + what, err && err.message);
        return last;
      });
    })());
    return;
  }

  // Walk clips must never fall back to index.html (wrong MIME = silent PWA).
  if (url.origin === location.origin && (url.pathname.indexOf('tour-audio') >= 0 || /\.mp3$/i.test(url.pathname))) {
    e.respondWith(fetch(req).catch(() => new Response('', { status: 404, statusText: 'audio-miss' })));
    return;
  }

  // Other same-origin assets: cache-first, fall back to network, update cache.
  if (url.origin === location.origin) {
    e.respondWith(
      caches.match(req).then(hit =>
        hit || fetch(req).then(res => {
          const copy = res.clone();
          caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
          return res;
        }).catch(() => caches.match('index.html'))
      )
    );
    return;
  }

  // Cross-origin (e.g. Google Fonts): stale-while-revalidate.
  e.respondWith(
    caches.match(req).then(hit => {
      const net = fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        return res;
      }).catch(() => hit);
      return hit || net;
    })
  );
});


/* ── Step 8 layer 2: background push (FCM). Fully guarded — if the SDK can't
   load (offline install, no network) the cache logic above is unaffected.
   Config mirrors PLUMB_FIREBASE_CONFIG in plumb.js (public by design).
   One showNotification per tag per couple of seconds — iOS will otherwise
   stack the OS auto-display and this handler as two lock-screen cards. ── */
const ICON = 'https://siteplumb.com/icon-192.png';
const _shown = new Map();
function showOnce(title, opts){
  const tag = String((opts && opts.tag) || title || 'plumb');
  const now = Date.now();
  const prev = _shown.get(tag) || 0;
  if (now - prev < 2500) return Promise.resolve();
  _shown.set(tag, now);
  return self.registration.showNotification(title, opts);
}

/* C9 (launch audit 2026-12-16): tapping a notification opens what it is about. This listener is added before the push
   library loads, so it runs first and stops the library's own handler (which opened the plain app page). It reads the
   notice key, and the house when the notice names it, from either kind of notice: one the push library painted
   (data.FCM_MSG.data) or one this worker painted (data). An open SitePlumb window gets them by message and comes to the
   front; with none open, a new window opens with them in its address. The app does the routing (noticeRoute). */
function noticeOf(n){
  const d=(n&&n.data)||{};
  const f=(d.FCM_MSG&&d.FCM_MSG.data)||d;
  return {key:String(f.key||''),site:String(f.site||'')};
}
self.addEventListener('notificationclick', e => {
  try{e.stopImmediatePropagation();}catch(err){console.warn('notice tap: could not stop the push library handler',err);}
  e.notification.close();
  const n=noticeOf(e.notification);
  e.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(list => {
      for (const c of list) {
        if ('focus' in c) {
          try{ if(n.key) c.postMessage({type:'plumb-notice-tap',key:n.key,site:n.site}); }catch(err){console.warn('notice tap: message to the open window failed',err);}
          return c.focus();
        }
      }
      const q=n.key?('nk='+encodeURIComponent(n.key)+(n.site?('&ns='+encodeURIComponent(n.site)):'')):'';
      if (clients.openWindow) return clients.openWindow('./?'+q);
    })
  );
});

try{
  importScripts('https://www.gstatic.com/firebasejs/10.12.5/firebase-app-compat.js',
                'https://www.gstatic.com/firebasejs/10.12.5/firebase-messaging-compat.js');
  firebase.initializeApp({
    "apiKey":"AIzaSyBSu0L0yqURyQOx57LZnj4EdS_9rhWxrwo",
    "authDomain":"plumb-467a0.firebaseapp.com",
    "projectId":"plumb-467a0",
    "storageBucket":"plumb-467a0.firebasestorage.app",
    "messagingSenderId":"746860454898",
    "appId":"1:746860454898:web:67e0b710d48ba55f90016b"
  });
  firebase.messaging().onBackgroundMessage(function(payload){
    const n=(payload&&payload.notification)||{};
    if(n.title||n.body)return; /* OS already painted the notification payload */
    const d=(payload&&payload.data)||{};
    return showOnce(d.title||'SitePlumb',{
      body:d.body||'',icon:ICON,badge:ICON,tag:d.key||'plumb',data:{key:d.key||'',site:d.site||''}});
  });
}catch(e){/* push SDK unavailable — caching unaffected */}

self.addEventListener('push',function(event){
  event.waitUntil((async function(){
    let title='SitePlumb',body='',tag='plumb',hasNote=false,key='',site='';
    try{
      const p=event.data?event.data.json():{};
      const n=p.notification||{};
      const d=p.data||{};
      hasNote=!!(n.title||n.body);
      title=n.title||d.title||title;
      body=n.body||d.body||body;
      tag=d.key||n.tag||tag;
      key=String(d.key||'');site=String(d.site||'');
    }catch(e){
      try{body=(event.data&&event.data.text())||'';}catch(e2){}
    }
    /* Notification payloads are displayed by the OS. Showing again stacks two
       lock-screen cards on iPhone. Data-only still needs us to paint. */
    if(hasNote)return;
    return showOnce(title,{
      body:body,icon:ICON,badge:ICON,tag:tag,renotify:true,data:{key:key,site:site}
    });
  })());
});

