/**
 * start.js — Launch proxy and viewer together.
 *
 * Usage:
 *   node start.js              # start both proxy and viewer
 *   node start.js --proxy      # proxy only
 *   node start.js --viewer     # viewer only
 */

import { fork } from 'node:child_process';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = dirname(fileURLToPath(import.meta.url));

const args = process.argv.slice(2);
const proxyOnly = args.includes('--proxy');
const viewerOnly = args.includes('--viewer');
const startProxy = !viewerOnly;
const startViewer = !proxyOnly;

const children = [];

function launch(script, label) {
  const child = fork(join(__dirname, script), [], {
    stdio: ['ignore', 'pipe', 'pipe', 'ipc'],
    env: process.env,
  });
  child.stdout.on('data', (d) => process.stdout.write(`[${label}] ${d}`));
  child.stderr.on('data', (d) => process.stderr.write(`[${label}] ${d}`));
  child.on('exit', (code) => {
    console.error(`[${label}] exited with code ${code}`);
    process.exit(code || 1);
  });
  children.push(child);
}

if (startProxy) launch('proxy.js', 'proxy');
if (startViewer) launch('viewer/server.js', 'viewer');

// Forward signals
for (const sig of ['SIGINT', 'SIGTERM']) {
  process.on(sig, () => {
    children.forEach((c) => c.kill(sig));
    process.exit(0);
  });
}
