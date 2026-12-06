import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createServer } from 'vite';
import { buildAcquisitionQuoteSnapshot, signAcquisitionSnapshot } from '../src/lib/kh11-commerce-core.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

test('Punto 2 (Reservas): dispatchFormacionSnapshotEvents respeta flag KH11_OUTBOX_V2_ENABLED y despacha outbox durable al habilitarse', async () => {
  const originalFetch = globalThis.fetch;
  const prevFlag = process.env.KH11_OUTBOX_V2_ENABLED;
  process.env.STRAPI_URL = 'http://strapi.invalid';
  process.env.FORMACION_API_URL = 'http://formacion.invalid';
  process.env.FORMACION_RESERVAS_HMAC_SECRET = 'secreto-kh11-p2-test';

  const snapRes = buildAcquisitionQuoteSnapshot({
    snapshotId: 'snp_p2_1',
    issuedAt: '2026-12-06T00:00:00Z',
    expiresAt: '2099-01-01T00:00:00Z',
    lineas: [
      {
        linea_id: 'L-1',
        oferta_codigo: 'OF-MENT-1',
        componentes: [
          {
            componente_id: 'C-1-1',
            tipo_componente: 'acompanamiento',
            recurso_id: 'rec-1',
            recurso_slug: 'mentoria-campo',
            version_id: 'v1',
            sku_id: 'sku_ment_1',
            sku_revision: 1,
            beneficiario_subject_key: 'usr:ana_01',
            cantidad_comercial: 1,
            participantes: 1,
            unidades_prestacion: 2,
            precio_unitario_minor: 20_000_000,
          },
        ],
      },
    ],
  });
  assert.equal(snapRes.ok, true);
  const signedSnapshot = signAcquisitionSnapshot(snapRes.snapshot, process.env.FORMACION_RESERVAS_HMAC_SECRET);

  const calls = [];
  globalThis.fetch = async (url, init = {}) => {
    const u = String(url);
    const body = init.body ? JSON.parse(String(init.body)) : {};
    calls.push({ url: u, body, headers: init.headers || {} });
    if (u.endsWith('/api/pago-eventos/enqueue-formacion')) {
      return new Response(
        JSON.stringify({ ok: true, eventDocumentId: 'pe-v2-1', deliveryStatus: 'pending', claimToken: 'ct-1' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.includes('/api/integrations/reservas/access-grant')) {
      return new Response(
        JSON.stringify({ ok: true, enrollmentStatus: 'active', entitlementResult: { ok: true } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.endsWith('/api/pago-eventos/complete-delivery')) {
      return new Response(JSON.stringify({ ok: true }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    throw new Error(`URL inesperada: ${u}`);
  };

  const vite = await createServer({
    configFile: false,
    envFile: false,
    root: process.cwd(),
    resolve: { alias: { ioredis: join(process.cwd(), 'tests/fixtures/redis-in-memory.mjs') } },
    cacheDir: join(tmpdir(), `kh11-p2-${process.pid}`),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });

  try {
    const { dispatchFormacionSnapshotEvents } = await vite.ssrLoadModule('/src/lib/formacion-enrollment-outbox.ts');

    delete process.env.KH11_OUTBOX_V2_ENABLED;
    const skipped = await dispatchFormacionSnapshotEvents({
      eventType: 'enrollment.paid',
      orden: { codigo: 'ORD-P2-1', metadata: { kh11_snapshot: signedSnapshot } },
      reference: 'ORD-P2-1',
      cliente: { email: 'ana@example.invalid', nombre: 'Ana' },
    });
    assert.equal(skipped.skipped, true);
    assert.equal(skipped.reason, 'v2_disabled');
    assert.equal(calls.length, 0);

    process.env.KH11_OUTBOX_V2_ENABLED = 'true';
    const sent = await dispatchFormacionSnapshotEvents({
      eventType: 'enrollment.paid',
      orden: { codigo: 'ORD-P2-1', metadata: { kh11_snapshot: signedSnapshot } },
      reference: 'ORD-P2-1',
      transactionId: 'tx-wompi-test-1',
      cliente: { email: 'ana@example.invalid', nombre: 'Ana' },
      paymentDocumentId: 'pay-1',
      environment: 'test',
    });
    assert.equal(sent.dispatchedCount, 1);
    assert.equal(calls.length, 3);
    assert.ok(calls[0].url.endsWith('/api/pago-eventos/enqueue-formacion'));
    assert.ok(calls[1].url.endsWith('/api/integrations/reservas/access-grant'));
    assert.equal(calls[1].body.identityVersion, 'v2');
    assert.equal(calls[1].body.tipoComponente, 'acompanamiento');
    assert.equal(calls[1].body.unidadesPrestacion, 2);
    assert.ok(calls[2].url.endsWith('/api/pago-eventos/complete-delivery'));
  } finally {
    globalThis.fetch = originalFetch;
    if (prevFlag === undefined) delete process.env.KH11_OUTBOX_V2_ENABLED;
    else process.env.KH11_OUTBOX_V2_ENABLED = prevFlag;
    await vite.close();
  }
});

test('Punto 2 (Reservas): webhook.ts y reembolsar.ts cablean dispatchFormacionSnapshotEvents tras KH11_OUTBOX_V2_ENABLED', () => {
  const webhookSrc = read('src/pages/api/pagos/webhook.ts');
  assert.match(webhookSrc, /dispatchFormacionSnapshotEvents/);
  assert.match(webhookSrc, /KH11_OUTBOX_V2_ENABLED/);

  const refundSrc = read('src/pages/api/admin/pagos/[id]/reembolsar.ts');
  assert.match(refundSrc, /dispatchFormacionSnapshotEvents/);
  assert.match(refundSrc, /enrollment\.refunded/);
});
