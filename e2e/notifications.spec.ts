import { expect, type Page, test } from '@playwright/test';

/** Test browsers have no push service, so give them a pretend subscription. */
async function pretendPush(page: Page) {
  await page.addInitScript(() => {
    const bytes = (text: string) =>
      Uint8Array.from(atob(text.replaceAll('-', '+').replaceAll('_', '/')), (c) => c.charCodeAt(0));
    const subscription = {
      get options() {
        return { applicationServerKey: bytes(sessionStorage.getItem('pushed') ?? '').buffer };
      },
      endpoint: 'https://fcm.googleapis.com/fcm/send/example',
      toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/fcm/send/example',
        keys: { p256dh: 'k'.repeat(87), auth: 'a'.repeat(22) },
      }),
      unsubscribe: async () => sessionStorage.removeItem('pushed'),
    };
    const get = async () => (sessionStorage.getItem('pushed') ? subscription : null);
    Object.assign(PushManager.prototype, {
      getSubscription: get,
      subscribe: async (options: { applicationServerKey: string }) => {
        sessionStorage.setItem('pushed', options.applicationServerKey);
        return subscription;
      },
    });
  });
}

test('they can be turned on, tried and turned off', async ({ page, context }, info) => {
  await context.grantPermissions(['notifications']);
  await pretendPush(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Alex' }).click();
  const section = page.getByRole('region', { name: 'Notifications on this device' });
  await section.getByRole('button', { name: 'Turn on' }).click();
  await section.getByRole('button', { name: 'Send a test' }).click();
  await expect(section.getByRole('status')).toContainText('Lock your phone now');
  await page.screenshot({ path: info.outputPath('notifications.png'), animations: 'disabled' });

  await page.reload();
  await page.getByRole('button', { name: 'Alex' }).click();
  await section.getByRole('button', { name: 'Turn off' }).click();
  await expect(section.getByRole('button', { name: 'Turn on' })).toBeVisible();
});

interface Shown {
  title: string;
  body: string;
  tag: string;
  actions: string[];
  renotify: boolean;
  silent: boolean;
  /** What the browser did with it: 'shown', or why not. */
  result: string;
}
/** What the service worker has, as the tests need it. */
interface Worker {
  registration: ServiceWorkerRegistration;
  fetch: (url: string, options?: RequestInit) => Promise<Response>;
  shown: Shown[];
  asked: string[];
  /** What was sent with the last one. */
  body?: unknown;
  closed: number;
  /** The reminder already showing, if any. */
  earlier?: string;
  dispatchEvent(event: Event): boolean;
  PushEvent: new (type: string, init: { data: string }) => Event;
}

/**
 * Notes each notification as the browser accepts it. Asking the browser which are showing is not
 * reliable: on Linux it sometimes forgets one if asked while it is still putting it up.
 */
async function theWorker(page: Page) {
  await page.context().grantPermissions(['notifications']);
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  const [worker] = page.context().serviceWorkers();
  if (!worker) throw new Error('No service worker');
  await worker.evaluate(() => {
    const self = globalThis as unknown as Worker;
    const { registration } = self;
    const real = registration.showNotification.bind(registration);
    Object.assign(self, { shown: [], asked: [], closed: 0 });
    registration.getNotifications = async () =>
      self.earlier ? [{ data: { reminderId: self.earlier } } as Notification] : [];
    registration.showNotification = async (title, options = {}) => {
      const { body = '', tag = '', silent } = options;
      const { renotify = false } = options as { renotify?: boolean };
      const actions = (options as { actions?: { title: string }[] }).actions ?? [];
      const result = await real(title, options).then(() => 'shown', String);
      self.shown.push({
        title,
        body,
        tag,
        renotify,
        silent: silent === true,
        actions: actions.map((a) => a.title),
        result,
      });
    };
  });
  return {
    push: (title: string, tag: string, reminderId?: string, earlier?: string) =>
      worker.evaluate(
        ({ data, earlier }) => {
          const self = globalThis as unknown as Worker;
          self.earlier = earlier;
          self.dispatchEvent(new self.PushEvent('push', { data }));
        },
        {
          data: JSON.stringify({ title, body: 'Runs out about Sunday.', tag, reminderId }),
          earlier,
        },
      ),
    quietly: (title: string, tag: string) =>
      worker.evaluate(
        (data) => {
          const self = globalThis as unknown as Worker;
          self.dispatchEvent(new self.PushEvent('push', { data }));
        },
        JSON.stringify({ title, body: '', tag, silent: true }),
      ),
    replace: (earlier?: string) =>
      worker.evaluate((earlier) => {
        const self = globalThis as unknown as Worker;
        self.earlier = earlier;
        const push = { title: 'Bins: done', body: '', tag: 'routine bins', over: true };
        self.dispatchEvent(new self.PushEvent('push', { data: JSON.stringify(push) }));
      }, earlier),
    swipeAway: () =>
      worker.evaluate(() => {
        const self = globalThis as unknown as Worker;
        self.fetch = async (url, options) => {
          self.asked.push(`${options?.method} ${url}`);
          return new Response(null, { status: 204 });
        };
        const notification = { data: { reminderId: 'a-reminder' } };
        const close = new Event('notificationclose');
        self.dispatchEvent(Object.assign(close, { notification, waitUntil: () => {} }));
      }),
    breakLookup: (how: 'hangs' | 'fails') =>
      worker.evaluate((how) => {
        const { registration } = globalThis as unknown as Worker;
        registration.getNotifications = () =>
          how === 'hangs' ? new Promise(() => {}) : Promise.reject(new Error('Not supported'));
      }, how),
    shown: () => worker.evaluate(() => (globalThis as unknown as Worker).shown),
    /** Presses a button, with the server answering like this, or never for 0. */
    press: (action: 'later' | 'ordered' | 'done', status: number, about = {}) =>
      worker.evaluate(
        ({ action, status, about }) => {
          const self = globalThis as unknown as Worker;
          self.fetch = async (url, options) => {
            self.asked.push(`${options?.method} ${url}`);
            if (options?.body) self.body = options.body;
            if (status === 0) {
              // Never answers, so only giving up ends it.
              await new Promise((_, reject) => {
                options?.signal?.addEventListener('abort', () => reject(new Error('Gave up')));
              });
            }
            return new Response(null, { status });
          };
          const order = {
            url: '/api/orders-here',
            id: 'an-order',
            personId: 'alex',
            label: 'Ordered',
          };
          const done = { url: '/api/done-here', id: 'a-done', on: '2026-03-05', personId: 'alex' };
          const data = {
            ...(action === 'done' ? { done } : { order }),
            title: 'Last day for Tea',
            body: 'Order today.',
            tag: 'nudge tea',
            reminderId: 'a-reminder',
            ...about,
          };
          const notification = { data, close: () => self.closed++ };
          const click = new Event('notificationclick');
          self.dispatchEvent(Object.assign(click, { action, notification, waitUntil: () => {} }));
        },
        { action, status, about },
      ),
    body: () => worker.evaluate(() => (globalThis as unknown as Worker).body),
    did: () =>
      worker.evaluate(() => {
        const { asked, closed } = globalThis as unknown as Worker;
        return { asked, closed };
      }),
  };
}

/** So the server knows it needn't clear it from there. */
const GONE = 'POST /api/reminders/a-reminder/gone';

test('if the server lost its key, opening Orbit turns them on again', async ({ page, context }) => {
  await context.grantPermissions(['notifications']);
  await pretendPush(page);
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  await page.evaluate(() => sessionStorage.setItem('pushed', btoa('an old key')));
  const saved = page.waitForRequest((r) => r.method() === 'PUT' && r.url().endsWith('/api/push'));
  await page.reload();
  await saved;
  const { publicKey } = await (await page.request.get('/api/push')).json();
  expect(await page.evaluate(() => sessionStorage.getItem('pushed'))).toBe(publicKey);
});

test('turning them off works with no connection', async ({ page, context }) => {
  await context.grantPermissions(['notifications']);
  await pretendPush(page);
  await page.goto('/');
  await page.getByRole('button', { name: 'Alex' }).click();
  const section = page.getByRole('region', { name: 'Notifications on this device' });
  await section.getByRole('button', { name: 'Turn on' }).click();
  await expect(section.getByRole('button', { name: 'Turn off' })).toBeVisible();
  await context.setOffline(true);
  await section.getByRole('button', { name: 'Turn off' }).click();
  await expect(section.getByRole('button', { name: 'Turn on' })).toBeVisible();
});

test('the phone shows what it is sent, and only a reminder can be put off', async ({ page }) => {
  const { push, shown } = await theWorker(page);
  await push('Tea: order today', 'summary home', 'a-reminder');
  await expect.poll(shown).toEqual([
    {
      title: 'Tea: order today',
      body: 'Runs out about Sunday.',
      tag: 'summary home',
      actions: ['Remind me in 2 hours'],
      renotify: true,
      silent: false,
      result: 'shown',
    },
  ]);
  await push('This was a test', 'test');
  await expect.poll(async () => (await shown())[1]).toMatchObject({ actions: [], result: 'shown' });
});

test('what needs nothing doing makes no sound, and can’t be put off', async ({ page }) => {
  const { quietly, shown } = await theWorker(page);
  await quietly('Sam got Tea', 'dealt one');
  await expect.poll(shown).toEqual([
    {
      title: 'Sam got Tea',
      body: '',
      tag: 'dealt one',
      actions: [],
      renotify: false,
      silent: true,
      result: 'shown',
    },
  ]);
});

test('only the same reminder sent twice is quiet', async ({ page }) => {
  const { push, shown } = await theWorker(page);
  await push('Tea: order today', 'summary home', 'today', 'today');
  await expect.poll(async () => (await shown())[0]?.renotify).toBe(false);
  await push('Tea: order today', 'summary home', 'today', 'yesterday');
  await expect.poll(async () => (await shown())[1]?.renotify).toBe(true);
});

test('a browser that cannot say what is showing still shows it', async ({ page }) => {
  const { push, shown, breakLookup } = await theWorker(page);
  await breakLookup('hangs');
  await push('Tea: order today', 'summary home', 'today');
  await expect.poll(async () => (await shown()).length).toBe(1);
  await breakLookup('fails');
  await push('Tea: order today', 'summary home', 'today');
  await expect.poll(async () => (await shown()).length).toBe(2);
});

test('Remind me later tells the server, and comes straight back if it cannot', async ({ page }) => {
  const { press, did, shown } = await theWorker(page);
  await press('later', 204);
  const asked = 'POST /api/reminders/a-reminder/later';
  await expect.poll(did).toEqual({ asked: [asked, GONE], closed: 1 });
  await press('later', 502);
  await expect.poll(did).toEqual({ asked: [asked, GONE, asked], closed: 2 });
  await expect.poll(async () => (await shown()).length).toBe(1);
  expect((await shown())[0]).toMatchObject({
    title: 'Last day for Tea',
    body: expect.stringContaining("Couldn't put this off"),
    actions: ['Ordered', 'Remind me in 2 hours'],
    result: 'shown',
  });
});

test('on a device that has been signed out, it says so and offers nothing', async ({ page }) => {
  const { press, shown } = await theWorker(page);
  await press('ordered', 401);
  await expect.poll(async () => (await shown())[0]?.actions).toEqual([]);
  expect((await shown())[0]?.body).toContain('this device is signed out of Orbit');
});

test('Ordered tells the server, and a second try sends the same order', async ({ page }) => {
  const { press, did, shown, body } = await theWorker(page);
  const asked = 'POST /api/orders-here';
  await press('ordered', 502);
  await expect.poll(async () => (await shown()).length).toBe(1);
  expect((await shown())[0]).toMatchObject({
    body: expect.stringContaining("Couldn't record that"),
    actions: ['Ordered', 'Remind me in 2 hours'],
  });
  await press('ordered', 200);
  await expect.poll(did).toEqual({ asked: [asked, asked, GONE], closed: 2 });
  expect(await body()).toBe('{"id":"an-order","ago":0}');
  expect(await shown()).toHaveLength(1);
});

test('Remind me later does not wait for ever for a server that never answers', async ({ page }) => {
  test.setTimeout(20_000);
  const { press, shown } = await theWorker(page);
  await press('later', 0);
  await expect.poll(async () => (await shown()).length, { timeout: 12_000 }).toBe(1);
});

test('Done tells the server which day it was for', async ({ page }) => {
  const { press, did, shown, body } = await theWorker(page);
  await press('done', 502);
  await expect
    .poll(async () => (await shown())[0]?.actions)
    .toEqual(['Done', 'Remind me in 2 hours']);
  await press('done', 200);
  const asked = 'POST /api/done-here';
  await expect.poll(did).toEqual({ asked: [asked, asked, GONE], closed: 2 });
  expect(await body()).toBe('{"id":"a-done","on":"2026-03-05","ago":0}');
});

test('Done for a One-off says what the server needs to know', async ({ page }) => {
  const { press, did, body } = await theWorker(page);
  const done = { url: '/api/got-here', id: 'a-done', since: '2026-03-05', personId: 'alex' };
  await press('done', 200, { done });
  await expect.poll(did).toEqual({ asked: ['POST /api/got-here', GONE], closed: 1 });
  expect(await body()).toBe('{"id":"a-done","since":"2026-03-05","orders":0,"ago":0}');
});

test('putting one off until it no longer matters brings it back, saying so', async ({ page }) => {
  const { press, shown } = await theWorker(page);
  await press('later', 409);
  await expect.poll(async () => (await shown())[0]?.body).toContain('stops mattering before then');
});

test('one that no longer matters is replaced silently, unless it has gone', async ({ page }) => {
  const { replace, shown, swipeAway, did } = await theWorker(page);
  await replace();
  await replace('a-reminder');
  await expect.poll(shown).toEqual([
    {
      title: 'Bins: done',
      body: '',
      tag: 'routine bins',
      actions: [],
      renotify: false,
      silent: true,
      result: 'shown',
    },
  ]);
  await swipeAway();
  await expect.poll(did).toEqual({ asked: [GONE], closed: 0 });
});
