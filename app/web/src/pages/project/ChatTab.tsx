import { useCallback, useEffect, useRef, useState } from 'react';
import { IconArrowUp, IconChat, IconPaperclip, IconPlus } from '../../components/icons';
import { EmptyState } from '../../components/ui';
import { api, type Conversation, type Message, type Project } from '../../lib/api';
import { formatBytes, timeAgo } from '../../lib/format';

const MAX_FILE = 15 * 1024 * 1024;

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

function replyLabel(status: string): string {
  if (status === 'pending') return 'En cola: se responderá cuando conectes un agente de IA';
  if (status === 'running') return 'Un agente está respondiendo…';
  if (status === 'cancelled') return 'Respuesta cancelada';
  if (status === 'failed') return 'La respuesta falló';
  if (status === 'needs_review') return 'Interrumpida: revisa en Inicio';
  return '';
}

/**
 * Chat del proyecto (§35). Los mensajes y adjuntos se guardan; cada mensaje deja en cola
 * una respuesta que procesará un agente cuando esté conectado (Fase 4).
 */
export default function ChatTab({ project, initialConversation }: { project: Project; initialConversation: string | null }) {
  const [conversations, setConversations] = useState<Conversation[] | null>(null);
  const [current, setCurrent] = useState<string | null>(initialConversation);
  const [messages, setMessages] = useState<Message[]>([]);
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

  const loadMessages = useCallback(async (id: string) => {
    const r = await api.messages(id);
    setMessages(r.messages);
  }, []);

  useEffect(() => {
    loadConversations().catch((e: Error) => setError(e.message));
  }, [loadConversations]);

  useEffect(() => {
    if (!current) {
      setMessages([]);
      return;
    }
    loadMessages(current).catch((e: Error) => setError(e.message));
    // Refresco ligero mientras la ventana está visible (las respuestas llegan de forma asíncrona).
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible') loadMessages(current).catch(() => undefined);
    }, 8000);
    return () => window.clearInterval(timer);
  }, [current, loadMessages]);

  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight });
  }, [messages.length]);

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
    if (busy || (!text.trim() && files.length === 0)) return;
    setBusy(true);
    setError(null);
    try {
      let id = current;
      if (!id) {
        id = (await api.createConversation(project.id)).id;
        setCurrent(id);
      }
      await api.sendMessage(id, text, files.map(({ name, mime, data }) => ({ name, mime, data })));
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

  return (
    <>
      {error && (
        <div className="notice" data-tone="danger" role="alert">
          {error}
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
                    {c.waitingReplies > 0 ? ` · ${c.waitingReplies} en cola` : ''}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </aside>

        <section className="thread" aria-label="Mensajes">
          <div className="messages" ref={scroller}>
            {messages.length === 0 ? (
              <EmptyState
                icon={<IconChat size={22} />}
                title="Empieza la conversación"
                text="Escribe instrucciones, preguntas o pega un prompt largo, y adjunta rúbricas, PDF, documentos o imágenes. Todo queda guardado en el proyecto. Las respuestas de la IA llegarán cuando se conecten los agentes (Fase 4)."
              />
            ) : (
              messages.map((m) => (
                <div key={m.id} style={{ display: 'contents' }}>
                  <div className={`msg msg-${m.role}`}>
                    {m.content}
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
                  <div className={`msg-meta ${m.role === 'user' ? 'msg-meta-user' : ''}`}>
                    {m.role === 'assistant' && m.author ? `${m.author} · ` : ''}
                    {timeAgo(m.createdAt)}
                    {m.reply && replyLabel(m.reply.status) ? ` · ${replyLabel(m.reply.status)}` : ''}
                    {m.reply?.status === 'pending' && (
                      <>
                        {' · '}
                        <button
                          type="button"
                          className="btn-plain btn btn-sm"
                          onClick={() =>
                            void api.cancelTask(m.reply!.taskId).then(() => {
                              if (current) void loadMessages(current);
                            })
                          }
                        >
                          Cancelar respuesta
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ))
            )}
          </div>

          {files.length > 0 && (
            <div className="pending-files" aria-label="Archivos para adjuntar">
              {files.map((f, i) => (
                <span key={`${f.name}-${i}`} className="tag">
                  <IconPaperclip size={11} />
                  {f.name} · {formatBytes(f.size)}
                  <button type="button" className="btn-plain" aria-label={`Quitar ${f.name}`} style={{ border: 0, background: 'none', cursor: 'pointer' }} onClick={() => setFiles((list) => list.filter((_, j) => j !== i))}>
                    ×
                  </button>
                </span>
              ))}
            </div>
          )}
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
              placeholder="Escribe un mensaje"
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
        Intro para enviar · Mayús + Intro para nueva línea
      </p>
    </>
  );
}
