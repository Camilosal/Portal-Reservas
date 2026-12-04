import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { tmpdir } from 'node:os';

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const { createServer: createViteServer } = await import(
  pathToFileURL(join(appRoot, 'node_modules/vite/dist/node/index.js'))
);

test('el webhook rechaza la firma inválida y permite reintentar fallos de Wompi o persistencia', async () => {
  const eventSecret = 'r3-webhook-events-test-secret';
  const transactionId = 'tx-r3-retry-boundary';
  const reference = 'IWG-r3-retry-boundary';
  const amountInCents = 99_000;
  const timestamp = Math.floor(Date.now() / 1000);
  const canonicalTransaction = {
    id: transactionId,
    reference,
    status: 'APPROVED',
    amount_in_cents: amountInCents,
    currency: 'COP',
    finalized_at: new Date().toISOString(),
  };
  const eventChecksum = createHash('sha256')
    .update(`${transactionId}APPROVED${amountInCents}${timestamp}${eventSecret}`)
    .digest('hex');
  const payload = {
    event: 'transaction.updated',
    data: { transaction: { id: transactionId, status: 'APPROVED', amount_in_cents: amountInCents } },
    environment: 'test',
    timestamp,
    signature: {
      properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'],
      checksum: eventChecksum,
    },
  };
  const calls = [];
  const envKeys = [
    'STRAPI_URL',
    'STRAPI_TOKEN',
    'WOMPI_ENVIRONMENT',
    'WOMPI_EVENTS_SECRET',
    'WOMPI_INTEGRITY_SECRET',
    'WOMPI_PRIVATE_KEY',
    'WOMPI_PUBLIC_KEY',
  ];
  const previousEnv = new Map(envKeys.map((key) => [key, process.env[key]]));
  const originalFetch = globalThis.fetch;
  let mode = 'invalid_signature';
  let vite;

  try {
    Object.assign(process.env, {
      STRAPI_URL: 'http://reservas-r3-test.invalid',
      STRAPI_TOKEN: 'synthetic-r3-token',
      WOMPI_ENVIRONMENT: 'sandbox',
      WOMPI_EVENTS_SECRET: eventSecret,
      WOMPI_INTEGRITY_SECRET: 'r3-webhook-integrity-test-secret',
      WOMPI_PRIVATE_KEY: 'prv_test_r3_webhook_retry',
      WOMPI_PUBLIC_KEY: 'pub_test_r3_webhook_retry',
    });

    globalThis.fetch = async (input, init) => {
      const url = String(input);
      calls.push({ url, method: init?.method || 'GET' });

      if (url === `https://sandbox.wompi.co/v1/transactions/${transactionId}`) {
        if (mode === 'wompi_unavailable') throw new Error('synthetic Wompi outage');
        return new Response(JSON.stringify({ data: canonicalTransaction }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      if (url === 'http://reservas-r3-test.invalid/api/pago-eventos/wompi/process') {
        return new Response(JSON.stringify({ error: { message: 'synthetic persistence outage' } }), {
          status: 500,
          headers: { 'Content-Type': 'application/json' },
        });
      }

      return new Response(JSON.stringify({ error: 'unexpected test request' }), {
        status: 500,
        headers: { 'Content-Type': 'application/json' },
      });
    };

    vite = await createViteServer({
      root: appRoot,
      cacheDir: join(tmpdir(), `reservas-r3-webhook-retry-${process.pid}`),
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'silent',
    });
    const { POST } = await vite.ssrLoadModule('/src/pages/api/pagos/webhook.ts');
    const dispatch = (checksum) => POST({
      request: new Request('http://reservas.local/api/pagos/webhook', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-event-checksum': checksum,
        },
        body: JSON.stringify(payload),
      }),
    });

    const invalidSignatureResponse = await dispatch('0'.repeat(64));
    assert.equal(invalidSignatureResponse.status, 401);
    assert.equal(calls.length, 0, 'la firma inválida se rechaza antes de consultar Wompi o Reservas');

    mode = 'wompi_unavailable';
    const wompiFailureResponse = await dispatch(eventChecksum);
    assert.equal(wompiFailureResponse.status, 503);
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /^https:\/\/sandbox\.wompi\.co\/v1\/transactions\//);

    mode = 'persistence_unavailable';
    calls.length = 0;
    const persistenceFailureResponse = await dispatch(eventChecksum);
    assert.equal(persistenceFailureResponse.status, 503);
    assert.deepEqual(calls.map((call) => call.method), ['GET', 'POST']);
    assert.equal(calls[1].url, 'http://reservas-r3-test.invalid/api/pago-eventos/wompi/process');
    assert.equal(calls.some((call) => call.url.includes('/claim-due')), false);
    assert.equal(calls.some((call) => call.url.includes('/complete-delivery')), false);
  } finally {
    globalThis.fetch = originalFetch;
    if (vite) await vite.close();
    for (const key of envKeys) {
      const value = previousEnv.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
