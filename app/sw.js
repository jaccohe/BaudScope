// BaudScope service worker: maakt de app installeerbaar en offline bruikbaar.
// Let op: een service worker kan zelf geen seriële poort of WebRTC-verbinding
// openhouden (die API's bestaan daar niet). Die draaien in de pagina.

const VERSION = 'baudscope-v6';
const SHELL = [
  './',
  './index.html',
  './styles.css',
  './manifest.webmanifest',
  './js/app.js',
  './js/serial.js',
  './js/p2p.js',
  './js/parser.js',
  './js/qr.js',
  './js/net.js',
  './js/mqtt.js',
  './js/channel.js',
  './vendor/qrcode.mjs',
  './vendor/jsQR.js',
  './vendor/trystero.mjs',
  './icons/icon.svg',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)));
  self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.origin === self.location.origin) {
    // Network first, zodat updates direct binnenkomen; cache als fallback (offline).
    event.respondWith(
      fetch(req)
        .then((res) => {
          if (res.ok) {
            const copy = res.clone();
            caches.open(VERSION).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match(req, { ignoreSearch: true })
          .then((hit) => hit || caches.match('./index.html'))),
    );
  }
  // Andere origins: niet onderscheppen en niet cachen.
});
