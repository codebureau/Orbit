// Runs the server (restarting on change) and the web app together. Open the address Vite prints.
import { spawn } from 'node:child_process';

const commands = [['--watch', 'server/src/main.ts'], ['node_modules/vite/bin/vite.js']];
const children = commands.map((args) => spawn(process.execPath, args, { stdio: 'inherit' }));
const stop = () => {
  for (const child of children) child.kill();
};
for (const child of children) child.once('exit', stop);
process.once('SIGINT', stop);
