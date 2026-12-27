import { expect, type Page, test } from '@playwright/test';

/** Test browsers have no push service, so give them a pretend subscription. */
async function pretendPush(page: Page) {
  await page.addInitScript(() => {
    const subscription = {
      endpoint: 'https://fcm.googleapis.com/fcm/send/example',
      toJSON: () => ({
        endpoint: 'https://fcm.googleapis.com/fcm/send/example',
        keys: { p256dh: 'key', auth: 'auth' },
      }),
      unsubscribe: async () => sessionStorage.removeItem('pushed'),
    };
    const get = async () => (sessionStorage.getItem('pushed') ? subscription : null);
    Object.assign(PushManager.prototype, {
      getSubscription: get,
      subscribe: async () => {
        sessionStorage.setItem('pushed', '1');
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
  /** What the browser did with it: 'shown', or why not. */
  result: string;
}
/** What the service worker has, as the tests need it. */
interface Worker {
  registration: ServiceWorkerRegistration;
  fetch: (url: string, options?: { method?: string }) => Promise<Response>;
  shown: Shown[];
  asked: string[];
  closed: number;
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
    registration.showNotification = async (title, options = {}) => {
      const { body = '', tag = '' } = options;
      const actions = (options as { actions?: { title: string }[] }).actions ?? [];
      const result = await real(title, options).then(() => 'shown', String);
      self.shown.push({ title, body, tag, actions: actions.map((a) => a.title), result });
    };
  });
  return {
    push: (title: string, tag: string, reminderId?: string) =>
      worker.evaluate(
        (data) => {
          const self = globalThis as unknown as Worker;
          self.dispatchEvent(new self.PushEvent('push', { data }));
        },
        JSON.stringify({ title, body: 'Runs out about Sunday.', tag, reminderId }),
      ),
    shown: () => worker.evaluate(() => (globalThis as unknown as Worker).shown),
    /** Presses Remind me later, with the server answering like this. */
    later: (status: number) =>
      worker.evaluate((status) => {
        const self = globalThis as unknown as Worker;
        self.fetch = async (url, options) => {
          self.asked.push(`${options?.method} ${url}`);
          return new Response(null, { status });
        };
        const data = {
          title: 'Last day for Tea',
          body: 'Order today.',
          tag: 'nudge tea',
          reminderId: 'a-reminder',
        };
        const notification = { data, close: () => self.closed++ };
        const click = new Event('notificationclick');
        self.dispatchEvent(
          Object.assign(click, { action: 'later', notification, waitUntil: () => {} }),
        );
      }, status),
    did: () =>
      worker.evaluate(() => {
        const { asked, closed } = globalThis as unknown as Worker;
        return { asked, closed };
      }),
  };
}

test('the phone shows what it is sent, and only a reminder can be put off', async ({ page }) => {
  const { push, shown } = await theWorker(page);
  await push('Tea: order today', 'summary home', 'a-reminder');
  await expect.poll(shown).toEqual([
    {
      title: 'Tea: order today',
      body: 'Runs out about Sunday.',
      tag: 'summary home',
      actions: ['Remind me in 2 hours'],
      result: 'shown',
    },
  ]);
  await push('This was a test', 'test');
  await expect.poll(async () => (await shown())[1]).toMatchObject({ actions: [], result: 'shown' });
});

test('Remind me later tells the server, and comes straight back if it cannot', async ({ page }) => {
  const { later, did, shown } = await theWorker(page);
  await later(204);
  const asked = 'POST /api/reminders/a-reminder/later';
  await expect.poll(did).toEqual({ asked: [asked], closed: 1 });
  await later(502);
  await expect.poll(did).toEqual({ asked: [asked, asked], closed: 2 });
  await expect.poll(async () => (await shown()).length).toBe(1);
  expect((await shown())[0]).toMatchObject({
    title: 'Last day for Tea',
    body: expect.stringContaining("Couldn't put this off"),
    actions: ['Remind me in 2 hours'],
    result: 'shown',
  });
});
