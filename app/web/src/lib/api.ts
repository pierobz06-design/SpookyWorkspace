/** Cliente de la API local. La sesión viaja en una cookie HttpOnly (el código no ve el token). */

export type Theme = 'system' | 'light' | 'dark' | 'mixed';

export interface Settings {
  theme: Theme;
  sidebarCollapsed: boolean;
  idleShutdownMinutes: number;
  backupsRetention: number;
  maxConcurrency: number;
  projectsDefaultRoot: string;
  vscodeAutoOpen: boolean;
  agentsDefault: AgentChoice;
  agentsDisabled: AgentId[];
  agentsFailover: boolean;
  budgetDailyRuns: number;
  budgetProjectDailyRuns: number;
}

export interface AttentionItem {
  id: string;
  type: 'emergency_stop' | 'task_review' | 'task_failed' | 'budget_exceeded' | 'follow_up' | 'finance_overdue' | 'night_report' | 'cloud_result' | 'academic_due';
  activityId?: number;
  opportunityId?: string | null;
  companyId?: string;
  title: string;
  detail: string | null;
  taskId?: string;
  projectId?: string;
  at: string;
}

export interface WorkItem {
  kind: 'task' | 'command';
  projectId: string | null;
  taskId: string;
  title: string;
  worker: string | null;
  state: 'running' | 'stopping' | 'waiting';
  detail: string | null;
}

export interface HomeSummary {
  attention: AttentionItem[];
  inProgress: WorkItem[];
  pendingCount: number;
  recent: { taskId: string; title: string; finishedAt: string }[];
}

export interface SystemStatus {
  env: string;
  version: string;
  schemaVersion: number;
  startedAt: string;
  uptimeSeconds: number;
  emergencyStop: boolean;
  queue: Record<string, number>;
}

export interface BackupInfo {
  name: string;
  sizeBytes: number;
  createdAt: string;
}

export interface SearchHit {
  entityType: string;
  entityId: string;
  title: string;
  snippet: string;
}

export type ProjectKind = 'software' | 'academic' | 'research' | 'document' | 'general';
export type SupervisionMode = 'conversation' | 'learning' | 'supervised' | 'autonomous' | 'audit';

export interface Project {
  id: string;
  name: string;
  kind: ProjectKind;
  description: string;
  instructions: string;
  path: string | null;
  origin: 'created' | 'imported' | 'none';
  supervisionMode: SupervisionMode;
  status: 'active' | 'archived';
  createdAt: string;
  updatedAt: string;
  lastOpenedAt: string | null;
  folderExists: boolean | null;
  watching: boolean;
  options: { collabReview: boolean; economy: boolean; team: boolean };
}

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

export type AgentId = 'claude' | 'codex' | 'gemini';
export type AgentChoice = AgentId | 'auto';

export interface BudgetState {
  used: number;
  limit: number;
  exceeded: boolean;
  projectUsed: number;
  projectLimit: number;
  projectExceeded: boolean;
}

export interface QuotaWindow {
  label: string;
  remainingPercent: number | null;
  resetsAt: string | null;
}

export interface AgentStatus {
  id: AgentId;
  name: string;
  vendor: string;
  tool: string;
  installed: boolean;
  version: string | null;
  signedIn: boolean | null;
  detail: string | null;
  quota: { windows: QuotaWindow[]; source: string; updatedAt: string } | null;
  checkedAt: string;
  enabled: boolean;
  available: boolean;
  unavailableReason: string | null;
  pause: { until: string; reason: string } | null;
}

export interface AgentRun {
  id: string;
  agent: AgentId;
  access: 'read' | 'write';
  status: 'running' | 'succeeded' | 'failed' | 'cancelled';
  error_kind: string | null;
  input_tokens: number | null;
  output_tokens: number | null;
  cost_usd_estimated: number | null;
  duration_ms: number | null;
  started_at: string;
  project: string | null;
  project_id: string | null;
}

export type WorkSize = 'small' | 'medium' | 'large';

/** Trabajo en equipo de una conversación (Fase 18). */
export interface TeamSummary {
  id: string;
  kind: 'code' | 'text';
  /** «web»: demo web de un cliente. */
  profile: '' | 'web';
  size: WorkSize;
  sensitive: boolean;
  status: 'planning' | 'awaiting' | 'working' | 'reviewing' | 'fixing' | 'done' | 'stopped';
  steps: number;
  step: number;
  round: number;
  testCommand: string | null;
  testStatus: 'passed' | 'failed' | 'skipped' | null;
  reviewResult: 'approved' | 'changes' | 'unclear' | 'skipped' | null;
  note: string;
  members: { role: string; agent: AgentId; status: string; inputTokens: number | null; outputTokens: number | null; durationMs: number | null }[];
}

export interface TeamStats {
  group: WorkSize | 'direct';
  jobs: number;
  finished: number;
  approvedFirst: number;
  reviewed: number;
  medianTokens: number | null;
  medianSeconds: number | null;
}

export interface Message {
  id: string;
  role: 'user' | 'assistant' | 'system';
  content: string;
  author: string | null;
  createdAt: string;
  status: 'streaming' | 'complete' | 'error' | 'proposal' | 'applied' | 'cancelled';
  agent: AgentChoice | null;
  route: string | null;
  rating: 1 | -1 | null;
  memoryProposals: number;
  label: string | null;
  attachments: { id: string; name: string; mime: string; size: number }[];
  reply: { taskId: string; status: string } | null;
}

