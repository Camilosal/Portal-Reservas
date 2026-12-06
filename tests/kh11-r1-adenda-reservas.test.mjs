import assert from 'node:assert/strict';
import http from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { createServer } from 'vite';
import { dispatchPendingBookingEvents } from '../src/lib/kh11-booking-events-dispatcher.mjs';

function createStrapiControllerMock() {
  const reservations = new Map();
  const liquidaciones = [];
  let seq = 1;

  function matchesFilter(rec, filters = {}) {
    for (const [k, cond] of Object.entries(filters || {})) {
      if (!cond || typeof cond !== 'object') continue;
      if ('$eq' in cond && rec[k] !== cond.$eq) return false;
      if ('$ne' in cond && rec[k] === cond.$ne) return false;
      if ('$in' in cond && !cond.$in.includes(rec[k])) return false;
      if ('$lt' in cond && !(String(rec[k] || '') < String(cond.$lt))) return false;
      if ('$gt' in cond && !(String(rec[k] || '') > String(cond.$gt))) return false;
    }
    return true;
  }

  const strapiStub = {
    reservations,
    liquidaciones,
    db: {
      async transaction(cb) {
        return cb({ trx: { async raw() { return { rows: [] }; } } });
      },
    },
    documents(uid) {
      if (uid.includes('reserva-acompanamiento')) {
        return {
          async findMany({ filters = {}, start = 0, limit = 200 } = {}) {
            const list = Array.from(reservations.values()).filter((r) => matchesFilter(r, filters));
            return list.slice(start, start + limit).map((r) => ({ ...r }));
          },
          async findOne({ documentId } = {}) {
            const r = reservations.get(documentId);
            return r ? { ...r } : null;
          },
          async create({ data } = {}) {
            const docId = `res_doc_${seq++}`;
            const rec = { documentId: docId, createdAt: new Date().toISOString(), updatedAt: new Date().toISOString(), ...data };
            reservations.set(docId, rec);
            return { ...rec };
          },
          async update({ documentId, data } = {}) {
            const cur = reservations.get(documentId);
            if (!cur) return null;
            const next = { ...cur, ...data, updatedAt: new Date().toISOString() };
            reservations.set(documentId, next);
            return { ...next };
          },
        };
      }
      return {
        async findMany() { return []; },
      };
    },
  };

  return { reservations, liquidaciones, strapiStub };
}

