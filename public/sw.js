/*
 * RudraPDF service worker.
 *
 * The editor has no server side: every file is opened, edited and exported in
 * the tab. This worker only keeps the app itself on disk, so a second visit
 * works with no network at all. Nothing is ever sent anywhere; files used for
 * editing are never touched by the cache.
 */

const CACHE = 'rudrapdf-v1';
const SHELL = new URL('./', self.location).href;

self.addEventListener('install', (event) => {
  event.waitUntil(
    (async () => {
      const cache = await caches.open(CACHE);
      try {
        // The page is already loaded when the worker installs, so grab the shell
        // and the script and stylesheet it names now: the first visit then
        // leaves everything a later offline visit needs.
        const shell = await fetch(SHELL, { cache: 'reload' });
        if (shell.ok) {
          const html = await shell.clone().text();
          await cache.put(SHELL, shell.clone());
          const assets = new Set();
          for (const match of html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)) {
            assets.add(new URL(match[1], SHELL).href);
          }
          await Promise.allSettled(
            [...assets]
              .filter((url) => !url.endsWith('.webmanifest'))
              .map(async (url) => {
                const response = await fetch(url, { cache: 'reload' });
                if (response.ok) await cache.put(url, response.clone());
              }),
          );
        }
      } catch {
        /* Offline install: the shell gets cached by the first navigation. */
      }
      await self.skipWaiting();
    })(),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      const names = await caches.keys();
      await Promise.all(
        names
          .filter((name) => name.startsWith('rudrapdf-') && name !== CACHE)
          .map((name) => caches.delete(name)),
      );
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('fetch', (event) => {
  const request = event.request;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  // Byte ranges (PDF.js partial reads) must reach the server or not happen at all.
  if (request.headers.has('range')) return;

  if (request.mode === 'navigate') {
    event.respondWith(navigate(request));
    return;
  }
  event.respondWith(asset(request));
});

async function navigate(request) {
  const cache = await caches.open(CACHE);
  try {
    const fresh = await fetch(request);
    if (fresh.ok) await cache.put(SHELL, fresh.clone());
    return fresh;
  } catch {
    // ignoreVary: the server echoes Vary: Origin, but the bytes are the same
    // whatever origin asked for them.
    const cached =
      (await cache.match(request, { ignoreSearch: true, ignoreVary: true })) ||
      (await cache.match(SHELL, { ignoreVary: true }));
    if (cached) return cached;
    return new Response(
      '<!doctype html><meta charset="utf-8"><title>RudraPDF is offline</title>' +
        '<body style="background:#070a0f;color:#e5ecf6;font:15px system-ui;padding:48px">' +
        '<h1 style="font-size:18px">RudraPDF is offline</h1>' +
        '<p>Open it once while connected so it can be kept on this device, then it works offline.</p>',
      { status: 503, headers: { 'Content-Type': 'text/html; charset=utf-8' } },
    );
  }
}

async function asset(request) {
  const cache = await caches.open(CACHE);
  const cached = await cache.match(request, { ignoreVary: true });
  const network = fetch(request).then(async (response) => {
    if (response.ok && response.type === 'basic') await cache.put(request, response.clone());
    return response;
  });

  if (cached) {
    // Serve what we have and quietly refresh it for next time.
    network.catch(() => {});
    return cached;
  }
  try {
    return await network;
  } catch {
    return new Response('', { status: 504, statusText: 'Offline' });
  }
}
