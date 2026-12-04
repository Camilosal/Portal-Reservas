import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const vite = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});
const reconciliation = await vite.ssrLoadModule('/src/lib/iwagranja-reconciliation.ts');

after(async () => {
  await vite.close();
});

function createReport(overrides = {}) {
  return {
    scope: 'iwagranja/subscription',
    generatedAt: '2026-11-24T10:00:00.000Z',
    data: {
      payments: [{
        reference: 'IWG-test-1',
        environment: 'test',
        amountInCents: 19_900_00,
        currency: 'COP',
        financialStatus: 'approved',
        providerTransactionId: 'wompi-tx-1',
        createdAt: '2026-11-24 10:00:00',
        paidAt: null,
        farmId: 'must-not-cross',
        rawPayload: { secret: 'must-not-cross' },
      }],
      subscriptionEvents: [{
        reference: 'IWG-test-1',
        environment: 'test',
        providerTransactionId: 'wompi-tx-1',
        paymentStatus: 'approved',
        amountInCents: 19_900_00,
        eventType: 'subscription_activated',
        source: 'reservas_delivery',
        resultStatus: 'applied',
        occurredAt: '2026-11-24 10:01:00',
        rawPayload: { secret: 'must-not-cross' },
      }],
    },
    nextCursor: { payments: null, subscriptionEvents: null },
    complete: { payments: true, subscriptionEvents: true },
    ...overrides,
  };
}

test('firma el destino canónico y filtra campos ajenos al reporte', async () => {
  process.env.IWAGRANJA_RECONCILIATION_URL = 'http://localhost:3000/api/v1/integrations/billing/reconciliation';
  process.env.IWAGRANJA_RECONCILIATION_HMAC_SECRET = 'reservas-hmac-secret-with-at-least-32-bytes';
  let captured;
  const result = await reconciliation.fetchIwaGranjaReconciliation({ pageSize: '20', environment: 'test', q: 'IWG-test-1' }, async (url, init) => {
    captured = { url: new URL(url), init };
    return new Response(JSON.stringify(createReport()), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  });

  assert.equal(result.status, 'connected');
  const timestamp = captured.init.headers['x-reservas-reconciliation-timestamp'];
  const signature = createHmac('sha256', process.env.IWAGRANJA_RECONCILIATION_HMAC_SECRET)
    .update(`${timestamp}.GET.${captured.url.pathname}?${new URLSearchParams([...captured.url.searchParams].sort(([a], [b]) => a.localeCompare(b))).toString()}`)
    .digest('hex');
  assert.equal(captured.init.headers['x-reservas-reconciliation-signature'], signature);
  assert.equal(captured.url.searchParams.get('pageSize'), '20');
  assert.equal(captured.url.searchParams.get('environment'), 'test');
  assert.equal(captured.init.cache, 'no-store');
  assert.equal(JSON.stringify(result).includes('must-not-cross'), false);
});

test('mantiene Reservas disponible y clasifica el cruce de referencias', () => {
  const report = createReport({
    data: {
      payments: [{
        reference: 'IWG-test-1', environment: 'prod', amountInCents: 20_000_00,
        currency: 'COP', financialStatus: 'approved', providerTransactionId: 'wompi-tx-iwg',
        createdAt: null, paidAt: null,
      }],
      subscriptionEvents: [{
        reference: 'IWG-test-1', environment: 'prod', providerTransactionId: 'wompi-tx-iwg',
        paymentStatus: 'review', amountInCents: 20_000_00, eventType: 'payment_review_required',
        source: 'wompi_webhook', resultStatus: 'review_required', occurredAt: null,
      }],
    },
  });
  const comparison = reconciliation.compareIwaGranjaWithReservasPage([{
    reference: 'IWG-test-1', environment: 'test', amountInCents: 19_900_00, currency: 'COP',
    paymentStatus: 'APPROVED', financialStatus: 'aprobado', wompiTransactionId: 'wompi-tx-reservas',
    deliveryStatus: 'delivered', reviewStatus: null,
  }], report);

  assert.equal(comparison.length, 1);
  assert.equal(comparison[0].presence, 'both_current_pages');
  assert.deepEqual(comparison[0].findings.sort(), [
    'amount_mismatch',
    'approved_without_lifecycle_event',
    'environment_mismatch',
    'payment_review_required',
    'transaction_id_mismatch',
  ]);
});

test('solo exige una transición de suscripción para una aprobación entregada', () => {
  const report = createReport({ data: { payments: [], subscriptionEvents: [] } });
  const delivered = {
    reference: 'IWG-test-1',
    deliveryStatus: 'delivered',
  };

  for (const status of ['PENDING', 'DECLINED', 'ERROR', 'VOIDED']) {
    const [row] = reconciliation.compareIwaGranjaWithReservasPage([{ ...delivered, paymentStatus: status }], report);
    assert.deepEqual(row.findings, []);
  }
  const approval = [{ ...delivered, paymentStatus: 'APPROVED' }];
  const [missing] = reconciliation.compareIwaGranjaWithReservasPage(approval, report);
  assert.deepEqual(missing.findings, ['delivered_event_missing_in_iwagranja']);
  const [laterPage] = reconciliation.compareIwaGranjaWithReservasPage(approval, report, { eventsAfterId: 'cursor' });
  assert.deepEqual(laterPage.findings, []);
});

test('no expone error del servicio ni acepta una respuesta fuera del contrato', async () => {
  process.env.IWAGRANJA_RECONCILIATION_URL = 'http://localhost:3000/api/v1/integrations/billing/reconciliation';
  process.env.IWAGRANJA_RECONCILIATION_HMAC_SECRET = 'reservas-hmac-secret-with-at-least-32-bytes';
  const unavailable = await reconciliation.fetchIwaGranjaReconciliation({}, async () => new Response('secret upstream body', {
    status: 503,
    headers: { 'Content-Type': 'application/json' },
  }));
  assert.deepEqual(unavailable, { status: 'unavailable' });

  const invalid = await reconciliation.fetchIwaGranjaReconciliation({}, async () => new Response(JSON.stringify({ scope: 'wrong' }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }));
  assert.deepEqual(invalid, { status: 'invalid_response' });
});
