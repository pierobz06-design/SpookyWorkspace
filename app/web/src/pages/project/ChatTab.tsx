import { useCallback, useEffect, useRef, useState } from 'react';
import { IconArrowUp, IconChat, IconCheck, IconPaperclip, IconPlus, IconStop } from '../../components/icons';
import { EmptyState } from '../../components/ui';
import { api, type AgentChoice, type AgentId, type AgentStatus, type Conversation, type Message, type Project, type TeamSummary } from '../../lib/api';
import { ACADEMIC_SHORTCUTS } from './AcademicSection';
import { TeamPanel } from './TeamPanel';
import { formatBytes, timeAgo } from '../../lib/format';
import { MODE_INFO } from '../../lib/labels';
import { onLinkClick } from '../../lib/router';

const MAX_FILE = 15 * 1024 * 1024;
const LIVE_REFRESH_MS = 1200;
const IDLE_REFRESH_MS = 8000;

interface PendingFile {
  name: string;
  mime: string;
  size: number;
  data: string;
}

function readAsBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).replace(/^data:[^,]*,/, ''));
    reader.onerror = () => reject(new Error(`No se pudo leer ${file.name}`));
    reader.readAsDataURL(file);
  });
}

const AGENT_NAMES: Record<AgentChoice, string> = { auto: 'Auto', claude: 'Claude', codex: 'Codex', gemini: 'Gemini' };

function replyLabel(m: Message): string {
  const s = m.reply?.status;
  const name = m.agent && m.agent !== 'auto' ? AGENT_NAMES[m.agent] : 'la IA';
  if (s === 'pending') return `En cola para ${name}`;
  if (s === 'cancelled') return 'Cancelada';
  if (s === 'needs_review') return 'Interrumpida: revísala en Inicio';
  return '';
}

/**
 * Chat del proyecto (§35) con IA real (Fase 4): selección manual de Claude, Codex o Gemini,
 * respuesta en vivo, detención y, en los modos Supervisado y Aprendizaje, propuestas que
 * se aplican solo tras tu aprobación.
 */
