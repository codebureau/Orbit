import { spawn } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import config from '../playwright.config.ts';

// Runs the browser tests, each part on its own, because in one run they all wait for each other.
// `npm run e2e -- history` runs only that file and those it follows.

/** Enough to keep a computer busy without making the tests time out. */
const AT_ONCE = 4;
const LOGS = 'test-results/logs';

const names = config.projects?.map(({ name = '' }) => name) ?? [];
const partOf = (name: string) => names.slice(0, names.indexOf(name) + 1).filter(isSetup).length;
function isSetup(name: string) {
  return name.startsWith('setup-');
}

const [wanted] = process.argv.slice(2);
if (wanted && !names.includes(wanted)) {
  console.error(
    `There is no ${wanted}. Choose from: ${names.filter((n) => !isSetup(n)).join(', ')}`,
  );
  process.exit(1);
}

mkdirSync(LOGS, { recursive: true });
function run(part: number): Promise<boolean> {
  const started = Date.now();
  const args = ['node_modules/@playwright/test/cli.js', 'test'];
  if (wanted) args.push(`--project=${wanted}`);
  const log = `${LOGS}/${part}.log`;
  return new Promise((resolve) => {
    const child = spawn(process.execPath, args, {
      env: { ...process.env, ORBIT_E2E_PART: String(part) },
    });
    const said: Buffer[] = [];
    for (const stream of [child.stdout, child.stderr]) stream.on('data', (it) => said.push(it));
    child.on('close', (code) => {
      writeFileSync(log, Buffer.concat(said));
      const seconds = Math.round((Date.now() - started) / 1000);
      console.log(`${code === 0 ? 'Passed' : 'FAILED'}: part ${part}, ${seconds} s`);
      // What went wrong comes after the list of every test.
      if (code !== 0) {
        const all = readFileSync(log, 'utf8');
        console.log(all.slice(Math.max(0, all.search(/^\s+1\) /m))));
      }
      resolve(code === 0);
    });
  });
}

const left = wanted ? [partOf(wanted)] : names.filter(isSetup).map((name) => partOf(name));
let passed = true;
await Promise.all(
  Array.from({ length: AT_ONCE }, async () => {
    for (let part = left.shift(); part; part = left.shift()) passed = (await run(part)) && passed;
  }),
);
process.exitCode = passed ? 0 : 1;
