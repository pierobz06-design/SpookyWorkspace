import { spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

/**
 * Controlador mínimo de Microsoft Edge mediante el protocolo de depuración (CDP).
 * Usa el Edge ya instalado y el WebSocket integrado en Node: no descarga navegadores
 * ni instala dependencias. Edge se ejecuta sin ventana y con un perfil temporal propio.
 */

const EDGE_CANDIDATES = [
  path.join(process.env['ProgramFiles(x86)'] ?? 'C:\\Program Files (x86)', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
  path.join(process.env['ProgramFiles'] ?? 'C:\\Program Files', 'Microsoft', 'Edge', 'Application', 'msedge.exe'),
];

export function findEdge(): string | null {
  return EDGE_CANDIDATES.find((p) => fs.existsSync(p)) ?? null;
}

async function waitFor<T>(fn: () => T | null | undefined | Promise<T | null | undefined>, timeoutMs: number, what: string): Promise<T> {
  const end = Date.now() + timeoutMs;
  let lastError: unknown;
  while (Date.now() < end) {
    try {
      const v = await fn();
      if (v) return v;
    } catch (e) {
      lastError = e;
    }
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error(`Tiempo agotado esperando ${what}${lastError ? `: ${String(lastError)}` : ''}`);
}

type Listener = (params: Record<string, unknown>) => void;

class Connection {
  readonly #ws: WebSocket;
  #nextId = 1;
  readonly #pending = new Map<number, { resolve: (v: unknown) => void; reject: (e: Error) => void }>();
  readonly #listeners = new Map<string, Set<Listener>>();

  private constructor(ws: WebSocket) {
    this.#ws = ws;
    ws.addEventListener('message', (event) => {
      const msg = JSON.parse(String(event.data)) as { id?: number; result?: unknown; error?: { message: string }; method?: string; params?: Record<string, unknown> };
      if (msg.id !== undefined) {
        const p = this.#pending.get(msg.id);
        this.#pending.delete(msg.id);
        if (msg.error) p?.reject(new Error(msg.error.message));
        else p?.resolve(msg.result);
      } else if (msg.method) {
        for (const l of this.#listeners.get(msg.method) ?? []) l(msg.params ?? {});
      }
    });
  }

  static open(url: string): Promise<Connection> {
    return new Promise((resolve, reject) => {
      const ws = new WebSocket(url);
      ws.addEventListener('open', () => resolve(new Connection(ws)), { once: true });
      ws.addEventListener('error', () => reject(new Error(`No se pudo conectar a ${url}`)), { once: true });
    });
  }

  send<T = Record<string, unknown>>(method: string, params: Record<string, unknown> = {}): Promise<T> {
    const id = this.#nextId++;
    return new Promise<T>((resolve, reject) => {
      this.#pending.set(id, { resolve: resolve as (v: unknown) => void, reject });
      this.#ws.send(JSON.stringify({ id, method, params }));
    });
  }

  on(method: string, listener: Listener): () => void {
    if (!this.#listeners.has(method)) this.#listeners.set(method, new Set());
    this.#listeners.get(method)!.add(listener);
    return () => this.#listeners.get(method)?.delete(listener);
  }

  close(): void {
    this.#ws.close();
  }
}

export class Page {
  readonly #conn: Connection;
  /** Errores de consola, excepciones y avisos de seguridad (CSP) capturados. */
  readonly errors: string[] = [];

  constructor(conn: Connection) {
    this.#conn = conn;
    conn.on('Runtime.exceptionThrown', (p) => {
      const d = p['exceptionDetails'] as { text?: string; exception?: { description?: string } };
      this.errors.push(`excepción: ${d.exception?.description ?? d.text}`);
    });
    conn.on('Runtime.consoleAPICalled', (p) => {
      if (p['type'] === 'error') this.errors.push(`console.error: ${JSON.stringify((p['args'] as { value?: unknown }[]).map((a) => a.value))}`);
    });
    conn.on('Log.entryAdded', (p) => {
      const e = p['entry'] as { level: string; text: string; url?: string };
      if (e.level === 'error') this.errors.push(`log: ${e.text} ${e.url ?? ''}`);
    });
  }

  async init(): Promise<void> {
    await Promise.all([this.#conn.send('Page.enable'), this.#conn.send('Runtime.enable'), this.#conn.send('Log.enable')]);
  }

  async goto(url: string): Promise<void> {
    const loaded = new Promise<void>((resolve) => {
      const off = this.#conn.on('Page.loadEventFired', () => {
        off();
        resolve();
      });
    });
    await this.#conn.send('Page.navigate', { url });
    await loaded;
  }

  /** Desactiva la caché HTTP del navegador (para simular archivos que nunca se descargaron). */
  async setCacheDisabled(disabled: boolean): Promise<void> {
    await this.#conn.send('Network.enable');
    await this.#conn.send('Network.setCacheDisabled', { cacheDisabled: disabled });
  }

  async reload(): Promise<void> {
    const loaded = new Promise<void>((resolve) => {
      const off = this.#conn.on('Page.loadEventFired', () => {
        off();
        resolve();
      });
    });
    await this.#conn.send('Page.reload');
    await loaded;
  }

  async eval<T = unknown>(expression: string): Promise<T> {
    const r = await this.#conn.send<{ result: { value?: T }; exceptionDetails?: { text: string; exception?: { description?: string } } }>('Runtime.evaluate', {
      expression,
      returnByValue: true,
      awaitPromise: true,
    });
    if (r.exceptionDetails) throw new Error(`Error en la página: ${r.exceptionDetails.exception?.description ?? r.exceptionDetails.text}`);
    return r.result.value as T;
  }

  /** Espera a que la expresión sea verdadera (se convierte a booleano: los nodos del DOM no se pueden serializar). */
  waitFor(expression: string, timeoutMs = 10_000): Promise<unknown> {
    return waitFor(() => this.eval<boolean>(`!!(${expression})`), timeoutMs, expression);
  }

  /** Clic sobre el primer elemento que coincide con el selector y, opcionalmente, contiene un texto. */
  /**
   * Clic que se repite hasta que se cumple la condición: si la lista se vuelve a dibujar justo al
   * hacer clic, el elemento queda fuera de la página y el clic se pierde (pasa con los datos recién recargados).
   */
  async clickUntil(selector: string, text: string, condition: string, timeoutMs = 10_000): Promise<void> {
    const end = Date.now() + timeoutMs;
    for (;;) {
      await this.click(selector, text).catch(() => undefined);
      try {
        await this.waitFor(condition, 1500);
        return;
      } catch (error) {
        if (Date.now() > end) throw error;
      }
    }
  }

  async click(selector: string, text?: string): Promise<void> {
    const ok = await this.eval<boolean>(`(() => {
      const els = [...document.querySelectorAll(${JSON.stringify(selector)})];
      const el = ${text === undefined ? 'els[0]' : `els.find((e) => e.textContent.trim().includes(${JSON.stringify(text)}))`};
      if (!el) return false;
      el.click();
      return true;
    })()`);
    if (!ok) {
      const seen = await this.eval<string[]>(`[...document.querySelectorAll(${JSON.stringify(selector)})].map((e) => e.textContent.trim()).slice(0, 10)`);
      throw new Error(`No se encontró ${selector}${text ? ` con el texto "${text}"` : ''}. Coincidencias del selector: ${JSON.stringify(seen)}`);
    }
  }

  async type(selector: string, text: string): Promise<void> {
    await this.eval(`document.querySelector(${JSON.stringify(selector)}).focus()`);
    await this.#conn.send('Input.insertText', { text });
  }

  async press(key: 'Escape' | 'Enter'): Promise<void> {
    const code = key === 'Escape' ? 27 : 13;
    // rawKeyDown: tecla sin carácter (Escape/Enter), igual que un teclado físico.
    await this.#conn.send('Input.dispatchKeyEvent', { type: 'rawKeyDown', key, code: key, windowsVirtualKeyCode: code, nativeVirtualKeyCode: code });
    await this.#conn.send('Input.dispatchKeyEvent', { type: 'keyUp', key, code: key, windowsVirtualKeyCode: code });
  }

  async viewport(width: number, height: number): Promise<void> {
    await this.#conn.send('Emulation.setDeviceMetricsOverride', { width, height, deviceScaleFactor: 1, mobile: width < 600 });
  }

  async colorScheme(value: 'light' | 'dark'): Promise<void> {
    await this.#conn.send('Emulation.setEmulatedMedia', { features: [{ name: 'prefers-color-scheme', value }] });
  }

  async screenshot(file: string): Promise<void> {
    const { data } = await this.#conn.send<{ data: string }>('Page.captureScreenshot', { format: 'png' });
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, Buffer.from(data, 'base64'));
  }
}

