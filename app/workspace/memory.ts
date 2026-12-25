import { randomUUID } from 'node:crypto';
import { getRow, getRows, run, transaction, type Db } from '../core/db/database.ts';
import { AGENT_IDS } from '../core/ai/agents.ts';
import { toFtsQuery } from '../core/search.ts';
import { audit } from '../core/security/audit.ts';
import { ProjectError } from './projects.ts';

/**
 * Memoria compartida e independiente de proveedores (§20–21). No es reentrenar modelos:
 * es conocimiento guardado y validado que se entrega a la IA cuando es relevante.
 *  - Ámbito: global (preferencias, conocimiento técnico general) o de un proyecto (datos privados
 *    de ese proyecto o cliente, que nunca se comparten con otros proyectos).
 *  - Estados: observación → hipótesis → propuesta → validado / rechazado / obsoleto.
 *    Las IA solo pueden PROPONER; solo lo validado se usa.
 *  - Nunca se guardan secretos (se rechazan al crear o editar).
 *  - Cada recuerdo registra origen, fecha, confianza, evidencia, vigencia, versión y último uso.
 */

export const MEMORY_KINDS = ['preference', 'technical', 'project', 'business', 'skill_note'] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];
export const MEMORY_STATUSES = ['observation', 'hypothesis', 'proposal', 'validated', 'obsolete', 'rejected'] as const;
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];
export type Confidence = 'baja' | 'media' | 'alta';

export interface Memory {
  id: string;
  scope: 'global' | 'project';
  projectId: string | null;
  projectName: string | null;
  kind: MemoryKind;
  content: string;
  status: MemoryStatus;
  source: 'user' | 'agent' | 'system';
  sourceAgent: string | null;
  sourceMessageId: string | null;
  evidence: string;
  confidence: Confidence;
  validUntil: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

/** Patrones de secretos: claves de API, tokens, claves privadas, contraseñas escritas. */
const SECRET_PATTERNS = [
  /\bsk-[A-Za-z0-9_-]{16,}/,
  /\bAKIA[0-9A-Z]{16}\b/,
  /\bgh[pousr]_[A-Za-z0-9]{20,}/,
  /\bxox[abprs]-[A-Za-z0-9-]{10,}/,
  /\bAIza[0-9A-Za-z_-]{30,}/,
  /-----BEGIN [A-Z ]*PRIVATE KEY-----/,
  /\b(contraseñ|password|passwd|pwd|clave|api[_ -]?key|secret|token)\w*\s*[:=]\s*\S{4,}/i,
  /\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}/,
];

export function containsSecret(text: string): boolean {
  return SECRET_PATTERNS.some((re) => re.test(text));
}

interface MemoryRow {
  id: string;
  scope: Memory['scope'];
  project_id: string | null;
  project_name: string | null;
  kind: MemoryKind;
  content: string;
  status: MemoryStatus;
  source: Memory['source'];
  source_agent: string | null;
  source_message_id: string | null;
  evidence: string;
  confidence: Confidence;
  valid_until: string | null;
  version: number;
  created_at: string;
  updated_at: string;
  last_used_at: string | null;
}

const SELECT = 'SELECT m.*, p.name AS project_name FROM memories m LEFT JOIN projects p ON p.id = m.project_id';

function toMemory(r: MemoryRow): Memory {
  return {
    id: r.id,
    scope: r.scope,
    projectId: r.project_id,
    projectName: r.project_name,
    kind: r.kind,
    content: r.content,
    status: r.status,
    source: r.source,
    sourceAgent: r.source_agent,
    sourceMessageId: r.source_message_id,
    evidence: r.evidence,
    confidence: r.confidence,
    validUntil: r.valid_until,
    version: r.version,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    lastUsedAt: r.last_used_at,
  };
}

export function getMemory(db: Db, id: string): Memory {
  const r = getRow<MemoryRow>(db, `${SELECT} WHERE m.id = ?`, id);
  if (!r) throw new ProjectError(404, 'El recuerdo no existe.');
  return toMemory(r);
}

export interface NewMemory {
  scope: 'global' | 'project';
  projectId?: string | null;
  kind: MemoryKind;
  content: string;
  status?: MemoryStatus;
  source?: Memory['source'];
  sourceAgent?: string | null;
  sourceMessageId?: string | null;
  evidence?: string;
  confidence?: Confidence;
  validUntil?: string | null;
}