export default function ChatTab({ project, initialConversation }: { project: Project; initialConversation: string | null }) {
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [current, setCurrent] = useState<string | null>(initialConversation);
  const [messages, setMessages] = useState<Message[]>([]);
  const [team, setTeam] = useState<TeamSummary | null>(null);
  const [agents, setAgents] = useState<AgentStatus[] | null>(null);
  const [agent, setAgent] = useState<AgentChoice | null>(null);
  const [text, setText] = useState('');
  const [files, setFiles] = useState<PendingFile[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  const loadConversations = useCallback(async () => {
    const r = await api.conversations(project.id);
    setConversations(r.conversations);
    setCurrent((c) => (c && r.conversations.some((x) => x.id === c) ? c : (r.conversations[0]?.id ?? null)));
  }, [project.id]);

  // Una respuesta lenta de otra conversación no debe pisar la que se está viendo.
  const shown = useRef<string | null>(null);
  const loadMessages = useCallback(async (id: string) => {
    const r = await api.messages(id);
    if (shown.current !== id) return;
    setMessages(r.messages);
    setTeam(r.team);
  }, []);

  useEffect(() => {
    loadConversations().catch((e: Error) => setError(e.message));
    api
      .agents()
      .then((r) => {
        setAgents(r.agents);
        const usable = r.default === 'auto' || r.agents.some((a) => a.id === r.default && a.available);
        setAgent((cur) => cur ?? (usable ? r.default : 'auto'));
      })
      .catch(() => undefined);
  }, [loadConversations]);

  const live = messages.some((m) => m.status === 'streaming' || m.reply?.status === 'pending' || m.reply?.status === 'running');

  useEffect(() => {
    shown.current = current;
    if (!current) {
      setMessages([]);
      setTeam(null);
      return;
    }
    loadMessages(current).catch((e: Error) => setError(e.message));
  }, [current, loadMessages]);

  // Cuando una respuesta termina, se actualiza la lista de conversaciones ("en curso").
  const wasLive = useRef(false);
  useEffect(() => {
    if (wasLive.current && !live) loadConversations().catch(() => undefined);
    wasLive.current = live;
  }, [live, loadConversations]);

  // En vivo mientras una IA responde; refresco lento en reposo. Solo con la ventana visible.
  useEffect(() => {
    if (!current) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadMessages(current).catch(() => undefined);
    }, live ? LIVE_REFRESH_MS : IDLE_REFRESH_MS);
    return () => window.clearInterval(timer);
  }, [current, live, loadMessages]);

  const lastContent = messages.at(-1)?.content.length ?? 0;
  useEffect(() => {
    const el = scroller.current;
    if (el && el.scrollHeight - el.scrollTop - el.clientHeight < 160) el.scrollTop = el.scrollHeight;
  }, [messages.length, lastContent]);

  const autosize = () => {
    const el = input.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 200)}px`;
    el.style.overflowY = el.scrollHeight > 200 ? 'auto' : 'hidden';
  };

  const addFiles = async (list: FileList | null) => {
    if (!list) return;
    setError(null);
    const next: PendingFile[] = [];
    for (const f of Array.from(list)) {
      if (f.size > MAX_FILE) {
        setError(`"${f.name}" supera los 15 MB.`);
        continue;
      }
      next.push({ name: f.name, mime: f.type || 'application/octet-stream', size: f.size, data: await readAsBase64(f) });
    }
    setFiles((prev) => [...prev, ...next].slice(0, 10));
    if (fileInput.current) fileInput.current.value = '';
  };

  const send = async () => {
    const chosen = agent ?? 'auto';
    if (busy || (!text.trim() && files.length === 0)) return;
    setBusy(true);
    setError(null);
    try {
      let id = current;
      if (!id) {
        id = (await api.createConversation(project.id)).id;
        shown.current = id;
        setCurrent(id);
      }
      await api.sendMessage(id, text, files.map(({ name, mime, data }) => ({ name, mime, data })), chosen);
      setText('');
      setFiles([]);
      requestAnimationFrame(autosize);
      await Promise.all([loadMessages(id), loadConversations()]);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
      input.current?.focus();
    }
  };

  const act = async (fn: () => Promise<unknown>) => {
    setError(null);
    try {
      await fn();
      if (current) await loadMessages(current);
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const newConversation = async () => {
    try {
      const c = await api.createConversation(project.id);
      await loadConversations();
      setCurrent(c.id);
      input.current?.focus();
    } catch (e) {
      setError((e as Error).message);
    }
  };

  const selected = agents?.find((a) => a.id === agent) ?? null;
  const noneAvailable = agents !== null && !agents.some((a) => a.available);

  return (
    <>
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
        </div>
      )}
      {noneAvailable && (
        <div className="notice" data-tone="warning" role="status">
          No hay ninguna IA disponible. Revisa su estado en{' '}
          <a href="/agentes" onClick={(e) => onLinkClick(e, '/agentes')}>
            Agentes IA
          </a>
          . Tus mensajes se guardarán y esperarán en la cola.
        </div>
      )}
      <div className="chat">
        <aside className="conv-list" aria-label="Conversaciones">
          <div className="conv-list-header">
            Conversaciones
            <button type="button" className="icon-btn" aria-label="Nueva conversación" title="Nueva conversación" onClick={() => void newConversation()}>
              <IconPlus size={16} />
            </button>
          </div>
          <ul className="conv-items">
            {conversations?.length === 0 && <li className="row-empty">Sin conversaciones.</li>}
            {conversations?.map((c) => (
              <li key={c.id}>
                <button type="button" className="conv-item" aria-current={c.id === current} onClick={() => setCurrent(c.id)}>
                  <span className="conv-title">{c.title}</span>
                  <span className="conv-meta">
                    {timeAgo(c.updatedAt)}
                    {c.waitingReplies > 0 ? ` · ${c.waitingReplies} en curso` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="thread" aria-label="Mensajes">
          <div className="messages" ref={scroller} aria-live="polite">
            {messages.length === 0 ? (
              <EmptyState
                icon={<IconChat size={22} />}
                title="Empieza la conversación"
                text={
                  <>
                    Escribe tu petición: en Auto, las IA se reparten el trabajo. También puedes elegir una sola abajo o pega un prompt largo y adjunta rúbricas, PDF, documentos o imágenes. Modo actual: <strong>{MODE_INFO[project.supervisionMode].label}</strong>{' '}
                    — {MODE_INFO[project.supervisionMode].text}
                  </>
                }
              />
            ) : (
              messages.map((m) => (
                <div key={m.id} style={{ display: 'contents' }}>
                  {m.role === 'assistant' && (
                    <div className="msg-author">
                      {m.author ?? 'IA'}
                      {m.route && <span className="msg-route"> · {m.route}</span>}
                    </div>
                  )}
                  {m.role === 'system' && <div className="msg-author">{m.label ?? 'Aviso'}</div>}
                  <div className={`msg msg-${m.role}`} data-status={m.status}>
                    {m.status === 'streaming' && !m.content ? <span className="typing" aria-label="Escribiendo">•••</span> : m.content}
                    {m.attachments.length > 0 && (
                      <div className="msg-attachments">
                        {m.attachments.map((a) => (
                          <a key={a.id} href={`/api/attachments/${a.id}`} download={a.name} title={`${a.name} · ${formatBytes(a.size)}`}>
                            <IconPaperclip size={12} />
                            {a.name}
                          </a>
                        ))}
                      </div>
                    )}
                  </div>
                  {m.role === 'assistant' && (m.status === 'complete' || m.status === 'proposal' || m.status === 'applied') && (
                    <div className="msg-tools">
                      <button type="button" className={`btn-plain btn btn-sm${m.rating === 1 ? ' is-on' : ''}`} aria-pressed={m.rating === 1} onClick={() => void act(() => api.feedback(m.id, m.rating === 1 ? 0 : 1))}>
                        Útil
                      </button>
                      <button type="button" className={`btn-plain btn btn-sm${m.rating === -1 ? ' is-on' : ''}`} aria-pressed={m.rating === -1} onClick={() => void act(() => api.feedback(m.id, m.rating === -1 ? 0 : -1))}>
                        No útil
                      </button>
                      <button type="button" className="btn-plain btn btn-sm" onClick={() => void act(() => api.remember(m.id))} title="Se guarda como propuesta para que la revises en Memoria">
                        Guardar en memoria
                      </button>
                      {m.memoryProposals > 0 && (
                        <a className="small" href="/memoria" onClick={(e) => onLinkClick(e, '/memoria')}>
                          Propuso {m.memoryProposals === 1 ? 'un recuerdo' : `${m.memoryProposals} recuerdos`}: revísalo en Memoria
                        </a>
                      )}
                    </div>
                  )}
                  {m.status === 'proposal' && (
                    <div className="msg-actions">
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => void act(() => api.approveProposal(m.id))}>
                        <IconCheck size={12} />
                        Aprobar y aplicar
                      </button>
                      <span className="field-help">Nada se modifica hasta que apruebes. Si no te convence, responde con cambios.</span>
                    </div>
                  )}
                  <div className={`msg-meta ${m.role === 'user' ? 'msg-meta-user' : ''}`}>
                    {timeAgo(m.createdAt)}
                    {m.role === 'user' && replyLabel(m) ? ` · ${replyLabel(m)}` : ''}
                    {m.status === 'applied' ? ' · Aprobada y aplicada' : ''}
                    {(m.reply?.status === 'pending' || m.reply?.status === 'running') && (
                      <>
                        {' · '}
                        <button type="button" className="btn-plain btn btn-sm" onClick={() => void act(() => api.cancelTask(m.reply!.taskId))}>
                          {m.reply.status === 'running' ? (
                            <>
                              <IconStop size={10} /> Detener
                            </>
                          ) : (
                            'Cancelar'
                          )}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {team && team.members.length > 0 && <TeamPanel team={team} />}

          {files.length > 0 && (
            <div className="pending-files" aria-label="Archivos para adjuntar">
              {files.map((f, i) => (
                <span key={`${f.name}-${i}`} className="tag">
                  <IconPaperclip size={11} />
                  {f.name} · {formatBytes(f.size)}
                  <button type="button" className="tag-remove" aria-label={`Quitar ${f.name}`} onClick={() => setFiles((list) => list.filter((_, j) => j !== i))}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
          {project.kind === 'academic' && (
            <div className="composer-bar" role="group" aria-label="Atajos académicos">
              {ACADEMIC_SHORTCUTS.map((s) => (
                <button
                  key={s.label}
                  type="button"
                  className="btn btn-sm"
                  onClick={() => {
                    setText(s.text);
                    window.requestAnimationFrame(() => input.current?.focus());
                  }}
                >
                  {s.label}
                </button>
              ))}
            </div>
          )}
          <div className="composer-bar">
            <div className="segmented segmented-sm" role="radiogroup" aria-label="IA que responde">
              {/* Se muestra al instante; la disponibilidad real se aplica cuando llega el estado. */}
              {(['auto', 'claude', 'codex', 'gemini'] as const).map((id) => {
                const a = id === 'auto' ? undefined : agents?.find((x) => x.id === id);
                const available = id === 'auto' ? !noneAvailable : a ? a.available : true;
                const title = id === 'auto' ? 'Reparte el trabajo entre las IA según la petición y su disponibilidad' : a ? (a.available ? `${a.name} (${a.tool})` : `${a.name}: ${a.unavailableReason ?? 'no disponible'}`) : AGENT_NAMES[id];
                return (
                  <label key={id} title={title}>
                    <input type="radio" name="agent" value={id} checked={(agent ?? 'auto') === id} disabled={!available} onChange={() => setAgent(id)} />
                    {AGENT_NAMES[id]}
                  </label>
                );
              })}
            </div>
            {selected && <span className="field-help">{project.path ? `Trabaja en la carpeta del proyecto · ${MODE_INFO[project.supervisionMode].label}` : 'Proyecto sin carpeta: solo conversación'}</span>}
          </div>
          <div className="composer">
            <input ref={fileInput} type="file" multiple hidden onChange={(e) => void addFiles(e.target.files)} />
            <button type="button" className="icon-btn" aria-label="Adjuntar archivos" title="Adjuntar archivos (máx. 15 MB cada uno)" onClick={() => fileInput.current?.click()}>
              <IconPaperclip size={18} />
            </button>
            <label className="visually-hidden" htmlFor="composer">
              Mensaje
            </label>
            <textarea
              id="composer"
              ref={input}
              className="composer-input"
              rows={1}
              placeholder={(agent ?? 'auto') === 'auto' ? 'Escribe lo que necesitas' : `Escribe a ${AGENT_NAMES[agent!]}`}
              value={text}
              maxLength={100_000}
              onChange={(e) => {
                setText(e.target.value);
                autosize();
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  void send();
                }
              }}
            />
            <button type="button" className="icon-btn send-btn" aria-label="Enviar" disabled={busy || (!text.trim() && files.length === 0)} onClick={() => void send()}>
              <IconArrowUp size={16} />
            </button>
          </div>
        </section>
      </div>
      <p className="field-help" style={{ margin: '8px 4px 0' }}>
        Intro para enviar · Mayús + Intro para nueva línea · Las IA usan tus suscripciones mediante sus herramientas oficiales
      </p>
    </>
  );
}
