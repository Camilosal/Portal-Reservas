import test from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

import {
  assertFormacionResourceEligibleForCheckout,
  buildOutboxEventForFormacion,
  deliverFormacionOutboxPayload,
  extractFormacionTarget,
} from '../src/lib/formacion-outbox-core.mjs';

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));

test('extractFormacionTarget y guardrail assertFormacionResourceEligibleForCheckout bloquean preventa y recursos no listos', () => {
  const notReady = {
    slug: 'frm-ep-guia-acabados-barnizado',
    activo: false,
    estado_publicacion: 'borrador',
    metadata: {
      formacion_recurso_slug: 'ep-guia-acabados-barnizado',
      formacion_release_ready: false,
      formacion_disponibilidad_comercial: 'pausada',
    },
  };
  const target = extractFormacionTarget(notReady);
  assert.equal(target?.recursoSlug, 'ep-guia-acabados-barnizado');
  const checkNotReady = assertFormacionResourceEligibleForCheckout(notReady);
  assert.equal(checkNotReady.eligible, false);
  assert.equal(checkNotReady.status, 409);
  assert.equal(checkNotReady.code, 'resource_not_ready');

  const presale = {
    slug: 'frm-preventa',
    activo: true,
    estado_publicacion: 'publicado',
    metadata: {
      formacion_recurso_slug: 'rec-preventa',
      formacion_release_ready: true,
      formacion_disponibilidad_comercial: 'preventa',
    },
  };
  const checkPresale = assertFormacionResourceEligibleForCheckout(presale);
  assert.equal(checkPresale.eligible, false);
  assert.equal(checkPresale.code, 'presale_disabled_v1');

  const ready = {
    slug: 'frm-stg-kh03-manual',
    activo: true,
    estado_publicacion: 'publicado',
    metadata: {
      formacion_recurso_slug: 'stg-kh03-manual-pago-sandbox',
      formacion_offer_code: 'OF-stg-kh03-1',
      formacion_release_ready: true,
      formacion_disponibilidad_comercial: 'disponible',
    },
  };
  assert.equal(assertFormacionResourceEligibleForCheckout(ready).eligible, true);
  // Recurso ajeno a Formación (ej. alojamiento o miel) no resulta afectado
  assert.equal(assertFormacionResourceEligibleForCheckout({ slug: 'cabana-bosque', activo: true, metadata: {} }).eligible, true);
});

test('buildOutboxEventForFormacion y deliverFormacionOutboxPayload firman HMAC-SHA256 y clasifican reintentos ante caída', async () => {
  const recurso = {
    metadata: {
      formacion_recurso_slug: 'stg-kh03-manual-pago-sandbox',
      formacion_recurso_id: 'rec_stg_b',
      formacion_offer_code: 'OF-stg-b-1',
      formacion_release_ready: true,
    },
  };
  const payload = buildOutboxEventForFormacion({
    eventType: 'enrollment.paid',
    reference: 'ORD-STG-1',
    transactionId: 'tx_1',
    recurso,
    cliente: { email: 'cliente@ejemplo.com', nombre: 'Cliente Prueba', documentId: 'cli_1' },
    amountInCents: 2500000,
    currency: 'COP',
  });
  assert.ok(payload);
  assert.equal(payload.eventType, 'grant.activated');
  assert.equal(payload.offerCode, 'OF-stg-b-1');
  assert.equal(payload.amountInCents, 2500000);

  // Simular Formación temporalmente caída (503) -> debe clasificar retryable
  const downOutcome = await deliverFormacionOutboxPayload(payload, {
    baseUrl: 'http://formacion.local',
    secret: 'test_hmac_secret',
    fetchImpl: async () => new Response(JSON.stringify({ ok: false, error: 'unavailable' }), { status: 503 }),
  });
  assert.equal(downOutcome.ok, false);
  assert.equal(downOutcome.classification, 'retryable');

  // Simular recuperación posterior -> verifica headers HMAC y clasifica accepted
  let capturedHeaders = null;
  let capturedUrl = '';
  const okOutcome = await deliverFormacionOutboxPayload(payload, {
    baseUrl: 'http://formacion.local',
    secret: 'test_hmac_secret',
    fetchImpl: async (url, init) => {
      capturedUrl = String(url);
      capturedHeaders = init?.headers;
      return new Response(JSON.stringify({ ok: true, grantCodigo: 'CON-2026-TEST' }), { status: 200 });
    },
  });
  assert.equal(okOutcome.ok, true);
  assert.equal(okOutcome.classification, 'accepted');
  assert.equal(capturedUrl, 'http://formacion.local/api/integrations/reservas/access-grant');
  assert.ok(capturedHeaders['x-formacion-timestamp']);
  assert.match(capturedHeaders['x-formacion-signature'], /^[0-9a-f]{64}$/);
});

