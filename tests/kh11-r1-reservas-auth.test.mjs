import assert from 'node:assert/strict';
import { createHash, createHmac } from 'node:crypto';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createServer } from 'vite';

function signHmac({ secret, method, pathAndQuery, rawBody }) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const bodyHash = createHash('sha256').update(rawBody || '', 'utf8').digest('hex');
  const message = `${timestamp}.${method.toUpperCase()}.${pathAndQuery}.${bodyHash}`;
  const signature = createHmac('sha256', secret).update(message).digest('hex');
  return { timestamp, signature };
}

function createStrapiMock() {
  const reservations = new Map();
  let seq = 1;

  const strapiStub = {
    db: {
      async transaction(cb) {
        return cb({
          trx: {
            async raw() {
              return { rows: [] };
            },
          },
        });
      },
    },
    documents(_uid) {
      return {
        async findMany({ filters = {}, limit = 100 } = {}) {
          let list = Array.from(reservations.values());
          for (const [k, cond] of Object.entries(filters || {})) {
            if (cond && typeof cond === 'object') {
              if ('$eq' in cond) list = list.filter((r) => r[k] === cond.$eq);
              if ('$in' in cond) list = list.filter((r) => cond.$in.includes(r[k]));
            }
          }
          return list.slice(0, limit).map((r) => ({ ...r }));
        },
        async findOne({ documentId } = {}) {
          const item = reservations.get(documentId);
          return item ? { ...item } : null;
        },
        async create({ data } = {}) {
          const docId = `res_doc_${seq++}`;
          const rec = { documentId: docId, ...data };
          reservations.set(docId, rec);
          return { ...rec };
        },
        async update({ documentId, data } = {}) {
          const cur = reservations.get(documentId);
          if (!cur) return null;
          const next = { ...cur, ...data };
          reservations.set(documentId, next);
          return { ...next };
        },
      };
    },
  };

  return { reservations, strapiStub };
}

