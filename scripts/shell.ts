import { spawnSync } from 'node:child_process';
import { dirname } from 'node:path';

/** Something to tell the person running the command, without a stack trace. */
export class Problem extends Error {}

export interface Result {
  code: number;
  out: string;
  err: string;
}
export interface RunOptions {
  cwd?: string;
  env?: NodeJS.ProcessEnv;
  /** Sent to the command. */
  input?: string;
  /** Show what it prints as it goes, for slow commands. */
  show?: boolean;
}

export function run([program = '', ...args]: string[], options: RunOptions = {}): Result {
  const { cwd, env, input, show } = options;
  const done = spawnSync(program, args, {
    cwd,
    env,
    input,
    encoding: 'utf8',
    maxBuffer: 50_000_000,
    stdio: [
      input === undefined ? 'ignore' : 'pipe',
      ...(show ? ['inherit', 'inherit'] : ['pipe', 'pipe']),
    ] as never,
  });
  if (done.error) throw new Problem(`Could not run ${program}: ${done.error.message}`);
  return {
    code: done.status ?? 1,
    out: (done.stdout ?? '').trim(),
    err: (done.stderr ?? '').trim(),
  };
}

/** What it printed, or a Problem if it failed. */
export function must(command: string[], options?: RunOptions): string {
  const { code, out, err } = run(command, options);
  if (code !== 0) throw new Problem(`${command.join(' ')} failed (${code}).\n${err || out}`.trim());
  return out;
}

/** The repo's main folder, even when run from another working copy of it. */
export const mainFolder = (from: string) =>
  dirname(must(['git', 'rev-parse', '--path-format=absolute', '--git-common-dir'], { cwd: from }));

export const findSetupCode = (log: string) => /Setup code: (\S+)/.exec(log)?.[1];

export const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/** Runs a command's work, printing a Problem plainly. */
export async function command(work: () => void | Promise<void>): Promise<void> {
  try {
    await work();
  } catch (error) {
    if (!(error instanceof Problem)) throw error;
    console.error(`\n${error.message}`);
    process.exitCode = 1;
  }
}
