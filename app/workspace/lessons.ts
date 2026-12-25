import fs from 'node:fs';
import path from 'node:path';
import { getRows, type Db } from '../core/db/database.ts';
import { containsSecret } from './memory.ts';

/**
 * Lecciones: qué falló en trabajos anteriores, en pocas líneas. Un archivo de texto que el usuario
 * puede editar y que se entrega al empezar cada proyecto de software. Es corto a propósito.
 */

export const MAX_LESSONS = 15;
export const MAX_LESSON_CHARS = 160;

const TITLE = '# Lecciones de trabajos anteriores';
const same = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/** Está junto a la carpeta de adjuntos, dentro de data/<entorno>. */
export const lessonsFile = (attachmentsDir: string): string => path.join(path.dirname(attachmentsDir), 'lecciones.md');

export function readLessons(file: string): string[] {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch {
    return [];
  }
  return text
    .split(/\r?\n/)
    .flatMap((l) => (/^\s*[-*]\s+\S/.test(l) ? [l.replace(/^\s*[-*]\s+/, '').trim().slice(0, MAX_LESSON_CHARS)] : []))
    .slice(-MAX_LESSONS);
}

/** Una línea limpia, o null si no sirve o trae datos que no deben pasar a otros proyectos. */
function clean(text: string): string | null {
  const line = text.replace(/\s+/g, ' ').trim();
  if (line.length < 10 || containsSecret(line) || /@|https?:|\d{7,}|\[\[/i.test(line)) return null;
  return line.length > MAX_LESSON_CHARS ? `${line.slice(0, MAX_LESSON_CHARS - 1).trimEnd()}…` : line;
}

export function writeLessons(file: string, lessons: string[]): string[] {
  const seen = new Set<string>();
  const kept = lessons.flatMap((l) => {
    const c = clean(l);
    if (!c || seen.has(same(c))) return [];
    seen.add(same(c));
    return [c];
  }).slice(-MAX_LESSONS);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, `${TITLE}\n\n${kept.map((l) => `- ${l}\n`).join('')}`, 'utf8');
  fs.renameSync(tmp, file);
  return kept;
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** Agrega una lección sin nombres de clientes ni de proyectos. Las más antiguas salen al llenarse. */
export function addLesson(db: Db, file: string, text: string): boolean {
  let line = text;
  const names = getRows<{ name: string }>(db, 'SELECT name FROM companies UNION SELECT name FROM projects').map((r) => r.name).filter((n) => n.length >= 4).sort((a, b) => b.length - a.length);
  for (const n of names) line = line.replace(new RegExp(`(?<![\\p{L}\\d])${escape(n)}(?![\\p{L}\\d])`, 'giu'), 'el cliente');
  const c = clean(line);
  const current = readLessons(file);
  if (!c || current.some((l) => same(l) === same(c))) return false;
  writeLessons(file, [...current, c]);
  return true;
}

const MARKER = /\[\[LECCION:\s*([^\]]{3,400})\]\]/gi;

export function extractLessons(text: string): { text: string; lessons: string[] } {
  const lessons = [...text.matchAll(MARKER)].map((m) => m[1]!.trim()).slice(0, 2);
  return { text: lessons.length ? text.replace(MARKER, '').replace(/\n{3,}/g, '\n\n').trim() : text, lessons };
}

export function lessonsForPrompt(file: string): string | null {
  const list = readLessons(file);
  return list.length ? list.map((l) => `- ${l}`).join('\n') : null;
}
