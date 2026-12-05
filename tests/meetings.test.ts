import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { after, test } from 'node:test';
import { inbox, recordInbound, savePolicy } from '../app/business/comms.ts';
import { saveCompany, saveContact, saveOpportunity } from '../app/business/crm.ts';
import { createDemoProject } from '../app/business/flow.ts';
import { buildPackage, buildPrepPrompt, getMeeting, listMeetings, parsePrep, prepareWithAi, rehearse, saveMeeting } from '../app/business/meetings.ts';
import { defaultQuoteInput, saveQuote } from '../app/business/quotes.ts';
import type { AgentRunner } from '../app/core/ai/adapters.ts';
import { buildDocx } from '../app/core/docs/docx.ts';
import { findEdge, isLocalUrl } from '../app/core/docs/edge.ts';
import { buildPptx } from '../app/core/docs/pptx.ts';
import { unzip, zip } from '../app/core/docs/zip.ts';
import { setSetting } from '../app/core/settings.ts';
import { ProjectError } from '../app/workspace/projects.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

const ok = (text: string): AgentRunner => async () => ({ ok: true, text, sessionId: null, inputTokens: 1, outputTokens: 1, costUsdEstimated: null, error: null });
const PREP = {
  slides: [
    { title: 'Lo que entendimos', bullets: ['Pierden citas por teléfono'], speech: 'Confirma la necesidad' },
    { title: 'Recordatorios por WhatsApp', bullets: ['Avisos automáticos'], future: true, speech: 'Es una idea para después' },
  ],
  qa: [{ question: '¿Por qué tan caro?', answer: 'Explica el alcance', difficult: true }],
  technical: 'Una web es como una vitrina…',
  clientSummary: 'Clínica pequeña en Arequipa',
  negotiation: { concessions: ['Pagar en 3 cuotas'], redLines: ['No bajar del mínimo'], tactics: ['Pregunta antes de proponer'] },
  risks: ['Contenido tardío'],
};

function setup() {
  const dir = makeTempDir('meet');
  const { db } = makeTestDb(dir);
  setSetting(db, 'projects.defaultRoot', path.join(dir, 'Proyectos'));
  const company = saveCompany(db, { name: 'Clínica Ñandú', industry: 'Salud', city: 'Arequipa' });
  const contact = saveContact(db, { companyId: company.id, name: 'Ana', consentStatus: 'granted', consentBasis: 'Formulario web' });
  const opp = saveOpportunity(db, { companyId: company.id, title: 'Web con reservas', need: 'Pierden citas por teléfono' });
  return { db, dir, company, contact, opp };
}

test('zip propio: se lee de vuelta con nombres UTF-8 y contenido íntegro', async () => {
  const z = zip([
    { name: 'a.txt', data: 'hola ñandú' },
    { name: 'carpeta/b.bin', data: Buffer.from([1, 2, 3, 4]) },
  ]);
  const files = await unzip(z);
  assert.equal(files.get('a.txt')?.toString('utf8'), 'hola ñandú');
  assert.deepEqual([...files.get('carpeta/b.bin')!], [1, 2, 3, 4]);
});

test('DOCX y PPTX: partes obligatorias, XML escapado y diapositivas numeradas', async () => {
  const docx = await unzip(buildDocx([{ type: 'title', text: 'T <&> "x"' }, { type: 'table', header: ['A', 'B'], rows: [['1', '2']] }], { title: 'Doc' }));
  for (const part of ['[Content_Types].xml', '_rels/.rels', 'word/document.xml', 'word/styles.xml', 'word/_rels/document.xml.rels', 'docProps/core.xml']) assert.ok(docx.has(part), part);
  const doc = docx.get('word/document.xml')!.toString('utf8');
  assert.ok(doc.includes('T &lt;&amp;&gt; &quot;x&quot;'));
  assert.equal((doc.match(/<w:gridCol /g) ?? []).length, 2);
  const png = Buffer.from('89504e470d0a1a0a0000000d4948445200000010000000090806000000', 'hex');
  const pptx = await unzip(buildPptx([{ kind: 'title', title: 'Hola' }, { kind: 'image', title: 'Demo', image: Buffer.concat([png, Buffer.alloc(20)]) }, { kind: 'content', title: 'Futuro', bullets: ['x'], badge: 'PROPUESTA FUTURA' }], { title: 'P' }));
  for (const part of ['ppt/presentation.xml', 'ppt/slides/slide3.xml', 'ppt/slideMasters/slideMaster1.xml', 'ppt/slideLayouts/slideLayout1.xml', 'ppt/theme/theme1.xml', 'ppt/media/image1.png']) assert.ok(pptx.has(part), part);
  assert.ok(pptx.get('ppt/slides/slide3.xml')!.toString('utf8').includes('3 / 3'));
  assert.ok(pptx.get('ppt/slides/_rels/slide2.xml.rels')!.toString('utf8').includes('media/image1.png'));
  assert.throws(() => buildPptx([], { title: 'x' }));
});

test('solo se capturan direcciones locales', () => {
  assert.equal(isLocalUrl('http://localhost:5173/'), true);
  assert.equal(isLocalUrl('http://127.0.0.1:3000/a'), true);
  assert.equal(isLocalUrl('https://example.com'), false);
  assert.equal(isLocalUrl('file:///C:/x'), false);
  assert.equal(isLocalUrl('http://localhost.evil.com'), false);
});

