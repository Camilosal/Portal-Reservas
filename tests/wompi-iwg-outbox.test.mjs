import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { tmpdir } from 'node:os';

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const { createServer: createViteServer } = await import(pathToFileURL(join(appRoot, 'node_modules/vite/dist/node/index.js')));

test('el webhook IWG persiste antes de entregar y confirma la incidencia durable a Wompi', async () => {
  const eventSecret = 'webhook-iwg-test-secret';
  const transactionId = 'tx-iwg-outbox-001';
  const reference = 'IWG-12345678';
  const transaction = {
    id: transactionId,
    reference,
    status: 'APPROVED',
    amount_in_cents: 99000,
    currency: 'COP',
    payment_method_type: 'CARD',
    finalized_at: '2026-11-20T12:00:00.000Z',
    customer_email: 'buyer@example.test',
  };
  const requests = [];
  let serverStarted = false;
  let vite;
  const originalFetch = globalThis.fetch;
  const envKeys = [
    'STRAPI_URL', 'STRAPI_TOKEN', 'WOMPI_PUBLIC_KEY', 'WOMPI_PRIVATE_KEY',
    'WOMPI_INTEGRITY_SECRET', 'WOMPI_EVENTS_SECRET', 'WOMPI_CHECKOUT_URL',
    'IWAGRANJA_PAYMENT_RESULT_URL', 'IWAGRANJA_PAYMENT_RESULT_SECRET',
  ];
  const previousEnv = new Map(envKeys.map((key) => [key, process.env[key]]));
  const strapi = createHttpServer(async (request, response) => {
    const send = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };
    const url = new URL(request.url, 'http://127.0.0.1');
    let raw = '';
    if (request.method !== 'GET') for await (const chunk of request) raw += chunk;
    const body = raw ? JSON.parse(raw) : null;
    requests.push({ method: request.method, path: url.pathname, body });

    if (request.method === 'POST' && url.pathname === '/api/pago-eventos/wompi/process') {
      send(200, {
        eventId: body.event.eventId,
        eventDocumentId: 'event-doc-001',
        deliveryStatus: 'pending',
        duplicate: false,
        reviewRequired: false,
      });
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/pago-eventos/claim-due') {
      send(200, {
        items: [{
          eventDocumentId: 'event-doc-001',
          eventId: body.eventId,
          eventPayload: requests.find((item) => item.path === '/api/pago-eventos/wompi/process').body.event,
          claimToken: 'webhook:lease-001',
        }],
      });
      return;
    }
    if (request.method === 'POST' && url.pathname === '/api/pago-eventos/complete-delivery') {
      send(200, { status: 'review', attempts: 1 });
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
      WOMPI_PUBLIC_KEY: 'pub_test_iwg',
      WOMPI_PRIVATE_KEY: 'prv_test_iwg',
      WOMPI_INTEGRITY_SECRET: 'integrity-iwg-test',
      WOMPI_EVENTS_SECRET: eventSecret,
      WOMPI_CHECKOUT_URL: 'https://checkout.wompi.co/p/',
      IWAGRANJA_PAYMENT_RESULT_URL: 'https://biocorral.iwage.co/api/billing/reservas',
      IWAGRANJA_PAYMENT_RESULT_SECRET: 'iwg-result-secret',
    });

    globalThis.fetch = async (input, init) => {
      const url = String(input);
      if (url === `https://sandbox.wompi.co/v1/transactions/${transactionId}`) {
        return new Response(JSON.stringify({ data: transaction }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      if (url === 'https://biocorral.iwage.co/api/billing/reservas') {
        assert.equal(init.method, 'POST');
        return new Response(JSON.stringify({ ok: true, reviewRequired: true, paymentStatus: 'review' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return originalFetch(input, init);
    };

    vite = await createViteServer({
      root: appRoot,
      cacheDir: join(tmpdir(), `reservas-wompi-iwg-outbox-${process.pid}`),
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'silent',
    });
    const { POST } = await vite.ssrLoadModule('/src/pages/api/pagos/webhook.ts');
    const timestamp = 1795176000;
    const payload = {
      event: 'transaction.updated',
      data: { transaction: { id: transactionId, status: 'APPROVED', amount_in_cents: 99000 } },
      environment: 'test',
      timestamp,
      signature: {
        properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'],
        checksum: '',
      },
    };
    const checksum = createHash('sha256')
      .update(transactionId + 'APPROVED99000' + timestamp + eventSecret)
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
    assert.equal(result.deliveryStatus, 'review_required');

    const processRequest = requests.find((item) => item.path === '/api/pago-eventos/wompi/process');
    assert.ok(processRequest);
    assert.deepEqual(Object.keys(processRequest.body), ['event']);
    assert.equal(processRequest.body.event.reference, reference);
    assert.equal(processRequest.body.event.providerTransactionId, transactionId);
    assert.equal('customerEmail' in processRequest.body.event, false);
    assert.equal('webhook_payload' in processRequest.body, false);
    assert.equal(requests.some((item) => item.path === '/api/pago-eventos/complete-delivery'), true);
    assert.equal(
      requests.find((item) => item.path === '/api/pago-eventos/complete-delivery').body.delivery.classification,
      'review_required',
    );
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
