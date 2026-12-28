import { createHash } from 'node:crypto';
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { expect, test } from 'vitest';
import { takeBackup } from '../../server/src/backups.ts';
import { openDb } from '../../server/src/db.ts';
import { DAILY } from '../daily.ts';
import {
  Deployer,
  type Host,
  makeRelease,
  quote,
  readTarget,
  removeOldCopies,
  runUnseen,
} from '../deploy.ts';
import { must, type Result } from '../shell.ts';

const target = readTarget(`
DEPLOY_SSH=alex@server.example
DEPLOY_FOLDER=/srv/orbit
ORBIT_PUSH_CONTACT=https://example.com
`);
const BACKUP = 'orbit-20260302T070000Z-schema4.sqlite';
const ok = (out = ''): Result => ({ code: 0, out, err: '' });
const fail = (err: string, code = 1): Result => ({ code, out: '', err });

/** How the server sends a file: its checksum, then what is in it. */
const sent = (file: Buffer, whole = file) =>
  ok(
    `${createHash('sha256').update(whole).digest('hex')}  /data/backups/x\n${file.toString('base64').replace(/.{76}/g, '$&\n')}`,
  );

/** A pretend server. `answers` replaces what happens to commands containing the text. */
function server(answers: Record<string, () => Result> = {}) {
  const ran: string[] = [];
  const said: string[] = [];
  const input: string[] = [];
  const shown: string[] = [];
  let running = { version: 'v0.1.0', commit: 'aaa' };
  const host: Host = (argv, options) => {
    const line = argv.join(' ');
    ran.push(line);
    if (options?.input) input.push(options.input);
    if (options?.show) shown.push(line);
    for (const [text, answer] of Object.entries(answers)) if (line.includes(text)) return answer();
    if (line.includes('rev-parse')) return ok('bbb');
    if (line.includes('/health')) return ok(JSON.stringify({ status: 'ok', ...running }));
    if (line.includes('backup.ts')) return ok(`Backed up to ${BACKUP}`);
    if (line.includes(' up ')) running = { version: 'v0.2.0', commit: 'bbb' };
    return ok();
  };
  const deployer = new Deployer(target, host, (text) => said.push(text), 0);
  const at = (text: string) => ran.findIndex((line) => line.includes(text));
  return { deployer, ran, said, input, shown, at };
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
  expect(said.join('\n')).toContain('v0.2.0 is running. To go back: deploy v0.1.0');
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

test('setting up fills an empty folder, and says how to make one it is not allowed to', () => {
  const empty = server({ 'test -e /srv/orbit/.git': () => fail('') });
  empty.deployer.setUp();
  expect(empty.at('git clone')).toBeGreaterThan(0);

  const there = server();
  there.deployer.setUp();
  expect(there.at('git clone')).toBe(-1);

  const refused = server({
    'test -e': () => fail(''),
    'git clone': () => fail("could not create work tree dir '/srv/orbit': Permission denied", 128),
  });
  expect(() => refused.deployer.setUp()).toThrow(/sudo install -d -o "\$USER" \/srv\/orbit/);
});

test('setting up refuses a port another app uses, but not one Orbit already has', () => {
  const listening = (port: number) => () =>
    ok(`LISTEN 0 4096 127.0.0.1:18460 0.0.0.0:*\nLISTEN 0 4096 0.0.0.0:${port} 0.0.0.0:*`);
  const setUp = (port: number, running: boolean) =>
    server({
      'ss -ltnH': listening(port),
      ...(running ? {} : { '/health': () => fail('no such service') }),
    }).deployer.setUp();
  expect(() => setUp(8460, false)).toThrow(/ORBIT_PUBLISH_PORT/);
  setUp(8843, false);
  setUp(8460, true);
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

test('a backup is brought here whole, and only said to be good once it has been restored', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-'));
  try {
    openDb(join(dir, 'server')).close();
    const made = takeBackup(join(dir, 'server'), new Date('2026-03-02T07:00:00Z'))?.name ?? '';
    const file = readFileSync(join(dir, 'server', 'backups', made));
    const here = join(dir, 'here');
    const answers = {
      'backup.ts': () => ok(`Backed up to ${made}`),
      base64: () => sent(file),
    };
    const good = server(answers);
    good.deployer.backup(here);
    expect(readFileSync(join(here, made)).equals(file)).toBe(true);
    expect(good.said.join()).toContain('Tested by restoring it');
    expect(good.at(' stop ')).toBe(-1);

    const cut = server({ ...answers, base64: () => sent(file.subarray(0, -9), file) });
    rmSync(join(here, made));
    expect(() => cut.deployer.backup(here)).toThrow(/can't be restored/);
    // It isn't left there looking like a good one.
    expect(readdirSync(here)).toEqual([]);
    const newer = made.replace(/schema\d+/, 'schema999');
    const path = join(dir, 'newer.sqlite');
    writeFileSync(path, file);
    const db = new DatabaseSync(path);
    db.exec('PRAGMA user_version = 999');
    db.close();
    const ahead = server({
      'backup.ts': () => ok(`Backed up to ${newer}`),
      base64: () => sent(readFileSync(path)),
    });
    ahead.deployer.backup(here);
    expect(ahead.said.join()).toContain('not tested');
    expect(readdirSync(here)).toEqual([newer]);
    rmSync(join(here, newer));
    const damaged = {
      'backup.ts': () => ok(`Backed up to ${newer}`),
      base64: () => sent(Buffer.from('?')),
    };
    expect(() => server(damaged).deployer.backup(here)).toThrow(/can't be restored/);
    // Nothing at all is a sound database too.
    const empty = server({ ...answers, base64: () => sent(Buffer.alloc(0)) });
    expect(() => empty.deployer.backup(here)).toThrow(/not what its name says/);
    expect(readdirSync(here)).toEqual([]);
    const lost = server({ ...answers, base64: () => fail('no such file') });
    expect(() => lost.deployer.backup(join(dir, 'none'))).toThrow(/no such file/);
    expect(readdirSync(join(dir, 'none'))).toEqual([]);
  } finally {
    rmSync(dir, { recursive: true });
  }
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
  // It may ask for something, and would otherwise seem to hang.
  expect(fresh.shown).toEqual([expect.stringContaining('tailscale serve --bg')]);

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

// Slow, because it runs Git for real many times.
test('a new version is made from the latest main, whatever is checked out here', {
  timeout: 30_000,
}, () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-'));
  const git = (cwd: string, ...args: string[]) =>
    must(['git', '-c', 'user.name=Alex', '-c', 'user.email=alex@example.com', ...args], { cwd });
  const [origin, here, there] = [join(dir, 'origin'), join(dir, 'here'), join(dir, 'there')];
  try {
    git(dir, 'init', '-q', '--bare', '-b', 'main', origin);
    git(dir, 'clone', '-q', origin, there);
    git(there, 'commit', '-q', '--allow-empty', '-m', 'One');
    git(there, 'push', '-q', 'origin', 'HEAD:main');
    git(dir, 'clone', '-q', origin, here);
    git(here, 'switch', '-q', '-c', 'old-work');
    git(there, 'commit', '-q', '--allow-empty', '-m', 'Two');
    git(there, 'push', '-q', 'origin', 'HEAD:main');

    const said: string[] = [];
    const make = (tag: string) => makeRelease(tag, here, (text) => said.push(text));
    make('v0.9.0');
    expect(said[0]).toMatch(/v0.9.0 from the latest main: \w+ Two/);
    const released = git(origin, 'rev-parse', 'v0.9.0');
    expect(released).toBe(git(there, 'rev-parse', 'HEAD'));

    // Later work never changes a release that exists.
    git(there, 'commit', '-q', '--allow-empty', '-m', 'Three');
    git(there, 'push', '-q', 'origin', 'HEAD:main');
    make('v0.9.0');
    expect(git(origin, 'rev-parse', 'v0.9.0')).toBe(released);
    make('v0.10.0-rc1');
    make('v0.10.0');
    for (const wrong of ['v0.8.0', 'v0.9.1', 'v0.10.0-rc2', 'main']) {
      expect(() => make(wrong), wrong).toThrow(/must come after|not a release/);
    }
    expect(git(origin, 'tag').split('\n').sort()).toEqual(['v0.10.0', 'v0.10.0-rc1', 'v0.9.0']);
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the daily copy brings the newest the server has, once a day, and never makes one', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-'));
  try {
    openDb(join(dir, 'server')).close();
    const store = join(dir, 'server', 'backups');
    const at = (day: number, hour = 7) => new Date(Date.UTC(2026, 2, day, hour));
    const older = takeBackup(join(dir, 'server'), at(1))?.name ?? '';
    const newest = takeBackup(join(dir, 'server'), at(2))?.name ?? '';
    const here = join(dir, 'here');
    const copying = (more = {}) =>
      server({
        ' ls ': () => ok(readdirSync(store).join('\n')),
        base64: () => sent(readFileSync(join(store, newest))),
        ...more,
      });
    // A drive or cloud folder that has gone isn't quietly replaced.
    expect(() => copying().deployer.copyIfDue(here, at(2, 9))).toThrow(/not there/);
    mkdirSync(here);
    const first = copying({ 'copied.ts': () => fail('no such script') });
    expect(first.deployer.copyIfDue(here, at(2, 9))).toBe(true);
    expect(readdirSync(here)).toEqual([newest]);
    expect(first.at(older)).toBe(-1);
    expect(first.at('backup.ts')).toBe(-1);
    expect(first.said.at(-1)).toContain('could not be told');
    // An hour later it doesn't even ask.
    const again = copying();
    expect(again.deployer.copyIfDue(here, at(2, 10))).toBe(false);
    expect(again.ran).toEqual([]);
    // The next day there is nothing newer yet, but Orbit hears about the one it has.
    const next = copying();
    expect(next.deployer.copyIfDue(here, at(3, 8))).toBe(true);
    expect(next.at('base64')).toBe(-1);
    expect(next.at(`copied.ts ${newest}`)).toBeGreaterThan(-1);
    expect(next.said.join()).toContain('nothing newer');
    // One that has gone bad here is brought again, and what a cut-short run left is cleared.
    writeFileSync(join(here, newest), 'bad');
    writeFileSync(join(here, `${older}.part`), '');
    utimesSync(join(here, `${older}.part`), at(1), at(1));
    // Another run may be writing this one now.
    const busy = `${older.replace('T07', 'T08')}.part`;
    writeFileSync(join(here, busy), '');
    writeFileSync(join(here, 'film.part'), '');
    const mended = copying();
    mended.deployer.copyIfDue(here, at(3, 8));
    expect(readFileSync(join(here, newest)).length).toBeGreaterThan(3);
    expect(readdirSync(here).sort()).toEqual(['film.part', busy, newest].sort());
    expect(() => copying().deployer.copyIfDue(here, new Date(0))).toThrow(/Check the clock here/);
    expect(() => server({ ' ls ': () => ok('') }).deployer.copyIfDue(here, at(3, 8))).toThrow(
      /no backups/,
    );
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('a backup dated in the future, or named by someone, never hides newer ones', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-'));
  try {
    openDb(join(dir, 'server')).close();
    const store = join(dir, 'server', 'backups');
    const at = (day: number, year = 2026) => new Date(Date.UTC(year, 2, day, 7));
    const ahead = takeBackup(join(dir, 'server'), at(1, 2027))?.name ?? '';
    const real = takeBackup(join(dir, 'server'), at(2))?.name ?? '';
    const file = readFileSync(join(store, real));
    const here = join(dir, 'here');
    mkdirSync(here);
    writeFileSync(join(here, ahead), file);
    const { deployer, at: ran } = server({
      ' ls ': () => ok([...readdirSync(store), 'orbit-old.sqlite'].join('\n')),
      base64: () => sent(file),
    });
    deployer.copyIfDue(here, at(2));
    expect(readdirSync(here).sort()).toEqual([real, ahead]);
    expect(ran(`copied.ts ${real}`)).toBeGreaterThan(-1);
  } finally {
    rmSync(dir, { recursive: true });
  }
});

test('stopping copies works when the server has gone', () => {
  const gone = server({
    'copied.ts': () => {
      throw new Error('Could not reach the server.');
    },
  });
  expect(gone.deployer.noteCopied('stopped')).toBe(false);
  expect(gone.said.join()).toContain('Could not reach the server.');
  const off = server({ 'copied.ts': () => fail('service "orbit" is not running') });
  expect(off.deployer.noteCopied('stopped')).toBe(false);
  expect(off.said.join()).toContain('is not running');
});

test('an older release refuses what the daily task asks for, rather than backing up', () => {
  // Those before v0.6 back up for anything after `backup`.
  expect(DAILY).not.toMatch(/^(backup|restore|https|setup)/);
  expect(() => makeRelease(DAILY, '.', () => {})).toThrow(/not a release/);
});

test('whatever stops the daily copy is written down', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-'));
  try {
    runUnseen(dir, () => {
      throw new Error('Fill these in first');
    });
    expect(process.exitCode).toBe(1);
    const log = () => readFileSync(join(dir, 'private', 'backup.log'), 'utf8');
    expect(log()).toContain('Fill these in first');
    // Nothing due leaves the last result to be read.
    runUnseen(dir, () => false);
    expect(log()).toContain('Fill these in first');
  } finally {
    process.exitCode = 0;
    rmSync(dir, { recursive: true });
  }
});

test('a month of copies is kept, then the last of each month, and nothing else is touched', () => {
  const dir = mkdtempSync(join(tmpdir(), 'orbit-'));
  try {
    const name = (month: number, day: number) =>
      `orbit-${new Date(Date.UTC(2026, month, day)).toISOString().slice(0, 10).replaceAll('-', '')}T070000Z-schema18.sqlite`;
    for (let n = 0; n < 100; n++) writeFileSync(join(dir, name(0, 1 + n)), '');
    const others = [
      'notes.txt',
      'orbit-photo.sqlite',
      name(0, 5).replace('.sqlite', '-before-the-move.sqlite'),
      'orbit-20259999T999999Z-schema18.sqlite',
    ];
    for (const other of others) writeFileSync(join(dir, other), '');
    removeOldCopies(dir);
    const left = readdirSync(dir);
    // 100 days end on 10 April.
    expect(left).toHaveLength(30 + 2 + others.length);
    expect(left).toEqual(expect.arrayContaining([name(0, 31), name(1, 28), name(3, 10)]));
    expect(left).toEqual(expect.arrayContaining(others));
    expect(left).not.toContain(name(1, 27));
  } finally {
    rmSync(dir, { recursive: true });
  }
});