test('reuniones: crear, validar la URL de la demo, cerrar con resultado', () => {
  const { db, opp } = setup();
  assert.throws(() => saveMeeting(db, { opportunityId: opp.id, demoUrl: 'https://otra-web.com' }), ProjectError);
  const m = saveMeeting(db, { opportunityId: opp.id, objective: 'Presentar la demo', scheduledAt: '2026-12-10T15:00:00.000Z' });
  assert.equal(listMeetings(db).length, 1);
  const done = saveMeeting(db, { id: m.id, status: 'done', outcome: 'Aceptaron con cambios' });
  assert.equal(done.status, 'done');
  db.close();
});

test('preparación con IA: formato estricto, propuestas futuras marcadas y precio mínimo solo en la estrategia', async () => {
  const { db, opp, dir } = setup();
  saveQuote(db, opp.id, { ...defaultQuoteInput(), hourlyCostCents: 2_000 });
  const m = saveMeeting(db, { opportunityId: opp.id });
  const prompt = buildPrepPrompt(db, m);
  assert.match(prompt, /PRIVADO, solo para la estrategia/);
  assert.match(prompt, /no hay README de la demo/);
  assert.equal(parsePrep('sin formato'), null);
  await assert.rejects(() => prepareWithAi(db, ok('no es json'), m.id, dir), /formato esperado/);
  const prepared = await prepareWithAi(db, ok(`Aquí va:\n[[PREPARACION]]\n\`\`\`json\n${JSON.stringify(PREP)}\n\`\`\`\n[[/PREPARACION]]`), m.id, dir);
  assert.equal(prepared.prep?.slides[1]?.future, true);
  assert.equal(prepared.prep?.negotiation.redLines[0], 'No bajar del mínimo');
  db.close();
});

test('paquete de reunión: PPTX, guion, cotización PDF y preparación privada en la carpeta de la demo', { skip: !findEdge() && 'Edge no instalado' }, async () => {
  const { db, opp, dir } = setup();
  savePolicy(db, { senderName: 'Piero', senderBusiness: 'Agencia web', privacyNotice: 'Uso tus datos solo para atender tu solicitud.', maxPerWeek: 2, quietFrom: 20, quietTo: 8, retentionMonths: 12, aiDisclosure: true });
  const q = saveQuote(db, opp.id, { ...defaultQuoteInput(), hourlyCostCents: 2_000, applyIgv: true });
  const m = saveMeeting(db, { opportunityId: opp.id, objective: 'Cerrar' });
  await assert.rejects(() => buildPackage(db, m.id), /demo privada/);
  createDemoProject(db, opp.id);
  await prepareWithAi(db, ok(`[[PREPARACION]]${JSON.stringify(PREP)}[[/PREPARACION]]`), m.id, dir);
  const srv = http.createServer((_q, r) => r.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }).end('<h1>Demo</h1>')).listen(0, '127.0.0.1');
  await new Promise((r) => srv.once('listening', r));
  saveMeeting(db, { id: m.id, demoUrl: `http://127.0.0.1:${(srv.address() as { port: number }).port}/` });
  const pkg = await buildPackage(db, m.id);
  srv.close();
  assert.deepEqual(pkg.files.sort(), ['captura-demo.png', `cotizacion-${q.code}.pdf`, 'guion.docx', 'preparacion-PRIVADA.docx', 'presentacion.pptx'].sort());
  assert.ok(fs.readFileSync(path.join(pkg.packageDir!, `cotizacion-${q.code}.pdf`)).subarray(0, 5).toString() === '%PDF-');
  const pres = await unzip(fs.readFileSync(path.join(pkg.packageDir!, 'presentacion.pptx')));
  const allSlides = [...pres.entries()].filter(([k]) => k.startsWith('ppt/slides/slide')).map(([, v]) => v.toString('utf8')).join('');
  assert.ok(allSlides.includes('PROPUESTA FUTURA'));
  assert.ok(!allSlides.includes('No bajar del mínimo') && !allSlides.includes('Costo estimado'), 'la presentación no lleva datos internos');
  assert.ok(pres.has('ppt/media/image1.png'), 'incluye la captura real');
  const priv = (await unzip(fs.readFileSync(path.join(pkg.packageDir!, 'preparacion-PRIVADA.docx')))).get('word/document.xml')!.toString('utf8');
  assert.ok(priv.includes('Mínimo autorizado') && priv.includes('NO COMPARTIR'));
  assert.equal(getMeeting(db, m.id).files.length, 5);
  db.close();
});

test('ensayo: la IA hace de cliente y da retroalimentación; bandeja de mensajes', async () => {
  const { db, opp, dir, contact } = setup();
  const m = saveMeeting(db, { opportunityId: opp.id });
  const r = await rehearse(db, ok('[[CLIENTE]]¿Y si mañana se cae la web?[[/CLIENTE]][[COACH]]Buena respuesta, sé más concreto.[[/COACH]]'), m.id, [{ role: 'me', text: 'Hola' }], dir);
  assert.equal(r.reply, '¿Y si mañana se cae la web?');
  assert.match(r.feedback, /concreto/);
  assert.deepEqual(inbox(db), []);
  recordInbound(db, { opportunityId: opp.id, contactId: contact.id, channel: 'email', body: 'Hola, ¿precio?' });
  const items = inbox(db);
  assert.equal(items.length, 1);
  assert.equal(items[0]?.awaitingReply, true);
  db.close();
});
