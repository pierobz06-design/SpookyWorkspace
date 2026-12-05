import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync, type SQLInputValue } from 'node:sqlite';

export type Db = DatabaseSync;
export type SqlParam = SQLInputValue;

export interface OpenOptions {
  readOnly?: boolean;
}

/**
 * Abre la base SQLite integrada en Node (sin dependencias nativas).
 * WAL permite leer mientras se escribe; busy timeout evita fallos por bloqueos breves.
 */
export function openDatabase(file: string, options: OpenOptions = {}): Db {
  if (!options.readOnly) fs.mkdirSync(path.dirname(file), { recursive: true });
  const db = new DatabaseSync(file, {
    readOnly: options.readOnly ?? false,
    enableForeignKeyConstraints: true,
    enableDoubleQuotedStringLiterals: false,
    timeout: 5000,
  });
  if (!options.readOnly) {
    db.exec('PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL;');
  }
  return db;
}

let savepointCounter = 0;

/**
 * Ejecuta `fn` dentro de una transacción. Si falla, se deshace todo.
 * Las llamadas anidadas usan SAVEPOINT. IMMEDIATE reserva la escritura desde el inicio,
 * lo que evita que dos procesos tomen la misma tarea a la vez.
 */
export function transaction<T>(db: Db, fn: () => T, mode: 'DEFERRED' | 'IMMEDIATE' = 'IMMEDIATE'): T {
  if (db.isTransaction) {
    const name = `sp_${++savepointCounter}`;
    db.exec(`SAVEPOINT ${name}`);
    try {
      const result = fn();
      db.exec(`RELEASE ${name}`);
      return result;
    } catch (error) {
      db.exec(`ROLLBACK TO ${name}; RELEASE ${name}`);
      throw error;
    }
  }
  db.exec(`BEGIN ${mode}`);
  try {
    const result = fn();
    db.exec('COMMIT');
    return result;
  } catch (error) {
    if (db.isTransaction) db.exec('ROLLBACK');
    throw error;
  }
}

/** Devuelve una fila tipada o undefined. */
export function getRow<T>(db: Db, sql: string, ...params: SqlParam[]): T | undefined {
  return db.prepare(sql).get(...params) as T | undefined;
}

export function getRows<T>(db: Db, sql: string, ...params: SqlParam[]): T[] {
  return db.prepare(sql).all(...params) as T[];
}

export function run(db: Db, sql: string, ...params: SqlParam[]): { changes: number } {
  const r = db.prepare(sql).run(...params);
  return { changes: Number(r.changes) };
}
