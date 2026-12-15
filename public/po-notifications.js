self.addEventListener('push', event => {
  const po = event.data?.json()?.po;
  event.waitUntil(self.registration.showNotification('Pre-order Fake Cake dibuka!', {
    body: 'Lihat pilihan pancake dan pesan selama kuota tersedia.',
    tag: 'fake-cake-po-' + (po || 'open'),
    data: {url: new URL('./#/', self.registration.scope).href}
  }));
});
self.addEventListener('notificationclick', event => {
  event.notification.close();
  event.waitUntil((async () => {
    const url = new URL('./#/', self.registration.scope).href;
    for (const client of await self.clients.matchAll({type:'window',includeUncontrolled:true})) {
      if (client.url === url) return client.focus();
    }
    return self.clients.openWindow(url);
  })());
});