export class Browser {
  readonly #process: ChildProcess;
  readonly #browserWs: string;
  readonly #userDataDir: string;
  readonly page: Page;
  readonly #pageConn: Connection;

  private constructor(proc: ChildProcess, browserWs: string, userDataDir: string, pageConn: Connection) {
    this.#process = proc;
    this.#browserWs = browserWs;
    this.#userDataDir = userDataDir;
    this.#pageConn = pageConn;
    this.page = new Page(pageConn);
  }

  static async launch(userDataDir: string): Promise<Browser> {
    const edge = findEdge();
    if (!edge) throw new Error('Microsoft Edge no está instalado.');
    fs.mkdirSync(userDataDir, { recursive: true });
    const proc = spawn(
      edge,
      [
        '--headless=new',
        '--remote-debugging-port=0',
        `--user-data-dir=${userDataDir}`,
        '--no-first-run',
        '--no-default-browser-check',
        '--disable-extensions',
        '--disable-sync',
        '--disable-background-networking',
        '--disable-component-update',
        '--window-size=1280,800',
        'about:blank',
      ],
      { stdio: 'ignore' },
    );
    const portFile = path.join(userDataDir, 'DevToolsActivePort');
    const [port, browserPath] = await waitFor(
      () => (fs.existsSync(portFile) ? fs.readFileSync(portFile, 'utf8').trim().split(/\r?\n/) : null),
      15000,
      'el arranque de Edge',
    );
    const pageWs = await waitFor(
      async () => {
        const list = (await (await fetch(`http://127.0.0.1:${port}/json/list`)).json()) as { type: string; webSocketDebuggerUrl: string }[];
        return list.find((t) => t.type === 'page')?.webSocketDebuggerUrl;
      },
      10000,
      'la pestaña de Edge',
    );
    const conn = await Connection.open(pageWs);
    const browser = new Browser(proc, `ws://127.0.0.1:${port}${browserPath}`, userDataDir, conn);
    await browser.page.init();
    return browser;
  }

  async close(): Promise<void> {
    this.#pageConn.close();
    try {
      const conn = await Connection.open(this.#browserWs);
      await Promise.race([conn.send('Browser.close'), new Promise((r) => setTimeout(r, 2000))]);
      conn.close();
    } catch {
      /* ya cerrado */
    }
    await new Promise<void>((resolve) => {
      if (this.#process.exitCode !== null) return resolve();
      const timer = setTimeout(() => {
        this.#process.kill();
        resolve();
      }, 3000);
      this.#process.once('exit', () => {
        clearTimeout(timer);
        resolve();
      });
    });
    try {
      fs.rmSync(this.#userDataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 });
    } catch {
      /* Edge puede retener archivos unos instantes; la limpieza general de tmp/tests lo reintenta. */
    }
  }
}
