import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { Db } from '../../core/db/database.ts';
import { audit } from '../../core/security/audit.ts';
import { getSetting } from '../../core/settings.ts';
import {
  conversationProjectId,
  createConversation,
  getAttachment,
  listConversations,
  listMessages,
  postUserMessage,
  updateConversation,
} from '../../workspace/conversations.ts';
import { openInExplorer, openInVSCode, pickFolder, vscodeInfo } from '../../workspace/desktop.ts';
import { addEvent, listEvents } from '../../workspace/events.ts';
import { listDir, readProjectFile, readProjectImage, resolveInProject } from '../../workspace/files.ts';
import { addDelivery, deleteDelivery, getAcademic, saveAcademic, setDeliveryDone } from '../../workspace/academic.ts';
import { fileHistory, readVersion, restoreVersion, undoRestore } from '../../workspace/versions.ts';
import { detectGit, gitDiff, gitStatus } from '../../workspace/git.ts';
import { indexProjectAsync, indexStatus, searchCode } from '../../workspace/repoIndex.ts';
import { latestTeam } from '../../workspace/team.ts';
import {
  createProject,
  exportProject,
  getProject,
  importProject,
  listProjects,
  PROJECT_KINDS,
  ProjectError,
  projectGuard,
  removeProject,
  SUPERVISION_MODES,
  touchOpened,
  updateProject,
  type Project,
} from '../../workspace/projects.ts';
import { addCommand, listCommands, removeCommand } from '../../workspace/runner.ts';
import type { WorkspaceRuntime } from '../../workspace/runtime.ts';

const id = z.object({ id: z.uuid() });
const relPath = z.object({ path: z.string().max(1000).default('') });
const kind = z.enum(PROJECT_KINDS);

const createBody = z
  .object({
    name: z.string().trim().min(1).max(120),
    kind,
    description: z.string().max(2000).optional(),
    instructions: z.string().max(20000).optional(),
    createFolder: z.boolean(),
  })
  .strict();
const importBody = z
  .object({ path: z.string().trim().min(3).max(1000), name: z.string().trim().max(120).optional(), kind, description: z.string().max(2000).optional() })
  .strict();
const patchBody = z
  .object({
    name: z.string().trim().min(1).max(120),
    description: z.string().max(2000),
    instructions: z.string().max(20000),
    supervisionMode: z.enum(SUPERVISION_MODES),
    status: z.enum(['active', 'archived']),
    options: z.object({ collabReview: z.boolean(), economy: z.boolean(), team: z.boolean() }).partial().strict(),
  })
  .partial()
  .strict();
const openBody = z
  .object({ target: z.enum(['vscode', 'explorer']), path: z.string().max(1000).optional(), line: z.number().int().min(1).max(10_000_000).optional() })
  .strict();
const messageBody = z
  .object({
    content: z.string().max(100_000),
    agent: z.enum(['auto', 'claude', 'codex', 'gemini']).optional(),
    attachments: z
      .array(z.object({ name: z.string().min(1).max(255), mime: z.string().max(150), data: z.base64() }).strict())
      .max(10)
      .optional(),
  })
  .strict();
const runBody = z.union([
  z.object({ commandId: z.uuid() }).strict(),
  z.object({ command: z.string().trim().min(1).max(2000), name: z.string().trim().max(80).optional() }).strict(),
]);

