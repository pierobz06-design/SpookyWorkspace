import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import {
  buildCommercialPrompt,
  canContact,
  discardMessage,
  draftWithAi,
  guardDraft,
  inQuietHours,
  listMessages,
  markSent,
  parseCommercialReply,
  purgeExpired,
  recordInbound,
  saveDraft,
  savePolicy,
} from '../app/business/comms.ts';
import { saveCompany, saveContact, saveOpportunity } from '../app/business/crm.ts';
import { defaultQuoteInput, saveQuote } from '../app/business/quotes.ts';
import type { AgentRequest, AgentRunner } from '../app/core/ai/adapters.ts';
import { getRow, run } from '../app/core/db/database.ts';
import { setSetting } from '../app/core/settings.ts';
import { ProjectError } from '../app/workspace/projects.ts';
import { cleanupTemp, makeTempDir, makeTestDb } from './helpers.ts';

after(cleanupTemp);

const rejects = async (fn: () => unknown, status: number, re?: RegExp) =>
  assert.rejects(async () => fn(), (e: unknown) => e instanceof ProjectError && e.statusCode === status && (!re || re.test(e.message)));

const POLICY = { senderName: 'Piero', senderBusiness: 'Agencia web', privacyNotice: 'Tus datos se usan solo para atender tu solicitud. Puedes pedir la baja cuando quieras.', maxPerWeek: 2, quietFrom: 20, quietTo: 8, retentionMonths: 12, aiDisclosure: true };
const NOON = new Date(2026, 11, 5, 12, 0, 0);

function setup() {
  const dir = makeTempDir('comms');
  const { db } = makeTestDb(dir);
  const company = saveCompany(db, { name: 'Clínica Sonrisa' });
  const contact = saveContact(db, { companyId: company.id, name: 'Ana Pérez', consentStatus: 'granted', consentBasis: 'Pidió información en el formulario web, 05/12/2026' });
  const stranger = saveContact(db, { companyId: company.id, name: 'Luis Soto' });
  const opp = saveOpportunity(db, { companyId: company.id, title: 'Web con reservas', need: 'Reservas en línea' });
  return { db, dir, company, contact, stranger, opp };
}

test('sin política comercial no se envía nada ni se usa IA comercial (§45)', async () => {
  const { db, opp, contact, dir } = setup();
  const d = saveDraft(db, { opportunityId: opp.id, contactId: contact.id, channel: 'email', body: 'Hola Ana' });
  assert.match(canContact(db, { opportunityId: opp.id, contactId: contact.id, channel: 'email' }, NOON).reasons.join(), /política comercial/);
  await rejects(() => markSent(db, d.id, NOON), 409, /política/);
  const runner: AgentRunner = async () => assert.fail('no debe llamar a la IA');
  await rejects(() => draftWithAi(db, runner, { opportunityId: opp.id, contactId: contact.id, channel: 'email', guidance: '', cwd: dir }), 409, /política/);
  db.close();
});

test('enviar exige consentimiento, sin baja, sin rechazo; respeta límite semanal y horario', async () => {
  const { db, opp, contact, stranger } = setup();
  savePolicy(db, POLICY);
  const s1 = saveDraft(db, { opportunityId: opp.id, contactId: stranger.id, channel: 'email', body: 'Hola Luis' });
  await rejects(() => markSent(db, s1.id, NOON), 409, /consentimiento/);
  const a = saveDraft(db, { opportunityId: opp.id, contactId: contact.id, channel: 'whatsapp', body: 'Hola Ana' });
  await rejects(() => markSent(db, a.id, new Date(2026, 11, 5, 22, 0)), 409, /descanso/);
  assert.equal(markSent(db, a.id, NOON).status, 'sent');
  const b = saveDraft(db, { opportunityId: opp.id, contactId: contact.id, channel: 'email', body: 'Seguimiento' });
  markSent(db, b.id, NOON);
  const c = saveDraft(db, { opportunityId: opp.id, contactId: contact.id, channel: 'email', body: 'Tercer mensaje' });
  await rejects(() => markSent(db, c.id, NOON), 409, /límite: 2/);
  // Responder a quien escribió no es insistir.
  const asked = recordInbound(db, { opportunityId: opp.id, contactId: contact.id, channel: 'email', body: '¿Cuánto cuesta?' });
  run(db, 'UPDATE crm_messages SET created_at = ? WHERE id = ?', new Date(NOON.getTime() + 60_000).toISOString(), asked.id);
  assert.equal(markSent(db, c.id, NOON).status, 'sent');
  saveOpportunity(db, { id: opp.id, stage: 'rejected', lostReason: 'Sin presupuesto' });
  const d = saveDraft(db, { opportunityId: opp.id, contactId: contact.id, channel: 'email', body: 'Insistir' });
  await rejects(() => markSent(db, d.id, NOON), 409, /rechazo/);
  assert.ok(getRow(db, "SELECT 1 FROM crm_activities WHERE type = 'email' AND summary LIKE 'Mensaje enviado%'"));
  db.close();
});

