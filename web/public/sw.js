// Keeps a copy of the app on the phone, so it opens with no connection. Data is never kept here:
// anything under /api goes straight to the server.
const CACHE = 'orbit-app-1';
const PATIENCE_MS = 3000;

self.addEventListener('install', (event) => {
  event.waitUntil(keep().then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(self.clients.claim());
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  const url = new URL(request.url);
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return;
  if (request.mode === 'navigate') event.respondWith(page(event));
  else event.respondWith(caches.match(request).then((copy) => copy ?? fetch(request)));
});

/** The newest page if the server answers soon, otherwise the copy. */
async function page(event) {
  const fresh = keep();
  event.waitUntil(fresh.catch(() => undefined));
  const slow = new Promise((resolve) => setTimeout(resolve, PATIENCE_MS));
  const answer = await Promise.race([fresh, slow]).catch(() => undefined);
  return answer ?? (await caches.match('/')) ?? fresh;
}

/** Fetches the page and everything it needs, and only then replaces the old copy. */
async function keep() {
  const response = await fetch('/', { cache: 'no-cache' });
  if (!response.ok) throw new Error(`The page answered ${response.status}`);
  const html = await response.clone().text();
  const needs = [...html.matchAll(/(?:src|href)="(\/[^"]+)"/g)].map((match) => match[1]);
  const cache = await caches.open(CACHE);
  const missing = [];
  for (const path of needs) {
    // Files under /assets never change, so a copy already here is right.
    if (!path.startsWith('/assets/') || !(await cache.match(path))) missing.push(path);
  }
  await cache.addAll(missing);
  await cache.put('/', response.clone());
  for (const old of await cache.keys()) {
    const { pathname } = new URL(old.url);
    if (pathname !== '/' && !needs.includes(pathname)) await cache.delete(old);
  }
  return response;
}