/** Para descargas: nombre ASCII de respaldo + nombre UTF-8 (RFC 5987). */
function contentDisposition(name: string): string {
  const ascii = name.normalize('NFD').replace(/[^\x20-\x7e]/g, '_').replace(/["\\]/g, '_');
  return `attachment; filename="${ascii}"; filename*=UTF-8''${encodeURIComponent(name)}`;
}

function maybeAutoOpen(db: Db, project: Project): void {
  if (!project.path || project.kind !== 'software' || !getSetting(db, 'vscode.autoOpen') || !vscodeInfo().available) return;
  try {
    openInVSCode(project.path);
    addEvent(db, project.id, 'project.opened', 'Abierto en Visual Studio Code automáticamente');
  } catch {
    /* no bloquea la creación */
  }
}

export function registerWorkspaceRoutes(app: FastifyInstance, db: Db, workspace: WorkspaceRuntime): void {
  const project = (params: unknown) => getProject(db, id.parse(params).id);

  // --- Proyectos ---
  app.get('/api/projects', async (req) => {
    const q = z.object({ status: z.enum(['active', 'archived']).default('active'), q: z.string().max(120).optional() }).parse(req.query ?? {});
    const projects = listProjects(db, { status: q.status, ...(q.q ? { q: q.q } : {}) });
    return { projects: projects.map((p) => ({ ...p, watching: workspace.watchers.isWatching(p.id) })) };
  });

  app.post('/api/projects', async (req, reply) => {
    const body = createBody.parse(req.body ?? {});
    const created = createProject(db, {
      name: body.name,
      kind: body.kind,
      createFolder: body.createFolder,
      ...(body.description !== undefined ? { description: body.description } : {}),
      ...(body.instructions !== undefined ? { instructions: body.instructions } : {}),
    });
    workspace.syncWatchers();
    if (created.path) workspace.scheduleIndex(created.id);
    maybeAutoOpen(db, created);
    return reply.code(201).send(created);
  });

  app.post('/api/projects/import', async (req, reply) => {
    const body = importBody.parse(req.body ?? {});
    const imported = importProject(db, {
      path: body.path,
      kind: body.kind,
      ...(body.name ? { name: body.name } : {}),
      ...(body.description !== undefined ? { description: body.description } : {}),
    });
    workspace.syncWatchers();
    workspace.scheduleIndex(imported.id);
    maybeAutoOpen(db, imported);
    return reply.code(201).send(imported);
  });

  app.get('/api/projects/:id', async (req) => {
    const p = project(req.params);
    touchOpened(db, p.id);
    return { ...p, watching: workspace.watchers.isWatching(p.id) };
  });

  app.patch('/api/projects/:id', async (req) => {
    const { id: projectId } = id.parse(req.params);
    const patch = patchBody.parse(req.body ?? {});
    const updated = updateProject(db, projectId, {
      ...(patch.name !== undefined ? { name: patch.name } : {}),
      ...(patch.description !== undefined ? { description: patch.description } : {}),
      ...(patch.instructions !== undefined ? { instructions: patch.instructions } : {}),
      ...(patch.supervisionMode !== undefined ? { supervisionMode: patch.supervisionMode } : {}),
      ...(patch.status !== undefined ? { status: patch.status } : {}),
      ...(patch.options !== undefined ? { options: Object.fromEntries(Object.entries(patch.options).filter(([, v]) => v !== undefined)) } : {}),
    });
    if (patch.status) workspace.syncWatchers();
    return updated;
  });

  app.delete('/api/projects/:id', async (req) => {
    const { id: projectId, name } = project(req.params);
    const { confirmName } = z.object({ confirmName: z.string().max(120) }).strict().parse(req.body ?? {});
    // Sin la confirmación correcta no se detiene nada.
    if (confirmName.trim() === name) {
      workspace.watchers.unwatch(projectId);
      await workspace.runner.stopProject(projectId);
    }
    removeProject(db, projectId, confirmName, workspace.attachmentsDir);
    return { removed: true };
  });

  app.get('/api/projects/:id/export', async (req, reply) => {
    const p = project(req.params);
    const data = exportProject(db, p.id);
    reply.header('content-disposition', contentDisposition(`${p.name}.spooky.json`));
    return reply.type('application/json; charset=utf-8').send(JSON.stringify(data, null, 2));
  });

  app.post('/api/projects/:id/open', async (req) => {
    const p = project(req.params);
    const body = openBody.parse(req.body ?? {});
    projectGuard(p);
    const target = body.path ? resolveInProject(p, body.path) : p.path!;
    if (body.target === 'vscode') {
      if (!vscodeInfo().available) throw new ProjectError(503, 'No se encontró Visual Studio Code en este equipo.');
      openInVSCode(p.path!, target === p.path ? undefined : target, body.line);
      addEvent(db, p.id, 'project.opened', body.path ? `Abierto en VS Code: ${body.path}` : 'Abierto en Visual Studio Code');
    } else {
      openInExplorer(target, target !== p.path && fs.existsSync(target) && fs.statSync(target).isFile());
    }
    return { opened: true };
  });

  // --- Archivos y Git ---
  app.get('/api/projects/:id/files', async (req) => listDir(project(req.params), relPath.parse(req.query ?? {}).path));
  app.get('/api/projects/:id/file', async (req) => readProjectFile(project(req.params), relPath.parse(req.query ?? {}).path));
  app.get('/api/projects/:id/image', async (req, reply) => {
    const img = readProjectImage(project(req.params), relPath.parse(req.query ?? {}).path);
    // Una imagen SVG nunca puede ejecutar código en el origen de la aplicación.
    reply.header('content-security-policy', "default-src 'none'; style-src 'unsafe-inline'; sandbox");
    reply.header('cache-control', 'no-store');
    return reply.type(img.mime).send(img.data);
  });
  /** Descargar cualquier archivo del proyecto (§38). Siempre como descarga y en caja de arena. */
  app.get('/api/projects/:id/download', async (req, reply) => {
    const file = resolveInProject(project(req.params), relPath.parse(req.query ?? {}).path);
    const st = fs.existsSync(file) ? fs.statSync(file) : null;
    if (!st?.isFile()) throw new ProjectError(404, 'El archivo no existe o es una carpeta.');
    reply.header('content-disposition', contentDisposition(path.basename(file)));
    reply.header('content-security-policy', "default-src 'none'; sandbox");
    reply.header('content-length', String(st.size));
    return reply.type('application/octet-stream').send(fs.createReadStream(file));
  });
  app.get('/api/projects/:id/git', async (req) => gitStatus(project(req.params)));
  // --- Proyectos académicos (§37) ---
  app.get('/api/projects/:id/academic', async (req) => getAcademic(db, project(req.params).id));
  app.put('/api/projects/:id/academic', async (req) => {
    const body = z.object({ course: z.string().max(200), requirements: z.string().max(8000), rubric: z.string().max(12000) }).partial().strict().parse(req.body ?? {});
    return saveAcademic(db, project(req.params).id, Object.fromEntries(Object.entries(body).filter(([, v]) => v !== undefined)));
  });
  app.post('/api/projects/:id/academic/deliveries', async (req, reply) => {
    const body = z.object({ title: z.string().trim().min(1).max(200), dueDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/) }).strict().parse(req.body ?? {});
    return reply.code(201).send(addDelivery(db, project(req.params).id, body));
  });
  app.patch('/api/deliveries/:id', async (req) => {
    const { done } = z.object({ done: z.boolean() }).strict().parse(req.body ?? {});
    setDeliveryDone(db, id.parse(req.params).id, done);
    return { done };
  });
  app.delete('/api/deliveries/:id', async (req) => {
    deleteDelivery(db, id.parse(req.params).id);
    return { removed: true };
  });
  // --- Versiones de un archivo (§31): Git solo en lectura; restaurar guarda antes una copia ---
  const versionsDir = path.join(path.dirname(workspace.attachmentsDir), 'versiones');
  const shaParam = z.object({ id: z.uuid(), sha: z.string().regex(/^[0-9a-f]{7,40}$/i) });
  app.get('/api/projects/:id/versions', async (req) => ({ versions: await fileHistory(project(req.params), relPath.parse(req.query ?? {}).path) }));
  app.get('/api/projects/:id/versions/:sha', async (req) => {
    const { id: pid, sha } = shaParam.parse(req.params);
    return readVersion(project({ id: pid }), relPath.parse(req.query ?? {}).path, sha);
  });
  app.post('/api/projects/:id/versions/:sha/restore', async (req) => {
    const { id: pid, sha } = shaParam.parse(req.params);
    const { path: rel } = z.object({ path: z.string().min(1).max(1000) }).strict().parse(req.body ?? {});
    return restoreVersion(db, project({ id: pid }), rel, sha, versionsDir);
  });
  app.post('/api/projects/:id/versions/undo', async (req) => {
    const { undoId } = z.object({ undoId: z.uuid() }).strict().parse(req.body ?? {});
    return undoRestore(db, project(req.params), undoId, versionsDir);
  });
  app.get('/api/projects/:id/index', async (req) => indexStatus(db, project(req.params).id));
  app.post('/api/projects/:id/index', async (req) => {
    const p = project(req.params);
    projectGuard(p);
    const result = await indexProjectAsync(db, p);
    addEvent(db, p.id, 'index.rebuilt', `Índice del proyecto actualizado (${result.updated} archivos procesados en ${result.ms} ms)`);
    return { ...result, status: indexStatus(db, p.id) };
  });
  app.get('/api/projects/:id/code-search', async (req) => {
    const p = project(req.params);
    const { q } = z.object({ q: z.string().max(200).default('') }).parse(req.query ?? {});
    return { results: searchCode(db, p.id, q) };
  });
  app.get('/api/projects/:id/git/diff', async (req) => gitDiff(project(req.params), relPath.parse(req.query ?? {}).path));
  app.get('/api/projects/:id/events', async (req) => {
    const p = project(req.params);
    const q = z.object({ before: z.coerce.number().int().positive().optional(), limit: z.coerce.number().int().min(1).max(200).default(50) }).parse(req.query ?? {});
    return { events: listEvents(db, p.id, { limit: q.limit, ...(q.before ? { before: q.before } : {}) }) };
  });

  // --- Conversaciones ---
  app.get('/api/projects/:id/conversations', async (req) => ({ conversations: listConversations(db, project(req.params).id) }));
  app.post('/api/projects/:id/conversations', async (req, reply) => {
    const p = project(req.params);
    const { title } = z.object({ title: z.string().max(200).optional() }).strict().parse(req.body ?? {});
    return reply.code(201).send(createConversation(db, p.id, title));
  });
  app.patch('/api/conversations/:id', async (req) => {
    const { id: conversationId } = id.parse(req.params);
    const patch = z.object({ title: z.string().trim().min(1).max(200), archived: z.boolean() }).partial().strict().parse(req.body ?? {});
    updateConversation(db, conversationId, {
      ...(patch.title !== undefined ? { title: patch.title } : {}),
      ...(patch.archived !== undefined ? { archived: patch.archived } : {}),
    });
    return { updated: true };
  });
  app.get('/api/conversations/:id/messages', async (req) => {
    const { id: conversationId } = id.parse(req.params);
    const q = z.object({ before: z.string().max(40).optional(), limit: z.coerce.number().int().min(1).max(300).default(100) }).parse(req.query ?? {});
    return { messages: listMessages(db, conversationId, { limit: q.limit, ...(q.before ? { before: q.before } : {}) }), team: latestTeam(db, conversationId) };
  });
  app.post('/api/conversations/:id/messages', { bodyLimit: 40 * 1024 * 1024 }, async (req, reply) => {
    const { id: conversationId } = id.parse(req.params);
    const body = messageBody.parse(req.body ?? {});
    const message = postUserMessage(
      db,
      conversationId,
      {
        content: body.content,
        agent: body.agent ?? getSetting(db, 'agents.default'),
        attachments: (body.attachments ?? []).map((a) => ({ name: a.name, mime: a.mime, data: Buffer.from(a.data, 'base64') })),
      },
      workspace.attachmentsDir,
    );
    return reply.code(201).send(message);
  });
  app.get('/api/attachments/:id', async (req, reply) => {
    const att = getAttachment(db, id.parse(req.params).id, workspace.attachmentsDir);
    // Siempre como descarga y en caja de arena: un adjunto HTML/SVG no puede ejecutarse en la app.
    reply.header('content-disposition', contentDisposition(att.name));
    reply.header('content-security-policy', "default-src 'none'; sandbox");
    return reply.type('application/octet-stream').send(fs.createReadStream(att.file));
  });

  // --- Comandos y ejecuciones ---
  app.get('/api/projects/:id/commands', async (req) => {
    const p = project(req.params);
    return { commands: listCommands(db, p.id), runs: workspace.runner.list(p.id) };
  });
  app.post('/api/projects/:id/commands', async (req, reply) => {
    const p = project(req.params);
    const body = z.object({ name: z.string().max(80).default(''), command: z.string().trim().min(1).max(2000) }).strict().parse(req.body ?? {});
    return reply.code(201).send(addCommand(db, p.id, body.name, body.command));
  });
  app.delete('/api/commands/:id', async (req) => {
    removeCommand(db, id.parse(req.params).id);
    return { removed: true };
  });
  app.post('/api/projects/:id/runs', async (req, reply) => {
    const p = project(req.params);
    const body = runBody.parse(req.body ?? {});
    const started = workspace.runner.start(p.id, body);
    return reply.code(201).send(started);
  });
  app.get('/api/runs/:id', async (req) => workspace.runner.get(id.parse(req.params).id));
  app.post('/api/runs/:id/stop', async (req) => {
    const runId = id.parse(req.params).id;
    await workspace.runner.stop(runId);
    return { stopping: true };
  });

  // --- Integraciones del escritorio ---
  app.get('/api/system/integrations', async () => ({ vscode: vscodeInfo(), git: { available: (await detectGit()) !== null, version: await detectGit() } }));
  app.post('/api/system/pick-folder', async (req) => {
    const { initial } = z.object({ initial: z.string().max(1000).optional() }).strict().parse(req.body ?? {});
    const chosen = await pickFolder(initial && path.isAbsolute(initial) ? initial : undefined);
    audit(db, { actor: 'usuario', action: 'system.pick_folder', outcome: 'ok', details: { chosen: chosen !== null } });
    return { path: chosen };
  });
}
