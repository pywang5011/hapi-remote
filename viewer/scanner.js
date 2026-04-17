import { readdirSync, statSync, readFileSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import { homedir } from 'node:os';

const PROJECTS_DIR = join(homedir(), '.claude', 'projects');

function decodeProjectPath(folder) {
  return folder.replace(/^-/, '/').replace(/-/g, '/');
}

function readFirstLines(filePath, maxLines = 50) {
  const content = readFileSync(filePath, 'utf8');
  const lines = content.split('\n').filter(Boolean);
  return lines.slice(0, maxLines);
}

function readAllLines(filePath) {
  const content = readFileSync(filePath, 'utf8');
  return content.split('\n').filter(Boolean);
}

function extractText(content) {
  if (typeof content === 'string') return content;
  if (!Array.isArray(content)) return '';
  return content
    .filter((b) => b && b.type === 'text' && typeof b.text === 'string')
    .map((b) => b.text)
    .join('\n');
}

function deriveTitle(lines) {
  for (const raw of lines) {
    try {
      const obj = JSON.parse(raw);
      if (obj.type === 'user' && obj.message?.role === 'user') {
        const text = extractText(obj.message.content);
        if (!text) continue;
        const firstLine = text.split('\n').find((l) => l.trim().length > 0) || text;
        return firstLine.slice(0, 140).trim();
      }
    } catch {}
  }
  return '(no user message)';
}

function countMessages(lines) {
  let user = 0;
  let assistant = 0;
  for (const raw of lines) {
    try {
      const obj = JSON.parse(raw);
      if (obj.type === 'user' && obj.message?.role === 'user') user++;
      else if (obj.type === 'assistant' && obj.message?.role === 'assistant') assistant++;
    } catch {}
  }
  return { user, assistant };
}

function getSessionCwd(lines) {
  for (const raw of lines) {
    try {
      const obj = JSON.parse(raw);
      if (obj.cwd) return obj.cwd;
    } catch {}
  }
  return null;
}

export function listSessions() {
  if (!existsSync(PROJECTS_DIR)) return [];
  const projects = readdirSync(PROJECTS_DIR);
  const out = [];
  for (const proj of projects) {
    const projDir = join(PROJECTS_DIR, proj);
    let stat;
    try {
      stat = statSync(projDir);
    } catch {
      continue;
    }
    if (!stat.isDirectory()) continue;
    const files = readdirSync(projDir).filter((f) => f.endsWith('.jsonl'));
    for (const f of files) {
      const fullPath = join(projDir, f);
      const sessionId = f.replace(/\.jsonl$/, '');
      let fstat;
      try {
        fstat = statSync(fullPath);
      } catch {
        continue;
      }
      let firstLines, title, counts, cwd;
      try {
        firstLines = readFirstLines(fullPath, 30);
        title = deriveTitle(firstLines);
        const all = readAllLines(fullPath);
        counts = countMessages(all);
        cwd = getSessionCwd(all) || decodeProjectPath(proj);
      } catch (err) {
        title = '(unreadable)';
        counts = { user: 0, assistant: 0 };
        cwd = decodeProjectPath(proj);
      }
      out.push({
        sessionId,
        projectFolder: proj,
        cwd,
        title,
        path: fullPath,
        sizeBytes: fstat.size,
        mtimeMs: fstat.mtimeMs,
        userMsgs: counts.user,
        assistantMsgs: counts.assistant,
      });
    }
  }
  out.sort((a, b) => b.mtimeMs - a.mtimeMs);
  return out;
}

export function loadSessionMessages(sessionId) {
  const sessions = listSessions();
  const meta = sessions.find((s) => s.sessionId === sessionId);
  if (!meta) throw new Error(`session ${sessionId} not found`);
  const lines = readAllLines(meta.path);
  const messages = [];
  for (const raw of lines) {
    let obj;
    try {
      obj = JSON.parse(raw);
    } catch {
      continue;
    }
    if (obj.type === 'user' && obj.message?.role === 'user') {
      const text = extractText(obj.message.content);
      if (!text) continue;
      messages.push({
        role: 'user',
        text,
        timestamp: obj.timestamp || null,
        uuid: obj.uuid,
      });
    } else if (obj.type === 'assistant' && obj.message?.role === 'assistant') {
      const text = extractText(obj.message.content);
      const content = obj.message.content;
      const toolUses = Array.isArray(content)
        ? content.filter((b) => b && b.type === 'tool_use').map((b) => b.name)
        : [];
      if (!text && toolUses.length === 0) continue;
      const displayText = text || `[tool_use: ${toolUses.join(', ')}]`;
      messages.push({
        role: 'assistant',
        text: displayText,
        timestamp: obj.timestamp || null,
        uuid: obj.uuid,
      });
    }
  }
  return { meta, messages };
}
