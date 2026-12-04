import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { tmpdir } from 'node:os';

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const { createServer: createViteServer } = await import(pathToFileURL(join(appRoot, 'node_modules/vite/dist/node/index.js')));

test('un VOIDED tardío en ORD conserva el pago aprobado y guarda una revisión', async () => {
  const eventSecret = 'webhook-voided-test-secret';
  const transactionId = 'tx-voided-review-001';
  const reference = 'ORD-VOIDED-001';
  const payment = {
    documentId: 'payment-approved-voided',
    reference_id: reference,
    estado: 'aprobado',
    monto: 1200,
    moneda: 'COP',
    wompi_transaction_id: transactionId,
    reserva: null,
    orden: null,
  };
  const transaction = {
    id: transactionId,
    reference,
    status: 'VOIDED',
    amount_in_cents: 120000,
    currency: 'COP',
    payment_method_type: 'CARD',
  };
  let reviewRequest = null;
  let paymentUpdates = 0;
  let serverStarted = false;
  let vite;
  const originalFetch = globalThis.fetch;
  const envKeys = [
    'STRAPI_URL', 'STRAPI_TOKEN', 'WOMPI_PUBLIC_KEY', 'WOMPI_PRIVATE_KEY',
    'WOMPI_INTEGRITY_SECRET', 'WOMPI_EVENTS_SECRET', 'WOMPI_CHECKOUT_URL',
    'N8N_RESERVA_WEBHOOK_URL',
  ];
  const previousEnv = new Map(envKeys.map((key) => [key, process.env[key]]));
  const strapi = createHttpServer(async (request, response) => {
    const url = new URL(request.url, 'http://127.0.0.1');
    const send = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    let raw = '';
    if (request.method !== 'GET') for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;

    if (request.method === 'GET' && url.pathname === '/api/pagos') {
      const requestedReference = url.searchParams.get('filters[reference_id][$eq]');
      const requestedTransaction = url.searchParams.get('filters[wompi_transaction_id][$eq]');
      send(200, { data: requestedReference === reference || requestedTransaction === transactionId ? [payment] : [] });
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/pago-revisiones/operaciones/record-reservas-event') {
      reviewRequest = body;
      send(200, { documentId: 'review-voided-001', duplicate: false, reviewRequired: true });
      return;
    }
    if (request.method === 'PUT' && url.pathname.startsWith('/api/pagos/')) {
      paymentUpdates += 1;
      send(200, { data: payment });
      return;
    }
    send(404, { error: 'not found' });
  });

  try {
    await new Promise((resolve) => strapi.listen(0, '127.0.0.1', resolve));
    serverStarted = true;
    const address = strapi.address();
    assert.ok(address && typeof address !== 'string');
    Object.assign(process.env, {
      STRAPI_URL: `http://127.0.0.1:${address.port}`,
      STRAPI_TOKEN: '',
      WOMPI_PUBLIC_KEY: 'pub_test_voided',
      WOMPI_PRIVATE_KEY: 'prv_test_voided',
      WOMPI_INTEGRITY_SECRET: 'integrity-voided-test',
      WOMPI_EVENTS_SECRET: eventSecret,
      WOMPI_CHECKOUT_URL: 'https://checkout.wompi.co/p/',
      N8N_RESERVA_WEBHOOK_URL: '',
    });
    globalThis.fetch = async (input, init) => {
      if (String(input) === `https://sandbox.wompi.co/v1/transactions/${transactionId}`) {
        assert.equal(init.method, 'GET');
        return new Response(JSON.stringify({ data: transaction }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    };

    vite = await createViteServer({
      root: appRoot,
      cacheDir: join(tmpdir(), `reservas-wompi-voided-review-${process.pid}`),
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'silent',
    });
    const { POST } = await vite.ssrLoadModule('/src/pages/api/pagos/webhook.ts');
    const timestamp = 1795176000;
    const payload = {
      event: 'transaction.updated',
      data: { transaction: { id: transactionId, status: 'VOIDED', amount_in_cents: 120000 } },
      environment: 'test',
      timestamp,
      signature: {
        properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'],
        checksum: '',
      },
    };
    const checksum = createHash('sha256')
      .update(transactionId + 'VOIDED120000' + timestamp + eventSecret)
      .digest('hex');
    payload.signature.checksum = checksum;

    const response = await POST({
      request: new Request('http://reservas.local/api/pagos/webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'x-event-checksum': checksum },
        body: JSON.stringify(payload),
      }),
    });
    const result = await response.json();
    assert.equal(response.status, 200, JSON.stringify(result));
    assert.equal(result.reviewRequired, true);
    assert.equal(result.reason, 'voided_after_approved');
    assert.equal(payment.estado, 'aprobado');
    assert.equal(paymentUpdates, 0);
    assert.equal(reviewRequest.reference, reference);
    assert.equal(reviewRequest.transactionId, transactionId);
    assert.equal(reviewRequest.reasonCode, 'voided_after_approved');
    assert.equal('webhookPayload' in reviewRequest, false);
  } finally {
    globalThis.fetch = originalFetch;
    if (vite) await vite.close();
    if (serverStarted) await new Promise((resolve) => strapi.close(resolve));
    for (const key of envKeys) {
      const value = previousEnv.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
