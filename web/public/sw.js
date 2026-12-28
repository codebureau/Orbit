// Keeps a copy of the app on the phone, so it opens with no connection. Data is never kept here:
// anything under /api goes straight to the server.
const CACHE = 'orbit-app-1';
const PATIENCE_MS = 3000;
const PATIENCE_TO_TELL_MS = 10_000;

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

self.addEventListener('push', (event) => {
  event.waitUntil(show(event.data.json()));
});

self.addEventListener('notificationclick', (event) => {
  const { notification } = event;
  const act = { later, ordered }[event.action] ?? open;
  notification.close();
  event.waitUntil(act(notification.data));
});

/** Some browsers never answer this, and showing the notification matters more than keeping it quiet. */
async function isShowing({ tag, reminderId }) {
  const slow = new Promise((resolve) => setTimeout(resolve, 1000, []));
  const showing = self.registration.getNotifications({ tag });
  const [earlier] = await Promise.race([showing, slow]).catch(() => []);
  return earlier?.data?.reminderId === reminderId;
}

/** Replaces an earlier one with the same tag, quietly only if it is the same reminder sent twice. */
async function show(push, problem) {
  const repeat = push.reminderId !== undefined && (await isShowing(push));
  await self.registration.showNotification(push.title, {
    body: problem ? `${problem}\n${push.body}` : push.body,
    tag: push.tag,
    renotify: !repeat,
    icon: '/icon-192.png',
    data: push,
    actions: [
      ...(push.order ? [{ action: 'ordered', title: 'Ordered' }] : []),
      ...(push.reminderId ? [{ action: 'later', title: 'Remind me in 2 hours' }] : []),
    ],
  });
}

const later = (push) =>
  tell(push, "Couldn't put this off", `/api/reminders/${push.reminderId}/later`);

const ordered = (push) =>
  tell(push, "Couldn't record that you ordered it", push.order.url, {
    headers: { 'Content-Type': 'application/json', 'Orbit-Person': push.order.personId },
    body: JSON.stringify({ id: push.order.id, ago: 0 }),
  });

/** If the server can't be told, the reminder comes straight back rather than being lost. */
async function tell(push, failed, url, options) {
  try {
    const reply = await fetch(url, {
      ...options,
      method: 'POST',
      signal: AbortSignal.timeout(PATIENCE_TO_TELL_MS),
    });
    if (!reply.ok) throw new Error(`The server answered ${reply.status}`);
  } catch {
    await show(push, `${failed}: Orbit can't be reached.`);
  }
}

async function open() {
  const [tab] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return tab ? tab.focus() : self.clients.openWindow('/');
}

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
