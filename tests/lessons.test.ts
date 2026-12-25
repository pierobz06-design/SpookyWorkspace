import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import type { AgentRunner } from '../app/core/ai/adapters.ts';
import { setSetting } from '../app/core/settings.ts';
import { createConversation, listMessages, postUserMessage } from '../app/workspace/conversations.ts';
import { addLesson, extractLessons, lessonsFile, MAX_LESSON_CHARS, MAX_LESSONS, readLessons, writeLessons } from '../app/workspace/lessons.ts';
import { createProject, updateProject } from '../app/workspace/projects.ts';
import { ReplyWorker } from '../app/workspace/replies.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

test('el archivo de lecciones se mantiene corto, sin repetidos ni datos privados', () => {
  const dir = makeTempDir('lec');
  const { db } = makeTestDb(dir);
  const file = path.join(dir, 'lecciones.md');
  assert.deepEqual(readLessons(file), []);
  for (let i = 0; i < 20; i++) assert.equal(addLesson(db, file, `Lección número ${i} sobre pruebas`), true);
  assert.equal(readLessons(file).length, MAX_LESSONS);
  assert.equal(readLessons(file).at(-1), 'Lección número 19 sobre pruebas');
  assert.equal(addLesson(db, file, 'leccion NUMERO 19, sobre pruebas'), false, 'repetida');
  for (const bad of ['La api_key = abcd1234efgh estaba en el código', 'Escribir a ana@correo.pe si falla', 'Llamar al 999888777 si falla', 'corta']) assert.equal(addLesson(db, file, bad), false, bad);
  addLesson(db, file, 'x'.repeat(400));
  assert.equal(readLessons(file).at(-1)!.length, MAX_LESSON_CHARS);
  assert.deepEqual(writeLessons(file, ['Una sola lección útil', '']), ['Una sola lección útil']);
  assert.deepEqual(extractLessons('Listo\n[[LECCION: Valida antes de guardar]]'), { text: 'Listo', lessons: ['Valida antes de guardar'] });
  db.close();
});

test('se leen al empezar un proyecto de software y no se repiten en la misma sesión', async () => {
  const dir = makeTempDir('lec2');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const attachments = path.join(dir, 'attachments');
  writeLessons(lessonsFile(attachments), ['Prueba los formularios vacíos']);
  const prompts: string[] = [];
  const runner: AgentRunner = async (req) => {
    prompts.push(req.prompt);
    return { ok: true, text: 'Hecho\n[[LECCION: Revisa los enlaces antes de entregar]]', sessionId: 's1', inputTokens: 1, outputTokens: 1, costUsdEstimated: null, error: null };
  };
  const worker = new ReplyWorker(db, { attachmentsDir: attachments, runner });
  const say = async (kind: 'software' | 'general') => {
    const p = createProject(db, { name: `Prueba ${kind}`, kind, createFolder: true });
    updateProject(db, p.id, { supervisionMode: 'autonomous' });
    const c = createConversation(db, p.id);
    for (const content of ['Cambia el color del título', 'Cambia el color del menú']) {
      postUserMessage(db, c.id, { content, agent: 'codex' }, attachments);
      await worker.tick();
    }
    return listMessages(db, c.id);
  };
  const messages = await say('software');
  assert.match(prompts[0]!, /Lecciones de trabajos anteriores[\s\S]*Prueba los formularios vacíos/);
  assert.doesNotMatch(prompts[1]!, /Prueba los formularios vacíos/);
  assert.equal(messages.filter((m) => m.role === 'assistant')[0]!.content, 'Hecho');
  assert.deepEqual(readLessons(lessonsFile(attachments)), ['Prueba los formularios vacíos', 'Revisa los enlaces antes de entregar']);
  await say('general');
  assert.doesNotMatch(prompts[2]!, /Lecciones de/);
  assert.ok(fs.existsSync(path.join(dir, 'lecciones.md')));
  db.close();
});
