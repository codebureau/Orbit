// Puts a release on the home server, over SSH. See docs/deploy.md.
//
//   deploy\deploy setup v0.1.0              the first time: get the code, then deploy
//   deploy\deploy v0.2.0                    back up, build, start and check
//   deploy\deploy restore v0.1.0 <backup>   go back to a release and its data
//   deploy\deploy backup                    back up, and bring a copy to this computer
//   deploy\deploy backup daily              do that every day by itself (Windows)
//   deploy\deploy backup stop               no longer do that
//   deploy\deploy https                     give phones an HTTPS address, with Tailscale
//
// A version that doesn't exist yet is made from the latest main.
// The server builds from its own copy of the public repo. Its details come from
// deploy/target.local.env, which is never committed.
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join } from 'node:path';
import { parseEnv } from 'node:util';
import { check, madeAt, rehearse, schemaOf } from '../server/src/backups.ts';
import { migrations } from '../server/src/migrations.ts';
import { DAILY, startDaily, stopDaily } from './daily.ts';
import {
  command,
  findSetupCode,
  mainFolder,
  must,
  Problem,
  pause,
  type Result,
  run,
} from './shell.ts';

const TAG = /^v\d+\.\d+\.\d+(-[0-9A-Za-z.]+)?$/;
const BACKUP = /^orbit-[\w-]+\.sqlite$/;
const MADE = /^Backed up to (orbit-[\w-]+-schema(\d+)\.sqlite)$/m;
/** Copies kept here: about a month of daily ones, then the last of each month for good. */
const KEEP_COPIES = 30;
const PART = '.part';
const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const HEALTH =
  "fetch('http://127.0.0.1:8460/health').then(r=>r.text()).then(console.log,e=>{console.error(e.message);process.exit(1)})";

export interface Target {
  ssh: string;
  sshOptions: string[];
  folder: string;
  project: string;
  repo: string;
  httpsPort: string;
  publishPort: string;
  /** Where `deploy backup` puts copies on this computer. */
  backups?: string;
  /** Written to the server's .env for docker compose. */
  settings: Record<string, string>;
}

export function readTarget(text: string): Target {
  const values = parseEnv(text) as Record<string, string>;
  const missing = ['DEPLOY_SSH', 'DEPLOY_FOLDER'].filter((name) => !values[name]);
  const unfilled = Object.keys(values).filter((name) => /<[^>]*>/.test(values[name] ?? ''));
  if (missing.length + unfilled.length > 0) {
    throw new Problem(
      `Fill these in first, in deploy/target.local.env: ${[...missing, ...unfilled].join(', ')}`,
    );
  }
  const folder = values.DEPLOY_FOLDER ?? '';
  if (!folder.startsWith('/'))
    throw new Problem('DEPLOY_FOLDER must be a full path, starting with /');
  return {
    ssh: values.DEPLOY_SSH ?? '',
    sshOptions: (values.DEPLOY_SSH_OPTIONS ?? '').split(' ').filter(Boolean),
    folder,
    project: values.DEPLOY_PROJECT || 'orbit',
    repo: values.DEPLOY_REPO || 'https://github.com/codebureau/Orbit.git',
    httpsPort: values.DEPLOY_HTTPS_PORT || '8460',
    publishPort: values.ORBIT_PUBLISH_PORT || '8460',
    backups: values.DEPLOY_BACKUPS || undefined,
    settings: Object.fromEntries(
      Object.entries(values).filter(([name]) => name.startsWith('ORBIT_')),
    ),
  };
}

/** Whether version `a` is later than `b`. A trial such as v1.0.0-rc1 comes before v1.0.0. */
function isLater(a: string, b: string): boolean {
  const parts = (tag: string) => tag.split(/-(.*)/);
  const [coreA = '', trialA] = parts(a);
  const [coreB = '', trialB] = parts(b);
  const order = coreA.localeCompare(coreB, 'en', { numeric: true });
  if (order !== 0) return order > 0;
  if (!trialA || !trialB) return !trialA && Boolean(trialB);
  return trialA.localeCompare(trialB, 'en', { numeric: true }) > 0;
}

