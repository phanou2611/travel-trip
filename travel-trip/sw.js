/* Travel & Trip — service worker. Changez VERSION à chaque nouvelle version. */
const VERSION = '1.8.1';
const CACHE = 'tt-' + VERSION;
const SHELL = ['./', 'index.html', 'store.js', 'detente.js', 'seed.json', 'manifest.webmanifest', 'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png'];
// cache: 'reload' : on télécharge toujours les fichiers neufs, jamais une vieille copie gardée par le navigateur (iPhone)
self.addEventListener('install', e => { e.waitUntil(caches.open(CACHE).then(c => c.addAll(SHELL.map(u => new Request(u, { cache: 'reload' }))))) });
self.addEventListener('activate', e => { e.waitUntil(caches.keys().then(ks => Promise.all(ks.filter(k => k !== CACHE && k.startsWith('tt-')).map(k => caches.delete(k)))).then(() => self.clients.claim())) });
self.addEventListener('message', e => { if (e.data === 'skip') self.skipWaiting() });
self.addEventListener('fetch', e => {
  const r = e.request, u = new URL(r.url);
  if (r.method !== 'GET' || /supabase\.co$/.test(u.hostname)) return;           // jamais de cache pour les données
  if (u.origin === location.origin && u.searchParams.has('fresh')) return;   // vérification de version : toujours le réseau
  if (u.origin === location.origin) {
    // l'application : copie en cache d'abord (démarrage hors ligne), mise à jour via la nouvelle version
    e.respondWith(caches.match(r, { ignoreSearch: true }).then(c => c || fetch(r).then(res => { if (res.ok) { const cp = res.clone(); caches.open(CACHE).then(ca => ca.put(r, cp)) } return res }).catch(() => caches.match('index.html'))));
    return;
  }
  if (/fonts\.(googleapis|gstatic)\.com$/.test(u.hostname)) {
    e.respondWith(caches.open('tt-fonts').then(ca => ca.match(r).then(c => { const n = fetch(r).then(res => { ca.put(r, res.clone()); return res }).catch(() => c); return c || n })));
  }
});
