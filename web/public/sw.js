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
  if (request.method === 'POST' && url.origin === location.origin && url.pathname === '/share') {
    event.respondWith(shared(request));
    return;
  }
  if (request.method !== 'GET' || url.origin !== location.origin) return;
  if (url.pathname.startsWith('/api/') || url.pathname === '/health') return;
  if (request.mode === 'navigate') event.respondWith(page(event));
  else event.respondWith(caches.match(request).then((copy) => copy ?? fetch(request)));
});

self.addEventListener('push', (event) => {
  const push = event.data.json();
  event.waitUntil(push.over ? replace(push) : show(push));
});

self.addEventListener('notificationclick', (event) => {
  const { notification } = event;
  const act = { later, ordered, done }[event.action] ?? open;
  notification.close();
  event.waitUntil(act(notification.data).then((backAgain) => backAgain || gone(notification.data)));
});

self.addEventListener('notificationclose', (event) => {
  event.waitUntil(gone(event.notification.data));
});

/** Some browsers never answer this, and showing the notification matters more than keeping it quiet. */
async function showing(tag) {
  const slow = new Promise((resolve) => setTimeout(resolve, 1000));
  return Promise.race([self.registration.getNotifications({ tag }), slow]).catch(() => undefined);
}

async function isShowing({ tag, reminderId }) {
  const [earlier] = (await showing(tag)) ?? [];
  return earlier?.data?.reminderId === reminderId;
}

/** Takes the place of a reminder that no longer matters. If that has gone already, there is nothing to say. */
async function replace({ title, body, tag }) {
  if ((await showing(tag))?.length === 0) return;
  await self.registration.showNotification(title, {
    body,
    tag,
    silent: true,
    icon: '/icon-192.png',
  });
}

/** Replaces an earlier one with the same tag, quietly only if it is the same reminder sent twice. */
async function show(push, problem) {
  const repeat = push.reminderId !== undefined && (await isShowing(push));
  await self.registration.showNotification(push.title, {
    body: problem ? `${problem}\n${push.body}` : push.body,
    tag: push.tag,
    // Asking for both is refused.
    renotify: !repeat && !push.silent,
    silent: push.silent === true,
    icon: '/icon-192.png',
    data: push,
    actions: [
      ...(push.done ? [{ action: 'done', title: 'Done' }] : []),
      ...(push.order ? [{ action: 'ordered', title: push.order.label }] : []),
      ...(push.reminderId ? [{ action: 'later', title: 'Remind me in 2 hours' }] : []),
    ],
  });
}

const later = (push) =>
  tell(push, "Couldn't put this off", `/api/reminders/${push.reminderId}/later`);

const ordered = (push) =>
  tell(push, "Couldn't record that", push.order.url, {
    headers: { 'Content-Type': 'application/json', 'Orbit-Person': push.order.personId },
    body: JSON.stringify({ id: push.order.id, ago: 0 }),
  });

const done = (push) =>
  tell(push, "Couldn't record that", push.done.url, {
    headers: { 'Content-Type': 'application/json', 'Orbit-Person': push.done.personId },
    body: JSON.stringify({
      id: push.done.id,
      ...(push.done.on ? { on: push.done.on } : { since: push.done.since, orders: 0 }),
      ago: 0,
    }),
  });

/** So the server doesn't clear it from here later. If it never hears, that is harmless. */
async function gone(push) {
  if (!push?.reminderId) return;
  await fetch(`/api/reminders/${push.reminderId}/gone`, {
    method: 'POST',
    signal: AbortSignal.timeout(PATIENCE_TO_TELL_MS),
  }).catch(() => undefined);
}

/** True if it is showing again. If the server can't be told, the reminder comes straight back rather than being lost. */
async function tell(push, failed, url, options) {
  try {
    const reply = await fetch(url, {
      ...options,
      method: 'POST',
      signal: AbortSignal.timeout(PATIENCE_TO_TELL_MS),
    });
    if (reply.status === 409) {
      await show(push, 'It stops mattering before then.');
      return true;
    }
    if (reply.status === 401) {
      // Nothing on it can work any more.
      const { title, body, tag } = push;
      await show({ title, body, tag }, `${failed}: this device is signed out of Orbit.`);
      return true;
    }
    if (!reply.ok) throw new Error(`The server answered ${reply.status}`);
  } catch {
    await show(push, `${failed}: Orbit can't be reached.`);
    return true;
  }
}

async function open() {
  const [tab] = await self.clients.matchAll({ type: 'window', includeUncontrolled: true });
  return tab ? tab.focus() : self.clients.openWindow('/');
}

/**
 * What another app shared, such as the words of an order email. It is left where only the app on this
 * phone can read it, and never reaches the server or its log.
 */
async function shared(request) {
  try {
    const form = await request.formData();
    const text = ['title', 'text', 'url'].map((name) => form.get(name) ?? '').join('\n');
    await (await caches.open('orbit-shared')).put('/shared', new Response(text));
    return Response.redirect('/?shared', 303);
  } catch {
    return Response.redirect('/', 303);
  }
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
