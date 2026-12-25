import fs from 'node:fs';
import path from 'node:path';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ProspectFinder } from '../../business/finder.ts';
import { auditDemo, importCatalog, materialPhoto, materialPhotos, openWebDemo, setHiddenPhotos, startWebDemo, webDemoStatus } from '../../business/webDemo.ts';
import type { Db } from '../../core/db/database.ts';
import { KEY_NAMES, keyStatus, setKey } from '../../core/keys.ts';
import { audit } from '../../core/security/audit.ts';

const id = z.object({ id: z.uuid() });

/** Buscador de clientes, web demo y claves de servicios. */
export function registerFinderRoutes(app: FastifyInstance, db: Db, options: { finder: ProspectFinder; dataDir: string; attachmentsDir: string }): void {
  const { finder, dataDir, attachmentsDir } = options;
  const place = z.string().trim().min(2).max(120);

  app.get('/api/prospect-searches', async () => ({ searches: finder.list(), sources: finder.sources() }));
  app.post('/api/prospect-searches', async (req, reply) => reply.code(202).send(finder.start(z.object({ industry: place, zone: place }).strict().parse(req.body ?? {}))));

  app.post('/api/prospects/:id/approve', async (req, reply) => {
    const body = z.object({ name: z.string().trim().min(2).max(200), district: z.string().trim().max(120), website: z.string().trim().max(300), startDemo: z.boolean() }).strict().parse(req.body ?? {});
    const opportunity = finder.approve(id.parse(req.params).id, body);
    if (!body.startDemo) return reply.code(201).send({ opportunityId: opportunity.id, demo: null, demoError: null });
    // La empresa ya quedó registrada: si la demo no arranca, se avisa y se puede lanzar después.
    try {
      return reply.code(201).send({ opportunityId: opportunity.id, demo: startWebDemo(db, opportunity.id, attachmentsDir), demoError: null });
    } catch (error) {
      return reply.code(201).send({ opportunityId: opportunity.id, demo: null, demoError: error instanceof Error ? error.message : String(error) });
    }
  });
  app.post('/api/prospects/:id/discard', async (req) => {
    finder.discard(id.parse(req.params).id);
    return { discarded: true };
  });

  app.post('/api/opportunities/:id/web-demo', async (req, reply) => reply.code(201).send(startWebDemo(db, id.parse(req.params).id, attachmentsDir)));
  app.get('/api/opportunities/:id/web-demo', async (req) => webDemoStatus(db, id.parse(req.params).id));
  app.post('/api/opportunities/:id/web-demo/open', async (req) => {
    openWebDemo(db, id.parse(req.params).id);
    return { opened: true };
  });
  app.get('/api/opportunities/:id/web-audit', async (req) => auditDemo(db, id.parse(req.params).id));

  app.post('/api/opportunities/:id/catalog', { bodyLimit: 15 * 1024 * 1024 }, async (req) => {
    const body = z.union([z.object({ folder: z.string().trim().min(3).max(500) }).strict(), z.object({ catalog: z.unknown() }).strict()]).parse(req.body ?? {});
    return { products: importCatalog(db, dataDir, id.parse(req.params).id, body) };
  });

  app.get('/api/opportunities/:id/photos', async (req) => ({ photos: materialPhotos(db, dataDir, id.parse(req.params).id) }));
  app.put('/api/opportunities/:id/photos', async (req) => {
    const { hidden } = z.object({ hidden: z.array(z.string().max(130)).max(200) }).strict().parse(req.body ?? {});
    const opportunityId = id.parse(req.params).id;
    setHiddenPhotos(db, dataDir, opportunityId, hidden);
    return { photos: materialPhotos(db, dataDir, opportunityId) };
  });
  app.get('/api/opportunities/:id/photos/:file', async (req, reply) => {
    const p = z.object({ id: z.uuid(), file: z.string().regex(/^[\w-]{1,120}\.(jpe?g|png|webp|gif)$/i) }).parse(req.params);
    const ext = path.extname(p.file).slice(1).toLowerCase();
    return reply.type(`image/${ext === 'jpg' ? 'jpeg' : ext}`).send(fs.readFileSync(materialPhoto(db, dataDir, p.id, p.file)));
  });

  // Las claves entran, pero nunca salen: solo se informa si están puestas.
  app.get('/api/service-keys', async () => keyStatus(dataDir));
  app.put('/api/service-keys', async (req) => {
    const body = z.object({ name: z.enum(KEY_NAMES), value: z.string().trim().regex(/^[\w.-]{20,200}$/, 'La clave no tiene un formato válido.').nullable() }).strict().parse(req.body ?? {});
    setKey(dataDir, body.name, body.value);
    audit(db, { actor: 'usuario', action: body.value ? 'service_key.set' : 'service_key.clear', target: body.name, outcome: 'ok' });
    return keyStatus(dataDir);
  });
}
