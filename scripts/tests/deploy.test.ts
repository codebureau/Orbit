import { expect, test } from 'vitest';
import { Deployer, type Host, quote, readTarget } from '../deploy.ts';
import type { Result } from '../shell.ts';

const target = readTarget(`
DEPLOY_SSH=alex@server.example
DEPLOY_FOLDER=/srv/orbit
ORBIT_PUSH_CONTACT=https://example.com
`);
const BACKUP = 'orbit-20260302T070000Z-schema4.sqlite';
const ok = (out = ''): Result => ({ code: 0, out, err: '' });
const fail = (err: string, code = 1): Result => ({ code, out: '', err });

/** A pretend server. `answers` replaces what happens to commands containing the text. */
function server(answers: Record<string, () => Result> = {}) {
  const ran: string[] = [];
  const said: string[] = [];
  const input: string[] = [];
  let running = { version: 'v0.1.0', commit: 'aaa' };
  const host: Host = (argv, options) => {
    const line = argv.join(' ');
    ran.push(line);
    if (options?.input) input.push(options.input);
    for (const [text, answer] of Object.entries(answers)) if (line.includes(text)) return answer();
    if (line.includes('rev-parse')) return ok('bbb');
    if (line.includes('/health')) return ok(JSON.stringify({ status: 'ok', ...running }));
    if (line.includes('backup.ts')) return ok(`Backed up to ${BACKUP}`);
    if (line.includes(' up ')) running = { version: 'v0.2.0', commit: 'bbb' };
    return ok();
  };
  const deployer = new Deployer(target, host, (text) => said.push(text), 0);
  const at = (text: string) => ran.findIndex((line) => line.includes(text));
  return { deployer, ran, said, input, at };
}

test('it refuses to start while the settings are unfinished, naming each one', () => {
  expect(() => readTarget('DEPLOY_SSH=<user>@<server-name>\n')).toThrow(
    /DEPLOY_FOLDER, DEPLOY_SSH/,
  );
  expect(() => readTarget('DEPLOY_SSH=a@b\nDEPLOY_FOLDER=orbit')).toThrow(/full path/);
});

test('it backs up after building and before the running app is touched', async () => {
  const { deployer, ran, said, input, at } = server();
  await deployer.deploy('v0.2.0');
  expect(at('git checkout')).toBeLessThan(at(' build'));
  expect(at(' build')).toBeLessThan(at('backup.ts'));
  expect(at('backup.ts')).toBeLessThan(at(' up '));
  expect(input[0]).toBe(
    'ORBIT_PUSH_CONTACT=https://example.com\nCOMPOSE_PROJECT_NAME=orbit\nORBIT_VERSION=v0.2.0\nORBIT_COMMIT=bbb\n',
  );
  expect(said.join('\n')).toContain('v0.2.0 is running. To go back: npm run deploy v0.1.0');
  expect(ran.every((line) => !line.includes('down'))).toBe(true);
});

test.each([
  ['test -d', () => fail('')],
  ['git status', () => ok(' M server/src/main.ts')],
  ['git fetch', () => fail('would clobber existing tag')],
  [' build', () => fail('')],
  ['backup.ts', () => fail('disk full')],
  ['backup.ts', () => ({ code: 3, out: "This release can't read the database.", err: '' })],
])('if %s goes wrong, the running app is left alone', async (step, answer) => {
  const { deployer, at } = server({ [step]: answer });
  await expect(deployer.deploy('v0.2.0')).rejects.toThrow();
  expect(at(' up ')).toBe(-1);
  expect(at(' stop ')).toBe(-1);
});

test('only a release can be deployed', async () => {
  const { deployer, ran } = server();
  for (const wrong of ['', 'main', 'v1.2', '--upload-pack=x', 'v1.2.3 ; ls']) {
    await expect(deployer.deploy(wrong)).rejects.toThrow(/not a release/);
  }
  expect(ran).toEqual([]);
});

test('it is not finished until that exact release answers', async () => {
  const { deployer } = server({ ' up ': () => ok() });
  await expect(deployer.deploy('v0.2.0')).rejects.toThrow(/v0.1.0 \(aaa\) is[\s\S]*To go back/);
});

test('restoring stops Orbit first, and starts it again as it was if it fails', async () => {
  const good = server();
  await good.deployer.restore('v0.2.0', BACKUP);
  expect(good.at('backup.ts')).toBeLessThan(good.at(' stop '));
  expect(good.at(' stop ')).toBeLessThan(good.at(`restore.ts ${BACKUP}`));
  expect(good.at('restore.ts')).toBeLessThan(good.at(' up '));

  const bad = server({ 'restore.ts': () => fail('There is no backup called that') });
  await expect(bad.deployer.restore('v0.2.0', BACKUP)).rejects.toThrow(/no backup called/);
  expect(bad.at(' start ')).toBeGreaterThan(bad.at('restore.ts'));
  expect(bad.at(' up ')).toBe(-1);
  await expect(bad.deployer.restore('v0.2.0', '../../etc')).rejects.toThrow(/not the name/);
});

test('a new server is told its setup code', async () => {
  const { deployer, said } = server({ ' logs ': () => ok('Setup code: ABCD-2345') });
  await deployer.deploy('v0.2.0');
  expect(said.at(-1)).toContain('ABCD-2345');
});

const tailnet = (serving: object) => ({
  'tailscale status': () =>
    ok(JSON.stringify({ Self: { DNSName: 'server.example-tailnet.ts.net.' } })),
  'serve status': () => ok(JSON.stringify(serving)),
});
const AT = 'server.example-tailnet.ts.net:8460';

test('the HTTPS address never replaces another app’s, or one open to the internet', () => {
  const fresh = server(tailnet({ TCP: { 443: { HTTPS: true } } }));
  fresh.deployer.https();
  expect(fresh.at('serve --bg --https=8460 http://127.0.0.1:8460')).toBeGreaterThan(0);
  expect(fresh.said.at(-1)).toContain(`https://${AT}`);

  const web = (to: string) => ({
    TCP: { 8460: { HTTPS: true } },
    Web: { [AT]: { Handlers: { '/': { Proxy: to } } } },
  });
  server(tailnet(web('http://127.0.0.1:8460'))).deployer.https();
  for (const serving of [
    web('http://127.0.0.1:9000'),
    { ...web('http://127.0.0.1:8460'), AllowFunnel: { [AT]: true } },
  ]) {
    const taken = server(tailnet(serving));
    expect(() => taken.deployer.https()).toThrow(/already uses|whole internet/);
    expect(taken.at('--bg')).toBe(-1);
  }
});

test('nothing in a command is read as something else by the server', () => {
  expect(quote('git')).toBe('git');
  expect(quote("a'b; $(ls)")).toBe(`'a'"'"'b; $(ls)'`);
  expect(quote('')).toBe("''");
});
