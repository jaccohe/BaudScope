// Ruimt een service worker op van een eerdere versie die op de hoofdmap stond.
// De app en zijn eigen service worker staan nu in app/.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(self.registration.unregister());
});