test('webhook.ts espera al outbox durable y envía amountInCents, currency y paymentDocumentId a Formación', async () => {
  const { createServer: createViteServer } = await import(
    pathToFileURL(join(appRoot, 'node_modules/vite/dist/node/index.js'))
  );
  const eventSecret = 'kh03-webhook-test-secret';
  const formacionSecret = 'kh03-formacion-hmac-secret';
  const txId = 'tx-wompi-kh03-001';
  const reference = 'ORD-KH03-LIVE-1';
  const enqueued = [];
  const completed = [];
  const formacionDeliveries = [];
  let payment = {
    documentId: 'pago-kh03-1',
    reference_id: reference,
    estado: 'pendiente',
    monto: 25000,
    moneda: 'COP',
    orden: {
      documentId: 'orden-kh03-1',
      estado: 'pendiente_pago',
      cliente: {
        documentId: 'cli-kh03-1',
        email: 'compradora@iwage.co',
        nombre: 'Compradora Test',
      },
      reservas: [
        {
          documentId: 'rsv-kh03-1',
          estado: 'pendiente_pago',
          precio_total: 25000,
          recurso: {
            slug: 'frm-manual-kh03',
            metadata: {
              formacion_recurso_slug: 'manual-kh03',
              formacion_offer_code: 'OF-MANUAL-1',
              formacion_release_ready: true,
            },
          },
        },
      ],
    },
    reserva: null,
  };

  const strapi = createHttpServer(async (req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    let raw = '';
    for await (const ch of req) raw += ch;
    const parsed = raw ? JSON.parse(raw) : {};

    if (req.method === 'GET' && reqUrl.pathname === '/api/pagos') {
      const ref = reqUrl.searchParams.get('filters[reference_id][$eq]');
      const txFilter = reqUrl.searchParams.get('filters[wompi_transaction_id][$eq]');
      send(200, { data: ref === reference || txFilter === txId ? [payment] : [] });
      return;
    }
    if (req.method === 'PUT' && reqUrl.pathname === '/api/pagos/pago-kh03-1') {
      payment = { ...payment, ...parsed.data };
      send(200, { data: payment });
      return;
    }
    if (req.method === 'PUT' && reqUrl.pathname.startsWith('/api/')) {
      send(200, { data: parsed.data || {} });
      return;
    }
    if (req.method === 'POST' && reqUrl.pathname === '/api/pago-eventos/enqueue-formacion') {
      enqueued.push(parsed);
      send(200, {
        ok: true,
        eventDocumentId: 'evt-doc-kh03-1',
        deliveryStatus: 'pending',
        claimToken: 'inline:claim-1',
      });
      return;
    }
    if (req.method === 'POST' && reqUrl.pathname === '/api/pago-eventos/complete-delivery') {
      completed.push(parsed);
      send(200, { status: parsed?.delivery?.classification === 'accepted' ? 'delivered' : 'pending' });
      return;
    }
    send(404, { error: 'not found' });
  });

  const envKeys = [
    'STRAPI_URL',
    'STRAPI_TOKEN',
    'WOMPI_PUBLIC_KEY',
    'WOMPI_PRIVATE_KEY',
    'WOMPI_INTEGRITY_SECRET',
    'WOMPI_EVENTS_SECRET',
    'FORMACION_API_URL',
    'FORMACION_RESERVAS_HMAC_SECRET',
    'N8N_RESERVA_WEBHOOK_URL',
  ];
  const prevEnv = new Map(envKeys.map((k) => [k, process.env[k]]));
  const originalFetch = globalThis.fetch;
  let vite;

  try {
    await new Promise((resolve) => strapi.listen(0, '127.0.0.1', resolve));
    const strapiAddr = strapi.address();
    assert.ok(strapiAddr && typeof strapiAddr !== 'string');

    Object.assign(process.env, {
      STRAPI_URL: `http://127.0.0.1:${strapiAddr.port}`,
      STRAPI_TOKEN: '',
      WOMPI_PUBLIC_KEY: 'pub_test_kh03',
      WOMPI_PRIVATE_KEY: 'prv_test_kh03',
      WOMPI_INTEGRITY_SECRET: 'int_test_kh03',
      WOMPI_EVENTS_SECRET: eventSecret,
      FORMACION_API_URL: 'http://formacion.local',
      FORMACION_RESERVAS_HMAC_SECRET: formacionSecret,
      N8N_RESERVA_WEBHOOK_URL: '',
    });

    globalThis.fetch = async (url, init) => {
      const target = String(url);
      if (target === `https://sandbox.wompi.co/v1/transactions/${txId}`) {
        return new Response(
          JSON.stringify({
            data: {
              id: txId,
              reference,
              status: 'APPROVED',
              amount_in_cents: 2500000,
              currency: 'COP',
              payment_method_type: 'CARD',
              finalized_at: '2026-11-29T02:00:00.000Z',
            },
          }),
          { status: 200, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if (target === 'http://formacion.local/api/integrations/reservas/access-grant') {
        formacionDeliveries.push(JSON.parse(String(init?.body || '{}')));
        return new Response(JSON.stringify({ ok: true, grantCodigo: 'CON-KH03-LIVE' }), { status: 200 });
      }
      return originalFetch(url, init);
    };

    vite = await createViteServer({
      root: appRoot,
      resolve: { alias: { ioredis: join(appRoot, 'tests/fixtures/redis-in-memory.mjs') } },
      cacheDir: join(tmpdir(), `reservas-kh03-webhook-${process.pid}`),
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'silent',
    });
    const { POST } = await vite.ssrLoadModule('/src/pages/api/pagos/webhook.ts');
    const ts = 1795176500;
    const checksum = createHash('sha256')
      .update(`${txId}APPROVED2500000${ts}${eventSecret}`)
      .digest('hex');

    const res = await POST({
      request: new Request('http://reservas.local/api/pagos/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-event-checksum': checksum },
        body: JSON.stringify({
          event: 'transaction.updated',
          environment: 'test',
          timestamp: ts,
          signature: {
            properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'],
            checksum,
          },
          data: {
            transaction: {
              id: txId,
              status: 'APPROVED',
              amount_in_cents: 2500000,
              reference,
              currency: 'COP',
            },
          },
        }),
      }),
    });

    assert.equal(res.status, 200);
    // Por haber awaited dispatchFormacionPaid(), inmediatamente tras 200 ya existe enqueued, delivery y completed
    assert.equal(enqueued.length, 1);
    assert.equal(enqueued[0].amountInCents, 2500000);
    assert.equal(enqueued[0].currency, 'COP');
    assert.equal(enqueued[0].paymentDocumentId, 'pago-kh03-1');
    assert.equal(enqueued[0].environment, 'test');
    assert.equal(formacionDeliveries.length, 1);
    assert.equal(formacionDeliveries[0].amountInCents, 2500000);
    assert.equal(formacionDeliveries[0].offerCode, 'OF-MANUAL-1');
    assert.equal(completed.length, 1);
    assert.equal(completed[0].delivery.classification, 'accepted');
  } finally {
    globalThis.fetch = originalFetch;
    if (vite) await vite.close();
    strapi.close();
    for (const k of envKeys) {
      const prev = prevEnv.get(k);
      if (prev === undefined) delete process.env[k];
      else process.env[k] = prev;
    }
  }
});

test('admin/pagos/[id]/reembolsar usa populate string[] válido, anula en Wompi y encola enrollment.refunded', async () => {
  const { createServer: createViteServer } = await import(
    pathToFileURL(join(appRoot, 'node_modules/vite/dist/node/index.js'))
  );
  let lastPagosQuery = '';
  let pagoUpdated = null;
  const enqueued = [];
  const formacionDeliveries = [];

  const strapi = createHttpServer(async (req, res) => {
    const reqUrl = new URL(req.url, 'http://127.0.0.1');
    const send = (status, body) => {
      res.writeHead(status, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(body));
    };
    let raw = '';
    for await (const ch of req) raw += ch;
    const parsed = raw ? JSON.parse(raw) : {};

    if (req.method === 'GET' && reqUrl.pathname === '/api/pagos') {
      lastPagosQuery = reqUrl.search;
      assert.equal(lastPagosQuery.includes('[object Object]'), false, 'populate no debe serializarse como [object Object]');
      send(200, {
        data: [
          {
            documentId: 'pago-ref-1',
            reference_id: 'ORD-REF-1',
            estado: 'aprobado',
            monto: 25000,
            moneda: 'COP',
            wompi_transaction_id: 'tx-ref-1',
            datos_transaccion: {},
            orden: {
              cliente: { documentId: 'cli-1', email: 'ref@iwage.co', nombre: 'Alumno Refund' },
              reservas: [
                {
                  codigo: 'RSV-REF-1',
                  precio_total: 25000,
                  recurso: {
                    slug: 'frm-manual-ref',
                    metadata: { formacion_recurso_slug: 'manual-ref', formacion_release_ready: true },
                  },
                },
              ],
            },
          },
        ],
      });
      return;
    }
    if (req.method === 'PUT' && reqUrl.pathname === '/api/pagos/pago-ref-1') {
      pagoUpdated = parsed.data;
      send(200, { data: { documentId: 'pago-ref-1', ...pagoUpdated } });
      return;
    }
    if (req.method === 'POST' && reqUrl.pathname === '/api/pago-eventos/enqueue-formacion') {
      enqueued.push(parsed);
      send(200, {
        ok: true,
        eventDocumentId: 'evt-ref-1',
        deliveryStatus: 'pending',
        claimToken: 'inline:ref-1',
      });
      return;
    }
    if (req.method === 'POST' && reqUrl.pathname === '/api/pago-eventos/complete-delivery') {
      send(200, { status: 'delivered' });
      return;
    }
    send(404, { error: 'not found' });
  });

  const envKeys = [
    'STRAPI_URL',
    'STRAPI_TOKEN',
    'WOMPI_PUBLIC_KEY',
    'WOMPI_PRIVATE_KEY',
    'WOMPI_INTEGRITY_SECRET',
    'WOMPI_EVENTS_SECRET',
    'FORMACION_API_URL',
    'FORMACION_RESERVAS_HMAC_SECRET',
  ];
  const prevEnv = new Map(envKeys.map((k) => [k, process.env[k]]));
  const originalFetch = globalThis.fetch;
  let vite;

  try {
    await new Promise((resolve) => strapi.listen(0, '127.0.0.1', resolve));
    const addr = strapi.address();
    assert.ok(addr && typeof addr !== 'string');

    Object.assign(process.env, {
      STRAPI_URL: `http://127.0.0.1:${addr.port}`,
      STRAPI_TOKEN: '',
      WOMPI_PUBLIC_KEY: 'pub_test_ref',
      WOMPI_PRIVATE_KEY: 'prv_test_ref',
      WOMPI_INTEGRITY_SECRET: 'int_test_ref',
      WOMPI_EVENTS_SECRET: 'evt_test_ref',
      FORMACION_API_URL: 'http://formacion.local',
      FORMACION_RESERVAS_HMAC_SECRET: 'hmac_test_ref',
    });

    globalThis.fetch = async (url, init) => {
      const target = String(url);
      if (target === 'https://sandbox.wompi.co/v1/transactions/tx-ref-1/void') {
        assert.equal(init?.method, 'POST');
        return new Response(JSON.stringify({ data: { id: 'tx-ref-1', status: 'VOIDED' } }), { status: 200 });
      }
      if (target === 'http://formacion.local/api/integrations/reservas/access-grant') {
        formacionDeliveries.push(JSON.parse(String(init?.body || '{}')));
        return new Response(JSON.stringify({ ok: true, enrollmentStatus: 'revoked' }), { status: 200 });
      }
      return originalFetch(url, init);
    };

    vite = await createViteServer({
      root: appRoot,
      resolve: { alias: { ioredis: join(appRoot, 'tests/fixtures/redis-in-memory.mjs') } },
      cacheDir: join(tmpdir(), `reservas-kh03-refund-${process.pid}`),
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'silent',
    });
    const { POST } = await vite.ssrLoadModule('/src/pages/api/admin/pagos/[id]/reembolsar.ts');
    const res = await POST({ params: { id: 'pago-ref-1' } });
    assert.equal(res.status, 302);
    assert.equal(res.headers.get('location'), '/pagos/pago-ref-1?ok=1');
    assert.equal(pagoUpdated?.estado, 'reembolsado');
    assert.equal(enqueued.length, 1);
    assert.equal(enqueued[0].eventType, 'grant.revoked');
    assert.equal(formacionDeliveries[0]?.eventType, 'grant.revoked');
  } finally {
    globalThis.fetch = originalFetch;
    if (vite) {
      try {
        const redisMod = await vite.ssrLoadModule('/src/lib/redis.ts');
        redisMod.getRedis()?.disconnect();
      } catch {}
      await vite.close();
    }
    strapi.close();
    for (const k of envKeys) {
      const prev = prevEnv.get(k);
      if (prev === undefined) delete process.env[k];
      else process.env[k] = prev;
    }
  }
});
