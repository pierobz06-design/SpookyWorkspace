import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';

/** Carpeta raíz de SpookyWorkspace (dos niveles por encima de app/core). */
export const ROOT_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');

export const ENVIRONMENTS = ['development', 'test', 'production'] as const;
export type Environment = (typeof ENVIRONMENTS)[number];

/** El servidor solo escucha en la interfaz local: nunca se expone a la red (§53). */
export const HOST = '127.0.0.1';

const DEFAULT_PORTS: Record<Environment, number> = { production: 4317, development: 4318, test: 0 };

export interface AppConfig {
  readonly env: Environment;
  readonly host: typeof HOST;
  readonly port: number;
  readonly version: string;
  readonly rootDir: string;
  /** Datos reales del entorno: base de datos y archivo de ejecución. */
  readonly dataDir: string;
  readonly dbPath: string;
  readonly backupsDir: string;
  readonly tmpDir: string;
  /** Interfaz compilada por Vite (`npm run build`). */
  readonly webDir: string;
}

export interface ConfigInput {
  argv?: readonly string[];
  env?: NodeJS.ProcessEnv;
  /** Solo para pruebas: sustituye la carpeta base de datos/copias/temporales. */
  baseDir?: string;
}

const portSchema = z.coerce.number().int().min(0).max(65535);

function argValue(argv: readonly string[], name: string): string | undefined {
  const prefix = `--${name}=`;
  return argv.find((a) => a.startsWith(prefix))?.slice(prefix.length);
}

function readVersion(): string {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT_DIR, 'package.json'), 'utf8')) as { version?: unknown };
  return typeof pkg.version === 'string' ? pkg.version : '0.0.0';
}

/**
 * Configuración por entorno. Prioridad: argumento `--env=`/`--port=` > variable
 * SPOOKY_ENV/SPOOKY_PORT > valor por defecto. Cada entorno usa carpetas separadas,
 * así las pruebas nunca tocan los datos reales.
 */
export function loadConfig(input: ConfigInput = {}): AppConfig {
  const argv = input.argv ?? process.argv;
  const env = input.env ?? process.env;

  const envName = z
    .enum(ENVIRONMENTS, { error: 'Entorno no válido: usa development, test o production' })
    .parse(argValue(argv, 'env') ?? env['SPOOKY_ENV'] ?? 'production');

  const port = portSchema.parse(argValue(argv, 'port') ?? env['SPOOKY_PORT'] ?? DEFAULT_PORTS[envName]);

  const base = input.baseDir ?? ROOT_DIR;
  const dataDir = path.join(base, 'data', envName);

  return {
    env: envName,
    host: HOST,
    port,
    version: readVersion(),
    rootDir: ROOT_DIR,
    dataDir,
    dbPath: path.join(dataDir, 'spooky.db'),
    backupsDir: path.join(base, 'backups', envName),
    tmpDir: path.join(base, 'tmp'),
    webDir: path.join(ROOT_DIR, 'dist', 'web'),
  };
}

export function ensureDirectories(config: AppConfig): void {
  for (const dir of [config.dataDir, config.backupsDir, config.tmpDir]) fs.mkdirSync(dir, { recursive: true });
}
