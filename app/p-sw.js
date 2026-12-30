/* The crew packet page's own worker (F3, #563). p.html registers it with the scope p.html, so it serves that page only. The homeowner's
   look-only page (h.html) registers this same file with the scope h.html: it keeps that page and its styles, and none of the crew's
   files. Both use one store, so neither clears the other's copies.
   p.html already keeps the last packet on the phone (plumb.packet.<token>), but nothing kept the page itself: a crew who had only
   tapped texted links asked the network for it in a basement, and the saved packet was never reached. This keeps the page, its
   styles, its Spanish words and the three scripts it loads, nothing else. It is not the app worker (sw.js), which would put the
   whole app on a crew's phone.
   - The link's own address is never saved. Its token is the key to the packet, so every copy is kept under the plain address.
   - Firestore, App Check and everything else go straight to the network and are never kept: the packet lives in p.html's own
     saved copy, which a closed link clears (closed() in p.html).
   - The page files are network first, so a new release is the page as soon as there is signal, and its copy replaces the saved one.
     A network that never answers gets the saved copy after 3.5 seconds, the same limit as the app's other pages. A failed answer
     (a 404 while a release goes out) never replaces it.
   - It never reloads or moves the page. A new worker takes over by itself, and the page in use stays as it is (the S6 rule: nothing
     reloads under a crew typing or picking a photo). The answers and photos saved on the phone are p.html's own and are not touched.
   app/packetoffline.js (in the sim) checks all of this on the real page. */
'use strict';
const CACHE = 'plumb-packet-v1';
const WAIT = 3500;
const SDK = 'https://www.gstatic.com/firebasejs/10.12.5/';
/* p.html loads these three. The sim checks this list against the page, so the two cannot drift. */
const SCRIPTS = [SDK + 'firebase-app-compat.js', SDK + 'firebase-firestore-compat.js', SDK + 'firebase-app-check-compat.js'];
const HOMEOWNER = /\/h\.html$/.test(self.registration.scope);
const KEEP = HOMEOWNER ? [] : SCRIPTS;
const FILES = (HOMEOWNER ? ['h.html', 'p.css', '../tokens.css'] : ['p.html', 'p.css', 'p-es.js', '../tokens.css']).map(f => new URL(f, self.location.href).href);

const warn = what => err => console.warn('[SitePlumb] ' + what, err && err.message);

/* Install asks past the phone's ordinary web cache, so a page from the last release is never saved as this one. The scripts are best
   effort: a slow script must never stop the page itself from being saved. */
self.addEventListener('install', e => {
  e.waitUntil(
    caches.open(CACHE)
      .then(c => c.addAll(FILES.map(u => new Request(u, { cache: 'reload' })))
        .then(() => Promise.all(KEEP.map(u => c.add(u).catch(warn('not saved for offline yet: ' + u))))))
      .then(() => self.skipWaiting())
  );
});

/* Only this worker's own old copies go. The app's (plumb-v...) belong to sw.js. */
self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys().then(keys => Promise.all(keys.filter(k => k.indexOf('plumb-packet-') === 0 && k !== CACHE).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  const key = url.origin + url.pathname;

  /* the scripts: their addresses carry their version, so the saved copy is the right one */
  if (KEEP.indexOf(key) >= 0) {
    e.respondWith(caches.match(key, { cacheName: CACHE }).then(hit => hit || fetch(key, { mode: 'cors', credentials: 'omit' }).then(res => {
      if (res.ok) { const copy = res.clone(); caches.open(CACHE).then(c => c.put(key, copy)).catch(warn('not saved for offline yet: ' + key)); }
      return res;
    }).catch(() => fetch(req))));
    return;
  }

  if (FILES.indexOf(key) < 0) return;

  /* the page files: network first under the plain address; the saved copy when there is no signal, a failed answer, or 3.5 seconds of silence */
  const net = fetch(req, { cache: 'no-cache' });
  const copy = net.then(res => (res.ok ? res.clone() : null));   /* taken before the page reads the answer */
  e.waitUntil(copy.then(c => c && caches.open(CACHE).then(s => s.put(key, c))).catch(warn('the packet page was not saved: ' + key)));
  e.respondWith((async () => {
    const saved = await caches.match(key, { cacheName: CACHE });
    if (!saved) return net;
    const slow = new Promise(r => setTimeout(() => r(saved), WAIT));
    try {
      const res = await Promise.race([net, slow]);
      return res.ok ? res : saved;
    } catch (err) {
      warn('using the saved copy of ' + key)(err);
      return saved;
    }
  })());
});