test('Adenda R1-11 & R1-12: conflictos sin límite de 500, los 7 eventos durables, fallo de entrega y recuperación tras reinicio', async () => {
  const { reservations, strapiStub } = createStrapiControllerMock();

  // Sembrar 550 reservas previas en el pasado lejano para asegurar que el escaneo no trunca en 500
  for (let i = 0; i < 550; i += 1) {
    const docId = `seed-${i}`;
    reservations.set(docId, {
      documentId: docId,
      codigo: `RAC-SEED-${i}`,
      operacion_id: `op-seed-${i}`,
      derecho_id: 'der-seed',
      beneficiario_subject_key: 'usr:seed',
      prestador_operativo_id: 'prov-camila',
      recurso_slug: 'mentoria-suelos',
      inicio_iso: '2025-01-01T10:00:00.000Z',
      fin_iso: '2025-01-01T11:00:00.000Z',
      estado: 'confirmada',
      version_monotonica: 1,
    });
  }

  const vite = await createServer({
    configFile: false,
    envFile: false,
    root: process.cwd(),
    resolve: {
      alias: {
        '@strapi/strapi': join(process.cwd(), 'tests/fixtures/strapi-factories-stub.mjs'),
      },
    },
    cacheDir: join(tmpdir(), `kh11-adenda-res-${process.pid}`),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });

  try {
    const factory = (await vite.ssrLoadModule('/strapi/src/api/reserva-acompanamiento/controllers/reserva-acompanamiento.ts')).default;
    const ctrl = factory({ strapi: strapiStub });
    const run = async (method, body) => {
      const ctx = { request: { body }, status: 200, body: {} };
      await ctrl[method](ctx);
      return ctx;
    };

    const s1 = new Date(Date.now() + 96 * 3600_000).toISOString();
    const e1 = new Date(Date.now() + 97 * 3600_000).toISOString();

    // 1. Confirmación persiste evento durable reserva.confirmada + trazabilidad comercial
    const c1 = await run('reservarPrepagada', {
      operacionId: 'op-ad-1',
      derechoId: 'der-ana-1',
      beneficiarioSubjectKey: 'usr:ana',
      prestadorOperativoId: 'prov-camila',
      recursoSlug: 'mentoria-meliponas',
      ordenId: 'ORD-AD-1',
      lineaId: 'L-1',
      componenteId: 'C-1',
      aliadoReservasId: 'ali-1',
      autorId: 'aut-1',
      unidadConsumida: 1,
      fechaCompraIso: '2026-12-01T10:00:00.000Z',
      politicaEconomicaJson: { min_notice_hours: 24 },
      atribucionEconomicaJson: { netoMinor: 5000000, plataformaMinor: 750000, autorMinor: 250000, aliadoMinor: 1000000, prestadorMinor: 3000000 },
      inicioIso: s1,
      finIso: e1,
      expectedDurationMin: 60,
    });
    assert.equal(c1.status, 200);
    assert.equal(c1.body.durableEvent?.eventType, 'reserva.confirmada');
    assert.equal(c1.body.reservation.eventos_outbox_json.length, 1);

    // 2. Conflicto simultáneo entre otro servicio (mentoria-cafe) sobre la misma franja de prov-camila, más allá de fila 550
    const clash = await run('reservarPrepagada', {
      operacionId: 'op-ad-clash',
      derechoId: 'der-beto-1',
      beneficiarioSubjectKey: 'usr:beto',
      prestadorOperativoId: 'prov-camila',
      recursoSlug: 'mentoria-cafe',
      inicioIso: s1,
      finIso: e1,
      expectedDurationMin: 60,
    });
    assert.equal(clash.status, 409);
    assert.equal(clash.body.code, 'provider_slot_conflict');

    const cod1 = c1.body.reservation.codigo;

    // 3. Reprogramar -> evento durable reserva.reprogramada
    const s2 = new Date(Date.now() + 120 * 3600_000).toISOString();
    const e2 = new Date(Date.now() + 121 * 3600_000).toISOString();
    const rep = await run('reprogramar', {
      codigo: cod1,
      derechoId: 'der-ana-1',
      beneficiarioSubjectKey: 'usr:ana',
      nuevoInicioIso: s2,
      nuevoFinIso: e2,
      expectedDurationMin: 60,
    });
    assert.equal(rep.status, 200);
    assert.equal(rep.body.durableEvent?.eventType, 'reserva.reprogramada');

    // 4. Sustitución -> evento durable reserva.sustituida + rotación Jitsi
    const sub = await run('sustituir', {
      codigo: cod1,
      prestadorSustitutoId: 'prov-diana',
      motivo: 'Incapacidad médica del titular',
    });
    assert.equal(sub.status, 200);
    assert.equal(sub.body.reservation.prestador_operativo_id, 'prov-diana');
    assert.equal(sub.body.durableEvent?.eventType, 'reserva.sustituida');

    // 5. Prestación completada -> evento durable reserva.prestada + prestada_at + periodo_liquidable
    const pres = await run('registrarPrestacion', {
      codigo: cod1,
      prestadaAt: '2026-12-10T16:00:00.000Z',
    });
    assert.equal(pres.status, 200);
    assert.equal(pres.body.durableEvent?.eventType, 'reserva.prestada');
    assert.equal(pres.body.reservation.periodo_liquidable, '2026-12');

    // Reservas adicionales para probar cancelada_beneficiario, cancelada_especialista y no_show
    const mkExtra = async (opId, offsetHours) =>
      (await run('reservarPrepagada', {
        operacionId: opId,
        derechoId: 'der-ana-1',
        beneficiarioSubjectKey: 'usr:ana',
        prestadorOperativoId: 'prov-diana',
        recursoSlug: 'mentoria-meliponas',
        inicioIso: new Date(Date.now() + offsetHours * 3600_000).toISOString(),
        finIso: new Date(Date.now() + (offsetHours + 1) * 3600_000).toISOString(),
      })).body.reservation.codigo;

    const codCB = await mkExtra('op-ad-cb', 140);
    const codCE = await mkExtra('op-ad-ce', 150);
    const codNS = await mkExtra('op-ad-ns', 160);

    const rCB = await run('cancelar', { codigo: codCB, estadoDestino: 'cancelada_beneficiario' });
    const rCE = await run('cancelar', { codigo: codCE, estadoDestino: 'cancelada_especialista' });
    const rNS = await run('cancelar', { codigo: codNS, estadoDestino: 'no_show' });
    assert.equal(rCB.body.durableEvent?.eventType, 'reserva.cancelada_beneficiario');
    assert.equal(rCE.body.durableEvent?.eventType, 'reserva.cancelada_especialista');
    assert.equal(rNS.body.durableEvent?.eventType, 'reserva.no_show');

    // 6. Despachador: simula caída de Formación (deliveryStatus='failed'), luego recuperación tras reinicio ('delivered')
    const allManaged = Array.from(reservations.values()).filter((r) => !String(r.codigo).startsWith('RAC-SEED-'));
    const failRun = await dispatchPendingBookingEvents({
      reservations: allManaged,
      formacionApiUrl: 'http://127.0.0.1:9',
      hmacSecret: 'adenda-secret',
      fetchFn: async () => new Response(JSON.stringify({ ok: false, error: 'down' }), { status: 503 }),
      markEventStatusFn: async (args) => run('marcarEvento', args),
    });
    assert.equal(failRun.ok, false);
    assert.ok(failRun.failed >= 7);

    // Recarga tras reinicio simulado desde almacén persistente: ahora Formación responde 200 ok:true
    const afterRestart = Array.from(reservations.values()).filter((r) => !String(r.codigo).startsWith('RAC-SEED-'));
    const delivered = [];
    const okRun = await dispatchPendingBookingEvents({
      reservations: afterRestart,
      formacionApiUrl: 'http://formacion.local',
      hmacSecret: 'adenda-secret',
      fetchFn: async (_url, init) => {
        delivered.push(JSON.parse(String(init.body)));
        return new Response(JSON.stringify({ ok: true }), { status: 200 });
      },
      markEventStatusFn: async (args) => run('marcarEvento', args),
    });
    assert.equal(okRun.ok, true);
    assert.equal(okRun.failed, 0);
    assert.ok(delivered.length >= 7);
    const typesDelivered = new Set(delivered.map((e) => e.eventType));
    for (const expected of [
      'reserva.confirmada',
      'reserva.reprogramada',
      'reserva.sustituida',
      'reserva.prestada',
      'reserva.cancelada_beneficiario',
      'reserva.cancelada_especialista',
      'reserva.no_show',
    ]) {
      assert.equal(typesDelivered.has(expected), true, `Faltó evento durable entregado: ${expected}`);
    }
  } finally {
    await vite.close();
  }
});

