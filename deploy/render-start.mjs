/** Starts the API and nginx in one container. If one of them stops, the container stops, and Render starts a new one. */
import { spawn } from 'node:child_process';
import { readFileSync } from 'node:fs';

const BUILD_NUMBER = readFileSync('/app/build-number', 'utf8').trim();
const start = (command, args, env) => spawn(command, args, { stdio: 'inherit', env });
const all = [
  start('node', ['main.js'], { ...process.env, BUILD_NUMBER }),
  // The web server gets none of the secrets.
  start('/docker-entrypoint.sh', ['nginx', '-g', 'daemon off;'], { PATH: process.env.PATH, API_UPSTREAM: '127.0.0.1:3100', NGINX_ENTRYPOINT_QUIET_LOGS: '1' }),
];
let code = null;
const stop = (why) => {
  if (code !== null) return;
  code = why;
  for (const child of all) child.kill('SIGTERM');
};
process.on('SIGTERM', () => stop(0));
process.on('SIGINT', () => stop(0));
let running = all.length;
for (const child of all) {
  let gone = false;
  const ended = () => {
    if (gone) return;
    gone = true;
    stop(1);
    if (!--running) process.exit(code);
  };
  child.on('exit', ended);
  child.on('error', ended);
}
