import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { after, test } from 'node:test';
import type { AgentRunner } from '../app/core/ai/adapters.ts';
import { ROOT_DIR } from '../app/core/config.ts';
import { buildDocx } from '../app/core/docs/docx.ts';
import { ensureExtractedText, extractText } from '../app/core/docs/extract.ts';
import { buildPptx } from '../app/core/docs/pptx.ts';
import { setSetting } from '../app/core/settings.ts';
import { buildApp, TOKEN_HEADER } from '../app/server/app.ts';
import { createConversation, postUserMessage } from '../app/workspace/conversations.ts';
import { createProject } from '../app/workspace/projects.ts';
import { ReplyWorker } from '../app/workspace/replies.ts';
import { cleanupTemp, makeTempDir, makeTestDb, testConfig } from './helpers.ts';

after(cleanupTemp);

const FIX = path.join(ROOT_DIR, 'tests', 'fixtures', 'docs');

test('Word y PDF reales (hechos con Microsoft Word y con Edge): texto completo con tildes y eñes', () => {
  const expected = 'El cliente pagará S/ 3 200 en dos cuotas. Año 2026.\nCláusula ñandú: mantenimiento mensual.';
  const docx = extractText(path.join(FIX, 'word.docx'));
  assert.equal(docx.ok, true);
  assert.ok(docx.text.includes(expected), docx.text);
  const pdf = extractText(path.join(FIX, 'word.pdf'));
  assert.equal(pdf.ok, true, pdf.note);
  assert.ok(pdf.text.includes(expected), pdf.text);
  const edge = extractText(path.join(FIX, 'edge.pdf'));
  assert.equal(edge.ok, true, edge.note);
  assert.match(edge.text, /Señor Núñez, 1\.234,56 soles\./);
});

test('PowerPoint por diapositivas y casos sin texto: se explica en lugar de entregar basura', () => {
  const dir = makeTempDir('extract');
  fs.writeFileSync(path.join(dir, 'p.pptx'), buildPptx([{ kind: 'content', title: 'Plan de trabajo', bullets: ['Diseño', 'Lanzamiento'] }], { title: 'Plan' }));
  const pptx = extractText(path.join(dir, 'p.pptx'));
  assert.match(pptx.text, /--- Diapositiva 1 ---\nPlan de trabajo\nDiseño\nLanzamiento/);

  // PDF sin texto (como uno escaneado): solo dibujo, sin operadores de texto.
  const pdf = '%PDF-1.4\n1 0 obj<</Type/Catalog/Pages 2 0 R>>endobj\n2 0 obj<</Type/Pages/Kids[3 0 R]/Count 1>>endobj\n3 0 obj<</Type/Page/Parent 2 0 R/Contents 4 0 R>>endobj\n4 0 obj<</Length 18>>stream\n0 0 100 100 re f\nendstream endobj\n%%EOF';
  fs.writeFileSync(path.join(dir, 'escaneado.pdf'), pdf);
  const scanned = extractText(path.join(dir, 'escaneado.pdf'));
  assert.equal(scanned.ok, false);
  assert.match(scanned.note, /imagen escaneada/);
  fs.writeFileSync(path.join(dir, 'roto.docx'), 'no soy un zip');
  const broken = extractText(path.join(dir, 'roto.docx'));
  assert.equal(broken.ok, false);
  assert.match(broken.note, /No se pudo leer/);

  // El texto se guarda una sola vez junto al adjunto; la explicación también.
  fs.writeFileSync(path.join(dir, 'doc.docx'), buildDocx([{ type: 'p', text: 'Hola mundo desde Word' }], { title: 'x' }));
  const first = ensureExtractedText(path.join(dir, 'doc.docx'), 'doc.docx');
  assert.ok(first.textPath && fs.readFileSync(first.textPath, 'utf8').includes('Hola mundo desde Word'));
  assert.deepEqual(ensureExtractedText(path.join(dir, 'escaneado.pdf'), 'escaneado.pdf').textPath, null);
  assert.deepEqual(ensureExtractedText(path.join(dir, 'foto.png'), 'foto.png'), { textPath: null, note: '' });
});

test('la IA recibe la ruta del texto extraído de un PDF adjunto', async () => {
  const dir = makeTempDir('extract-ai');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const project = createProject(db, { name: 'Contratos', kind: 'general', createFolder: true });
  const conv = createConversation(db, project.id);
  const attachments = path.join(dir, 'adjuntos');
  let prompt = '';
  const runner: AgentRunner = async (req) => {
    prompt = req.prompt;
    return { ok: true, text: 'Leído.', sessionId: null, inputTokens: 1, outputTokens: 1, costUsdEstimated: null, error: null };
  };
  postUserMessage(db, conv.id, { content: 'Resume el contrato', agent: 'codex', attachments: [{ name: 'contrato.pdf', mime: 'application/pdf', data: fs.readFileSync(path.join(FIX, 'word.pdf')) }] }, attachments);
  await new ReplyWorker(db, { attachmentsDir: attachments, runner }).tick();
  const textPath = /Texto extraído \(léelo en lugar del original\): (.+)/.exec(prompt)?.[1]?.trim();
  assert.ok(textPath, prompt);
  assert.match(fs.readFileSync(textPath, 'utf8'), /Cláusula ñandú/);
  db.close();
});

test('descargar un archivo del proyecto: como descarga, en caja de arena y sin salir de la carpeta', async () => {
  const dir = makeTempDir('download');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const project = createProject(db, { name: 'Web', kind: 'software', createFolder: true });
  fs.mkdirSync(path.join(project.path!, 'docs'));
  fs.writeFileSync(path.join(project.path!, 'docs', 'informe final.pdf'), Buffer.from([0x25, 0x50, 0x44, 0x46, 0, 1, 2]));
  fs.writeFileSync(path.join(dir, 'secreto.txt'), 'fuera del proyecto');
  const app = buildApp({ config: testConfig(dir), db, token: 'token-de-prueba-suficientemente-largo', webDir: path.join(dir, 'sin-web') });
  const headers = { host: '127.0.0.1:4317', [TOKEN_HEADER]: 'token-de-prueba-suficientemente-largo' };
  const url = (p: string) => `/api/projects/${project.id}/download?path=${encodeURIComponent(p)}`;
  const ok = await app.inject({ method: 'GET', url: url('docs/informe final.pdf'), headers });
  assert.equal(ok.statusCode, 200);
  assert.match(String(ok.headers['content-disposition']), /^attachment;.*informe/);
  assert.match(String(ok.headers['content-security-policy']), /sandbox/);
  assert.deepEqual([...ok.rawPayload], [0x25, 0x50, 0x44, 0x46, 0, 1, 2]);
  assert.equal((await app.inject({ method: 'GET', url: url('docs'), headers })).statusCode, 404, 'una carpeta no se descarga');
  assert.equal((await app.inject({ method: 'GET', url: url('../secreto.txt'), headers })).statusCode, 403, 'nada fuera del proyecto');
  assert.equal((await app.inject({ method: 'GET', url: url('docs/informe final.pdf'), headers: { host: '127.0.0.1:4317' } })).statusCode, 401, 'exige sesión');
  await app.close();
  db.close();
});
