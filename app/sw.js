/* Plumb service worker — caches the app shell for offline use.
   Bump CACHE when you ship a new build so clients update. */
const CACHE = 'plumb-v2.783.0';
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

/* The new version must not wait on one stuck download. A download with no time limit held it back until the app was closed, and every
   later look for a new version waited behind it. So a file that sends nothing for STALL ms is given up on and asked for again. A slow
   one that keeps coming is left alone. After TRIES the install fails, and the app looks again soon (swAgain in plumb.js).
   appUpdate.test.js checks this, and qa-update.js in real WebKit. */
const STALL = 15000, TRIES = 3;
async function download(req) {
  const stop = new AbortController();
  let timer, giveUp;
  const stuck = new Promise((_, no) => { giveUp = no; });
  const heard = () => { clearTimeout(timer); timer = setTimeout(() => { stop.abort(); giveUp(new Error(req.url + ' stopped answering')); }, STALL); };
  const all = async () => {
    const res = await fetch(req, { signal: stop.signal });
    if (!res.ok) throw new Error(req.url + ' answered ' + res.status);
    const body = res.clone().body.getReader();
    do heard(); while (!(await body.read()).done);
    return res;
  };
  heard();
  try { return await Promise.race([all(), stuck]); } finally { clearTimeout(timer); }
}
async function downloadSure(make) {
  for (let n = 1; ; n++) {
    try { return await download(make()); } catch (err) { if (n >= TRIES) throw err; }
  }
}
const notKept = u => err => console.warn('[SitePlumb] not saved for offline yet', u, err && err.message);

/* The app's own files: all of them or none. The files from other sites never hold a new version back: the copies the last version kept
   come along (they are on the phone already), and newer ones are asked for on the side. Only the first install waits to save them (C5):
   the phone has no older version then. */
async function saveRelease() {
  const c = await caches.open(CACHE);
  const files = await Promise.all(SHELL.map(u => downloadSure(() => fresh(u))));
  await Promise.all(files.map((res, i) => c.put(fresh(SHELL[i]), res)));
  await Promise.all(CDN.map(u => caches.match(u, { ignoreVary: true }).then(had => had && c.put(u, had)).catch(notKept(u))));
  const others = Promise.all(CDN.map(u => downloadSure(() => new Request(u)).then(res => c.put(u, res)).catch(notKept(u))));
  if (!self.registration.active) await others;
}

self.addEventListener('install', e => {
  e.waitUntil(saveRelease().then(() => self.skipWaiting()));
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

  // Cross-origin (e.g. Google Fonts, the weather): stale-while-revalidate.
  /* With no saved copy the answer is waited for, but only for STALL ms. A new version cannot take over while this worker still has a
     request open, so one weather request that never answered kept it out until the app was closed. The page is then given
     an empty 504, which it takes as no answer. appUpdate.test.js checks this, and qa-update.js in real WebKit. */
  e.respondWith(
    caches.match(req).then(hit => {
      const net = fetch(req).then(res => {
        const copy = res.clone();
        caches.open(CACHE).then(c => c.put(req, copy)).catch(() => {});
        return res;
      }).catch(() => hit);
      return hit || Promise.race([net, new Promise(r => setTimeout(() => r(new Response('', { status: 504, statusText: 'no answer' })), STALL))]);
    })
  );
});


/* ── Step 8 layer 2: background push (FCM), with no push library in the worker. It used to load two of the library's files from
   another site before it could start. WebKit (Safari) asks for those again every time it looks for a new version, even with a copy on
   the phone, and with no time limit, so one stuck answer kept every new version away. Worse, that release
   of the library could not start in a worker at all (firebase-js-sdk issue 8409), so up to 2.770.0 a push showed nothing, app open or
   closed. The worker only needs the part below: show the notice and tell an open app. The page still uses the library to turn notices
   on (plumb.js). ── */
const ICON = 'https://siteplumb.com/icon-192.png';
/* The same news can already be on the phone: an open app shows what it hears by sync (Notify._show in plumb.js marks it with byApp),
   or a push comes twice. Then that card is replaced without a second ding. Looking for it may never hold up the notice itself. */
const shownNow = new Map();
async function cardUp(tag) {
  if (!tag) return false;
  const again = Date.now() - (shownNow.get(tag) || 0) < 2500;
  shownNow.set(tag, Date.now());
  const look = Promise.resolve().then(() => self.registration.getNotifications({ tag })).then(l => l.filter(n => Date.now() - ((n.data && n.data.byApp) || 0) < 60000));
  const byApp = await Promise.race([look, new Promise(r => setTimeout(() => r([]), 500))]).catch(() => []);
  byApp.forEach(n => n.close());
  return again || byApp.length > 0;
}
async function show(title, opts) {
  const quiet = await cardUp(opts.tag);
  return self.registration.showNotification(title, quiet ? Object.assign({}, opts, { renotify: false, silent: true }) : opts);
}

/* C9 (launch audit 2026-12-16): tapping a notification opens what it is about. It reads the
   notice key, and the house when the notice names it, from either kind of notice: one the server worded
   (data.FCM_MSG.data, the shape the push library used) or one worded here (data). An open SitePlumb window gets them by message and comes to the
   front; with none open, a new window opens with them in its address. The app does the routing (noticeRoute). */
function noticeOf(n){
  const d=(n&&n.data)||{};
  const f=(d.FCM_MSG&&d.FCM_MSG.data)||d;
  return {key:String(f.key||''),site:String(f.site||'')};
}
self.addEventListener('notificationclick', e => {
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

/* Every push shows its notice here, also with the app on screen. 2.771.0 handed it to an app on screen for the page to show. A phone
   locked at that moment showed nothing, and an iPhone ends an app's alerts for good, without a word, after three pushes for which the
   worker itself showed nothing. An open app is only told, and keeps it under Recent (Notify.heard). Its message has a shape of its
   own: a page from before this release does not know it, so that page never shows the notice a second time. */
self.addEventListener('push', e => {
  let p = null, text = '';
  try { p = e.data ? e.data.json() : null; } catch (err) { text = e.data.text(); }
  if (!p || typeof p !== 'object') p = null;
  const n = (p && p.notification) || {}, d = (p && p.data) || {}, key = String(d.key || ''), site = String(d.site || '');
  /* one the server worded is shown as it came. One with data only is worded here */
  const title = (n.title || n.body) ? (n.title || '') : (d.title || 'SitePlumb');
  const opts = (n.title || n.body) ? Object.assign({}, n, { data: { FCM_MSG: p } })
    : { body: d.body || text, icon: ICON, badge: ICON, tag: key || n.tag || 'plumb', renotify: true, data: { key: key, site: site } };
  e.waitUntil(show(title, opts));
  if (p) e.waitUntil(clients.matchAll({ type: 'window', includeUncontrolled: true }).then(pages =>
    pages.forEach(c => c.postMessage({ type: 'plumb-notice', key: key, site: site, title: title, body: String(opts.body || '') })))
    .catch(err => console.warn('[SitePlumb] an open app was not told about a notice', err && err.message)));
});
