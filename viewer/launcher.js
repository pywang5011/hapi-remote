import { spawn } from 'node:child_process';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { existsSync, mkdirSync, openSync } from 'node:fs';
import { loadSessionMessages } from './scanner.js';

const HAPI_BIN = process.env.HAPI_BIN || '/opt/homebrew/bin/hapi';
const LOG_DIR = join(homedir(), '.hapi', 'logs', 'viewer-launches');

function ensureLogDir() {
  if (!existsSync(LOG_DIR)) mkdirSync(LOG_DIR, { recursive: true });
}

export function resumeLiveSession(claudeSessionId, opts = {}) {
  const { meta } = loadSessionMessages(claudeSessionId);
  const cwd = opts.cwd || meta.cwd || homedir();

  if (!existsSync(cwd)) {
    throw new Error(`cwd does not exist: ${cwd}`);
  }

  ensureLogDir();
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const logPath = join(LOG_DIR, `${stamp}-${claudeSessionId.slice(0, 8)}.log`);
  const out = openSync(logPath, 'a');
  const err = openSync(logPath, 'a');

  const env = {
    ...process.env,
    HAPI_CLAUDE_PATH: process.env.HAPI_CLAUDE_PATH || '/Users/pywang/.local/bin/claude',
    PATH:
      (process.env.PATH || '') +
      ':/Users/pywang/.local/bin:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin',
  };

  const child = spawn(
    HAPI_BIN,
    ['--resume', claudeSessionId, '--dangerously-skip-permissions'],
    {
      cwd,
      env,
      detached: true,
      stdio: ['ignore', out, err],
    }
  );
  child.unref();

  return { pid: child.pid, logPath, cwd };
}
