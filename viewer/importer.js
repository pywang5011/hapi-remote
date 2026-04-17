import { DatabaseSync } from 'node:sqlite';
import { randomUUID } from 'node:crypto';
import { hostname } from 'node:os';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { readFileSync } from 'node:fs';
import { loadSessionMessages } from './scanner.js';

const HAPI_DB = join(homedir(), '.hapi', 'hapi.db');
const HAPI_SETTINGS = join(homedir(), '.hapi', 'settings.json');

function openDb() {
  return new DatabaseSync(HAPI_DB);
}

function getMachineId() {
  try {
    const s = JSON.parse(readFileSync(HAPI_SETTINGS, 'utf8'));
    if (s.machineId) return s.machineId;
  } catch {}
  return null;
}

function nowMs() {
  return Date.now();
}

function isoToMs(iso) {
  if (!iso) return null;
  const t = Date.parse(iso);
  return Number.isFinite(t) ? t : null;
}

export function findImportedSession(claudeSessionId) {
  const db = openDb();
  try {
    const rows = db
      .prepare(
        `SELECT id, metadata FROM sessions WHERE metadata LIKE ? ORDER BY created_at DESC`
      )
      .all(`%"claudeSessionId":"${claudeSessionId}"%`);
    return rows;
  } finally {
    db.close();
  }
}

export function isImported(claudeSessionId) {
  return findImportedSession(claudeSessionId).length > 0;
}

export function importSession(claudeSessionId) {
  const { meta, messages } = loadSessionMessages(claudeSessionId);
  const machineId = getMachineId();
  const hapiSessionId = randomUUID();
  const createdMs = isoToMs(messages[0]?.timestamp) || meta.mtimeMs || nowMs();
  const updatedMs = isoToMs(messages[messages.length - 1]?.timestamp) || meta.mtimeMs || nowMs();

  const metadata = {
    path: meta.cwd,
    host: hostname(),
    version: 'imported-viewer',
    os: process.platform,
    summary: {
      text: meta.title.slice(0, 80),
      updatedAt: updatedMs,
    },
    machineId,
    claudeSessionId: claudeSessionId,
    tools: [],
    imported: {
      source: 'hapi-viewer',
      importedAt: nowMs(),
      originalPath: meta.path,
    },
  };

  const db = openDb();
  try {
    db.exec('BEGIN');
    db.prepare(
      `INSERT INTO sessions
        (id, tag, namespace, machine_id, created_at, updated_at, metadata, metadata_version, active, active_at, seq)
       VALUES (?, ?, 'default', ?, ?, ?, ?, 1, 0, NULL, 0)`
    ).run(
      hapiSessionId,
      null,
      machineId,
      createdMs,
      updatedMs,
      JSON.stringify(metadata)
    );

    let seq = 0;
    const msgStmt = db.prepare(
      `INSERT INTO messages (id, session_id, content, created_at, seq, local_id)
       VALUES (?, ?, ?, ?, ?, NULL)`
    );
    for (const m of messages) {
      const content = {
        role: m.role,
        content: { type: 'text', text: m.text },
        meta: { sentFrom: 'imported', originalUuid: m.uuid },
      };
      const ts = isoToMs(m.timestamp) || createdMs + seq;
      msgStmt.run(randomUUID(), hapiSessionId, JSON.stringify(content), ts, seq++);
    }
    db.exec('COMMIT');
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw e;
  } finally {
    db.close();
  }

  return { hapiSessionId, messageCount: messages.length };
}

export function removeImportedSession(hapiSessionId) {
  const db = openDb();
  try {
    db.exec('BEGIN');
    db.prepare('DELETE FROM messages WHERE session_id = ?').run(hapiSessionId);
    const result = db.prepare('DELETE FROM sessions WHERE id = ?').run(hapiSessionId);
    db.exec('COMMIT');
    return result.changes;
  } catch (e) {
    try {
      db.exec('ROLLBACK');
    } catch {}
    throw e;
  } finally {
    db.close();
  }
}