/** Makes the release on GitHub from the latest main, unless it is already there. */
export function makeRelease(tag: string, cwd: string, say: (text: string) => void): void {
  if (!TAG.test(tag)) throw new Problem(`${tag} is not a release. They look like v1.2.3.`);
  const releases = must(['git', 'ls-remote', '--tags', '--refs', 'origin'], { cwd })
    .split('\n')
    .map((line) => line.split('refs/tags/')[1] ?? '')
    .filter((name) => TAG.test(name));
  if (releases.includes(tag)) return;
  const later = releases.find((name) => !isLater(tag, name));
  if (later) throw new Problem(`There is no ${tag}, and a new release must come after ${later}.`);
  must(['git', 'fetch', '--quiet', 'origin', 'main'], { cwd });
  const latest = must(['git', 'log', '-1', '--format=%h %s', 'FETCH_HEAD'], { cwd });
  say(`Making ${tag} from the latest main: ${latest}`);
  must(['git', 'push', '--quiet', 'origin', `FETCH_HEAD^{commit}:refs/tags/${tag}`], { cwd });
}

export interface HostOptions {
  input?: string;
  show?: boolean;
  /** Run outside Orbit's folder, which may not exist yet. */
  anywhere?: boolean;
}
/** Runs one command on the server. */
export type Host = (argv: string[], options?: HostOptions) => Result;

export const quote = (text: string) =>
  /^[\w@%+=:,./-]+$/.test(text) ? text : `'${text.replaceAll("'", `'"'"'`)}'`;

