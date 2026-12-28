// Sets up a new Orbit as the invented sample household (AGENTS.md), for trying things out.
// Usage: node scripts/sample.ts <address> <setup code>
import { randomUUID } from 'node:crypto';

const [address, code] = process.argv.slice(2);
let cookie = '';

async function send(method: string, path: string, body: object): Promise<Response> {
  const reply = await fetch(`${address}/api${path}`, {
    method,
    headers: { 'content-type': 'application/json', cookie },
    body: JSON.stringify(body),
  });
  if (!reply.ok) throw new Error(`${method} ${path} answered ${reply.status}`);
  return reply;
}

const made = await send('POST', '/setup', {
  code,
  personName: 'Alex',
  householdName: 'Sample House',
  timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
});
cookie = made.headers.getSetCookie()[0]?.split(';')[0] ?? '';
const session = await (await fetch(`${address}/api/session`, { headers: { cookie } })).json();
const home = `/households/${session.households[0].id}`;

/** Lasts and leads are in days. */
async function item(name: string, lasts: number, leads: number, gotIt = false) {
  const [id, lowId] = [randomUUID(), randomUUID()];
  await send('POST', `${home}/items`, { id, name, lowId, ago: 0 });
  await send('PUT', `${home}/items/${id}/lead-time`, { days: leads, ago: 0 });
  await send('PUT', `${home}/running-low/${lowId}/lasts`, { days: lasts, ago: 0 });
  if (gotIt) await send('PUT', `${home}/running-low/${lowId}/got-it`, { ago: 0 });
}
await item('Cat litter', 3, 3); // Order today.
await item('Cat treatment', 7, 3); // Order within the week.
await item('Tea', 21, 7); // Coming up.
await item('Dish soap', 7, 0, true); // Known, but not low.