export interface DirEntry {
  name: string;
  path: string;
  type: 'dir' | 'file' | 'link';
  size: number | null;
  modifiedAt: string | null;
  heavy: boolean;
}

export type FileView =
  | { kind: 'text'; path: string; size: number; modifiedAt: string; content: string }
  | { kind: 'image' | 'binary' | 'too_large'; path: string; size: number; modifiedAt: string };

export interface GitStatus {
  isRepo: boolean;
  branch: string | null;
  ahead: number;
  behind: number;
  changes: { path: string; status: string; code: string }[];
  error?: string;
}

export interface IndexStatus {
  files: number;
  lines: number;
  languages: { lang: string; files: number }[];
  indexedAt: string | null;
}

export type MemoryKind = 'preference' | 'technical' | 'project' | 'business' | 'skill_note';
export type MemoryStatus = 'observation' | 'hypothesis' | 'proposal' | 'validated' | 'obsolete' | 'rejected';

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
  evidence: string;
  confidence: 'baja' | 'media' | 'alta';
  validUntil: string | null;
  version: number;
  createdAt: string;
  updatedAt: string;
  lastUsedAt: string | null;
}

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

export interface AgentStats {
  agent: AgentId;
  runs: number;
  succeeded: number;
  failed: number;
  writes: number;
  medianSeconds: number | null;
  useful: number;
  notUseful: number;
}

export type Stage = 'identified' | 'research' | 'qualified' | 'contact_authorized' | 'contacted' | 'interested' | 'proposal' | 'negotiation' | 'meeting_pending' | 'accepted' | 'rejected' | 'active_client';

export interface Business {
  id: string;
  name: string;
  description: string;
  objectives: string;
  strategy: string;
  budgetCents: number;
  currency: string;
  status: 'active' | 'paused' | 'archived' | 'closed';
  companies: number;
  openOpportunities: number;
  projects: number;
  updatedAt: string;
}

export interface Contact {
  id: string;
  companyId: string;
  name: string;
  role: string;
  email: string;
  phone: string;
  consentStatus: 'unknown' | 'granted' | 'denied' | 'withdrawn';
  consentBasis: string;
  consentAt: string | null;
  optOut: boolean;
  notes: string;
  contactable: boolean;
}

export interface Company {
  id: string;
  businessId: string | null;
  businessName: string | null;
  name: string;
  ruc: string | null;
  industry: string;
  city: string;
  website: string;
  source: string;
  notes: string;
  updatedAt: string;
  contacts: Contact[];
}

export interface Opportunity {
  id: string;
  businessId: string | null;
  businessName: string | null;
  companyId: string;
  companyName: string;
  title: string;
  need: string;
  stage: Stage;
  valueCents: number | null;
  currency: string;
  nextAction: string;
  nextActionAt: string | null;
  projectId: string | null;
  lostReason: string;
  updatedAt: string;
}

export interface QuoteInput {
  items: { description: string; hours: number }[];
  hourlyCostCents: number;
  directCosts: { description: string; cents: number }[];
  contingencyPct: number;
  marginPct: number;
  minimumCents: number | null;
  offeredCents: number | null;
  applyIgv: boolean;
  maintenanceMonthlyCents: number;
  paymentTerms: string;
  scope: string;
  exclusions: string;
  validDays: number;
  currency: string;
}

export interface QuoteTotals {
  hours: number;
  laborCents: number;
  directCents: number;
  costCents: number;
  contingencyCents: number;
  minimumCents: number;
  recommendedCents: number;
  offeredCents: number;
  discountVsRecommendedPct: number;
  profitCents: number;
  igvCents: number;
  totalCents: number;
  needsApproval: boolean;
}