export function sshHost(target: Target): Host {
  return (argv, { anywhere, ...options } = {}) => {
    const wanted = argv.map(quote).join(' ');
    const remote = anywhere ? wanted : `cd ${quote(target.folder)} && ${wanted}`;
    const ssh = ['ssh', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=10', ...target.sshOptions];
    const result = run([...ssh, target.ssh, remote], options);
    // 255 is SSH's own failure, not the command's.
    if (result.code === 255) throw new Problem(`Could not reach the server.\n${result.err}`);
    return result;
  };
}

export class Deployer {
  readonly target: Target;
  readonly host: Host;
  readonly say: (text: string) => void;
  readonly pauseMs: number;

  constructor(target: Target, host: Host, say: (text: string) => void, pauseMs = 1000) {
    this.target = target;
    this.host = host;
    this.say = say;
    this.pauseMs = pauseMs;
  }

  #must(what: string, argv: string[], options?: HostOptions): string {
    const { code, out, err } = this.host(argv, options);
    if (code !== 0) throw new Problem(`${what} failed (${code}).\n${err || out}`.trim());
    return out;
  }

  #compose(...args: string[]): string[] {
    return ['docker', 'compose', '-p', this.target.project, ...args];
  }

  /** Fails if the server can't be reached. */
  hello(): void {
    this.#must('Reaching the server', ['true'], { anywhere: true });
  }

  setUp(): void {
    this.#getReady();
    this.#checkPort();
  }

  /** Other apps may run on the server. Skipped if Orbit itself is what is using the port. */
  #checkPort(): void {
    const { publishPort } = this.target;
    if (this.#health()) return;
    const { out } = this.host(['ss', '-ltnH'], { anywhere: true });
    const inUse = out.split('\n').some((line) => line.split(/\s+/)[3]?.endsWith(`:${publishPort}`));
    if (inUse) {
      throw new Problem(
        `Something else on the server uses port ${publishPort}. Set another ORBIT_PUBLISH_PORT.`,
      );
    }
  }

  #getReady(): void {
    for (const tool of [
      ['git', '--version'],
      ['docker', 'compose', 'version'],
      ['docker', 'info'],
    ]) {
      this.#must(`The server needs Git and Docker. ${tool.join(' ')}`, tool, { anywhere: true });
    }
    const { folder, repo } = this.target;
    if (this.host(['test', '-e', `${folder}/.git`], { anywhere: true }).code === 0) {
      this.say(`Orbit's folder is already on the server.`);
      return;
    }
    this.say('Getting the code ...');
    const got = this.host(['git', 'clone', '--quiet', repo, folder], { anywhere: true });
    if (got.code === 0) return;
    const hint = /permission denied/i.test(got.err)
      ? `\nMake the folder on the server first, then run this again:\n  sudo install -d -o "$USER" ${quote(folder)}`
      : '';
    throw new Problem(`Getting the code failed.\n${got.err}${hint}`);
  }

  /** What /health says, or undefined if Orbit isn't answering. */
  #health(): { version?: string; commit?: string } | undefined {
    const { code, out } = this.host(this.#compose('exec', '-T', 'orbit', 'node', '-e', HEALTH));
    if (code !== 0) return undefined;
    try {
      return JSON.parse(out);
    } catch {
      return undefined;
    }
  }

  async deploy(tag: string): Promise<void> {
    const { previous, commit } = this.#build(tag);
    const { code, text } = this.#backUp();
    if (code === 3) {
      throw new Problem(
        `${text}\n\n${tag} is older than the data. To go back to it and lose later changes:\n` +
          `  deploy restore ${tag} <that backup>\nNothing has changed: Orbit is still running as before.`,
      );
    }
    this.say(text);
    await this.#start(tag, commit, previous, text);
  }

  async restore(tag: string, backup: string): Promise<void> {
    if (!BACKUP.test(backup)) throw new Problem(`${backup} is not the name of a backup.`);
    const { previous, commit } = this.#build(tag);
    // What is there now is kept too, so restoring can itself be undone.
    const text = this.#backUp().text.split('\n')[0] ?? '';
    this.say(text);
    this.#must('Stopping Orbit', this.#compose('stop', 'orbit'));
    const restoring = this.host(this.#once('server/src/restore.ts', backup));
    if (restoring.code !== 0) {
      this.#must('Starting Orbit again', this.#compose('start', 'orbit'));
      throw new Problem(
        `The backup was not restored, and Orbit is running as before.\n${restoring.err || restoring.out}`,
      );
    }
    this.say(restoring.out);
    await this.#start(tag, commit, previous, text);
  }

  /** Makes a backup, brings it here, and proves this copy could be restored. */
  backup(folder: string): string {
    const { text } = this.#backUp();
    const [, name] = MADE.exec(text) ?? [];
    if (!name) throw new Problem(text);
    this.say(`${text.split('\n')[0]}. Copying it here ...`);
    mkdirSync(folder, { recursive: true });
    this.#bring(name, folder);
    return name;
  }

  /**
   * Brings the newest the server has made by itself, unless there is one from the last day here. It
   * never makes one: trying again and again would push the older ones off the server.
   */
  copyIfDue(folder: string, now: Date): boolean {
    // Making it could hide that the drive or cloud folder has gone.
    if (!existsSync(folder)) throw new Problem(`${folder} is not there.`);
    // One dated later than now was made while a clock was wrong, and would hide every newer one.
    const notAhead = (name: string) => (madeAt(name) ?? now) <= now;
    const latest = madeAt(copiesIn(folder).find(notAhead) ?? '');
    if (latest && now.getTime() - latest.getTime() < DAY_MS) return false;
    const list = this.#compose('exec', '-T', 'orbit', 'ls', '/data/backups');
    const names = this.#must('Finding the newest backup', list).split(/\s+/);
    const newest = newestFirst(names).find(notAhead);
    if (!newest) {
      throw new Problem(
        newestFirst(names).length > 0
          ? 'Every backup on the server is dated later than now. Check the clock here, and the one on the server.'
          : 'The server has no backups.',
      );
    }
    if (this.#isHere(newest, folder)) this.say(`The server has nothing newer than ${newest} yet.`);
    else this.#bring(newest, folder);
    // Even if it was here already, so that Orbit knows copies still work.
    this.noteCopied(newest);
    return true;
  }

  #isHere(name: string, folder: string): boolean {
    const path = join(folder, name);
    if (!existsSync(path)) return false;
    try {
      this.#prove(path, name);
      return true;
    } catch {
      this.say(`The copy of ${name} here is damaged. Bringing it again ...`);
      return false;
    }
  }

  /** Only so that Orbit can say if copies stop. The copy itself is safe either way. */
  noteCopied(name: string, ...how: 'by-hand'[]): boolean {
    let why: string;
    try {
      const note = ['exec', '-T', 'orbit', 'node', 'server/src/copied.ts', name, ...how];
      const { code, err } = this.host(this.#compose(...note));
      if (code === 0) return true;
      why = `Its server needs to be running v0.6.0 or later.\n${err}`.trim();
    } catch (error) {
      why = (error as Error).message;
    }
    // By hand, it only matters if Orbit expects them, and a server that can't be told doesn't.
    if (how.length === 0) this.say(`Orbit could not be told about this. ${why}`);
    return false;
  }

  #bring(name: string, folder: string): void {
    const file = `/data/backups/${name}`;
    const read = (...how: string[]) =>
      this.#must('Copying it', this.#compose('run', '--rm', '-T', '--no-deps', 'orbit', ...how));
    const [sum = '', ...lines] = read('sh', '-c', `sha256sum ${file} && base64 ${file}`).split(
      '\n',
    );
    const copy = Buffer.from(lines.join(''), 'base64');
    // Named only once it is all here and good, so a bad copy never looks like a whole one.
    const part = join(folder, `${name}${PART}`);
    // Any left by a run that was cut short. A newer one may be another run's, still being written.
    for (const old of readdirSync(folder)) {
      const path = join(folder, old);
      if (!old.endsWith(PART) || !madeAt(old.slice(0, -PART.length))) continue;
      if (Date.now() - statSync(path).mtimeMs > HOUR_MS) rmSync(path, { force: true });
    }
    try {
      writeFileSync(part, copy);
      try {
        if (createHash('sha256').update(copy).digest('hex') !== sum.split(' ')[0]) {
          throw new Error('It is not the same as the one on the server.');
        }
        this.say(this.#prove(part, name));
      } catch (error) {
        throw new Problem(`This copy can't be restored. ${(error as Error).message}`);
      }
      renameSync(part, join(folder, name));
    } finally {
      rmSync(part, { force: true });
    }
    this.say(`Copied to ${join(folder, name)}`);
    removeOldCopies(folder);
  }

  #prove(path: string, name: string): string {
    // An empty file is a sound database too, with nothing in it.
    if (check(path) !== schemaOf(name)) throw new Error('It is not what its name says.');
    if (schemaOf(name) > migrations.length) {
      return 'It is whole, but restoring it was not tested: the server runs a newer Orbit than this folder has. Update this folder.';
    }
    const { households, items, routines } = rehearse(path);
    return `Tested by restoring it to a temporary folder: Households: ${households}, Items: ${items}, Routines: ${routines}.`;
  }

  /** Everything that can go wrong without touching the running app. */
  #build(tag: string): { previous?: string; commit: string } {
    if (!TAG.test(tag)) throw new Problem(`${tag} is not a release. They look like v1.2.3.`);
    if (this.host(['test', '-d', this.target.folder], { anywhere: true }).code !== 0) {
      throw new Problem(`Orbit isn't on the server yet. Use: deploy setup ${tag}`);
    }
    const edits = this.#must('Checking the code', ['git', 'status', '--porcelain', '-uno']);
    if (edits) throw new Problem(`Files were changed on the server. Undo that first:\n${edits}`);
    const previous = this.#health()?.version;
    // Git refuses a tag that has moved since it was last fetched, so a release is always the same.
    this.#must(`Getting ${tag}`, ['git', 'fetch', '--no-tags', 'origin', 'tag', tag]);
    const commit = this.#must('Finding it', ['git', 'rev-parse', '--short=12', `${tag}^{commit}`]);
    this.say(`Deploying ${tag} (${commit}). Running now: ${previous ?? 'nothing'}.`);
    this.#must('Checking it out', ['git', 'checkout', '--quiet', '--detach', tag]);
    const settings = {
      ...this.target.settings,
      COMPOSE_PROJECT_NAME: this.target.project,
      ORBIT_VERSION: tag,
      ORBIT_COMMIT: commit,
    };
    const lines = Object.entries(settings).map(([name, value]) => `${name}=${value}\n`);
    this.#must('Saving its settings', ['sh', '-c', 'umask 077; cat > .env'], {
      input: lines.join(''),
    });
    if (this.host(this.#compose('build'), { show: true }).code !== 0) {
      throw new Problem('It did not build. Orbit is still running as before.');
    }
    return { previous, commit };
  }

  /** Runs one of the new release's scripts on the data, whether or not Orbit is running. */
  #once(...script: string[]): string[] {
    return this.#compose('run', '--rm', '-T', '--no-deps', 'orbit', 'node', ...script);
  }

  #backUp(): { code: number; text: string } {
    const { code, out, err } = this.host(this.#once('server/src/backup.ts'));
    if (code !== 0 && code !== 3) {
      throw new Problem(`The backup failed, so nothing was changed.\n${err || out}`);
    }
    return { code, text: out };
  }

  async #start(tag: string, commit: string, previous: string | undefined, backedUp: string) {
    const goBack =
      previous && previous !== tag
        ? `To go back: deploy ${previous}`
        : 'See what happened: docker compose logs orbit, in its folder on the server.';
    if (this.host(this.#compose('up', '--detach', '--no-build'), { show: true }).code !== 0) {
      throw new Problem(`It did not start. ${backedUp}\n${goBack}`);
    }
    for (let tries = 1; ; tries++) {
      const health = this.#health();
      if (health?.version === tag && health.commit === commit) break;
      if (tries === 60) {
        const now = health ? `${health.version} (${health.commit})` : 'nothing';
        throw new Problem(`${tag} is not answering; ${now} is. ${backedUp}\n${goBack}`);
      }
      await pause(this.pauseMs);
    }
    this.say(`\n${tag} is running.${previous && previous !== tag ? ` ${goBack}` : ''}`);
    const code = findSetupCode(
      this.host(this.#compose('logs', '--no-log-prefix', '--tail', '50', 'orbit')).out,
    );
    if (code) this.say(`It has not been set up yet. Setup code: ${code}`);
  }

  /** An address phones can use, inside the private network only. Never opens it to the internet. */
  https(): void {
    const anywhere = { anywhere: true };
    const { httpsPort, publishPort } = this.target;
    const status = JSON.parse(this.#must('Tailscale', ['tailscale', 'status', '--json'], anywhere));
    const name = String(status.Self?.DNSName ?? '').replace(/\.$/, '');
    if (!name)
      throw new Problem('Tailscale has no name for the server. Turn on MagicDNS and HTTPS.');
    const at = `${name}:${httpsPort}`;
    const ours = `http://127.0.0.1:${publishPort}`;
    const shown = this.#must('Tailscale', ['tailscale', 'serve', 'status', '--json'], anywhere);
    const serving = JSON.parse(shown || '{}');
    if (serving.AllowFunnel?.[at]) {
      throw new Problem(
        `Port ${httpsPort} is open to the whole internet. Turn its Funnel off first.`,
      );
    }
    const there = serving.Web?.[at]?.Handlers?.['/']?.Proxy;
    if (serving.TCP?.[httpsPort] && there !== ours) {
      throw new Problem(
        `Something else already uses HTTPS port ${httpsPort}. Choose another DEPLOY_HTTPS_PORT.`,
      );
    }
    // Shown as it happens, because the first time it may print a link and wait for someone to open it.
    this.say('Asking Tailscale for the address. If it prints a link, open it to allow this.');
    this.#must('Tailscale', ['tailscale', 'serve', '--bg', `--https=${httpsPort}`, ours], {
      ...anywhere,
      show: true,
    });
    this.say('Checking the address. The first time can take a minute ...');
    this.#must(
      'Opening it',
      ['curl', '-fsS', '--max-time', '90', `https://${at}/health`],
      anywhere,
    );
    this.say(`Open this on your phone: https://${at}`);
  }
}