test('mensajes recibidos: detecta pedidos de baja y lo enviado no se puede descartar', () => {
  const { db, opp, contact } = setup();
  savePolicy(db, POLICY);
  const m = recordInbound(db, { opportunityId: opp.id, contactId: contact.id, channel: 'whatsapp', body: 'Por favor no me escriban más' });
  assert.equal(m.escalate, true);
  assert.equal(recordInbound(db, { opportunityId: opp.id, channel: 'email', body: 'Me interesa, ¿cuándo empiezan?' }).escalate, false);
  const d = saveDraft(db, { opportunityId: opp.id, contactId: contact.id, channel: 'email', body: 'Gracias' });
  discardMessage(db, d.id);
  assert.equal(listMessages(db, opp.id).length, 2);
  assert.throws(() => discardMessage(db, m.id), ProjectError);
  db.close();
});

test('horario de descanso que cruza la medianoche', () => {
  assert.equal(inQuietHours(22, 20, 8), true);
  assert.equal(inQuietHours(7, 20, 8), true);
  assert.equal(inQuietHours(8, 20, 8), false);
  assert.equal(inQuietHours(13, 13, 15), true);
  assert.equal(inQuietHours(13, 9, 9), false);
});

test('controles deterministas sobre el borrador de la IA', () => {
  assert.deepEqual(guardDraft('El precio es S/ 1,200.00', 100_000), []);
  assert.equal(guardDraft('Te lo dejo en S/ 500', 100_000).length, 1);
  assert.equal(guardDraft('Resultados garantizados', null).length, 1);
  assert.equal(guardDraft('Envíame tu número de tarjeta', null).length, 1);
  const p = parseCommercialReply('x [[BORRADOR]]\nHola Ana\n[[/BORRADOR]]\n[[NOTAS]]\n{"needs":["reservas"],"objections":["precio"],"nextStep":"llamar","escalate":true,"reason":"pide descuento"}\n[[/NOTAS]]');
  assert.equal(p.body, 'Hola Ana');
  assert.deepEqual(p.insights.objections, ['precio']);
  assert.equal(p.escalate, true);
  assert.equal(parseCommercialReply('solo texto').body, 'solo texto');
});

test('borrador con IA: instrucciones con límites, aviso de IA, escalado y registro de uso', async () => {
  const { db, opp, contact, dir } = setup();
  savePolicy(db, POLICY);
  const q = saveQuote(db, opp.id, { ...defaultQuoteInput(), hourlyCostCents: 2_000 });
  let seen: AgentRequest | null = null;
  const runner: AgentRunner = async (req) => {
    seen = req;
    return {
      ok: true,
      text: '[[BORRADOR]]Hola Ana, podemos hacerlo por S/ 100.[[/BORRADOR]][[NOTAS]]{"objections":["precio alto"],"escalate":false}[[/NOTAS]]',
      sessionId: null,
      inputTokens: 10,
      outputTokens: 20,
      costUsdEstimated: null,
      error: null,
    };
  };
  recordInbound(db, { opportunityId: opp.id, contactId: contact.id, channel: 'email', body: 'Está caro, ¿me haces descuento?' });
  const m = await draftWithAi(db, runner, { opportunityId: opp.id, contactId: contact.id, channel: 'email', guidance: 'Sé amable', cwd: dir, agent: 'codex' });
  const req = seen as AgentRequest | null;
  assert.equal(req?.access, 'read');
  assert.ok(req?.prompt.includes('NUNCA por debajo de'));
  assert.ok(req?.prompt.includes('Está caro'));
  assert.ok(req?.prompt.includes(q.code));
  assert.equal(m.status, 'draft');
  assert.equal(m.author, 'ai');
  assert.match(m.body, /ayuda de IA y revisado por Piero/);
  assert.equal(m.escalate, true, 'S/ 100 está por debajo del mínimo: debe escalar');
  assert.deepEqual(m.insights.objections, ['precio alto']);
  assert.equal(getRow<{ n: number }>(db, "SELECT count(*) AS n FROM agent_runs WHERE agent = 'codex' AND status = 'succeeded'")?.n, 1);
  setSetting(db, 'system.emergencyStop', true);
  await rejects(() => draftWithAi(db, runner, { opportunityId: opp.id, contactId: contact.id, channel: 'email', guidance: '', cwd: dir }), 423);
  db.close();
});