export interface Quote {
  id: string;
  code: string;
  opportunityId: string;
  status: 'draft' | 'approved' | 'sent' | 'accepted' | 'rejected';
  input: QuoteInput;
  totals: QuoteTotals;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

export type Channel = 'email' | 'whatsapp' | 'phone' | 'meeting' | 'form' | 'other';

export interface CommercialPolicy {
  senderName: string;
  senderBusiness: string;
  privacyNotice: string;
  maxPerWeek: number;
  quietFrom: number;
  quietTo: number;
  retentionMonths: number;
  aiDisclosure: boolean;
  configuredAt?: string;
}

export interface CrmMessage {
  id: string;
  opportunityId: string;
  contactId: string | null;
  contactName: string | null;
  direction: 'in' | 'out';
  channel: Channel;
  body: string;
  status: 'received' | 'draft' | 'sent' | 'discarded';
  author: 'client' | 'user' | 'ai';
  agent: string | null;
  insights: { needs?: string[]; objections?: string[]; agreements?: string[]; questions?: string[]; nextStep?: string };
  escalate: boolean;
  escalateReason: string;
  createdAt: string;
  sentAt: string | null;
}

export interface InboxItem {
  opportunityId: string;
  opportunityTitle: string;
  companyName: string;
  lastBody: string;
  lastDirection: 'in' | 'out';
  lastAt: string;
  drafts: number;
  escalations: number;
  awaitingReply: boolean;
}

export interface MeetingPrep {
  slides: { title: string; bullets: string[]; future?: boolean; speech?: string }[];
  qa: { question: string; answer: string; difficult?: boolean }[];
  technical: string;
  clientSummary: string;
  negotiation: { concessions: string[]; redLines: string[]; tactics: string[] };
  risks: string[];
}

export interface Meeting {
  id: string;
  opportunityId: string;
  opportunityTitle: string;
  companyName: string;
  scheduledAt: string | null;
  objective: string;
  demoUrl: string;
  status: 'planned' | 'done' | 'cancelled';
  prep: MeetingPrep | null;
  prepAgent: string | null;
  packageDir: string | null;
  files: string[];
  outcome: string;
  warnings?: string[];
}

export interface FinEntry {
  id: string;
  kind: 'income' | 'expense';
  status: 'pending' | 'paid';
  amountCents: number;
  currency: string;
  description: string;
  category: string;
  businessId: string | null;
  businessName: string | null;
  projectId: string | null;
  projectName: string | null;
  opportunityId: string | null;
  dueDate: string | null;
  paidAt: string | null;
  recurringId: string | null;
}

export interface FinRecurring {
  id: string;
  kind: 'income' | 'expense';
  amountCents: number;
  currency: string;
  description: string;
  category: string;
  businessId: string | null;
  every: 'monthly' | 'yearly';
  nextDate: string;
  active: boolean;
}

export type MoneyByCurrency = Record<string, number>;

export interface FinanceSummary {
  month: string;
  income: MoneyByCurrency;
  expense: MoneyByCurrency;
  net: MoneyByCurrency;
  receivable: MoneyByCurrency;
  payable: MoneyByCurrency;
  overdue: FinEntry[];
  upcoming: FinEntry[];
  projects: { projectId: string; name: string; income: number; expense: number; profit: number; currency: string }[];
  budgets: { businessId: string; name: string; budgetCents: number; spentCents: number }[];
  ai: { runs: number; estimatedUsd: number };
}

export interface NightJob {
  id: string;
  projectId: string;
  projectName: string;
  title: string;
  instructions: string;
  agent: 'auto' | AgentId;
  priority: number;
  maxRunsPerNight: number;
  status: 'active' | 'paused';
  pausedReason: string;
  lastRunAt: string | null;
}

export interface NightReport {
  since: string;
  runs: { jobTitle: string; projectId: string; projectName: string; status: string; startedAt: string; error: string | null }[];
  counts: { done: number; review: number; failed: number; pending: number; cancelled: number };
  pausedJobs: { id: string; title: string; reason: string }[];
}

export interface AcademicProfile {
  course: string;
  requirements: string;
  rubric: string;
  deliveries: { id: string; title: string; dueDate: string; doneAt: string | null }[];
}

export interface OptimizeReport {
  findings: { id: string; area: string; severity: 'info' | 'warning'; title: string; evidence: string; suggestion: string; action?: 'db.maintain'; link?: string }[];
  db: { sizeBytes: number; freeBytes: number };
  lastMaintenance: string | null;
}

export type ResearchKind = 'idea' | 'market' | 'company' | 'prospects';

export interface WebAnalysis {
  finalUrl: string;
  checkedAt: string;
  status: number;
  loadMs: number;
  observations: { https: boolean; title: string; mobileViewport: boolean; booking: boolean; whatsapp: boolean; ecommerce: boolean; social: string[]; generator: string };
  opportunities: string[];
}

export interface ProjectEstimate {
  projectId: string;
  projectName: string;
  quoteCode: string;
  currency: string;
  hourlyCostCents: number;
  igv: boolean;
  estimated: { hours: number; laborCents: number; directCents: number; costCents: number; priceCents: number; profitCents: number };
  real: { hours: number; laborCents: number; directCents: number; costCents: number; collectedCents: number; collectedNetCents: number; pendingCents: number; profitCents: number };
  deviation: { hoursPct: number | null; costPct: number | null };
  settled: boolean;
}

export interface WorkLog {
  id: string;
  projectId: string;
  date: string;
  minutes: number;
  note: string;
}

export interface FileVersion {
  sha: string;
  author: string;
  date: string;
  subject: string;
  path: string;
}

export interface VersionView {
  version: FileVersion;
  binary: boolean;
  content: string | null;
  size: number;
}

export type CloudAgent = 'claude' | 'codex';

export interface CloudRun {
  id: string;
  jobId: string | null;
  projectId: string;
  projectName: string;
  title: string;
  agent: CloudAgent;
  envId: string | null;
  repo: string;
  baseBranch: string;
  status: 'sent' | 'ready' | 'error' | 'failed';
  remoteStatus: string;
  sessionId: string | null;
  sessionUrl: string | null;
  branches: { name: string; sha: string; url: string }[];
  error: string | null;
  reviewedAt: string | null;
  checkedAt: string | null;
  createdAt: string;
}

export interface CloudReadiness {
  ok: boolean;
  problems: string[];
  warnings: string[];
  repo: string | null;
  branch: string | null;
}

export interface Activity {
  id: number;
  type: string;
  summary: string;
  dueAt: string | null;
  doneAt: string | null;
  createdAt: string;
}

export interface ProjectEvent {
  id: number;
  at: string;
  type: string;
  summary: string;
  details: Record<string, unknown> | null;
}

export interface SavedCommand {
  id: string;
  name: string;
  command: string;
  createdAt: string;
}

export interface CommandRun {
  id: string;
  projectId: string;
  commandId: string | null;
  name: string;
  command: string;
  status: 'running' | 'succeeded' | 'failed' | 'stopped' | 'interrupted';
  exitCode: number | null;
  startedAt: string;
  endedAt: string | null;
  output?: string;
  previewUrls: string[];
}

export interface Integrations {
  vscode: { available: boolean; version: string | null };
  git: { available: boolean; version: string | null };
}

export class ApiError extends Error {
  readonly status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

/** Estado de la conexión con el servidor, observado por la aplicación. */
export type ConnectionState = 'ok' | 'session-lost' | 'offline';
const listeners = new Set<(s: ConnectionState) => void>();
let connection: ConnectionState = 'ok';

function setConnection(next: ConnectionState): void {
  if (next === connection) return;
  connection = next;
  for (const l of listeners) l(next);
}

export function subscribeConnection(listener: (s: ConnectionState) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

export function getConnection(): ConnectionState {
  return connection;
}

export interface Prospect {
  id: string;
  origin: 'web' | 'google';
  name: string;
  district: string;
  website: string;
  social: string;
  sourceUrl: string;
  mapsUrl: string;
  rating: number | null;
  ratings: number;
  gaps: { code: string; text: string }[];
  suggestions: { type: string; label: string; reason: string }[];
  status: 'new' | 'approved';
  opportunityId: string | null;
}
export interface ProspectSearch {
  id: string;
  industry: string;
  zone: string;
  status: 'running' | 'done' | 'failed';
  note: string;
  createdAt: string;
  prospects: Prospect[];
}
export interface WebAudit {
  ok: boolean;
  errors: string[];
  warnings: string[];
  checkedAt: string;
}
export type ServiceKeys = { googlePlaces: boolean; pexels: boolean };
export interface Lessons {
  lessons: string[];
  max: number;
  maxChars: number;
}

async function request<T>(method: string, url: string, body?: unknown, signal?: AbortSignal): Promise<T> {
  let res: Response;
  try {
    res = await fetch(url, {
      method,
      credentials: 'same-origin',
      headers: body === undefined ? {} : { 'content-type': 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      ...(signal ? { signal } : {}),
    });
  } catch (error) {
    if ((error as Error).name === 'AbortError') throw error;
    setConnection('offline');
    throw new ApiError(0, 'No se puede conectar con SpookyWorkspace.');
  }
  if (res.status === 401) {
    setConnection('session-lost');
    throw new ApiError(401, 'Sesión no válida.');
  }
  setConnection('ok');
  const data = (await res.json().catch(() => ({}))) as { error?: string };
  if (!res.ok) throw new ApiError(res.status, data.error ?? `Error ${res.status}`);
  return data as T;
}

export interface MaterialPhoto {
  file: string;
  name: string;
  hidden: boolean;
}

export const api = {
  settings: () => request<Settings>('GET', '/api/settings'),
  updateSettings: (
    patch: Partial<
      Pick<Settings, 'theme' | 'sidebarCollapsed' | 'idleShutdownMinutes' | 'backupsRetention' | 'projectsDefaultRoot' | 'vscodeAutoOpen' | 'agentsDefault' | 'agentsDisabled' | 'agentsFailover' | 'budgetDailyRuns' | 'budgetProjectDailyRuns'>
    >,
  ) => request<Settings>('PATCH', '/api/settings', patch),
  integrations: () => request<Integrations>('GET', '/api/system/integrations'),
  pickFolder: (initial?: string) => request<{ path: string | null }>('POST', '/api/system/pick-folder', initial ? { initial } : {}),

  projects: (status: 'active' | 'archived', q?: string) =>
    request<{ projects: Project[] }>('GET', `/api/projects?status=${status}${q ? `&q=${encodeURIComponent(q)}` : ''}`),
  project: (id: string) => request<Project>('GET', `/api/projects/${id}`),
  createProject: (body: { name: string; kind: ProjectKind; description?: string; createFolder: boolean }) => request<Project>('POST', '/api/projects', body),
  importProject: (body: { path: string; name?: string; kind: ProjectKind; description?: string }) => request<Project>('POST', '/api/projects/import', body),
  updateProject: (id: string, patch: Partial<Pick<Project, 'name' | 'description' | 'instructions' | 'supervisionMode' | 'status'>> & { options?: Partial<Project['options']> }) =>
    request<Project>('PATCH', `/api/projects/${id}`, patch),
  removeProject: (id: string, confirmName: string) => request<{ removed: boolean }>('DELETE', `/api/projects/${id}`, { confirmName }),
  openProject: (id: string, target: 'vscode' | 'explorer', path?: string) =>
    request<{ opened: boolean }>('POST', `/api/projects/${id}/open`, path ? { target, path } : { target }),
  files: (id: string, path: string) => request<{ path: string; entries: DirEntry[]; truncated: boolean }>('GET', `/api/projects/${id}/files?path=${encodeURIComponent(path)}`),
  file: (id: string, path: string) => request<FileView>('GET', `/api/projects/${id}/file?path=${encodeURIComponent(path)}`),
  git: (id: string) => request<GitStatus>('GET', `/api/projects/${id}/git`),
  indexStatus: (id: string) => request<IndexStatus>('GET', `/api/projects/${id}/index`),
  reindex: (id: string) => request<{ updated: number; ms: number; status: IndexStatus }>('POST', `/api/projects/${id}/index`, {}),
  codeSearch: (id: string, q: string) => request<{ results: { path: string; snippet: string; line: number | null }[] }>('GET', `/api/projects/${id}/code-search?q=${encodeURIComponent(q)}`),
  gitDiff: (id: string, path: string) => request<{ path: string; diff: string; truncated: boolean }>('GET', `/api/projects/${id}/git/diff?path=${encodeURIComponent(path)}`),
  events: (id: string, before?: number) => request<{ events: ProjectEvent[] }>('GET', `/api/projects/${id}/events?limit=50${before ? `&before=${before}` : ''}`),

  conversations: (projectId: string) => request<{ conversations: Conversation[] }>('GET', `/api/projects/${projectId}/conversations`),
  createConversation: (projectId: string) => request<Conversation>('POST', `/api/projects/${projectId}/conversations`, {}),
  updateConversation: (id: string, patch: { title?: string; archived?: boolean }) => request<{ updated: boolean }>('PATCH', `/api/conversations/${id}`, patch),
  messages: (conversationId: string) => request<{ messages: Message[]; team: TeamSummary | null }>('GET', `/api/conversations/${conversationId}/messages`),
  sendMessage: (conversationId: string, content: string, attachments: { name: string; mime: string; data: string }[], agent: AgentChoice) =>
    request<Message>('POST', `/api/conversations/${conversationId}/messages`, attachments.length ? { content, attachments, agent } : { content, agent }),
  approveProposal: (messageId: string) => request<Message>('POST', `/api/messages/${messageId}/approve`, {}),
  agents: (refresh = false) =>
    request<{ agents: AgentStatus[]; default: AgentChoice; maxConcurrency: number; runs: AgentRun[]; failover: boolean; budget: BudgetState; stats: AgentStats[]; teamStats: TeamStats[] }>('GET', `/api/agents${refresh ? '?refresh=1' : ''}`),
  memories: (status?: string, q?: string) => request<{ memories: Memory[] }>('GET', `/api/memories?${new URLSearchParams({ ...(status ? { status } : {}), ...(q ? { q } : {}) })}`),
  createMemory: (body: { scope: 'global' | 'project'; projectId?: string; kind: MemoryKind; content: string; evidence?: string; confidence?: Memory['confidence'] }) => request<Memory>('POST', '/api/memories', body),
  updateMemory: (id: string, patch: Partial<Pick<Memory, 'content' | 'kind' | 'status' | 'evidence' | 'confidence' | 'validUntil' | 'scope'>>) => request<Memory>('PATCH', `/api/memories/${id}`, patch),
  deleteMemory: (id: string) => request<{ removed: boolean }>('DELETE', `/api/memories/${id}`),
  similarMemories: (id: string) => request<{ similar: Memory[] }>('GET', `/api/memories/${id}/similar`),
  remember: (messageId: string) => request<Memory>('POST', `/api/messages/${messageId}/remember`, {}),
  feedback: (messageId: string, rating: 1 | -1 | 0) => request<{ saved: boolean }>('POST', `/api/messages/${messageId}/feedback`, { rating }),
  skills: () => request<{ skills: Skill[] }>('GET', '/api/skills'),
  saveSkill: (body: { id?: string; name: string; goal: string; triggerWords: string; procedure: string; constraints?: string; evidence?: string }) => request<Skill>('POST', '/api/skills', body),
  skillStatus: (id: string, status: Skill['status']) => request<Skill>('POST', `/api/skills/${id}/status`, { status }),
  deleteSkill: (id: string) => request<{ removed: boolean }>('DELETE', `/api/skills/${id}`),
  businesses: () => request<{ businesses: Business[] }>('GET', '/api/businesses'),
  saveBusiness: (b: Partial<Business> & { name?: string }, id?: string) => request<Business>(id ? 'PATCH' : 'POST', id ? `/api/businesses/${id}` : '/api/businesses', b),
  deleteBusiness: (id: string) => request<{ removed: boolean }>('DELETE', `/api/businesses/${id}`),
  clearPolicy: () => request<{ cleared: boolean }>('DELETE', '/api/commercial/policy'),
  companies: (q?: string) => request<{ companies: Company[] }>('GET', `/api/companies${q ? `?q=${encodeURIComponent(q)}` : ''}`),
  company: (id: string) => request<{ company: Company; opportunities: Opportunity[]; activities: Activity[] }>('GET', `/api/companies/${id}`),
  saveCompany: (c: Record<string, unknown>, id?: string) => request<Company>(id ? 'PATCH' : 'POST', id ? `/api/companies/${id}` : '/api/companies', c),
  deleteCompany: (id: string) => request<{ removed: boolean }>('DELETE', `/api/companies/${id}`),
  saveContact: (c: Record<string, unknown>, id?: string) => request<Contact>(id ? 'PATCH' : 'POST', id ? `/api/contacts/${id}` : '/api/contacts', c),
  deleteContact: (id: string) => request<{ removed: boolean }>('DELETE', `/api/contacts/${id}`),
  opportunities: (params: { q?: string; stage?: string }) => request<{ opportunities: Opportunity[] }>('GET', `/api/opportunities?${new URLSearchParams(Object.entries(params).filter(([, v]) => v) as [string, string][])}`),
  opportunity: (id: string) => request<{ opportunity: Opportunity; activities: Activity[]; company: Company }>('GET', `/api/opportunities/${id}`),
  saveOpportunity: (o: Record<string, unknown>, id?: string) => request<Opportunity>(id ? 'PATCH' : 'POST', id ? `/api/opportunities/${id}` : '/api/opportunities', o),
  deleteOpportunity: (id: string) => request<{ removed: boolean }>('DELETE', `/api/opportunities/${id}`),
  addActivity: (a: { companyId?: string; opportunityId?: string; type: string; summary: string; dueAt?: string | null }) => request<Activity>('POST', '/api/activities', a),
  createDemo: (opportunityId: string, template = 'none') => request<Project>('POST', `/api/opportunities/${opportunityId}/demo`, { template }),
  prospectSearches: (signal?: AbortSignal) => request<{ searches: ProspectSearch[]; sources: { google: boolean; web: boolean; webReason: string | null } }>('GET', '/api/prospect-searches', undefined, signal),
  startProspectSearch: (industry: string, zone: string) => request<ProspectSearch>('POST', '/api/prospect-searches', { industry, zone }),
  approveProspect: (id: string, body: { name: string; district: string; website: string; startDemo: boolean }) =>
    request<{ opportunityId: string; demo: { projectId: string } | null; demoError: string | null }>('POST', `/api/prospects/${id}/approve`, body),
  discardProspect: (id: string) => request<{ discarded: boolean }>('POST', `/api/prospects/${id}/discard`, {}),
  startWebDemo: (opportunityId: string) => request<{ projectId: string }>('POST', `/api/opportunities/${opportunityId}/web-demo`, {}),
  webDemo: (opportunityId: string, signal?: AbortSignal) => request<{ team: TeamSummary | null; site: boolean }>('GET', `/api/opportunities/${opportunityId}/web-demo`, undefined, signal),
  openWebDemo: (opportunityId: string) => request<{ opened: boolean }>('POST', `/api/opportunities/${opportunityId}/web-demo/open`, {}),
  importCatalog: (opportunityId: string, source: { folder: string } | { catalog: unknown }) => request<{ products: number }>('POST', `/api/opportunities/${opportunityId}/catalog`, source),
  materialPhotos: (opportunityId: string, signal?: AbortSignal) => request<{ photos: MaterialPhoto[] }>('GET', `/api/opportunities/${opportunityId}/photos`, undefined, signal),
  hidePhotos: (opportunityId: string, hidden: string[]) => request<{ photos: MaterialPhoto[] }>('PUT', `/api/opportunities/${opportunityId}/photos`, { hidden }),
  webAudit: (opportunityId: string) => request<WebAudit>('GET', `/api/opportunities/${opportunityId}/web-audit`),
  serviceKeys: () => request<ServiceKeys>('GET', '/api/service-keys'),
  setServiceKey: (name: keyof ServiceKeys, value: string | null) => request<ServiceKeys>('PUT', '/api/service-keys', { name, value }),
  lessons: () => request<Lessons>('GET', '/api/lessons'),
  saveLessons: (lessons: string[]) => request<Lessons>('PUT', '/api/lessons', { lessons }),
  solutionTemplates: () => request<{ templates: { id: string; label: string; summary: string }[] }>('GET', '/api/solution-templates'),
  quotes: (opportunityId: string) => request<{ quotes: Quote[]; defaults: QuoteInput }>('GET', `/api/opportunities/${opportunityId}/quotes`),
  saveQuote: (opportunityId: string, input: QuoteInput, id?: string) => request<Quote>(id ? 'PATCH' : 'POST', id ? `/api/quotes/${id}` : `/api/opportunities/${opportunityId}/quotes`, input),
  quoteStatus: (id: string, status: 'approved' | 'sent' | 'accepted' | 'rejected') => request<Quote>('POST', `/api/quotes/${id}/status`, { status }),
  deleteQuote: (id: string) => request<{ removed: boolean }>('DELETE', `/api/quotes/${id}`),
  saveProposal: (id: string) => request<{ path: string }>('POST', `/api/quotes/${id}/proposal`, {}),
  policy: () => request<{ policy: CommercialPolicy | null; expiredMessages: number }>('GET', '/api/commercial/policy'),
  savePolicy: (p: Omit<CommercialPolicy, 'configuredAt'>) => request<{ policy: CommercialPolicy }>('PUT', '/api/commercial/policy', p),
  purgeMessages: () => request<{ removed: number }>('POST', '/api/commercial/purge', {}),
  crmMessages: (opportunityId: string) => request<{ messages: CrmMessage[]; policy: CommercialPolicy | null; aiAvailable: boolean }>('GET', `/api/opportunities/${opportunityId}/messages`),
  inbound: (opportunityId: string, m: { contactId: string | null; channel: Channel; body: string }) => request<CrmMessage>('POST', `/api/opportunities/${opportunityId}/messages/inbound`, m),
  draft: (opportunityId: string, m: { contactId: string | null; channel: Channel; body: string }) => request<CrmMessage>('POST', `/api/opportunities/${opportunityId}/messages/draft`, m),
  aiDraft: (opportunityId: string, m: { contactId: string | null; channel: Channel; guidance: string }) => request<CrmMessage>('POST', `/api/opportunities/${opportunityId}/messages/ai-draft`, m),
  canContact: (opportunityId: string, contactId: string | null, channel: Channel) =>
    request<{ ok: boolean; reasons: string[] }>('GET', `/api/opportunities/${opportunityId}/can-contact?${new URLSearchParams({ channel, ...(contactId ? { contactId } : {}) })}`),
  updateDraft: (id: string, m: { contactId: string | null; channel: Channel; body: string }) => request<CrmMessage>('PATCH', `/api/messages/${id}`, m),
  markSent: (id: string) => request<CrmMessage>('POST', `/api/messages/${id}/sent`, {}),
  discardDraft: (id: string) => request<{ removed: boolean }>('DELETE', `/api/messages/${id}`),
  inbox: () => request<{ items: InboxItem[] }>('GET', '/api/inbox'),
  meetings: (opportunityId?: string) => request<{ meetings: Meeting[] }>('GET', `/api/meetings${opportunityId ? `?opportunityId=${opportunityId}` : ''}`),
  saveMeeting: (m: Partial<Pick<Meeting, 'opportunityId' | 'scheduledAt' | 'objective' | 'demoUrl' | 'status' | 'outcome'>>, id?: string) => request<Meeting>(id ? 'PATCH' : 'POST', id ? `/api/meetings/${id}` : '/api/meetings', m),
  deleteMeeting: (id: string) => request<{ removed: boolean }>('DELETE', `/api/meetings/${id}`),
  prepareMeeting: (id: string) => request<Meeting>('POST', `/api/meetings/${id}/prepare`, {}),
  meetingPackage: (id: string) => request<Meeting>('POST', `/api/meetings/${id}/package`, {}),
  openMeeting: (id: string) => request<{ opened: boolean }>('POST', `/api/meetings/${id}/open`, {}),
  rehearse: (id: string, history: { role: 'client' | 'me'; text: string }[]) => request<{ reply: string; feedback: string; agent: string }>('POST', `/api/meetings/${id}/rehearse`, { history }),
  financeSummary: (month: string) => request<FinanceSummary>('GET', `/api/finances/summary?month=${month}`),
  finEntries: (month: string) => request<{ entries: FinEntry[] }>('GET', `/api/finances/entries?month=${month}`),
  saveFinEntry: (e: Partial<FinEntry>, id?: string) => request<FinEntry>(id ? 'PATCH' : 'POST', id ? `/api/finances/entries/${id}` : '/api/finances/entries', e),
  markFinPaid: (id: string, paidAt?: string) => request<FinEntry>('POST', `/api/finances/entries/${id}/paid`, paidAt ? { paidAt } : {}),
  deleteFinEntry: (id: string) => request<{ removed: boolean }>('DELETE', `/api/finances/entries/${id}`),
  finRecurring: () => request<{ recurring: FinRecurring[] }>('GET', '/api/finances/recurring'),
  saveFinRecurring: (r: Omit<FinRecurring, 'id' | 'active'>) => request<FinRecurring>('POST', '/api/finances/recurring', r),
  deleteFinRecurring: (id: string) => request<{ removed: boolean }>('DELETE', `/api/finances/recurring/${id}`),
  receivableFromQuote: (quoteId: string, dueDate: string | null) => request<FinEntry>('POST', `/api/quotes/${quoteId}/receivable`, { dueDate }),
  autonomy: () => request<{ enabled: boolean; window: { from: number; to: number }; jobs: NightJob[]; report: NightReport }>('GET', '/api/autonomy'),
  saveAutonomy: (enabled: boolean, window: { from: number; to: number }) => request<{ enabled: boolean }>('PUT', '/api/autonomy/settings', { enabled, window }),
  saveNightJob: (j: Partial<Pick<NightJob, 'projectId' | 'title' | 'instructions' | 'agent' | 'maxRunsPerNight' | 'status' | 'priority'>>, id?: string) =>
    request<NightJob>(id ? 'PATCH' : 'POST', id ? `/api/autonomy/jobs/${id}` : '/api/autonomy/jobs', j),
  deleteNightJob: (id: string) => request<{ removed: boolean }>('DELETE', `/api/autonomy/jobs/${id}`),
  academic: (projectId: string) => request<AcademicProfile>('GET', `/api/projects/${projectId}/academic`),
  saveAcademic: (projectId: string, body: { course: string; requirements: string; rubric: string }) => request<AcademicProfile>('PUT', `/api/projects/${projectId}/academic`, body),
  addDelivery: (projectId: string, body: { title: string; dueDate: string }) => request<AcademicProfile>('POST', `/api/projects/${projectId}/academic/deliveries`, body),
  setDeliveryDone: (id: string, done: boolean) => request<{ done: boolean }>('PATCH', `/api/deliveries/${id}`, { done }),
  deleteDelivery: (id: string) => request<{ removed: boolean }>('DELETE', `/api/deliveries/${id}`),
  optimize: () => request<OptimizeReport>('GET', '/api/system/optimize'),
  maintain: (vacuum: boolean) => request<{ backup: string; beforeBytes: number; afterBytes: number; ms: number }>('POST', '/api/system/maintain', { vacuum }),
  analyzeWeb: (companyId: string) => request<WebAnalysis>('POST', `/api/companies/${companyId}/analyze-web`),
  startResearch: (body: { topic: string; kind: ResearchKind; context?: string; businessId: string | null; agent: AgentId }) => request<{ projectId: string; conversationId: string }>('POST', '/api/research', body),
  estimates: () => request<{ estimates: ProjectEstimate[] }>('GET', '/api/finances/estimates'),
  workLogs: (projectId: string) => request<{ logs: WorkLog[] }>('GET', `/api/projects/${projectId}/worklogs`),
  addWorkLog: (projectId: string, body: { date?: string; minutes: number; note?: string }) => request<WorkLog>('POST', `/api/projects/${projectId}/worklogs`, body),
  deleteWorkLog: (id: string) => request<{ removed: boolean }>('DELETE', `/api/worklogs/${id}`),
  versions: (id: string, path: string) => request<{ versions: FileVersion[] }>('GET', `/api/projects/${id}/versions?path=${encodeURIComponent(path)}`),
  version: (id: string, sha: string, path: string) => request<VersionView>('GET', `/api/projects/${id}/versions/${sha}?path=${encodeURIComponent(path)}`),
  restoreVersion: (id: string, sha: string, path: string) => request<{ restoredFrom: FileVersion; undoId: string | null }>('POST', `/api/projects/${id}/versions/${sha}/restore`, { path }),
  undoRestore: (id: string, undoId: string) => request<{ path: string }>('POST', `/api/projects/${id}/versions/undo`, { undoId }),
  cloudRuns: () => request<{ runs: CloudRun[] }>('GET', '/api/cloud'),
  cloudReadiness: (jobId: string, agent: CloudAgent) => request<CloudReadiness>('POST', '/api/cloud/readiness', { jobId, agent }),
  launchCloud: (jobId: string, agent: CloudAgent, env?: string) => request<CloudRun>('POST', '/api/cloud/runs', { jobId, agent, ...(env ? { env } : {}) }),
  checkCloud: (id: string) => request<CloudRun>('POST', `/api/cloud/runs/${id}/check`),
  cloudReviewed: (id: string) => request<CloudRun>('POST', `/api/cloud/runs/${id}/reviewed`),
  completeActivity: (id: number) => request<{ done: boolean }>('POST', `/api/activities/${id}/done`, {}),
  resumeAgent: (id: AgentId) => request<{ resumed: boolean }>('POST', `/api/agents/${id}/resume`, {}),
  extendBudget: (runs: number) => request<BudgetState>('POST', '/api/budget/extend', { runs }),
  geminiSignIn: () => request<{ opened: boolean }>('POST', '/api/agents/gemini/sign-in', {}),

  commands: (projectId: string) => request<{ commands: SavedCommand[]; runs: CommandRun[] }>('GET', `/api/projects/${projectId}/commands`),
  addCommand: (projectId: string, name: string, command: string) => request<SavedCommand>('POST', `/api/projects/${projectId}/commands`, { name, command }),
  removeCommand: (id: string) => request<{ removed: boolean }>('DELETE', `/api/commands/${id}`),
  runCommand: (projectId: string, body: { commandId: string } | { command: string; name?: string }) => request<CommandRun>('POST', `/api/projects/${projectId}/runs`, body),
  run: (id: string) => request<CommandRun>('GET', `/api/runs/${id}`),
  stopRun: (id: string) => request<{ stopping: boolean }>('POST', `/api/runs/${id}/stop`, {}),
  home: (signal?: AbortSignal) => request<HomeSummary>('GET', '/api/home', undefined, signal),
  status: () => request<SystemStatus>('GET', '/api/system/status'),
  emergencyStop: (reason?: string) => request<{ emergencyStop: boolean }>('POST', '/api/system/emergency-stop', reason ? { reason } : {}),
  resume: () => request<{ emergencyStop: boolean }>('POST', '/api/system/resume', {}),
  shutdown: () => request<{ closing: boolean }>('POST', '/api/system/shutdown', {}),
  backups: () => request<{ backups: BackupInfo[] }>('GET', '/api/system/backups'),
  createBackup: () => request<BackupInfo>('POST', '/api/system/backups', { label: 'manual' }),
  search: (q: string, signal?: AbortSignal) =>
    request<{ query: string; results: SearchHit[] }>('GET', `/api/search?q=${encodeURIComponent(q)}`, undefined, signal),
  reviewTask: (id: string, decision: 'retry' | 'cancel' | 'mark_succeeded') =>
    request<{ id: string; status: string }>('POST', `/api/tasks/${encodeURIComponent(id)}/review`, { decision }),
  cancelTask: (id: string) => request<{ id: string; status: string }>('POST', `/api/tasks/${encodeURIComponent(id)}/cancel`, {}),
};