/** Only those Orbit named. The names sort by time. */
const newestFirst = (names: string[]) => names.filter(madeAt).sort().reverse();
const copiesIn = (folder: string) => newestFirst(readdirSync(folder));

/** Only ever Orbit's own copies. */
export function removeOldCopies(folder: string): void {
  const months = new Set<string>();
  for (const [index, name] of copiesIn(folder).entries()) {
    const month = madeAt(name)?.toISOString().slice(0, 7) ?? '';
    const lastOfMonth = !months.has(month);
    months.add(month);
    if (index >= KEEP_COPIES && !lastOfMonth) rmSync(join(folder, name));
  }
}

/** What the daily copy did, as nobody is watching. Only the latest is kept. */
export function runUnseen(repo: string, work: (say: (text: string) => void) => boolean): void {
  const said = [new Date().toString()];
  let worth = true;
  try {
    worth = work((text) => said.push(text));
  } catch (error) {
    said.push((error as Error).message);
    process.exitCode = 1;
  }
  if (!worth) return;
  mkdirSync(join(repo, 'private'), { recursive: true });
  writeFileSync(join(repo, 'private', 'backup.log'), `${said.join('\n')}\n`);
}

if (import.meta.main) {
  await command(async () => {
    const [first = '', second = '', third = ''] = process.argv.slice(2);
    const repo = mainFolder(import.meta.dirname);
    const file = process.env.ORBIT_DEPLOY_TARGET ?? join(repo, 'deploy', 'target.local.env');
    const settings = () => {
      if (!existsSync(file)) {
        throw new Problem(`Copy deploy/target.example.env to ${file} and fill it in.`);
      }
      const target = readTarget(readFileSync(file, 'utf8'));
      return { target, copies: target.backups ?? join(repo, 'private', 'backups') };
    };
    if (first === DAILY) {
      return runUnseen(repo, (say) => {
        const { target, copies } = settings();
        return new Deployer(target, sshHost(target), say).copyIfDue(copies, new Date());
      });
    }
    const { target, copies } = settings();
    const deployer = new Deployer(target, sshHost(target), console.log);
    // Before reaching the server, so that it works even when the server has gone.
    if (first === 'backup' && second === 'stop') {
      stopDaily();
      console.log('Backups are no longer copied by themselves. Those already here are kept.');
      if (!deployer.noteCopied('stopped')) {
        console.log(
          'So in a week its home screen will say that copies are late. To prevent that, run this again once the server can be reached.',
        );
      }
      return;
    }
    if (first === 'https') return deployer.https();
    if (first === 'restore') return deployer.restore(second, third);
    // Before making a release, which can't be undone.
    deployer.hello();
    if (first === 'backup') {
      if (second && second !== 'daily') {
        throw new Problem('Use: deploy backup, deploy backup daily, or deploy backup stop');
      }
      // One now, which proves that it works before relying on it.
      const name = deployer.backup(copies);
      if (second !== 'daily') {
        deployer.noteCopied(name, 'by-hand');
        return;
      }
      startDaily(join(repo, 'scripts', 'deploy.ts'));
      deployer.noteCopied(name);
      console.log(
        `\nFrom now on this computer copies one there each day, while you are signed in to Windows.\nWhat it last did is in ${join(repo, 'private', 'backup.log')}`,
      );
      return;
    }
    if (first === 'setup') {
      if (!TAG.test(second)) throw new Problem('Use: deploy setup v1.2.3');
      deployer.setUp();
      makeRelease(second, repo, console.log);
      return deployer.deploy(second);
    }
    makeRelease(first, repo, console.log);
    return deployer.deploy(first);
  });
}
