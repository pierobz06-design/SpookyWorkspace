import { z } from 'zod';
import { getRow, run, type Db } from './db/database.ts';

/**
 * Ajustes con valor por defecto en código: la base solo guarda lo que el usuario cambia.
 * Así la base de producción arranca sin filas inventadas (§57).
 */
export const SETTINGS = {
  'appearance.theme': z.enum(['system', 'light', 'dark', 'mixed']).default('system'),
  'appearance.sidebarCollapsed': z.boolean().default(false),
  /** Minutos sin actividad (ventana cerrada y sin tareas en curso) antes de liberar el servidor. 0 = nunca. */
  'system.idleShutdownMinutes': z.number().int().min(0).max(1440).default(30),
  'agents.maxConcurrency': z.number().int().min(1).max(4).default(1),
  'agents.default': z.enum(['auto', 'claude', 'codex', 'gemini']).default('auto'),
  /** IA desactivadas por el usuario (p. ej. al cancelar una suscripción, §13). */
  'agents.disabled': z.array(z.enum(['claude', 'codex', 'gemini'])).max(3).default([]),
  /** Si una IA falla por cuota, sesión o conexión, otra continúa la tarea (§12). */
  'agents.failover': z.boolean().default(true),
  /** Presupuesto preventivo (§52): respuestas de IA por día en total y por proyecto. 0 = sin límite. */
  'budget.dailyRuns': z.number().int().min(0).max(1000).default(60),
  'budget.projectDailyRuns': z.number().int().min(0).max(1000).default(0),
  /** Ampliación puntual del presupuesto de hoy, decidida por el usuario. */
  'budget.extraToday': z.object({ date: z.string().max(10), runs: z.number().int().min(0).max(1000) }).default({ date: '', runs: 0 }),
  'projects.defaultRoot': z.string().min(3).max(500).default('C:\\SpookyProjects'),
  /** Abrir Visual Studio Code automáticamente al crear o importar un proyecto de software. */
  'vscode.autoOpen': z.boolean().default(false),
  'backups.retention': z.number().int().min(1).max(100).default(10),
  /** Último mantenimiento automático de la base (Fase 17, §23). */
  'maintenance.lastRun': z.string().max(40).default(''),
  /** Consultas a Google Places de este mes: la app se detiene mucho antes del cupo gratuito. */
  'places.usage': z.object({ month: z.string().max(7), count: z.number().int().min(0) }).default({ month: '', count: 0 }),
  'system.emergencyStop': z.boolean().default(false),
  /** Trabajo autónomo nocturno (§50): desactivado hasta que el usuario lo active. */
  'autonomy.enabled': z.boolean().default(false),
  'autonomy.window': z.object({ from: z.number().int().min(0).max(23), to: z.number().int().min(0).max(23) }).default({ from: 23, to: 6 }),
  /**
   * Política comercial (§45). null = sin configurar: no se puede marcar nada como enviado
   * ni pedir borradores a la IA hasta que el usuario la complete.
   */
  'commercial.policy': z
    .object({
      senderName: z.string().min(2).max(120),
      senderBusiness: z.string().max(160),
      privacyNotice: z.string().min(20).max(2000),
      maxPerWeek: z.number().int().min(1).max(14),
      quietFrom: z.number().int().min(0).max(23),
      quietTo: z.number().int().min(0).max(23),
      retentionMonths: z.number().int().min(1).max(120),
      aiDisclosure: z.boolean(),
      configuredAt: z.string().max(40),
    })
    .nullable()
    .default(null),
} as const;

export type SettingKey = keyof typeof SETTINGS;
export type SettingValue<K extends SettingKey> = z.output<(typeof SETTINGS)[K]>;

export function isSettingKey(key: string): key is SettingKey {
  return Object.hasOwn(SETTINGS, key);
}

export function getSetting<K extends SettingKey>(db: Db, key: K): SettingValue<K> {
  const row = getRow<{ value: string }>(db, 'SELECT value FROM settings WHERE key = ?', key);
  const schema = SETTINGS[key];
  if (!row) return schema.parse(undefined) as SettingValue<K>;
  const parsed = schema.safeParse(JSON.parse(row.value));
  // Un valor guardado inválido (p. ej. tras cambiar reglas) vuelve al valor por defecto.
  return (parsed.success ? parsed.data : schema.parse(undefined)) as SettingValue<K>;
}

export function setSetting<K extends SettingKey>(db: Db, key: K, value: SettingValue<K>): SettingValue<K> {
  const parsed = SETTINGS[key].parse(value) as SettingValue<K>;
  run(
    db,
    `INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
    key,
    JSON.stringify(parsed),
    new Date().toISOString(),
  );
  return parsed;
}
