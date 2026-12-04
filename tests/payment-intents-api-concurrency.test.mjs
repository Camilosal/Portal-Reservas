import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { after, test } from 'node:test';
import { createServer as createViteServer } from 'vite';

const envKeys = [
  'APP_URL',
  'IWAGRANJA_PAYMENT_API_SECRET',
  'IWAGRANJA_PAYMENT_RESULT_URL',
  'IWAGRANJA_PAYMENT_RESULT_SECRET',
  'IWAGRANJA_RETURN_ORIGINS',
  'NODE_ENV',
  'STRAPI_TOKEN',
  'STRAPI_URL',
  'WOMPI_ENVIRONMENT',
  'WOMPI_EVENTS_SECRET',
  'WOMPI_INTEGRITY_SECRET',
  'WOMPI_PRIVATE_KEY',
  'WOMPI_PUBLIC_KEY',
];
const previousEnv = new Map(envKeys.map((key) => [key, process.env[key]]));
const apiSecret = 'api-concurrency-test-secret';
const paymentRows = new Map();
let createCount = 0;
let updateCount = 0;
let initialLookupCount = 0;
let releaseInitialLookups;
const initialLookupsReady = new Promise((resolve) => { releaseInitialLookups = resolve; });

Object.assign(process.env, {
  APP_URL: 'http://127.0.0.1:4327',
  IWAGRANJA_PAYMENT_API_SECRET: apiSecret,
  IWAGRANJA_PAYMENT_RESULT_URL: 'http://127.0.0.1:62554/api/billing/reservas',
  IWAGRANJA_PAYMENT_RESULT_SECRET: 'result-concurrency-test-secret',
  IWAGRANJA_RETURN_ORIGINS: 'http://127.0.0.1:62554',
  NODE_ENV: 'test',
  STRAPI_TOKEN: '',
  WOMPI_ENVIRONMENT: 'sandbox',
  WOMPI_EVENTS_SECRET: 'events-concurrency-test-secret',
  WOMPI_INTEGRITY_SECRET: 'integrity-concurrency-test-secret',
  WOMPI_PRIVATE_KEY: 'prv_test_concurrency',
  WOMPI_PUBLIC_KEY: 'pub_test_concurrency',
});

const strapi = createHttpServer(async (request, response) => {
  const requestUrl = new URL(request.url, 'http://127.0.0.1');
  const send = (status, body) => {
    response.writeHead(status, { 'Content-Type': 'application/json' });
    response.end(JSON.stringify(body));
  };

  if (request.method === 'GET' && requestUrl.pathname === '/api/pagos') {
    const key = requestUrl.searchParams.get('filters[idempotency_key][$eq]');
    if (initialLookupCount < 2) {
      initialLookupCount += 1;
      if (initialLookupCount === 2) releaseInitialLookups();
      await initialLookupsReady;
    }
    const row = paymentRows.get(key);
    send(200, { data: row ? [row] : [], meta: { pagination: { total: row ? 1 : 0 } } });
    return;
  }

  if (request.method === 'POST' && requestUrl.pathname === '/api/pagos') {
    let body = '';
    for await (const chunk of request) body += chunk;
    const data = JSON.parse(body).data;
    createCount += 1;
    if (paymentRows.has(data.idempotency_key)) {
      send(409, { error: { message: 'Unique constraint violation' } });
      return;
    }
    const row = { ...data, documentId: `payment-doc-${createCount}` };
    paymentRows.set(data.idempotency_key, row);
    send(201, { data: row });
    return;
  }

  if (request.method === 'PUT' && requestUrl.pathname.startsWith('/api/pagos/payment-doc-')) {
    let body = '';
    for await (const chunk of request) body += chunk;
    const update = JSON.parse(body).data;
    updateCount += 1;
    const key = [...paymentRows.keys()].find((candidate) =>
      paymentRows.get(candidate)?.documentId === requestUrl.pathname.slice('/api/pagos/'.length),
    );
    const row = paymentRows.get(key);
    const updated = { ...row, ...update };
    paymentRows.set(key, updated);
    send(200, { data: updated });
    return;
  }

  send(404, { error: 'not found' });
});

await new Promise((resolve) => strapi.listen(0, '127.0.0.1', resolve));
const address = strapi.address();
if (!address || typeof address === 'string') throw new Error('No se pudo abrir el Strapi de prueba.');
process.env.STRAPI_URL = `http://127.0.0.1:${address.port}`;

const vite = await createViteServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});
const { POST } = await vite.ssrLoadModule('/src/pages/api/pagos/intentos.ts');
const { signServiceRequest } = await vite.ssrLoadModule('/src/lib/payment-intents.ts');

after(async () => {
  await vite.close();
  await new Promise((resolve) => strapi.close(resolve));
  for (const key of envKeys) {
    const value = previousEnv.get(key);
    if (value === undefined) delete process.env[key];
    else process.env[key] = value;
  }
});

function signedRequest(payload) {
  const rawBody = JSON.stringify(payload);
  const timestamp = String(Math.floor(Date.now() / 1000));
  return new Request('http://reservas.local/api/pagos/intentos', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-iwagranja-timestamp': timestamp,
      'x-iwagranja-signature': signServiceRequest(rawBody, timestamp, apiSecret),
    },
    body: rawBody,
  });
}

const selection = {
  sourceApp: 'iwagranja',
  purpose: 'subscription',
  idempotencyKey: 'concurrency-key-20261120',
  reference: 'IWG-concurrency-key-20261120',
  amountInCents: 1990000,
  currency: 'COP',
  description: 'Plan Productor de prueba',
  returnUrl: 'http://127.0.0.1:62554/configuracion/plan?payment=return&reference=IWG-concurrency-key-20261120',
};

test('solicitudes simultáneas firmadas recuperan un único intento y el mismo checkout', async () => {
  const responses = await Promise.all([
    POST({ request: signedRequest(selection) }),
    POST({ request: signedRequest(selection) }),
  ]);
  const bodies = await Promise.all(responses.map((response) => response.json()));

  assert.deepEqual(responses.map((response) => response.status).sort(), [200, 201]);
  assert.equal(createCount, 2, 'ambas solicitudes compiten por insertar y solo una fila queda almacenada');
  assert.equal(paymentRows.size, 1);
  assert.ok(updateCount >= 1, 'el intento persistido debe incluir el enlace de pago');
  assert.equal(bodies[0].intentId, bodies[1].intentId);
  assert.equal(bodies[0].reference, bodies[1].reference);
  assert.equal(bodies[0].checkoutUrl, bodies[1].checkoutUrl);
  assert.match(bodies[0].checkoutUrl, /^https:\/\/checkout\.wompi\.co\/p\//);
});

test('un reintento recupera el intento creado cuando se pierde la primera respuesta', async () => {
  const retrySelection = {
    ...selection,
    idempotencyKey: 'lost-response-key-20261120',
    reference: 'IWG-lost-response-key-20261120',
  };

  await POST({ request: signedRequest(retrySelection) });
  const retryResponse = await POST({ request: signedRequest(retrySelection) });
  const retryBody = await retryResponse.json();
  const stored = paymentRows.get(`iwagranja:${retrySelection.idempotencyKey}`);

  assert.equal(retryResponse.status, 200);
  assert.equal(paymentRows.size, 2);
  assert.equal(createCount, 3, 'el reintento recupera el pago y no vuelve a insertarlo');
  assert.equal(retryBody.reference, retrySelection.reference);
  assert.equal(retryBody.intentId, stored.documentId);
  assert.equal(retryBody.checkoutUrl, stored.datos_transaccion.checkout.checkout_url);
});
