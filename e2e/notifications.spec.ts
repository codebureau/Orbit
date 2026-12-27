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

interface Shown extends Notification {
  actions: { action: string; title: string }[];
}
/** What the service worker has, as the tests need it. */
interface Worker {
  registration: ServiceWorkerRegistration;
  fetch: (url: string, options?: { method?: string }) => Promise<Response>;
  asked: string[];
  dispatchEvent(event: Event): boolean;
  PushEvent: new (type: string, init: { data: string }) => Event;
  NotificationEvent: new (
    type: string,
    init: { notification: Notification; action: string },
  ) => Event;
}

async function theWorker(page: Page) {
  await page.context().grantPermissions(['notifications']);
  await page.goto('/');
  await page.evaluate(() => navigator.serviceWorker.ready);
  const [worker] = page.context().serviceWorkers();
  if (!worker) throw new Error('No service worker');
  return {
    push: (title: string, tag: string, reminderId?: string) =>
      worker.evaluate(
        (data) => {
          const self = globalThis as unknown as Worker;
          self.dispatchEvent(new self.PushEvent('push', { data }));
        },
        JSON.stringify({ title, body: 'Runs out about Sunday.', tag, reminderId }),
      ),
    shown: () =>
      worker.evaluate(async () => {
        const { registration } = globalThis as unknown as Worker;
        const all = (await registration.getNotifications()) as Shown[];
        return all.map(({ title, body, actions }) => ({
          title,
          body,
          actions: actions.map((a) => a.title),
        }));
      }),
    /** Presses Remind me later, with the server answering like this. Returns what it was asked. */
    later: (status: number) =>
      worker.evaluate(async (status) => {
        const self = globalThis as unknown as Worker;
        self.asked = [];
        self.fetch = async (url, options) => {
          self.asked.push(`${options?.method} ${url}`);
          return new Response(null, { status });
        };
        const [notification] = await self.registration.getNotifications();
        if (!notification) throw new Error('Nothing is showing');
        self.dispatchEvent(
          new self.NotificationEvent('notificationclick', { notification, action: 'later' }),
        );
        return self.asked;
      }, status),
  };
}

test('the phone shows what it is sent, and a repeat replaces the first', async ({ page }) => {
  const { push, shown } = await theWorker(page);
  await push('Tea: order today', 'summary home', 'a-reminder');
  await expect.poll(shown).toEqual([
    {
      title: 'Tea: order today',
      body: 'Runs out about Sunday.',
      actions: ['Remind me in 2 hours'],
    },
  ]);
  await push('2 things need you', 'summary home', 'another');
  await expect.poll(async () => (await shown()).map((n) => n.title)).toEqual(['2 things need you']);
  await push('This was a test', 'test');
  await expect.poll(async () => (await shown()).length).toBe(2);
  expect((await shown()).find((n) => n.title === 'This was a test')?.actions).toEqual([]);
});

test('Remind me later tells the server, and comes straight back if it cannot', async ({ page }) => {
  const { push, shown, later } = await theWorker(page);
  await push('Last day for Tea', 'nudge tea', 'a-reminder');
  await expect.poll(async () => (await shown()).length).toBe(1);
  expect(await later(502)).toEqual(['POST /api/reminders/a-reminder/later']);
  await expect.poll(async () => (await shown())[0]?.body).toContain("Couldn't put this off");
  expect(await later(204)).toHaveLength(1);
  await expect.poll(shown).toEqual([]);
});
