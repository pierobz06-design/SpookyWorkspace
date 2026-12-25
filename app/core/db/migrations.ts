import { createHash } from 'node:crypto';
import { getRows, run, transaction, type Db } from './database.ts';

export interface Migration {
  readonly version: number;
  readonly name: string;
  readonly sql: string;
}

/**
 * Migraciones versionadas. REGLA: nunca editar una migración ya aplicada;
 * para cambiar el esquema se añade una nueva. El checksum detecta ediciones.
 * La base se crea VACÍA: solo estructura, sin datos de ejemplo (§57).
 */
export const MIGRATIONS: readonly Migration[] = [
  {
    version: 1,
    name: 'fundamentos',
    sql: `
CREATE TABLE settings (
  key        TEXT PRIMARY KEY CHECK (length(key) BETWEEN 1 AND 100),
  value      TEXT NOT NULL CHECK (json_valid(value)),
  updated_at TEXT NOT NULL
) STRICT;

CREATE TABLE authorized_roots (
  id         TEXT PRIMARY KEY,
  path       TEXT NOT NULL,
  path_key   TEXT NOT NULL UNIQUE,
  purpose    TEXT NOT NULL CHECK (length(purpose) BETWEEN 1 AND 200),
  created_at TEXT NOT NULL,
  revoked_at TEXT
) STRICT;

CREATE TABLE audit_log (
  id      INTEGER PRIMARY KEY AUTOINCREMENT,
  at      TEXT NOT NULL,
  actor   TEXT NOT NULL,
  action  TEXT NOT NULL,
  target  TEXT,
  outcome TEXT NOT NULL CHECK (outcome IN ('ok', 'denied', 'error')),
  details TEXT CHECK (details IS NULL OR json_valid(details))
) STRICT;
CREATE INDEX idx_audit_at ON audit_log(at);
CREATE INDEX idx_audit_action ON audit_log(action, at);
CREATE TRIGGER audit_log_no_update BEFORE UPDATE ON audit_log
  BEGIN SELECT RAISE(ABORT, 'audit_log es de solo inserción'); END;
CREATE TRIGGER audit_log_no_delete BEFORE DELETE ON audit_log
  BEGIN SELECT RAISE(ABORT, 'audit_log es de solo inserción'); END;

CREATE TABLE tasks (
  id               TEXT PRIMARY KEY,
  idempotency_key  TEXT NOT NULL UNIQUE,
  kind             TEXT NOT NULL,
  payload          TEXT NOT NULL CHECK (json_valid(payload)),
  status           TEXT NOT NULL CHECK (status IN ('pending', 'running', 'succeeded', 'failed', 'cancelled', 'needs_review')),
  priority         INTEGER NOT NULL DEFAULT 0,
  resume_policy    TEXT NOT NULL CHECK (resume_policy IN ('retry', 'verify')),
  attempts         INTEGER NOT NULL DEFAULT 0,
  max_attempts     INTEGER NOT NULL CHECK (max_attempts BETWEEN 1 AND 20),
  next_run_at      TEXT NOT NULL,
  lease_owner      TEXT,
  lease_expires_at TEXT,
  cancel_requested INTEGER NOT NULL DEFAULT 0 CHECK (cancel_requested IN (0, 1)),
  last_error       TEXT,
  result           TEXT CHECK (result IS NULL OR json_valid(result)),
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  finished_at      TEXT
) STRICT;
CREATE INDEX idx_tasks_ready ON tasks(status, next_run_at, priority);
CREATE INDEX idx_tasks_lease ON tasks(status, lease_expires_at);

CREATE TABLE task_checkpoints (
  task_id    TEXT NOT NULL REFERENCES tasks(id) ON DELETE CASCADE,
  seq        INTEGER NOT NULL,
  data       TEXT NOT NULL CHECK (json_valid(data)),
  created_at TEXT NOT NULL,
  PRIMARY KEY (task_id, seq)
) STRICT;

CREATE VIRTUAL TABLE search_index USING fts5(
  entity_type UNINDEXED,
  entity_id UNINDEXED,
  title,
  body,
  tokenize = 'unicode61 remove_diacritics 2'
);
`,
  },
  {
    version: 2,
    name: 'proyectos',
    sql: `
CREATE TABLE projects (
  id               TEXT PRIMARY KEY,
  name             TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 120),
  kind             TEXT NOT NULL CHECK (kind IN ('software', 'academic', 'research', 'document', 'general')),
  description      TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  instructions     TEXT NOT NULL DEFAULT '' CHECK (length(instructions) <= 20000),
  path             TEXT,
  path_key         TEXT UNIQUE,
  origin           TEXT NOT NULL CHECK (origin IN ('created', 'imported', 'none')),
  supervision_mode TEXT NOT NULL DEFAULT 'supervised'
                   CHECK (supervision_mode IN ('conversation', 'learning', 'supervised', 'autonomous', 'audit')),
  status           TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'archived')),
  created_at       TEXT NOT NULL,
  updated_at       TEXT NOT NULL,
  last_opened_at   TEXT
) STRICT;
CREATE INDEX idx_projects_status ON projects(status, updated_at);

CREATE TABLE conversations (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title      TEXT NOT NULL CHECK (length(title) BETWEEN 1 AND 200),
  archived   INTEGER NOT NULL DEFAULT 0 CHECK (archived IN (0, 1)),
  created_at TEXT NOT NULL,
  updated_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_conversations_project ON conversations(project_id, updated_at);

CREATE TABLE messages (
  id              TEXT PRIMARY KEY,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  role            TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'system')),
  content         TEXT NOT NULL CHECK (length(content) <= 200000),
  author          TEXT,
  task_id         TEXT,
  created_at      TEXT NOT NULL
) STRICT;
CREATE INDEX idx_messages_conversation ON messages(conversation_id, created_at);

CREATE TABLE attachments (
  id         TEXT PRIMARY KEY,
  message_id TEXT NOT NULL REFERENCES messages(id) ON DELETE CASCADE,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 255),
  mime       TEXT NOT NULL,
  size       INTEGER NOT NULL CHECK (size >= 0),
  sha256     TEXT NOT NULL,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_attachments_message ON attachments(message_id);

CREATE TABLE project_events (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  at         TEXT NOT NULL,
  type       TEXT NOT NULL,
  summary    TEXT NOT NULL,
  details    TEXT CHECK (details IS NULL OR json_valid(details))
) STRICT;
CREATE INDEX idx_events_project ON project_events(project_id, id);

CREATE TABLE project_commands (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  name       TEXT NOT NULL CHECK (length(name) BETWEEN 1 AND 80),
  command    TEXT NOT NULL CHECK (length(command) BETWEEN 1 AND 2000),
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_commands_project ON project_commands(project_id);

CREATE TABLE command_runs (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  command_id TEXT REFERENCES project_commands(id) ON DELETE SET NULL,
  name       TEXT NOT NULL,
  command    TEXT NOT NULL,
  status     TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'stopped', 'interrupted')),
  exit_code  INTEGER,
  output     TEXT NOT NULL DEFAULT '',
  started_at TEXT NOT NULL,
  ended_at   TEXT
) STRICT;
CREATE INDEX idx_runs_project ON command_runs(project_id, started_at);
`,
  },
  {
    version: 3,
    name: 'agentes',
    sql: `
ALTER TABLE messages ADD COLUMN status TEXT NOT NULL DEFAULT 'complete'
  CHECK (status IN ('streaming', 'complete', 'error', 'proposal', 'applied', 'cancelled'));
ALTER TABLE messages ADD COLUMN meta TEXT CHECK (meta IS NULL OR json_valid(meta));

CREATE TABLE agent_sessions (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  agent           TEXT NOT NULL CHECK (agent IN ('claude', 'codex', 'gemini')),
  session_id      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  PRIMARY KEY (conversation_id, agent)
) STRICT;

CREATE TABLE agent_runs (
  id                 TEXT PRIMARY KEY,
  task_id            TEXT,
  project_id         TEXT REFERENCES projects(id) ON DELETE SET NULL,
  agent              TEXT NOT NULL CHECK (agent IN ('claude', 'codex', 'gemini')),
  access             TEXT NOT NULL CHECK (access IN ('read', 'write')),
  status             TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'cancelled')),
  error_kind         TEXT,
  error              TEXT,
  input_tokens       INTEGER,
  output_tokens      INTEGER,
  cost_usd_estimated REAL,
  duration_ms        INTEGER,
  started_at         TEXT NOT NULL,
  ended_at           TEXT
) STRICT;
CREATE INDEX idx_agent_runs_started ON agent_runs(started_at);

CREATE TABLE agent_quota (
  agent      TEXT PRIMARY KEY CHECK (agent IN ('claude', 'codex', 'gemini')),
  data       TEXT NOT NULL CHECK (json_valid(data)),
  updated_at TEXT NOT NULL
) STRICT;
`,
  },
  {
    version: 4,
    name: 'orquestacion',
    sql: `
ALTER TABLE projects ADD COLUMN options TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(options));

CREATE TABLE agent_health (
  agent          TEXT PRIMARY KEY CHECK (agent IN ('claude', 'codex', 'gemini')),
  paused_until   TEXT,
  reason         TEXT,
  failures       INTEGER NOT NULL DEFAULT 0,
  window_started TEXT,
  updated_at     TEXT NOT NULL
) STRICT;
`,
  },
  {
    version: 5,
    name: 'indice_de_repositorios',
    sql: `
CREATE TABLE repo_files (
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  path       TEXT NOT NULL,
  size       INTEGER NOT NULL,
  mtime_ms   INTEGER NOT NULL,
  sha1       TEXT NOT NULL,
  lang       TEXT,
  lines      INTEGER NOT NULL DEFAULT 0,
  symbols    TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(symbols)),
  imports    TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(imports)),
  indexed_at TEXT NOT NULL,
  PRIMARY KEY (project_id, path)
) STRICT;

CREATE VIRTUAL TABLE repo_fts USING fts5(
  project_id UNINDEXED,
  path,
  symbols,
  content,
  tokenize = 'unicode61 remove_diacritics 2'
);
`,
  },
  {
    version: 6,
    name: 'memoria_y_aprendizaje',
    sql: `
CREATE TABLE memories (
  id                TEXT PRIMARY KEY,
  scope             TEXT NOT NULL CHECK (scope IN ('global', 'project')),
  project_id        TEXT REFERENCES projects(id) ON DELETE CASCADE,
  kind              TEXT NOT NULL CHECK (kind IN ('preference', 'technical', 'project', 'business', 'skill_note')),
  content           TEXT NOT NULL CHECK (length(content) BETWEEN 3 AND 2000),
  status            TEXT NOT NULL CHECK (status IN ('observation', 'hypothesis', 'proposal', 'validated', 'obsolete', 'rejected')),
  source            TEXT NOT NULL CHECK (source IN ('user', 'agent', 'system')),
  source_agent      TEXT,
  source_message_id TEXT,
  evidence          TEXT NOT NULL DEFAULT '' CHECK (length(evidence) <= 2000),
  confidence        TEXT NOT NULL DEFAULT 'media' CHECK (confidence IN ('baja', 'media', 'alta')),
  valid_until       TEXT,
  version           INTEGER NOT NULL DEFAULT 1,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL,
  last_used_at      TEXT,
  CHECK ((scope = 'project') = (project_id IS NOT NULL))
) STRICT;
CREATE INDEX idx_memories_status ON memories(status, scope, project_id);

CREATE VIRTUAL TABLE memory_fts USING fts5(
  memory_id UNINDEXED,
  content,
  tokenize = 'unicode61 remove_diacritics 2'
);

CREATE TABLE skills (
  id            TEXT PRIMARY KEY,
  name          TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 3 AND 80),
  goal          TEXT NOT NULL CHECK (length(goal) BETWEEN 3 AND 500),
  trigger_words TEXT NOT NULL CHECK (length(trigger_words) BETWEEN 2 AND 300),
  procedure     TEXT NOT NULL CHECK (length(procedure) BETWEEN 10 AND 4000),
  constraints   TEXT NOT NULL DEFAULT '' CHECK (length(constraints) <= 1000),
  evidence      TEXT NOT NULL DEFAULT '' CHECK (length(evidence) <= 2000),
  status        TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'retired')),
  version       INTEGER NOT NULL DEFAULT 1,
  created_at    TEXT NOT NULL,
  updated_at    TEXT NOT NULL
) STRICT;

CREATE TABLE message_feedback (
  message_id TEXT PRIMARY KEY REFERENCES messages(id) ON DELETE CASCADE,
  rating     INTEGER NOT NULL CHECK (rating IN (-1, 1)),
  note       TEXT CHECK (note IS NULL OR length(note) <= 500),
  created_at TEXT NOT NULL
) STRICT;
`,
  },
  {
    version: 7,
    name: 'negocios_y_crm',
    sql: `
CREATE TABLE businesses (
  id             TEXT PRIMARY KEY,
  name           TEXT NOT NULL UNIQUE CHECK (length(name) BETWEEN 2 AND 120),
  description    TEXT NOT NULL DEFAULT '' CHECK (length(description) <= 2000),
  objectives     TEXT NOT NULL DEFAULT '' CHECK (length(objectives) <= 4000),
  strategy       TEXT NOT NULL DEFAULT '' CHECK (length(strategy) <= 8000),
  budget_cents   INTEGER NOT NULL DEFAULT 0 CHECK (budget_cents >= 0),
  currency       TEXT NOT NULL DEFAULT 'PEN' CHECK (length(currency) = 3),
  status         TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused', 'archived', 'closed')),
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
) STRICT;

ALTER TABLE projects ADD COLUMN business_id TEXT REFERENCES businesses(id) ON DELETE SET NULL;

CREATE TABLE companies (
  id          TEXT PRIMARY KEY,
  business_id TEXT REFERENCES businesses(id) ON DELETE SET NULL,
  name        TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 200),
  ruc         TEXT CHECK (ruc IS NULL OR (length(ruc) = 11 AND ruc GLOB '[12][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9][0-9]')),
  industry    TEXT NOT NULL DEFAULT '' CHECK (length(industry) <= 120),
  city        TEXT NOT NULL DEFAULT '' CHECK (length(city) <= 120),
  website     TEXT NOT NULL DEFAULT '' CHECK (length(website) <= 300),
  source      TEXT NOT NULL DEFAULT '' CHECK (length(source) <= 500),
  notes       TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 4000),
  created_at  TEXT NOT NULL,
  updated_at  TEXT NOT NULL
) STRICT;
CREATE UNIQUE INDEX idx_companies_ruc ON companies(ruc) WHERE ruc IS NOT NULL;

CREATE TABLE contacts (
  id             TEXT PRIMARY KEY,
  company_id     TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  name           TEXT NOT NULL CHECK (length(name) BETWEEN 2 AND 160),
  role           TEXT NOT NULL DEFAULT '' CHECK (length(role) <= 120),
  email          TEXT NOT NULL DEFAULT '' CHECK (length(email) <= 200),
  phone          TEXT NOT NULL DEFAULT '' CHECK (length(phone) <= 40),
  consent_status TEXT NOT NULL DEFAULT 'unknown' CHECK (consent_status IN ('unknown', 'granted', 'denied', 'withdrawn')),
  consent_basis  TEXT NOT NULL DEFAULT '' CHECK (length(consent_basis) <= 500),
  consent_at     TEXT,
  opt_out        INTEGER NOT NULL DEFAULT 0 CHECK (opt_out IN (0, 1)),
  notes          TEXT NOT NULL DEFAULT '' CHECK (length(notes) <= 2000),
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
) STRICT;
CREATE INDEX idx_contacts_company ON contacts(company_id);

CREATE TABLE opportunities (
  id             TEXT PRIMARY KEY,
  business_id    TEXT REFERENCES businesses(id) ON DELETE SET NULL,
  company_id     TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  title          TEXT NOT NULL CHECK (length(title) BETWEEN 2 AND 200),
  need           TEXT NOT NULL DEFAULT '' CHECK (length(need) <= 4000),
  stage          TEXT NOT NULL CHECK (stage IN ('identified', 'research', 'qualified', 'contact_authorized', 'contacted', 'interested',
                   'proposal', 'negotiation', 'meeting_pending', 'accepted', 'rejected', 'active_client')),
  value_cents    INTEGER CHECK (value_cents IS NULL OR value_cents >= 0),
  currency       TEXT NOT NULL DEFAULT 'PEN' CHECK (length(currency) = 3),
  next_action    TEXT NOT NULL DEFAULT '' CHECK (length(next_action) <= 300),
  next_action_at TEXT,
  project_id     TEXT REFERENCES projects(id) ON DELETE SET NULL,
  lost_reason    TEXT NOT NULL DEFAULT '' CHECK (length(lost_reason) <= 1000),
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
) STRICT;
CREATE INDEX idx_opportunities_stage ON opportunities(stage, updated_at);

CREATE TABLE crm_activities (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  company_id     TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  opportunity_id TEXT REFERENCES opportunities(id) ON DELETE CASCADE,
  contact_id     TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  type           TEXT NOT NULL CHECK (type IN ('note', 'call', 'meeting', 'email', 'proposal', 'quote', 'stage_change', 'follow_up', 'consent')),
  summary        TEXT NOT NULL CHECK (length(summary) BETWEEN 1 AND 2000),
  due_at         TEXT,
  done_at        TEXT,
  created_at     TEXT NOT NULL
) STRICT;
CREATE INDEX idx_activities_company ON crm_activities(company_id, id);
CREATE INDEX idx_activities_due ON crm_activities(type, done_at, due_at);
`,
  },
  {
    version: 8,
    name: 'flujo_comercial',
    sql: `


CREATE TABLE quotes (
  id                TEXT PRIMARY KEY,
  opportunity_id    TEXT NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  code              TEXT NOT NULL UNIQUE,
  data              TEXT NOT NULL CHECK (json_valid(data)),
  status            TEXT NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'approved', 'sent', 'accepted', 'rejected')),
  cost_cents        INTEGER NOT NULL,
  minimum_cents     INTEGER NOT NULL,
  recommended_cents INTEGER NOT NULL,
  offered_cents     INTEGER NOT NULL,
  needs_approval    INTEGER NOT NULL DEFAULT 0 CHECK (needs_approval IN (0, 1)),
  approved_at       TEXT,
  created_at        TEXT NOT NULL,
  updated_at        TEXT NOT NULL
) STRICT;
CREATE INDEX idx_quotes_opportunity ON quotes(opportunity_id, created_at);
`,
  },
  {
    version: 9,
    name: 'comunicacion',
    sql: `
CREATE TABLE crm_messages (
  id              TEXT PRIMARY KEY,
  opportunity_id  TEXT NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  company_id      TEXT NOT NULL REFERENCES companies(id) ON DELETE CASCADE,
  contact_id      TEXT REFERENCES contacts(id) ON DELETE SET NULL,
  direction       TEXT NOT NULL CHECK (direction IN ('in', 'out')),
  channel         TEXT NOT NULL CHECK (channel IN ('email', 'whatsapp', 'phone', 'meeting', 'form', 'other')),
  body            TEXT NOT NULL,
  status          TEXT NOT NULL CHECK (status IN ('received', 'draft', 'sent', 'discarded')),
  author          TEXT NOT NULL CHECK (author IN ('client', 'user', 'ai')),
  agent           TEXT,
  insights        TEXT NOT NULL DEFAULT '{}' CHECK (json_valid(insights)),
  escalate        INTEGER NOT NULL DEFAULT 0 CHECK (escalate IN (0, 1)),
  escalate_reason TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  sent_at         TEXT
) STRICT;
CREATE INDEX idx_messages_opp ON crm_messages(opportunity_id, created_at);
CREATE INDEX idx_messages_sent ON crm_messages(company_id, direction, sent_at);
`,
  },
  {
    version: 10,
    name: 'reuniones',
    sql: `
CREATE TABLE meetings (
  id             TEXT PRIMARY KEY,
  opportunity_id TEXT NOT NULL REFERENCES opportunities(id) ON DELETE CASCADE,
  scheduled_at   TEXT,
  objective      TEXT NOT NULL DEFAULT '',
  demo_url       TEXT NOT NULL DEFAULT '',
  status         TEXT NOT NULL DEFAULT 'planned' CHECK (status IN ('planned', 'done', 'cancelled')),
  prep           TEXT CHECK (prep IS NULL OR json_valid(prep)),
  prep_agent     TEXT,
  package_dir    TEXT,
  files          TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(files)),
  outcome        TEXT NOT NULL DEFAULT '',
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL
) STRICT;
CREATE INDEX idx_meetings_opp ON meetings(opportunity_id, scheduled_at);
CREATE INDEX idx_meetings_when ON meetings(status, scheduled_at);
`,
  },
  {
    version: 11,
    name: 'finanzas',
    sql: `
CREATE TABLE fin_recurring (
  id           TEXT PRIMARY KEY,
  kind         TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  amount_cents INTEGER NOT NULL CHECK (amount_cents > 0),
  currency     TEXT NOT NULL DEFAULT 'PEN',
  description  TEXT NOT NULL,
  category     TEXT NOT NULL DEFAULT '',
  business_id  TEXT REFERENCES businesses(id) ON DELETE SET NULL,
  every        TEXT NOT NULL CHECK (every IN ('monthly', 'yearly')),
  next_date    TEXT NOT NULL,
  day          INTEGER NOT NULL CHECK (day BETWEEN 1 AND 31),
  active       INTEGER NOT NULL DEFAULT 1 CHECK (active IN (0, 1)),
  created_at   TEXT NOT NULL,
  updated_at   TEXT NOT NULL
) STRICT;

CREATE TABLE fin_entries (
  id             TEXT PRIMARY KEY,
  kind           TEXT NOT NULL CHECK (kind IN ('income', 'expense')),
  status         TEXT NOT NULL CHECK (status IN ('pending', 'paid')),
  amount_cents   INTEGER NOT NULL CHECK (amount_cents > 0),
  currency       TEXT NOT NULL DEFAULT 'PEN',
  description    TEXT NOT NULL,
  category       TEXT NOT NULL DEFAULT '',
  business_id    TEXT REFERENCES businesses(id) ON DELETE SET NULL,
  project_id     TEXT REFERENCES projects(id) ON DELETE SET NULL,
  opportunity_id TEXT REFERENCES opportunities(id) ON DELETE SET NULL,
  due_date       TEXT,
  paid_at        TEXT,
  recurring_id   TEXT REFERENCES fin_recurring(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  CHECK ((status = 'paid') = (paid_at IS NOT NULL))
) STRICT;
CREATE INDEX idx_fin_paid ON fin_entries(status, paid_at);
CREATE INDEX idx_fin_due ON fin_entries(status, due_date);
CREATE INDEX idx_fin_project ON fin_entries(project_id);
CREATE UNIQUE INDEX idx_fin_recurring_due ON fin_entries(recurring_id, due_date) WHERE recurring_id IS NOT NULL;
`,
  },
  {
    version: 12,
    name: 'autonomia',
    sql: `
CREATE TABLE night_jobs (
  id                   TEXT PRIMARY KEY,
  project_id           TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title                TEXT NOT NULL,
  instructions         TEXT NOT NULL,
  agent                TEXT NOT NULL DEFAULT 'auto' CHECK (agent IN ('auto', 'claude', 'codex', 'gemini')),
  priority             INTEGER NOT NULL DEFAULT 0,
  max_runs             INTEGER NOT NULL DEFAULT 1 CHECK (max_runs BETWEEN 1 AND 10),
  status               TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paused')),
  paused_reason        TEXT NOT NULL DEFAULT '',
  consecutive_failures INTEGER NOT NULL DEFAULT 0,
  conversation_id      TEXT REFERENCES conversations(id) ON DELETE SET NULL,
  last_run_at          TEXT,
  created_at           TEXT NOT NULL,
  updated_at           TEXT NOT NULL
) STRICT;
CREATE TABLE night_runs (
  id         TEXT PRIMARY KEY,
  job_id     TEXT NOT NULL REFERENCES night_jobs(id) ON DELETE CASCADE,
  task_id    TEXT NOT NULL,
  message_id TEXT,
  started_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_night_runs_job ON night_runs(job_id, started_at);
CREATE INDEX idx_night_runs_started ON night_runs(started_at);
`,
  },
  {
    version: 13,
    name: 'nube',
    sql: `
CREATE TABLE cloud_runs (
  id            TEXT PRIMARY KEY,
  job_id        TEXT REFERENCES night_jobs(id) ON DELETE SET NULL,
  project_id    TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title         TEXT NOT NULL,
  agent         TEXT NOT NULL CHECK (agent IN ('claude', 'codex')),
  env_id        TEXT,
  repo          TEXT NOT NULL,
  base_branch   TEXT NOT NULL,
  status        TEXT NOT NULL CHECK (status IN ('sent', 'ready', 'error', 'failed')),
  remote_status TEXT NOT NULL DEFAULT '',
  session_id    TEXT,
  session_url   TEXT,
  snapshot      TEXT NOT NULL CHECK (json_valid(snapshot)),
  branches      TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(branches)),
  error         TEXT,
  reviewed_at   TEXT,
  checked_at    TEXT,
  created_at    TEXT NOT NULL
) STRICT;
CREATE INDEX idx_cloud_runs_created ON cloud_runs(created_at);
CREATE INDEX idx_cloud_runs_job ON cloud_runs(job_id, created_at);
`,
  },
  {
    version: 14,
    name: 'horas_trabajadas',
    sql: `
CREATE TABLE work_logs (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  work_date  TEXT NOT NULL CHECK (length(work_date) = 10),
  minutes    INTEGER NOT NULL CHECK (minutes BETWEEN 1 AND 1440),
  note       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_work_logs_project ON work_logs(project_id, work_date);
`,
  },
  {
    version: 15,
    name: 'academico',
    sql: `
CREATE TABLE academic_profiles (
  project_id   TEXT PRIMARY KEY REFERENCES projects(id) ON DELETE CASCADE,
  course       TEXT NOT NULL DEFAULT '',
  requirements TEXT NOT NULL DEFAULT '',
  rubric       TEXT NOT NULL DEFAULT '',
  updated_at   TEXT NOT NULL
) STRICT;
CREATE TABLE academic_deliveries (
  id         TEXT PRIMARY KEY,
  project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title      TEXT NOT NULL,
  due_date   TEXT NOT NULL CHECK (length(due_date) = 10),
  done_at    TEXT,
  created_at TEXT NOT NULL
) STRICT;
CREATE INDEX idx_academic_due ON academic_deliveries(done_at, due_date);
`,
  },
  {
    version: 16,
    name: 'ia_local',
    // SQLite no permite cambiar un CHECK: se reconstruyen las tablas conservando todos los datos.
    // Ninguna otra tabla las referencia. Los objetivos nocturnos siguen sin admitir la IA local.
    sql: `
CREATE TABLE agent_sessions_new (
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  agent           TEXT NOT NULL CHECK (agent IN ('claude', 'codex', 'gemini', 'local')),
  session_id      TEXT NOT NULL,
  updated_at      TEXT NOT NULL,
  PRIMARY KEY (conversation_id, agent)
) STRICT;
INSERT INTO agent_sessions_new SELECT conversation_id, agent, session_id, updated_at FROM agent_sessions;
DROP TABLE agent_sessions;
ALTER TABLE agent_sessions_new RENAME TO agent_sessions;

CREATE TABLE agent_runs_new (
  id                 TEXT PRIMARY KEY,
  task_id            TEXT,
  project_id         TEXT REFERENCES projects(id) ON DELETE SET NULL,
  agent              TEXT NOT NULL CHECK (agent IN ('claude', 'codex', 'gemini', 'local')),
  access             TEXT NOT NULL CHECK (access IN ('read', 'write')),
  status             TEXT NOT NULL CHECK (status IN ('running', 'succeeded', 'failed', 'cancelled')),
  error_kind         TEXT,
  error              TEXT,
  input_tokens       INTEGER,
  output_tokens      INTEGER,
  cost_usd_estimated REAL,
  duration_ms        INTEGER,
  started_at         TEXT NOT NULL,
  ended_at           TEXT
) STRICT;
INSERT INTO agent_runs_new SELECT id, task_id, project_id, agent, access, status, error_kind, error, input_tokens, output_tokens, cost_usd_estimated, duration_ms, started_at, ended_at FROM agent_runs;
DROP TABLE agent_runs;
ALTER TABLE agent_runs_new RENAME TO agent_runs;
CREATE INDEX idx_agent_runs_started ON agent_runs(started_at);

CREATE TABLE agent_quota_new (
  agent      TEXT PRIMARY KEY CHECK (agent IN ('claude', 'codex', 'gemini', 'local')),
  data       TEXT NOT NULL CHECK (json_valid(data)),
  updated_at TEXT NOT NULL
) STRICT;
INSERT INTO agent_quota_new SELECT agent, data, updated_at FROM agent_quota;
DROP TABLE agent_quota;
ALTER TABLE agent_quota_new RENAME TO agent_quota;

CREATE TABLE agent_health_new (
  agent          TEXT PRIMARY KEY CHECK (agent IN ('claude', 'codex', 'gemini', 'local')),
  paused_until   TEXT,
  reason         TEXT,
  failures       INTEGER NOT NULL DEFAULT 0,
  window_started TEXT,
  updated_at     TEXT NOT NULL
) STRICT;
INSERT INTO agent_health_new SELECT agent, paused_until, reason, failures, window_started, updated_at FROM agent_health;
DROP TABLE agent_health;
ALTER TABLE agent_health_new RENAME TO agent_health;
`,
  },
  {
    version: 17,
    name: 'trabajo_en_equipo',
    sql: `
CREATE TABLE team_runs (
  id              TEXT PRIMARY KEY,
  project_id      TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  message_id      TEXT NOT NULL,
  task_id         TEXT,
  kind            TEXT NOT NULL CHECK (kind IN ('code', 'text')),
  size            TEXT NOT NULL CHECK (size IN ('small', 'medium', 'large')),
  sensitive       INTEGER NOT NULL DEFAULT 0 CHECK (sensitive IN (0, 1)),
  status          TEXT NOT NULL CHECK (status IN ('planning', 'awaiting', 'working', 'reviewing', 'fixing', 'done', 'stopped')),
  request         TEXT NOT NULL,
  plan            TEXT NOT NULL DEFAULT '',
  planner         TEXT,
  writers         TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(writers)),
  steps           TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(steps)),
  step            INTEGER NOT NULL DEFAULT 0,
  round           INTEGER NOT NULL DEFAULT 0,
  feedback        TEXT NOT NULL DEFAULT '',
  test_command    TEXT,
  test_script     TEXT,
  test_status     TEXT CHECK (test_status IN ('passed', 'failed', 'skipped')),
  test_output     TEXT NOT NULL DEFAULT '',
  review_result   TEXT CHECK (review_result IN ('approved', 'changes', 'unclear', 'skipped')),
  note            TEXT NOT NULL DEFAULT '',
  created_at      TEXT NOT NULL,
  updated_at      TEXT NOT NULL
) STRICT;
CREATE INDEX idx_team_runs_conversation ON team_runs(conversation_id, created_at);
ALTER TABLE agent_runs ADD COLUMN team_id TEXT;
ALTER TABLE agent_runs ADD COLUMN role TEXT;
CREATE INDEX idx_agent_runs_team ON agent_runs(team_id);
`,
  },
  {
    version: 18,
    name: 'sin_ia_local',
    // Lo que estaba pendiente para la IA local pasa a Gemini y se quitan sus ajustes y registros.
    sql: `
UPDATE settings SET value = '"gemini"' WHERE key = 'agents.default' AND value = '"local"';
UPDATE settings SET value = (SELECT json_group_array(j.value) FROM json_each(settings.value) AS j WHERE j.value <> 'local')
 WHERE key = 'agents.disabled' AND json_type(value) = 'array';
DELETE FROM settings WHERE key = 'agents.localModel';

UPDATE messages SET meta = json_set(meta, '$.agent', 'gemini')
 WHERE json_extract(meta, '$.agent') = 'local' AND task_id IN (SELECT id FROM tasks WHERE status IN ('pending', 'running', 'needs_review'));
UPDATE messages SET meta = json_remove(meta, '$.agent') WHERE json_extract(meta, '$.agent') = 'local';
UPDATE tasks SET payload = json_set(payload, '$.agent', 'gemini')
 WHERE status IN ('pending', 'running', 'needs_review') AND json_extract(payload, '$.agent') = 'local';
UPDATE tasks SET payload = json_set(payload, '$.failoverFrom', json((SELECT json_group_array(j.value) FROM json_each(tasks.payload, '$.failoverFrom') AS j WHERE j.value <> 'local')))
 WHERE status IN ('pending', 'running', 'needs_review') AND json_type(payload, '$.failoverFrom') = 'array';

DELETE FROM agent_sessions WHERE agent = 'local';
DELETE FROM agent_quota WHERE agent = 'local';
DELETE FROM agent_health WHERE agent = 'local';
DELETE FROM agent_runs WHERE agent = 'local';
`,
  },
  {
    version: 19,
    name: 'cobro_por_cotizacion',
    sql: `
ALTER TABLE fin_entries ADD COLUMN quote_id TEXT;
CREATE UNIQUE INDEX idx_fin_quote ON fin_entries(quote_id) WHERE quote_id IS NOT NULL;
`,
  },
  {
    version: 20,
    name: 'buscador_de_clientes',
    // De Google solo se guarda el identificador del lugar: sus condiciones no permiten copiar el resto.
    sql: `
CREATE TABLE prospect_searches (
  id         TEXT PRIMARY KEY,
  industry   TEXT NOT NULL CHECK (length(industry) BETWEEN 2 AND 120),
  zone       TEXT NOT NULL CHECK (length(zone) BETWEEN 2 AND 120),
  status     TEXT NOT NULL CHECK (status IN ('running', 'done', 'failed')),
  note       TEXT NOT NULL DEFAULT '',
  created_at TEXT NOT NULL,
  ended_at   TEXT
) STRICT;
CREATE TABLE prospects (
  id             TEXT PRIMARY KEY,
  search_id      TEXT NOT NULL REFERENCES prospect_searches(id) ON DELETE CASCADE,
  origin         TEXT NOT NULL CHECK (origin IN ('web', 'google')),
  key            TEXT NOT NULL UNIQUE,
  place_id       TEXT,
  name           TEXT NOT NULL DEFAULT '',
  district       TEXT NOT NULL DEFAULT '',
  website        TEXT NOT NULL DEFAULT '',
  social         TEXT NOT NULL DEFAULT '',
  source_url     TEXT NOT NULL DEFAULT '',
  complaints     TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(complaints)),
  gaps           TEXT NOT NULL DEFAULT '[]' CHECK (json_valid(gaps)),
  status         TEXT NOT NULL DEFAULT 'new' CHECK (status IN ('new', 'approved', 'discarded')),
  company_id     TEXT REFERENCES companies(id) ON DELETE SET NULL,
  opportunity_id TEXT REFERENCES opportunities(id) ON DELETE SET NULL,
  created_at     TEXT NOT NULL,
  updated_at     TEXT NOT NULL,
  CHECK (origin = 'web' OR (name = '' AND district = '' AND website = '' AND social = '' AND source_url = ''))
) STRICT;
CREATE INDEX idx_prospects_search ON prospects(search_id, status);
ALTER TABLE team_runs ADD COLUMN profile TEXT NOT NULL DEFAULT '';
`,
  },
];

