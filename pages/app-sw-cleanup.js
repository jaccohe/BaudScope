// Ruimt de service worker op die even op /app/ stond.
// De app en zijn service worker staan weer op het hoofdadres.
self.addEventListener('install', () => self.skipWaiting());
self.addEventListener('activate', (event) => {
  event.waitUntil(self.registration.unregister());
});