test('el prompt no incluye borradores ni datos de otras oportunidades', () => {
  const { db, opp, contact, company } = setup();
  savePolicy(db, POLICY);
  const other = saveOpportunity(db, { companyId: company.id, title: 'Otra cosa' });
  recordInbound(db, { opportunityId: other.id, channel: 'email', body: 'SECRETO-OTRA' });
  saveDraft(db, { opportunityId: opp.id, contactId: contact.id, channel: 'email', body: 'BORRADOR-PRIVADO' });
  const prompt = buildCommercialPrompt(db, opp.id, contact.id, 'email', '');
  assert.ok(!prompt.includes('SECRETO-OTRA') && !prompt.includes('BORRADOR-PRIVADO'));
  assert.ok(prompt.includes('No hay cotización'));
  db.close();
});

test('retención limitada: se cuentan y borran solo las conversaciones vencidas', () => {
  const { db, opp } = setup();
  savePolicy(db, POLICY);
  const old = recordInbound(db, { opportunityId: opp.id, channel: 'email', body: 'Mensaje antiguo' });
  recordInbound(db, { opportunityId: opp.id, channel: 'email', body: 'Mensaje reciente' });
  run(db, 'UPDATE crm_messages SET created_at = ? WHERE id = ?', '2020-01-01T00:00:00.000Z', old.id);
  assert.equal(purgeExpired(db, true), 1);
  assert.equal(listMessages(db, opp.id).length, 2);
  assert.equal(purgeExpired(db, false), 1);
  assert.deepEqual(listMessages(db, opp.id).map((m) => m.body), ['Mensaje reciente']);
  db.close();
});

test('desactivar la política vuelve a bloquear los envíos', async () => {
  const { clearPolicy, getPolicy } = await import('../app/business/comms.ts');
  const { db, opp, contact } = setup();
  savePolicy(db, POLICY);
  clearPolicy(db);
  assert.equal(getPolicy(db), null);
  assert.match(canContact(db, { opportunityId: opp.id, contactId: contact.id, channel: 'email' }, NOON).reasons.join(), /política comercial/);
  db.close();
});

test('bajas, importes y conservación de mensajes: casos límite', () => {
  const { db, opp } = setup();
  savePolicy(db, { ...POLICY, retentionMonths: 1 });
  const inbound = (body: string) => recordInbound(db, { opportunityId: opp.id, channel: 'email', body });
  assert.equal(inbound('Por favor no me vuelvan a escribir').escalate, true);
  assert.equal(inbound('¿Cuánto cuesta?').escalate, false);
  for (const ok of ['Queda en S/ 1,200.00.', 'Queda en S/ 1.200,00', 'Queda en S/ 1200.']) assert.deepEqual(guardDraft(ok, 100_000), [], ok);
  for (const low of ['Te lo dejo en S/ 500.', 'Solo S/ 999,99', 'S/. 1,50']) assert.equal(guardDraft(low, 100_000).length, 1, low);
  const kept = inbound('Mensaje de marzo');
  run(db, 'DELETE FROM crm_messages WHERE id <> ?', kept.id);
  run(db, 'UPDATE crm_messages SET created_at = ? WHERE id = ?', new Date(2026, 2, 1, 12).toISOString(), kept.id);
  assert.equal(purgeExpired(db, true, new Date(2026, 2, 31, 12)), 0, 'aún no cumple un mes');
  db.close();
});

test('si la IA falla de forma inesperada, la ejecución no queda en curso', async () => {
  const { db, opp, contact, dir } = setup();
  savePolicy(db, POLICY);
  const runner: AgentRunner = async () => {
    throw new Error('EINVAL');
  };
  await rejects(() => draftWithAi(db, runner, { opportunityId: opp.id, contactId: contact.id, channel: 'email', guidance: '', cwd: dir }), 502);
  assert.equal(getRow<{ status: string }>(db, 'SELECT status FROM agent_runs')?.status, 'failed');
  db.close();
});