export class MigrationError extends Error {
  override name = 'MigrationError';
}

function checksum(sql: string): string {
  return createHash('sha256').update(sql.replace(/\r\n/g, '\n')).digest('hex');
}

function ensureTable(db: Db): void {
  db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version    INTEGER PRIMARY KEY,
    name       TEXT NOT NULL,
    checksum   TEXT NOT NULL,
    applied_at TEXT NOT NULL
  ) STRICT`);
}

interface AppliedRow {
  version: number;
  name: string;
  checksum: string;
}

/** Comprueba que las migraciones aplicadas coinciden con las del código. */
function verifyApplied(db: Db, migrations: readonly Migration[]): Set<number> {
  const applied = getRows<AppliedRow>(db, 'SELECT version, name, checksum FROM schema_migrations ORDER BY version');
  const known = new Map(migrations.map((m) => [m.version, m]));
  for (const row of applied) {
    const m = known.get(row.version);
    if (!m) {
      throw new MigrationError(
        `La base de datos tiene la migración ${row.version} (${row.name}) que esta versión de la aplicación no conoce. ` +
          'Probablemente fue creada por una versión más nueva; no se modificará.',
      );
    }
    if (checksum(m.sql) !== row.checksum) {
      throw new MigrationError(`La migración ${row.version} (${row.name}) fue modificada después de aplicarse.`);
    }
  }
  return new Set(applied.map((r) => r.version));
}

export function pendingMigrations(db: Db, migrations: readonly Migration[] = MIGRATIONS): Migration[] {
  ensureTable(db);
  const applied = verifyApplied(db, migrations);
  return [...migrations].sort((a, b) => a.version - b.version).filter((m) => !applied.has(m.version));
}

export function schemaVersion(db: Db): number {
  ensureTable(db);
  const row = getRows<{ v: number | null }>(db, 'SELECT max(version) AS v FROM schema_migrations')[0];
  return row?.v ?? 0;
}

/** Aplica las migraciones pendientes, cada una en su propia transacción. */
export function migrate(db: Db, migrations: readonly Migration[] = MIGRATIONS): number[] {
  const pending = pendingMigrations(db, migrations);
  for (const m of pending) {
    transaction(db, () => {
      db.exec(m.sql);
      run(
        db,
        'INSERT INTO schema_migrations (version, name, checksum, applied_at) VALUES (?, ?, ?, ?)',
        m.version,
        m.name,
        checksum(m.sql),
        new Date().toISOString(),
      );
    });
  }
  return pending.map((m) => m.version);
}
