import { createHash, randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { getRow, getRows, run, transaction, type Db } from '../core/db/database.ts';
import { TaskQueue, type TaskStatus } from '../core/queue/taskQueue.ts';
import { indexEntity } from '../core/search.ts';
import { getProject, ProjectError } from './projects.ts';

/**
 * Chat de proyectos (§35). Cada mensaje del usuario se guarda y deja en la cola una tarea
 * "responder". Mientras no haya agentes conectados (Fase 4) la tarea espera: así se cumple
 * §10 ("si no hay modelos disponibles, conserva tareas y espera condiciones válidas").
 */

export const DEFAULT_TITLE = 'Nueva conversación';
export const MAX_ATTACHMENT_BYTES = 15 * 1024 * 1024;
export const MAX_MESSAGE_ATTACHMENTS_BYTES = 25 * 1024 * 1024;
export const MAX_ATTACHMENTS = 10;

export interface Conversation {
  id: string;
  projectId: string;
  title: string;
  archived: boolean;
  createdAt: string;
  updatedAt: string;
  messageCount: number;
  waitingReplies: number;
}

export interface Attachment {
  id: string;
  name: string;
  mime: string;
  size: number;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  author: string | null;
  createdAt: string;
  attachments: Attachment[];
  /** Estado de la respuesta en cola (solo mensajes del usuario). */
  reply: { taskId: string; status: TaskStatus } | null;
}

export interface NewAttachment {
  name: string;
  mime: string;
  data: Buffer;
}

function getConversationRow(db: Db, id: string) {
  const row = getRow<{ id: string; project_id: string; title: string; archived: number; created_at: string; updated_at: string }>(
    db,
    'SELECT * FROM conversations WHERE id = ?',
    id,
  );
  if (!row) throw new ProjectError(404, 'La conversación no existe.');
  return row;
}

export function listConversations(db: Db, projectId: string, includeArchived = false): Conversation[] {
  getProject(db, projectId);
  return getRows<{
    id: string;
    project_id: string;
    title: string;
    archived: number;
    created_at: string;
    updated_at: string;
    message_count: number;
    waiting: number;
  }>(
    db,
    `SELECT c.*,
            (SELECT count(*) FROM messages m WHERE m.conversation_id = c.id) AS message_count,
            (SELECT count(*) FROM messages m JOIN tasks t ON t.id = m.task_id
              WHERE m.conversation_id = c.id AND t.status IN ('pending', 'running', 'needs_review')) AS waiting
       FROM conversations c
      WHERE c.project_id = ? ${includeArchived ? '' : 'AND c.archived = 0'}
      ORDER BY c.updated_at DESC`,
    projectId,
  ).map((r) => ({
    id: r.id,
    projectId: r.project_id,
    title: r.title,
    archived: r.archived === 1,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    messageCount: r.message_count,
    waitingReplies: r.waiting,
  }));
}

export function createConversation(db: Db, projectId: string, title?: string): Conversation {
  getProject(db, projectId);
  const id = randomUUID();
  const now = new Date().toISOString();
  run(
    db,
    'INSERT INTO conversations (id, project_id, title, created_at, updated_at) VALUES (?, ?, ?, ?, ?)',
    id,
    projectId,
    (title?.trim() || DEFAULT_TITLE).slice(0, 200),
    now,
    now,
  );
  return listConversations(db, projectId, true).find((c) => c.id === id)!;
}

export function updateConversation(db: Db, id: string, patch: { title?: string; archived?: boolean }): void {
  const row = getConversationRow(db, id);
  run(
    db,
    'UPDATE conversations SET title = ?, archived = ?, updated_at = ? WHERE id = ?',
    (patch.title?.trim() || row.title).slice(0, 200),
    patch.archived === undefined ? row.archived : patch.archived ? 1 : 0,
    new Date().toISOString(),
    id,
  );
}

export function conversationProjectId(db: Db, id: string): string {
  return getConversationRow(db, id).project_id;
}

export function listMessages(db: Db, conversationId: string, options: { before?: string; limit?: number } = {}): Message[] {
  getConversationRow(db, conversationId);
  const limit = Math.min(Math.max(1, Math.trunc(options.limit ?? 100)), 300);
  const rows = getRows<{ id: string; role: Message['role']; content: string; author: string | null; created_at: string; task_id: string | null; task_status: TaskStatus | null }>(
    db,
    `SELECT * FROM (
       SELECT m.id, m.role, m.content, m.author, m.created_at, m.task_id, t.status AS task_status
         FROM messages m LEFT JOIN tasks t ON t.id = m.task_id
        WHERE m.conversation_id = ? ${options.before ? 'AND m.created_at < ?' : ''}
        ORDER BY m.created_at DESC LIMIT ?)
     ORDER BY created_at ASC`,
    ...(options.before ? [conversationId, options.before, limit] : [conversationId, limit]),
  );
  const attachments = new Map<string, Attachment[]>();
  if (rows.length) {
    for (const a of getRows<Attachment & { message_id: string }>(
      db,
      `SELECT id, message_id, name, mime, size FROM attachments WHERE message_id IN (${rows.map(() => '?').join(', ')}) ORDER BY created_at`,
      ...rows.map((r) => r.id),
    )) {
      const list = attachments.get(a.message_id) ?? [];
      list.push({ id: a.id, name: a.name, mime: a.mime, size: a.size });
      attachments.set(a.message_id, list);
    }
  }
  return rows.map((r) => ({
    id: r.id,
    role: r.role,
    content: r.content,
    author: r.author,
    createdAt: r.created_at,
    attachments: attachments.get(r.id) ?? [],
    reply: r.task_id && r.task_status ? { taskId: r.task_id, status: r.task_status } : null,
  }));
}

export function safeFileName(name: string): string {
  const base = path.basename(name.replace(/\\/g, '/')).replace(/[<>:"|?*\u0000-\u001f]/g, '_').trim();
  return (base || 'archivo').slice(0, 255);
}

/** Guarda un mensaje del usuario, sus adjuntos y encola la respuesta. */
export function postUserMessage(
  db: Db,
  conversationId: string,
  input: { content: string; attachments?: NewAttachment[] },
  attachmentsDir: string,
): Message {
  const conversation = getConversationRow(db, conversationId);
  const content = input.content.trim();
  const files = input.attachments ?? [];
  if (!content && files.length === 0) throw new ProjectError(400, 'Escribe un mensaje o adjunta un archivo.');
  if (files.length > MAX_ATTACHMENTS) throw new ProjectError(400, `Máximo ${MAX_ATTACHMENTS} archivos por mensaje.`);
  let total = 0;
  for (const f of files) {
    if (f.data.length > MAX_ATTACHMENT_BYTES) throw new ProjectError(413, `"${safeFileName(f.name)}" supera los 15 MB.`);
    total += f.data.length;
  }
  if (total > MAX_MESSAGE_ATTACHMENTS_BYTES) throw new ProjectError(413, 'Los adjuntos de un mensaje no pueden superar 25 MB en total.');

  const projectId = conversation.project_id;
  const messageId = randomUUID();
  const now = new Date().toISOString();
  const dir = path.join(attachmentsDir, projectId);
  const written: string[] = [];
  const saved = files.map((f) => {
    const id = randomUUID();
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, id);
    fs.writeFileSync(file, f.data, { flag: 'wx' });
    written.push(file);
    return { id, name: safeFileName(f.name), mime: /^[\w.+-]+\/[\w.+-]+$/.test(f.mime) ? f.mime : 'application/octet-stream', size: f.data.length, sha256: createHash('sha256').update(f.data).digest('hex') };
  });

  try {
    transaction(db, () => {
      run(db, "INSERT INTO messages (id, conversation_id, role, content, created_at) VALUES (?, ?, 'user', ?, ?)", messageId, conversationId, content, now);
      for (const a of saved) {
        run(db, 'INSERT INTO attachments (id, message_id, project_id, name, mime, size, sha256, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', a.id, messageId, projectId, a.name, a.mime, a.size, a.sha256, now);
      }
      const title = conversation.title === DEFAULT_TITLE && content ? content.replace(/\s+/g, ' ').slice(0, 60) : conversation.title;
      const { task } = new TaskQueue(db).enqueue({
        kind: 'chat.reply',
        idempotencyKey: `chat.reply:${messageId}`,
        payload: { title: `Responder en «${title}»`, projectId, conversationId, messageId },
        resumePolicy: 'retry',
      });
      run(db, 'UPDATE messages SET task_id = ? WHERE id = ?', task.id, messageId);
      run(db, 'UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?', title, now, conversationId);
      run(db, 'UPDATE projects SET updated_at = ? WHERE id = ?', now, projectId);
      if (content) indexEntity(db, 'message', `${projectId}:${conversationId}:${messageId}`, title, content);
    });
  } catch (error) {
    for (const f of written) fs.rmSync(f, { force: true });
    throw error;
  }
  return listMessages(db, conversationId).find((m) => m.id === messageId)!;
}

export function getAttachment(db: Db, id: string, attachmentsDir: string): Attachment & { file: string } {
  const row = getRow<{ id: string; project_id: string; name: string; mime: string; size: number }>(
    db,
    'SELECT id, project_id, name, mime, size FROM attachments WHERE id = ?',
    id,
  );
  if (!row) throw new ProjectError(404, 'El adjunto no existe.');
  const file = path.join(attachmentsDir, row.project_id, row.id);
  if (!fs.existsSync(file)) throw new ProjectError(410, 'El archivo adjunto ya no está disponible.');
  return { id: row.id, name: row.name, mime: row.mime, size: row.size, file };
}
