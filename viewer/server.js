import express from 'express';
import { fileURLToPath } from 'node:url';
import { dirname, join } from 'node:path';
import { readFileSync } from 'node:fs';
import { listSessions, loadSessionMessages } from './scanner.js';
import {
  importSession,
  isImported,
  findImportedSession,
  removeImportedSession,
} from './importer.js';
import { resumeLiveSession } from './launcher.js';

const __dirname = dirname(fileURLToPath(import.meta.url));

const PORT = Number(process.env.VIEWER_PORT || 3007);
const HOST = process.env.VIEWER_HOST || '0.0.0.0';
const TOKEN = process.env.VIEWER_TOKEN || ''; // optional bearer

const app = express();
app.use(express.json());

function auth(req, res, next) {
  if (!TOKEN) return next();
  const provided =
    req.headers.authorization?.replace(/^Bearer /, '') || req.query.token;
  if (provided !== TOKEN) return res.status(401).json({ error: 'unauthorized' });
  next();
}

app.get('/', (req, res) => {
  res.type('html').send(readFileSync(join(__dirname, 'index.html'), 'utf8'));
});

app.get('/api/sessions', auth, (req, res) => {
  try {
    const sessions = listSessions();
    const enriched = sessions.map((s) => {
      const imports = findImportedSession(s.sessionId);
      return {
        ...s,
        imported: imports.length > 0,
        importCount: imports.length,
        hapiSessionIds: imports.map((r) => r.id),
      };
    });
    res.json({ sessions: enriched });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

app.get('/api/sessions/:id', auth, (req, res) => {
  try {
    const data = loadSessionMessages(req.params.id);
    res.json(data);
  } catch (e) {
    res.status(404).json({ error: String(e.message || e) });
  }
});

app.post('/api/import', auth, (req, res) => {
  try {
    const ids = Array.isArray(req.body?.ids) ? req.body.ids : [];
    const skipIfImported = req.body?.skipIfImported !== false;
    const results = [];
    for (const id of ids) {
      try {
        if (skipIfImported && isImported(id)) {
          results.push({ id, status: 'skipped', reason: 'already imported' });
          continue;
        }
        const r = importSession(id);
        results.push({ id, status: 'ok', ...r });
      } catch (e) {
        results.push({ id, status: 'error', error: String(e.message || e) });
      }
    }
    res.json({ results });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

app.post('/api/import-all', auth, (req, res) => {
  try {
    const sessions = listSessions();
    const results = [];
    for (const s of sessions) {
      if (isImported(s.sessionId)) {
        results.push({ id: s.sessionId, status: 'skipped' });
        continue;
      }
      try {
        const r = importSession(s.sessionId);
        results.push({ id: s.sessionId, status: 'ok', ...r });
      } catch (e) {
        results.push({ id: s.sessionId, status: 'error', error: String(e.message || e) });
      }
    }
    res.json({ results });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

app.post('/api/remove-import', auth, (req, res) => {
  try {
    const hapiIds = Array.isArray(req.body?.hapiSessionIds)
      ? req.body.hapiSessionIds
      : [];
    const results = [];
    for (const id of hapiIds) {
      try {
        const changes = removeImportedSession(id);
        results.push({ id, status: 'ok', changes });
      } catch (e) {
        results.push({ id, status: 'error', error: String(e.message || e) });
      }
    }
    res.json({ results });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

app.post('/api/resume-live', auth, (req, res) => {
  try {
    const id = req.body?.claudeSessionId;
    if (!id) return res.status(400).json({ error: 'claudeSessionId required' });
    const cwd = req.body?.cwd;
    const result = resumeLiveSession(id, { cwd });
    res.json({ status: 'ok', ...result });
  } catch (e) {
    res.status(500).json({ error: String(e.message || e) });
  }
});

app.listen(PORT, HOST, () => {
  console.log(`[viewer] listening on http://${HOST}:${PORT}`);
  if (TOKEN) console.log('[viewer] auth enabled (VIEWER_TOKEN set)');
});