test('Adenda R1-14: /api/admin/liquidaciones/kh11-reconciliacion liquida prestada, excluye pendientes, evita duplicado y detecta fallo 502', async () => {
  const prevStrapi = process.env.STRAPI_URL;
  const prevToken = process.env.STRAPI_TOKEN;
  let strapiBroken = false;

  const strapiData = {
    'reservas-acompanamiento': [
      {
        documentId: 'r-prestada-1',
        codigo: 'RAC-PREST-1',
        operacion_id: 'op-1',
        derecho_id: 'der-1',
        orden_id: 'ORD-900',
        linea_id: 'L1',
        componente_id: 'C1',
        aliado_reservas_id: 'ali-1',
        autor_id: 'aut-1',
        prestador_operativo_id: 'prov-camila',
        unidad_consumida: 1,
        fecha_compra_iso: '2026-12-01T00:00:00Z',
        inicio_iso: '2026-12-10T15:00:00Z',
        prestada_at: '2026-12-10T16:00:00Z',
        periodo_liquidable: '2026-12',
        estado: 'prestada',
        politica_economica_json: { modelo: 'kh11.v1' },
        atribucion_economica_json: {
          netoMinor: 10_000_000,
          plataformaMinor: 1_500_000,
          autorMinor: 500_000,
          aliadoMinor: 2_000_000,
          prestadorMinor: 6_000_000,
        },
      },
      {
        documentId: 'r-pendiente-2',
        codigo: 'RAC-PEND-2',
        operacion_id: 'op-2',
        derecho_id: 'der-1',
        orden_id: 'ORD-900',
        linea_id: 'L1',
        componente_id: 'C1',
        aliado_reservas_id: 'ali-1',
        prestador_operativo_id: 'prov-camila',
        inicio_iso: '2026-12-20T15:00:00Z',
        estado: 'confirmada',
        atribucion_economica_json: {
          netoMinor: 10_000_000,
          plataformaMinor: 1_500_000,
          autorMinor: 500_000,
          aliadoMinor: 2_000_000,
          prestadorMinor: 6_000_000,
        },
      },
    ],
    'liquidaciones-aliados': [
      {
        documentId: 'liq-paid-old',
        periodo: '2026-11',
        estado: 'pagada',
        referencia_pago: 'REF-PAID-1',
        desglose_json: [{ settlementItemId: 'kh11_stl_historic_1' }],
      },
    ],
  };

  const mockStrapi = http.createServer(async (req, res) => {
    if (strapiBroken) {
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: 'Strapi unavailable' }));
      return;
    }
    const urlObj = new URL(req.url, 'http://127.0.0.1');
    const chunks = [];
    for await (const c of req) chunks.push(c);
    const raw = Buffer.concat(chunks).toString('utf8');
    const body = raw ? JSON.parse(raw) : {};
    const m = urlObj.pathname.match(/^\/api\/([a-z0-9-]+)$/);
    if (!m) {
      res.writeHead(404);
      res.end();
      return;
    }
    const col = m[1];
    if (req.method === 'GET') {
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: strapiData[col] || [], meta: { pagination: { total: (strapiData[col] || []).length } } }));
      return;
    }
    if (req.method === 'POST') {
      const rec = { documentId: `liq-new-${Date.now()}`, ...(body.data || {}) };
      strapiData[col].push(rec);
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ data: rec }));
      return;
    }
    res.writeHead(405);
    res.end();
  });

  await new Promise((r) => mockStrapi.listen(0, '127.0.0.1', r));
  process.env.STRAPI_URL = `http://127.0.0.1:${mockStrapi.address().port}`;
  process.env.STRAPI_TOKEN = 'test-token';

  const vite = await createServer({
    configFile: false,
    envFile: false,
    root: process.cwd(),
    resolve: {
      alias: {
        ioredis: join(process.cwd(), 'tests/fixtures/redis-in-memory.mjs'),
      },
    },
    cacheDir: join(tmpdir(), `kh11-adenda-fin-${process.pid}`),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });

  try {
    const authMod = await vite.ssrLoadModule('/src/lib/auth.ts');
    const token = await authMod.createSession();
    const { GET, POST } = await vite.ssrLoadModule('/src/pages/api/admin/liquidaciones/kh11-reconciliacion.ts');

    const headers = { Cookie: `admin_session=${token}`, 'Content-Type': 'application/json' };

    // 1. GET audita solo la prestada y excluye la pendiente
    const g1 = await GET({
      request: new Request('http://127.0.0.1/api/admin/liquidaciones/kh11-reconciliacion?periodo=2026-12', { headers }),
      url: new URL('http://127.0.0.1/api/admin/liquidaciones/kh11-reconciliacion?periodo=2026-12'),
    });
    assert.equal(g1.status, 200);
    const g1Json = await g1.json();
    assert.equal(g1Json.settlement.eligibleCount, 1);
    assert.equal(g1Json.settlement.excludedCount, 1);
    assert.equal(g1Json.settlement.items[0].prestacionId, 'r-prestada-1');
    assert.equal(g1Json.settlement.items[0].derechoId, 'der-1');
    assert.equal(g1Json.settlement.items[0].fechaCompra, '2026-12-01T00:00:00Z');
    assert.equal(g1Json.settlement.items[0].fechaPrestacion, '2026-12-10T16:00:00Z');
    assert.equal(g1Json.settlement.excluded[0].reason, 'pending_delivery_not_settleable');

    // 2. POST action:'liquidar' persiste liquidación incremental y conserva la pagada intacta
    const p1 = await POST({
      request: new Request('http://127.0.0.1/api/admin/liquidaciones/kh11-reconciliacion', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'liquidar', periodo: '2026-12' }),
      }),
    });
    assert.equal(p1.status, 200);
    const p1Json = await p1.json();
    assert.equal(p1Json.settledCount, 1);
    assert.equal(p1Json.idempotentReplay, false);
    assert.equal(strapiData['liquidaciones-aliados'][0].estado, 'pagada');

    // 3. Reintento de liquidar -> 0 duplicados
    const p2 = await POST({
      request: new Request('http://127.0.0.1/api/admin/liquidaciones/kh11-reconciliacion', {
        method: 'POST',
        headers,
        body: JSON.stringify({ action: 'liquidar', periodo: '2026-12' }),
      }),
    });
    assert.equal(p2.status, 200);
    const p2Json = await p2.json();
    assert.equal(p2Json.settledCount, 0);
    assert.equal(p2Json.idempotentReplay, true);

    // 4. Fases explícitas de devolución parcial (simulación vs autorización vs conciliación autorizada)
    const sim = await POST({
      request: new Request('http://127.0.0.1/api/admin/liquidaciones/kh11-reconciliacion', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'reembolso',
          fase: 'simulacion',
          gateway: 'wompi',
          paidTotalMinor: 20_000_000,
          requestedMinor: 10_000_000,
          affectedItems: [{ itemId: 'r-pendiente-2', netoMinor: 10_000_000 }],
          deliveredItems: [{ itemId: 'r-prestada-1' }],
        }),
      }),
    });
    const simJson = await sim.json();
    assert.equal(sim.status, 200);
    assert.equal(simJson.simulatedOnly, true);
    assert.equal(simJson.requiresManualAuthorization, true);
    assert.equal(simJson.executed, false);

    const conc = await POST({
      request: new Request('http://127.0.0.1/api/admin/liquidaciones/kh11-reconciliacion', {
        method: 'POST',
        headers,
        body: JSON.stringify({
          action: 'reembolso',
          fase: 'conciliacion',
          gateway: 'wompi',
          paidTotalMinor: 20_000_000,
          requestedMinor: 10_000_000,
          affectedItems: [{ itemId: 'r-pendiente-2', netoMinor: 10_000_000 }],
          deliveredItems: [{ itemId: 'r-prestada-1' }],
          alreadySettledItemIds: ['r-pendiente-2'],
          approvedPartialProcedure: {
            metodo: 'transferencia_bancaria_conciliada',
            aprobadoPor: 'finanzas_admin',
            comprobanteRef: 'TRF-MANUAL-1',
          },
        }),
      }),
    });
    const concJson = await conc.json();
    assert.equal(conc.status, 200);
    assert.equal(concJson.authorized, true);
    assert.equal(concJson.executed, true);
    assert.equal(concJson.conciliated, true);
    assert.equal(concJson.postSettlementAdjustments.length, 1);

    // 5. Fallo de consulta financiera detectado explícitamente (502, nunca lista vacía 200)
    strapiBroken = true;
    const gFail = await GET({
      request: new Request('http://127.0.0.1/api/admin/liquidaciones/kh11-reconciliacion?periodo=2026-12', { headers }),
      url: new URL('http://127.0.0.1/api/admin/liquidaciones/kh11-reconciliacion?periodo=2026-12'),
    });
    assert.equal(gFail.status, 502);
    const gFailJson = await gFail.json();
    assert.equal(gFailJson.ok, false);
    assert.equal(gFailJson.code, 'finance_upstream_query_failed');
  } finally {
    await new Promise((r) => mockStrapi.close(r));
    await vite.close();
    if (prevStrapi === undefined) delete process.env.STRAPI_URL;
    else process.env.STRAPI_URL = prevStrapi;
    if (prevToken === undefined) delete process.env.STRAPI_TOKEN;
    else process.env.STRAPI_TOKEN = prevToken;
  }
});
