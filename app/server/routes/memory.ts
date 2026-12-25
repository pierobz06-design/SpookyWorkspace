import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import { getRow, type Db } from '../../core/db/database.ts';
import { audit } from '../../core/security/audit.ts';
import {
  createMemory,
  deleteMemory,
  deleteSkill,
  exportMemories,
  listMemories,
  listSkills,
  MEMORY_KINDS,
  MEMORY_STATUSES,
  saveSkill,
  setFeedback,
  setSkillStatus,
  similarMemories,
  updateMemory,
} from '../../workspace/memory.ts';
import { MAX_LESSON_CHARS, MAX_LESSONS, readLessons, writeLessons } from '../../workspace/lessons.ts';
import { ProjectError } from '../../workspace/projects.ts';

const id = z.object({ id: z.uuid() });
const kind = z.enum(MEMORY_KINDS);
const confidence = z.enum(['baja', 'media', 'alta']);
const isoDate = z.string().max(40).nullable();

export function registerMemoryRoutes(app: FastifyInstance, db: Db, lessons: string): void {
  // ---------- Lecciones ----------
  app.get('/api/lessons', async () => ({ lessons: readLessons(lessons), max: MAX_LESSONS, maxChars: MAX_LESSON_CHARS }));
  app.put('/api/lessons', async (req) => {
    const body = z.object({ lessons: z.array(z.string().max(1000)).max(100) }).strict().parse(req.body ?? {});
    return { lessons: writeLessons(lessons, body.lessons), max: MAX_LESSONS, maxChars: MAX_LESSON_CHARS };
  });

  app.get('/api/memories', async (req) => {
    const q = z
      .object({ status: z.string().max(200).optional(), projectId: z.uuid().optional(), q: z.string().max(200).optional() })
      .parse(req.query ?? {});
    const statuses = q.status?.split(',').filter((s): s is (typeof MEMORY_STATUSES)[number] => (MEMORY_STATUSES as readonly string[]).includes(s));
    return {
      memories: listMemories(db, { ...(statuses?.length ? { statuses } : {}), ...(q.projectId ? { projectId: q.projectId } : {}), ...(q.q ? { q: q.q } : {}) }),
    };
  });

  app.post('/api/memories', async (req, reply) => {
    const body = z
      .object({
        scope: z.enum(['global', 'project']),
        projectId: z.uuid().optional(),
        kind,
        content: z.string().min(3).max(2000),
        evidence: z.string().max(2000).optional(),
        confidence: confidence.optional(),
        validUntil: isoDate.optional(),
      })
      .strict()
      .parse(req.body ?? {});
    const m = createMemory(db, {
      scope: body.scope,
      kind: body.kind,
      content: body.content,
      ...(body.projectId ? { projectId: body.projectId } : {}),
      ...(body.evidence !== undefined ? { evidence: body.evidence } : {}),
      ...(body.confidence ? { confidence: body.confidence } : {}),
      ...(body.validUntil !== undefined ? { validUntil: body.validUntil } : {}),
    });
    return reply.code(201).send(m);
  });

  app.patch('/api/memories/:id', async (req) => {
    const { id: memoryId } = id.parse(req.params);
    const p = z
      .object({ content: z.string().min(3).max(2000), kind, status: z.enum(MEMORY_STATUSES), evidence: z.string().max(2000), confidence, validUntil: isoDate, scope: z.enum(['global', 'project']) })
      .partial()
      .strict()
      .parse(req.body ?? {});
    return updateMemory(db, memoryId, Object.fromEntries(Object.entries(p).filter(([, v]) => v !== undefined)));
  });

  app.delete('/api/memories/:id', async (req) => {
    deleteMemory(db, id.parse(req.params).id);
    return { removed: true };
  });

  app.get('/api/memories/:id/similar', async (req) => ({ similar: similarMemories(db, id.parse(req.params).id) }));

  app.get('/api/memories-export', async (_req, reply) => {
    reply.header('content-disposition', 'attachment; filename="memoria-spookyworkspace.json"');
    return reply.type('application/json; charset=utf-8').send(JSON.stringify(exportMemories(db), null, 2));
  });

  /** "Guardar en memoria" desde una respuesta: queda como propuesta para que el usuario la revise. */
  app.post('/api/messages/:id/remember', async (req, reply) => {
    const { id: messageId } = id.parse(req.params);
    const msg = getRow<{ content: string; project_id: string; author: string | null }>(
      db,
      'SELECT m.content, c.project_id, m.author FROM messages m JOIN conversations c ON c.id = m.conversation_id WHERE m.id = ?',
      messageId,
    );
    if (!msg) throw new ProjectError(404, 'El mensaje no existe.');
    const { content } = z.object({ content: z.string().min(3).max(2000).optional() }).strict().parse(req.body ?? {});
    const m = createMemory(db, {
      scope: 'project',
      projectId: msg.project_id,
      kind: 'project',
      content: (content ?? msg.content).slice(0, 2000),
      status: 'proposal',
      source: 'user',
      sourceMessageId: messageId,
      evidence: `Guardado desde una respuesta de ${msg.author ?? 'la IA'}`,
    });
    return reply.code(201).send(m);
  });

  app.post('/api/messages/:id/feedback', async (req) => {
    const { id: messageId } = id.parse(req.params);
    const body = z.object({ rating: z.union([z.literal(1), z.literal(-1), z.literal(0)]), note: z.string().max(500).optional() }).strict().parse(req.body ?? {});
    setFeedback(db, messageId, body.rating, body.note);
    return { saved: true };
  });

  // ---------- Habilidades ----------
  app.get('/api/skills', async () => ({ skills: listSkills(db) }));

  app.post('/api/skills', async (req, reply) => {
    const body = z
      .object({
        id: z.uuid().optional(),
        name: z.string().min(3).max(80),
        goal: z.string().min(3).max(500),
        triggerWords: z.string().min(2).max(300),
        procedure: z.string().min(10).max(4000),
        constraints: z.string().max(1000).optional(),
        evidence: z.string().max(2000).optional(),
      })
      .strict()
      .parse(req.body ?? {});
    const s = saveSkill(db, {
      name: body.name,
      goal: body.goal,
      triggerWords: body.triggerWords,
      procedure: body.procedure,
      ...(body.id ? { id: body.id } : {}),
      ...(body.constraints !== undefined ? { constraints: body.constraints } : {}),
      ...(body.evidence !== undefined ? { evidence: body.evidence } : {}),
    });
    audit(db, { actor: 'usuario', action: body.id ? 'skill.update' : 'skill.create', target: s.id, outcome: 'ok' });
    return reply.code(body.id ? 200 : 201).send(s);
  });

  app.post('/api/skills/:id/status', async (req) => {
    const { status } = z.object({ status: z.enum(['draft', 'active', 'retired']) }).strict().parse(req.body ?? {});
    return setSkillStatus(db, id.parse(req.params).id, status);
  });

  app.delete('/api/skills/:id', async (req) => {
    deleteSkill(db, id.parse(req.params).id);
    return { removed: true };
  });
}