function checkContent(content: string): string {
  const clean = content.replace(/\s+/g, ' ').trim();
  if (clean.length < 3) throw new ProjectError(400, 'El recuerdo es demasiado corto.');
  if (clean.length > 2000) throw new ProjectError(400, 'El recuerdo no puede superar 2000 caracteres.');
  if (containsSecret(clean)) throw new ProjectError(400, 'Parece contener un secreto (clave, token o contraseña). La memoria nunca guarda secretos.');
  return clean;
}

export function createMemory(db: Db, input: NewMemory, actor = 'usuario'): Memory {
  const content = checkContent(input.content);
  const scope = input.scope;
  const projectId = scope === 'project' ? (input.projectId ?? null) : null;
  if (scope === 'project' && !projectId) throw new ProjectError(400, 'Un recuerdo de proyecto necesita el proyecto.');
  if (projectId && !getRow(db, 'SELECT 1 FROM projects WHERE id = ?', projectId)) throw new ProjectError(404, 'El proyecto no existe.');
  // Lo que escribe el usuario queda validado; lo que propone una IA, pendiente de validar.
  const status: MemoryStatus = input.status ?? (input.source === 'agent' ? 'proposal' : 'validated');
  const id = randomUUID();
  const now = new Date().toISOString();
  transaction(db, () => {
    run(
      db,
      `INSERT INTO memories (id, scope, project_id, kind, content, status, source, source_agent, source_message_id, evidence, confidence, valid_until, created_at, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id,
      scope,
      projectId,
      input.kind,
      content,
      status,
      input.source ?? 'user',
      input.sourceAgent ?? null,
      input.sourceMessageId ?? null,
      (input.evidence ?? '').trim().slice(0, 2000),
      input.confidence ?? (input.source === 'agent' ? 'baja' : 'media'),
      input.validUntil ?? null,
      now,
      now,
    );
    run(db, 'INSERT INTO memory_fts (memory_id, content) VALUES (?, ?)', id, content);
    audit(db, { actor, action: 'memory.create', target: id, outcome: 'ok', details: { scope, kind: input.kind, status } });
  });
  return getMemory(db, id);
}

export interface MemoryPatch {
  content?: string;
  kind?: MemoryKind;
  status?: MemoryStatus;
  evidence?: string;
  confidence?: Confidence;
  validUntil?: string | null;
  scope?: 'global' | 'project';
}

export function updateMemory(db: Db, id: string, patch: MemoryPatch, actor = 'usuario'): Memory {
  const before = getMemory(db, id);
  const content = patch.content !== undefined ? checkContent(patch.content) : before.content;
  const scope = patch.scope ?? before.scope;
  if (scope === 'project' && !before.projectId) throw new ProjectError(400, 'Este recuerdo no pertenece a ningún proyecto.');
  transaction(db, () => {
    run(
      db,
      `UPDATE memories SET content = ?, kind = ?, status = ?, evidence = ?, confidence = ?, valid_until = ?, scope = ?, project_id = ?,
              version = version + ?, updated_at = ? WHERE id = ?`,
      content,
      patch.kind ?? before.kind,
      patch.status ?? before.status,
      patch.evidence !== undefined ? patch.evidence.trim().slice(0, 2000) : before.evidence,
      patch.confidence ?? before.confidence,
      patch.validUntil !== undefined ? patch.validUntil : before.validUntil,
      scope,
      scope === 'project' ? before.projectId : null,
      content !== before.content ? 1 : 0,
      new Date().toISOString(),
      id,
    );
    if (content !== before.content) {
      run(db, 'DELETE FROM memory_fts WHERE memory_id = ?', id);
      run(db, 'INSERT INTO memory_fts (memory_id, content) VALUES (?, ?)', id, content);
    }
    audit(db, { actor, action: 'memory.update', target: id, outcome: 'ok', details: { status: patch.status ?? null, scope } });
  });
  return getMemory(db, id);
}

export function deleteMemory(db: Db, id: string, actor = 'usuario'): void {
  getMemory(db, id);
  transaction(db, () => {
    run(db, 'DELETE FROM memory_fts WHERE memory_id = ?', id);
    run(db, 'DELETE FROM memories WHERE id = ?', id);
    audit(db, { actor, action: 'memory.delete', target: id, outcome: 'ok' });
  });
}

export function listMemories(db: Db, filter: { statuses?: MemoryStatus[]; projectId?: string; q?: string } = {}): Memory[] {
  const where: string[] = [];
  const params: string[] = [];
  if (filter.statuses?.length) {
    where.push(`m.status IN (${filter.statuses.map(() => '?').join(', ')})`);
    params.push(...filter.statuses);
  }
  if (filter.projectId) {
    where.push("(m.scope = 'global' OR m.project_id = ?)");
    params.push(filter.projectId);
  }
  const fts = filter.q ? toFtsQuery(filter.q) : null;
  if (fts) {
    where.push('m.id IN (SELECT memory_id FROM memory_fts WHERE memory_fts MATCH ?)');
    params.push(fts);
  }
  return getRows<MemoryRow>(db, `${SELECT} ${where.length ? `WHERE ${where.join(' AND ')}` : ''} ORDER BY m.updated_at DESC LIMIT 500`, ...params).map(toMemory);
}

/**
 * Recuerdos validados parecidos (posibles duplicados o contradicciones) en el mismo ámbito.
 * Se comparan las palabras significativas; la decisión la toma el usuario.
 */
export function similarMemories(db: Db, id: string): Memory[] {
  const m = getMemory(db, id);
  const words = [...new Set(m.content.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').match(/[a-z0-9ñ]{4,}/g) ?? [])].slice(0, 12);
  if (!words.length) return [];
  const query = words.map((w) => `"${w}"`).join(' OR ');
  return getRows<MemoryRow>(
    db,
    `${SELECT} WHERE m.id IN (SELECT memory_id FROM memory_fts WHERE memory_fts MATCH ? ORDER BY rank LIMIT 20)
       AND m.id <> ? AND m.status = 'validated' AND (m.valid_until IS NULL OR m.valid_until > ?)
       AND (m.scope = 'global' OR m.project_id IS ?) LIMIT 5`,
    query,
    id,
    new Date().toISOString(),
    m.projectId,
  ).map(toMemory);
}

/**
 * Recuerdos para las instrucciones de la IA (§18 y §20): solo validados, vigentes, globales o del
 * MISMO proyecto (aislamiento), priorizando preferencias y lo relacionado con el mensaje.
 */
export function memoriesForPrompt(db: Db, projectId: string | null, message: string, budgetChars = 2000): string | null {
  const now = new Date().toISOString();
  const base = `${SELECT} WHERE m.status = 'validated' AND (m.valid_until IS NULL OR m.valid_until > ?) AND (m.scope = 'global' OR m.project_id IS ?)`;
  const related = (() => {
    // Cualquiera de las palabras significativas del mensaje (OR), no todas a la vez.
    const fts = message
      .split(/\s+/)
      .filter((w) => w.length >= 4)
      .slice(0, 10)
      .map((w) => toFtsQuery(w))
      .filter(Boolean)
      .join(' OR ');
    if (!fts) return [];
    try {
      return getRows<MemoryRow>(db, `${base} AND m.id IN (SELECT memory_id FROM memory_fts WHERE memory_fts MATCH ?)`, now, projectId, fts);
    } catch {
      return [];
    }
  })();
  const preferences = getRows<MemoryRow>(db, `${base} AND m.kind IN ('preference', 'project') ORDER BY m.updated_at DESC LIMIT 20`, now, projectId);
  const chosen = new Map<string, MemoryRow>();
  for (const r of [...related, ...preferences]) chosen.set(r.id, r);
  if (!chosen.size) return null;
  const lines: string[] = [];
  let used = 0;
  const usedIds: string[] = [];
  for (const r of chosen.values()) {
    const line = `- ${r.scope === 'project' ? '[este proyecto] ' : ''}${r.content}`;
    if (used + line.length > budgetChars) break;
    used += line.length;
    lines.push(line);
    usedIds.push(r.id);
  }
  if (usedIds.length) run(db, `UPDATE memories SET last_used_at = ? WHERE id IN (${usedIds.map(() => '?').join(', ')})`, now, ...usedIds);
  return lines.join('\n');
}

/** Marca con la que una IA propone recordar algo duradero: [[RECUERDO: texto]]. */
const MEMORY_MARKER = /\[\[RECUERDO:\s*([^\]]{3,500})\]\]/g;

export function extractMemoryProposals(text: string): { text: string; proposals: string[] } {
  const proposals = [...text.matchAll(MEMORY_MARKER)].map((m) => m[1]!.trim()).slice(0, 3);
  return { text: proposals.length ? text.replace(MEMORY_MARKER, '').replace(/\n{3,}/g, '\n\n').trim() : text, proposals };
}

export function exportMemories(db: Db): Record<string, unknown> {
  return { format: 'spookyworkspace.memory', version: 1, exportedAt: new Date().toISOString(), memories: listMemories(db), skills: getRows(db, 'SELECT * FROM skills ORDER BY name') };
}

// ---------- Habilidades (§22) ----------

export interface Skill {
  id: string;
  name: string;
  goal: string;
  triggerWords: string;
  procedure: string;
  constraints: string;
  evidence: string;
  status: 'draft' | 'active' | 'retired';
  version: number;
  updatedAt: string;
}

interface SkillRow {
  id: string;
  name: string;
  goal: string;
  trigger_words: string;
  procedure: string;
  constraints: string;
  evidence: string;
  status: Skill['status'];
  version: number;
  updated_at: string;
}

const toSkill = (r: SkillRow): Skill => ({
  id: r.id,
  name: r.name,
  goal: r.goal,
  triggerWords: r.trigger_words,
  procedure: r.procedure,
  constraints: r.constraints,
  evidence: r.evidence,
  status: r.status,
  version: r.version,
  updatedAt: r.updated_at,
});

export function listSkills(db: Db): Skill[] {
  return getRows<SkillRow>(db, 'SELECT * FROM skills ORDER BY status, name').map(toSkill);
}

export function saveSkill(db: Db, input: { id?: string; name: string; goal: string; triggerWords: string; procedure: string; constraints?: string; evidence?: string }): Skill {
  for (const t of [input.name, input.goal, input.procedure, input.constraints ?? '', input.evidence ?? '']) {
    if (containsSecret(t)) throw new ProjectError(400, 'La habilidad parece contener un secreto. No se guardan secretos.');
  }
  const now = new Date().toISOString();
  if (input.id) {
    const cur = getRow<SkillRow>(db, 'SELECT * FROM skills WHERE id = ?', input.id);
    if (!cur) throw new ProjectError(404, 'La habilidad no existe.');
    // Cambiar el contenido devuelve la habilidad a borrador: hay que volver a validarla.
    run(
      db,
      "UPDATE skills SET name = ?, goal = ?, trigger_words = ?, procedure = ?, constraints = ?, evidence = ?, status = 'draft', version = version + 1, updated_at = ? WHERE id = ?",
      input.name.trim(),
      input.goal.trim(),
      input.triggerWords.trim(),
      input.procedure.trim(),
      (input.constraints ?? '').trim(),
      (input.evidence ?? cur.evidence).trim(),
      now,
      input.id,
    );
    return toSkill(getRow<SkillRow>(db, 'SELECT * FROM skills WHERE id = ?', input.id)!);
  }
  const id = randomUUID();
  try {
    run(
      db,
      'INSERT INTO skills (id, name, goal, trigger_words, procedure, constraints, evidence, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
      id,
      input.name.trim(),
      input.goal.trim(),
      input.triggerWords.trim(),
      input.procedure.trim(),
      (input.constraints ?? '').trim(),
      (input.evidence ?? '').trim(),
      now,
      now,
    );
  } catch (e) {
    if (/UNIQUE/.test((e as Error).message)) throw new ProjectError(409, 'Ya existe una habilidad con ese nombre.');
    if (/CHECK/.test((e as Error).message)) throw new ProjectError(400, 'Revisa los campos: nombre (3–80), objetivo, palabras de activación y procedimiento (mín. 10 caracteres).');
    throw e;
  }
  return toSkill(getRow<SkillRow>(db, 'SELECT * FROM skills WHERE id = ?', id)!);
}

/** Activar exige evidencia de que la habilidad funcionó (§22: validar antes de activar). */
export function setSkillStatus(db: Db, id: string, status: Skill['status'], actor = 'usuario'): Skill {
  const cur = getRow<SkillRow>(db, 'SELECT * FROM skills WHERE id = ?', id);
  if (!cur) throw new ProjectError(404, 'La habilidad no existe.');
  if (status === 'active' && cur.evidence.trim().length < 10) throw new ProjectError(400, 'Para activar una habilidad, describe la evidencia de que funcionó (pruebas o resultados reales).');
  run(db, 'UPDATE skills SET status = ?, updated_at = ? WHERE id = ?', status, new Date().toISOString(), id);
  audit(db, { actor, action: 'skill.status', target: id, outcome: 'ok', details: { status } });
  return toSkill(getRow<SkillRow>(db, 'SELECT * FROM skills WHERE id = ?', id)!);
}

export function deleteSkill(db: Db, id: string): void {
  run(db, 'DELETE FROM skills WHERE id = ?', id);
}

/** Habilidades activas cuyas palabras de activación aparecen en el mensaje. */
export function skillsForPrompt(db: Db, message: string, budgetChars = 2500): string | null {
  const text = message.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '');
  const matched = getRows<SkillRow>(db, "SELECT * FROM skills WHERE status = 'active' ORDER BY name").filter((s) =>
    s.trigger_words
      .split(',')
      .map((w) => w.trim().toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, ''))
      .some((w) => w.length >= 3 && text.includes(w)),
  );
  if (!matched.length) return null;
  let out = '';
  for (const s of matched) {
    const block = `### ${s.name}\nObjetivo: ${s.goal}\nProcedimiento:\n${s.procedure}${s.constraints ? `\nRestricciones: ${s.constraints}` : ''}\n`;
    if (out.length + block.length > budgetChars) break;
    out += block;
  }
  return out.trim() || null;
}

// ---------- Evaluación objetiva (§24) ----------

export function setFeedback(db: Db, messageId: string, rating: 1 | -1 | 0, note?: string): void {
  const msg = getRow<{ role: string }>(db, 'SELECT role FROM messages WHERE id = ?', messageId);
  if (!msg || msg.role !== 'assistant') throw new ProjectError(404, 'Solo se pueden valorar respuestas de una IA.');
  if (rating === 0) {
    run(db, 'DELETE FROM message_feedback WHERE message_id = ?', messageId);
    return;
  }
  run(
    db,
    `INSERT INTO message_feedback (message_id, rating, note, created_at) VALUES (?, ?, ?, ?)
     ON CONFLICT(message_id) DO UPDATE SET rating = excluded.rating, note = excluded.note, created_at = excluded.created_at`,
    messageId,
    rating,
    note?.trim().slice(0, 500) || null,
    new Date().toISOString(),
  );
}

export interface AgentStats {
  agent: string;
  runs: number;
  succeeded: number;
  failed: number;
  writes: number;
  medianSeconds: number | null;
  useful: number;
  notUseful: number;
}

/** Estadísticas reales por IA (sin puntuaciones inventadas: solo recuentos y medianas). */
export function agentStats(db: Db): AgentStats[] {
  return AGENT_IDS.map((agent) => {
    const counts = getRow<{ runs: number; ok: number; failed: number; writes: number }>(
      db,
      `SELECT count(*) AS runs, sum(status = 'succeeded') AS ok, sum(status = 'failed') AS failed, sum(access = 'write') AS writes
         FROM agent_runs WHERE agent = ? AND status <> 'running'`,
      agent,
    );
    const durations = getRows<{ d: number }>(db, "SELECT duration_ms AS d FROM agent_runs WHERE agent = ? AND status = 'succeeded' AND duration_ms IS NOT NULL ORDER BY d", agent).map((r) => r.d);
    const fb = getRow<{ up: number; down: number }>(
      db,
      `SELECT sum(f.rating = 1) AS up, sum(f.rating = -1) AS down FROM message_feedback f JOIN messages m ON m.id = f.message_id
        WHERE json_extract(m.meta, '$.agent') = ?`,
      agent,
    );
    return {
      agent,
      runs: counts?.runs ?? 0,
      succeeded: counts?.ok ?? 0,
      failed: counts?.failed ?? 0,
      writes: counts?.writes ?? 0,
      medianSeconds: durations.length ? Math.round(durations[Math.floor(durations.length / 2)]! / 100) / 10 : null,
      useful: fb?.up ?? 0,
      notUseful: fb?.down ?? 0,
    };
  });
}
