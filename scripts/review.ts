// Serves a pull request at a fixed address, with its own copy of the code and the sample household.
//
//   scripts\review 14      fetch PR 14, serve it and print its "How to test"
//   scripts\review stop    stop it, keeping what was entered
//   scripts\review reset   stop it and forget what was entered
//
// Needs git, gh (signed in) and Docker. It works from any
// branch, and your working copy is never touched.
import { existsSync, readdirSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { command, findSetupCode, mainFolder, must, Problem, pause, run } from './shell.ts';

const PORT = process.env.ORBIT_REVIEW_PORT ?? '8462';
const PROJECT = 'orbit-review';
/** Set to the folder it was started from, once the PR's own copy of this script has taken over. */
const HANDED_OVER = 'ORBIT_REVIEW_FROM';
const ADDRESS = `http://localhost:${PORT}`;

/** The PR's own steps, up to the next heading. */
export function howToTest(body: string): string {
  const lines = body.replaceAll('\r\n', '\n').split('\n');
  const start = lines.findIndex((line) => /^#{1,6}\s*how to test\s*$/i.test(line));
  const section: string[] = [];
  let inCode = false;
  for (const line of start < 0 ? [] : lines.slice(start + 1)) {
    if (line.trimStart().startsWith('```')) inCode = !inCode;
    else if (!inCode && /^#{1,6}\s/.test(line)) break;
    section.push(line);
  }
  const text = section
    .join('\n')
    .replace(/<!--[\s\S]*?-->/g, '')
    .trim();
  if (!text) throw new Problem('This PR has no "How to test" section. Ask for one first.');
  return text;
}

/** The review copy: a git worktree next to the main folder, never one somebody works in. */
export function prepareSlot(from: string, slot: string): void {
  const main = mainFolder(from);
  if (!existsSync(slot) || readdirSync(slot).length === 0) {
    console.log(`Making a review copy at ${slot}`);
    must(['git', 'worktree', 'add', '--detach', slot, 'HEAD'], { cwd: main });
    return;
  }
  const isOurs =
    existsSync(join(slot, '.git')) &&
    resolve(mainFolder(slot)) === resolve(main) &&
    resolve(slot) !== resolve(main) &&
    resolve(slot) !== resolve(from);
  if (!isOurs) throw new Problem(`${slot} is not a review copy of this repo. Move it aside first.`);
  if (run(['git', 'symbolic-ref', '-q', 'HEAD'], { cwd: slot }).code === 0) {
    throw new Problem(`${slot} has a branch checked out, so someone may be working in it.`);
  }
}

const compose = (slot: string, ...args: string[]) => [
  'docker',
  'compose',
  '-p',
  PROJECT,
  '-f',
  join(slot, 'docker-compose.yml'),
  ...args,
];

async function review(number: string, from: string, slot: string): Promise<void> {
  const pr = JSON.parse(
    must(['gh', 'pr', 'view', number, '--json', 'body,title,isCrossRepository'], { cwd: from }),
  );
  if (pr.isCrossRepository) {
    throw new Problem(
      "This PR comes from someone else's copy of the repo. Read it before running it.",
    );
  }
  const steps = howToTest(pr.body);
  prepareSlot(from, slot);
  must(['git', 'fetch', '--quiet', 'origin', `pull/${number}/head`], { cwd: slot });
  must(['git', 'checkout', '--quiet', '--force', '--detach', 'FETCH_HEAD'], { cwd: slot });

  // The PR's own copy of this script goes with its code, however old the one that was started.
  const theirs = join(slot, 'scripts', 'review.ts');
  if (!process.env[HANDED_OVER] && existsSync(theirs)) {
    const env = { ...process.env, [HANDED_OVER]: from, ORBIT_REVIEW_SLOT: slot };
    process.exitCode = run([process.execPath, theirs, number], { env, show: true }).code;
    return;
  }

  const env = { ...process.env, ORBIT_PUBLISH_PORT: PORT, ORBIT_VERSION: `PR ${number}` };
  const up = compose(slot, 'up', '--build', '--detach', '--force-recreate');
  if (run(up, { env, show: true }).code !== 0) throw new Problem('It did not start.');
  // Only while it is wanted: not again each time the computer starts.
  const id = must(compose(slot, 'ps', '-q', 'orbit'), { env });
  must(['docker', 'update', '--restart=no', id]);
  await waitUntilReady();

  const code = findSetupCode(must(compose(slot, 'logs', '--no-log-prefix', 'orbit'), { env }));
  const sample = join(slot, 'scripts', 'sample.ts');
  if (code && existsSync(sample)) must([process.execPath, sample, ADDRESS, code]);
  const signIn =
    code && !existsSync(sample)
      ? `Setup code: ${code}`
      : run(compose(slot, 'exec', '-T', 'orbit', 'node', 'server/src/device-code.ts', 'Alex'), {
          env,
        }).out;
  console.log(`\n=== PR ${number}: ${pr.title} ===\n\n${steps}\n\nOpen ${ADDRESS}\n${signIn}`);
}

async function waitUntilReady(): Promise<void> {
  for (let tries = 0; tries < 60; tries++) {
    const reply = await fetch(`${ADDRESS}/health`).catch(() => undefined);
    if (reply?.ok) return;
    await pause(500);
  }
  throw new Problem(`It did not answer at ${ADDRESS}. See: docker compose -p ${PROJECT} logs`);
}

if (import.meta.main) {
  await command(async () => {
    const from =
      process.env[HANDED_OVER] ??
      must(['git', 'rev-parse', '--show-toplevel'], { cwd: import.meta.dirname });
    const main = mainFolder(from);
    const slot = process.env.ORBIT_REVIEW_SLOT ?? join(dirname(main), `${basename(main)}-review`);
    const what = process.argv[2]?.replace(/^--/, '') ?? '';
    if (/^\d+$/.test(what)) return review(what, from, slot);
    if (what !== 'stop' && what !== 'reset') {
      throw new Problem('Use: review <PR number>, review stop, or review reset');
    }
    // By project name, so it works even if the review copy has gone.
    must(['docker', 'compose', '-p', PROJECT, 'down', ...(what === 'reset' ? ['--volumes'] : [])]);
    console.log(what === 'reset' ? 'Stopped, and the sample data is forgotten.' : 'Stopped.');
  });
}
