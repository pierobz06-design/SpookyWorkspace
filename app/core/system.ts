import type { Db } from './db/database.ts';
import { audit } from './security/audit.ts';
import { getSetting, setSetting } from './settings.ts';

/**
 * Parada de emergencia (§53). Mientras está activa, la cola no entrega tareas y los
 * trabajadores en curso reciben la orden de detenerse en su siguiente heartbeat.
 * El estado se guarda en la base: sobrevive a reinicios hasta que el usuario lo levante.
 */
export function setEmergencyStop(db: Db, active: boolean, actor: string, reason?: string): boolean {
  const previous = getSetting(db, 'system.emergencyStop');
  setSetting(db, 'system.emergencyStop', active);
  audit(db, {
    actor,
    action: active ? 'system.emergency_stop' : 'system.resume',
    outcome: 'ok',
    details: { previous, ...(reason ? { reason } : {}) },
  });
  return active;
}

export function isEmergencyStopped(db: Db): boolean {
  return getSetting(db, 'system.emergencyStop');
}
