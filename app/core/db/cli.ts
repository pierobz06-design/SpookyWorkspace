import path from 'node:path';
import { loadConfig } from '../config.ts';
import { activeInstance } from '../../server/runtime.ts';
import { audit } from '../security/audit.ts';
import { getSetting } from '../settings.ts';
import { createBackup, listBackups, restoreBackup } from './backup.ts';
import { openDatabase } from './database.ts';
import { migrate } from './migrations.ts';

/**
 * Copias desde la terminal:
 *   npm run db:backup                         crea una copia verificada
 *   npm run db:list-backups                   lista las copias
 *   npm run db:restore -- NOMBRE.db           restaura (con el servidor detenido)
 * Añade --env=development para trabajar sobre el entorno de desarrollo.
 */
function main(): void {
  const config = loadConfig();
  const [command, arg] = process.argv.slice(2).filter((a) => !a.startsWith('--'));

  switch (command) {
    case 'backup': {
      const db = openDatabase(config.dbPath);
      try {
        migrate(db);
        const info = createBackup(db, config.backupsDir, { label: 'manual', retention: getSetting(db, 'backups.retention') });
        audit(db, { actor: 'usuario', action: 'db.backup', target: info.name, outcome: 'ok', details: { via: 'cli' } });
        console.log(`Copia creada y verificada: ${info.file} (${info.sizeBytes} bytes)`);
      } finally {
        db.close();
      }
      return;
    }
    case 'list': {
      const backups = listBackups(config.backupsDir);
      if (backups.length === 0) console.log(`No hay copias en ${config.backupsDir}`);
      for (const b of backups) console.log(`${b.name}\t${b.sizeBytes} bytes\t${b.createdAt}`);
      return;
    }
    case 'restore': {
      if (!arg) throw new Error('Indica el nombre de la copia: npm run db:restore -- NOMBRE.db');
      if (activeInstance(config.dataDir)) throw new Error('Cierra SpookyWorkspace antes de restaurar una copia.');
      const file = path.isAbsolute(arg) ? arg : path.join(config.backupsDir, path.basename(arg));
      const { safetyBackup } = restoreBackup({ dbPath: config.dbPath, backupFile: file, backupsDir: config.backupsDir });
      const db = openDatabase(config.dbPath);
      try {
        audit(db, { actor: 'usuario', action: 'db.restore', target: path.basename(file), outcome: 'ok', details: { safetyBackup: safetyBackup?.name ?? null } });
      } finally {
        db.close();
      }
      console.log(`Restaurada ${path.basename(file)}.` + (safetyBackup ? ` Estado anterior guardado en ${safetyBackup.name}.` : ''));
      return;
    }
    default:
      console.log('Uso: backup | list | restore NOMBRE.db  [--env=production|development]');
      process.exitCode = 1;
  }
}

try {
  main();
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