test('KH-11.10-R1 Reservas endpoint + controller reales: HMAC, ownership cruzado, duración e idempotencia', async () => {
  const prevSecret = process.env.FORMACION_RESERVAS_HMAC_SECRET;
  const prevBooking = process.env.KH11_BOOKING_ENABLED;
  const prevStrapi = process.env.STRAPI_URL;
  const prevToken = process.env.STRAPI_TOKEN;

  const secret = 'kh11-r1-reservas-test-secret';
  const { strapiStub } = createStrapiMock();

  const vite = await createServer({
    configFile: false,
    envFile: false,
    root: process.cwd(),
    resolve: {
      alias: {
        '@strapi/strapi': join(process.cwd(), 'tests/fixtures/strapi-factories-stub.mjs'),
      },
    },
    cacheDir: join(tmpdir(), `kh11-r1-res-${process.pid}`),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });

  let strapiServer;
  let bffServer;

  try {
    const controllerFactory = (
      await vite.ssrLoadModule('/strapi/src/api/reserva-acompanamiento/controllers/reserva-acompanamiento.ts')
    ).default;
    const controller = controllerFactory({ strapi: strapiStub });

    const routeHandlers = {
      '/api/reservas-acompanamiento/prepagada': controller.reservarPrepagada.bind(controller),
      '/api/reservas-acompanamiento/consultar-operacion': controller.consultarOperacion.bind(controller),
      '/api/reservas-acompanamiento/reprogramar': controller.reprogramar.bind(controller),
      '/api/reservas-acompanamiento/cancelar': controller.cancelar.bind(controller),
      '/api/reservas-acompanamiento/prestacion': controller.registrarPrestacion.bind(controller),
    };

    strapiServer = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks).toString('utf8');
      const handler = routeHandlers[req.url || ''];
      if (!handler) {
        res.writeHead(404, { 'Content-Type': 'application/json' });
        res.end(JSON.stringify({ ok: false, error: 'not_found' }));
        return;
      }
      const ctx = {
        request: { body: raw ? JSON.parse(raw) : {} },
        status: 200,
        body: {},
      };
      await handler(ctx);
      res.writeHead(ctx.status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(ctx.body));
    });

    await new Promise((resolve) => strapiServer.listen(0, '127.0.0.1', resolve));
    const strapiPort = strapiServer.address().port;

    process.env.STRAPI_URL = `http://127.0.0.1:${strapiPort}`;
    process.env.STRAPI_TOKEN = 'test-strapi-token';
    process.env.FORMACION_RESERVAS_HMAC_SECRET = secret;
    process.env.KH11_BOOKING_ENABLED = 'true';

    const { POST } = await vite.ssrLoadModule('/src/pages/api/integrations/formacion/reservas-prepagadas.ts');

    bffServer = http.createServer(async (req, res) => {
      const chunks = [];
      for await (const c of req) chunks.push(c);
      const raw = Buffer.concat(chunks).toString('utf8');
      const fullUrl = `http://127.0.0.1:${bffServer.address().port}${req.url}`;
      const webReq = new Request(fullUrl, {
        method: req.method,
        headers: req.headers,
        body: raw,
      });
      const webRes = await POST({ request: webReq });
      const text = await webRes.text();
      res.writeHead(webRes.status, { 'Content-Type': 'application/json' });
      res.end(text);
    });

    await new Promise((resolve) => bffServer.listen(0, '127.0.0.1', resolve));
    const bffPort = bffServer.address().port;
    const endpointPath = '/api/integrations/formacion/reservas-prepagadas';
    const endpointUrl = `http://127.0.0.1:${bffPort}${endpointPath}`;

    async function callEndpoint(payload, customSig = null) {
      const rawBody = JSON.stringify(payload);
      const sig = customSig || signHmac({ secret, method: 'POST', pathAndQuery: endpointPath, rawBody });
      const r = await fetch(endpointUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-formacion-timestamp': sig.timestamp,
          'x-formacion-signature': sig.signature,
        },
        body: rawBody,
      });
      return { status: r.status, body: await r.json() };
    }

    // 1. Firma HMAC inválida rechazada (401)
    const badHmac = await callEndpoint(
      { action: 'consultar', operacionId: 'op-1' },
      { timestamp: String(Math.floor(Date.now() / 1000)), signature: '0'.repeat(64) },
    );
    assert.equal(badHmac.status, 401);

    // 2. Crear reserva legítima de 60 minutos en el futuro
    const futureStart = new Date(Date.now() + 72 * 3600_000).toISOString();
    const futureEnd = new Date(Date.now() + 73 * 3600_000).toISOString();
    const created = await callEndpoint({
      action: 'reservar',
      operacionId: 'op-r1-1',
      derechoId: 'der-ana-1',
      beneficiarioSubjectKey: 'usr:ana',
      prestadorOperativoId: 'prov-camila',
      recursoSlug: 'mentoria-apicultura',
      modalidad: 'virtual',
      inicioIso: futureStart,
      finIso: futureEnd,
    });
    assert.equal(created.status, 200);
    assert.equal(created.body.ok, true);
    const codigo = created.body.reservation.codigo;
    assert.ok(codigo);

    // 3. Consultar por código con titularidad legítima (200) vs beneficiario ajeno (403) y derecho ajeno (403)
    const qOk = await callEndpoint({
      action: 'consultar',
      codigo,
      derechoId: 'der-ana-1',
      beneficiarioSubjectKey: 'usr:ana',
    });
    assert.equal(qOk.status, 200);
    assert.equal(qOk.body.status, 'confirmed');
    assert.equal(qOk.body.reservation.codigo, codigo);

    const qCrossUser = await callEndpoint({
      action: 'consultar',
      codigo,
      beneficiarioSubjectKey: 'usr:intruder',
    });
    assert.equal(qCrossUser.status, 403);
    assert.equal(qCrossUser.body.code, 'reservation_ownership_mismatch');

    const qCrossRight = await callEndpoint({
      action: 'consultar',
      codigo,
      beneficiarioSubjectKey: 'usr:ana',
      derechoId: 'der-otro-99',
    });
    assert.equal(qCrossRight.status, 403);
    assert.equal(qCrossRight.body.code, 'reservation_entitlement_mismatch');

    // 4. Reprogramar por otro beneficiario o con duración distinta/fecha pasada
    const rCross = await callEndpoint({
      action: 'reprogramar',
      codigo,
      beneficiarioSubjectKey: 'usr:intruder',
      derechoId: 'der-ana-1',
      nuevoInicioIso: new Date(Date.now() + 96 * 3600_000).toISOString(),
      nuevoFinIso: new Date(Date.now() + 97 * 3600_000).toISOString(),
    });
    assert.equal(rCross.status, 403);

    const rBadDuration = await callEndpoint({
      action: 'reprogramar',
      codigo,
      beneficiarioSubjectKey: 'usr:ana',
      derechoId: 'der-ana-1',
      nuevoInicioIso: new Date(Date.now() + 96 * 3600_000).toISOString(),
      nuevoFinIso: new Date(Date.now() + 98 * 3600_000).toISOString(), // 120m en lugar de 60m
      expectedDurationMin: 60,
    });
    assert.equal(rBadDuration.status, 422);
    assert.equal(rBadDuration.body.code, 'invalid_booking_duration');

    const rPast = await callEndpoint({
      action: 'reprogramar',
      codigo,
      beneficiarioSubjectKey: 'usr:ana',
      derechoId: 'der-ana-1',
      nuevoInicioIso: new Date(Date.now() - 2 * 3600_000).toISOString(),
      nuevoFinIso: new Date(Date.now() - 1 * 3600_000).toISOString(),
      expectedDurationMin: 60,
    });
    assert.equal(rPast.status, 422);
    assert.equal(rPast.body.code, 'booking_in_past');

    // 5. Cancelar reserva ajena (403)
    const cCross = await callEndpoint({
      action: 'cancelar',
      codigo,
      beneficiarioSubjectKey: 'usr:intruder',
      derechoId: 'der-ana-1',
      estadoDestino: 'cancelada_beneficiario',
    });
    assert.equal(cCross.status, 403);

    // 6. Cancelación legítima y replay idempotente repetido tras interrupción
    const c1 = await callEndpoint({
      action: 'cancelar',
      codigo,
      beneficiarioSubjectKey: 'usr:ana',
      derechoId: 'der-ana-1',
      estadoDestino: 'cancelada_beneficiario',
    });
    assert.equal(c1.status, 200);
    assert.equal(c1.body.reservation.estado, 'cancelada_beneficiario');
    assert.equal(c1.body.reservation.meeting_url, null);
    assert.equal(c1.body.reservation.version_monotonica, 2);

    const c2 = await callEndpoint({
      action: 'cancelar',
      codigo,
      beneficiarioSubjectKey: 'usr:ana',
      derechoId: 'der-ana-1',
      estadoDestino: 'cancelada_beneficiario',
    });
    assert.equal(c2.status, 200);
    assert.equal(c2.body.idempotentReplay, true);
    assert.equal(c2.body.reservation.version_monotonica, 2);
  } finally {
    if (bffServer) await new Promise((resolve) => bffServer.close(resolve));
    if (strapiServer) await new Promise((resolve) => strapiServer.close(resolve));
    await vite.close();
    if (prevSecret === undefined) delete process.env.FORMACION_RESERVAS_HMAC_SECRET;
    else process.env.FORMACION_RESERVAS_HMAC_SECRET = prevSecret;
    if (prevBooking === undefined) delete process.env.KH11_BOOKING_ENABLED;
    else process.env.KH11_BOOKING_ENABLED = prevBooking;
    if (prevStrapi === undefined) delete process.env.STRAPI_URL;
    else process.env.STRAPI_URL = prevStrapi;
    if (prevToken === undefined) delete process.env.STRAPI_TOKEN;
    else process.env.STRAPI_TOKEN = prevToken;
  }
});
