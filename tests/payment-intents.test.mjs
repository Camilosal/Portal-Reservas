import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'vite';

const server = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});
const intents = await server.ssrLoadModule('/src/lib/payment-intents.ts');
const results = await server.ssrLoadModule('/src/lib/iwagranja-payment-results.ts');
const retryLock = await server.ssrLoadModule('/src/lib/payment-retry-lock.ts');
const retryWorker = await import('../scripts/payment-result-retry-worker.mjs');

after(async () => {
  await server.close();
});

test('la firma server-to-server vincula cuerpo y timestamp y vence tras cinco minutos', () => {
  const body = JSON.stringify({ sourceApp: 'iwagranja', purpose: 'subscription', reference: 'IWG-12345678' });
  const timestamp = '1731500123';
  const secret = 'local-test-service-secret';
  const signature = intents.signServiceRequest(body, timestamp, secret);

  assert.equal(intents.verifyServiceRequestSignature({
    rawBody: body,
    timestamp,
    signature,
    secret,
    nowSeconds: Number(timestamp) + 60,
  }), true);
  assert.equal(intents.verifyServiceRequestSignature({
    rawBody: `${body} `,
    timestamp,
    signature,
    secret,
    nowSeconds: Number(timestamp) + 60,
  }), false);
  assert.equal(intents.verifyServiceRequestSignature({
    rawBody: body,
    timestamp,
    signature,
    secret,
    nowSeconds: Number(timestamp) + 301,
  }), false);
  assert.equal(intents.verifyServiceRequestSignature({ rawBody: body, timestamp, signature, secret: '' }), false);
});

test('la referencia de IwaGranja queda ligada a su clave de idempotencia', () => {
  assert.equal(intents.isReferenceForIdempotencyKey('IWG-12345678', '12345678'), true);
  assert.equal(intents.isReferenceForIdempotencyKey('IWG-87654321', '12345678'), false);
  assert.equal(intents.isReferenceForIdempotencyKey('IWG-12345678', null), false);
});

test('acepta solo direcciones de retorno de orígenes autorizados', () => {
  assert.equal(
    intents.resolveAllowedReturnUrl('https://biocorral.iwage.co/planes?reference=IWG-12345678', ['https://biocorral.iwage.co']),
    'https://biocorral.iwage.co/planes?reference=IWG-12345678',
  );
  assert.equal(intents.resolveAllowedReturnUrl('https://evil.example/steal', ['https://biocorral.iwage.co']), null);
  assert.equal(intents.resolveAllowedReturnUrl('javascript:alert(1)', ['https://biocorral.iwage.co']), null);
  assert.equal(intents.resolveAllowedReturnUrl('http://localhost:62554/planes', ['http://localhost:62554']), 'http://localhost:62554/planes');
});

test('el retorno IwaGranja valida origen, ruta y referencia antes de añadir el ID de transacción', () => {
  const allowed = ['https://biocorral.iwage.co'];
  const valid = intents.buildIwaGranjaReturnUrl(
    'https://biocorral.iwage.co/configuracion/plan?payment=return&reference=IWG-12345678',
    'IWG-12345678',
    'tx-123',
    allowed,
  );
  const parsed = new URL(valid);
  assert.equal(parsed.origin, 'https://biocorral.iwage.co');
  assert.equal(parsed.pathname, '/configuracion/plan');
  assert.equal(parsed.searchParams.get('reference'), 'IWG-12345678');
  assert.equal(parsed.searchParams.get('transactionId'), 'tx-123');
  assert.equal(intents.buildIwaGranjaReturnUrl(
    'https://evil.example/configuracion/plan?payment=return&reference=IWG-12345678',
    'IWG-12345678', 'tx-123', allowed,
  ), null);
  assert.equal(intents.buildIwaGranjaReturnUrl(
    'https://biocorral.iwage.co/configuracion/plan?payment=return&reference=IWG-OTHER',
    'IWG-12345678', 'tx-123', allowed,
  ), null);
});

test('construye un retorno de reserva dentro de los orígenes permitidos', () => {
  const fallback = intents.buildIwaGranjaReturnFallback('IWG-12345678', 'tx-123', ['https://biocorral.iwage.co']);
  const parsed = new URL(fallback);
  assert.equal(parsed.origin, 'https://biocorral.iwage.co');
  assert.equal(parsed.searchParams.get('payment'), 'return');
  assert.equal(parsed.searchParams.get('reference'), 'IWG-12345678');
  assert.equal(parsed.searchParams.get('transactionId'), 'tx-123');
  assert.equal(intents.buildIwaGranjaReturnFallback('IWG-12345678', 'tx-123', []), null);
});

test('el evento de salida tiene ID estable y se entrega firmado con el cuerpo exacto', async () => {
  const transaction = {
    eventType: 'transaction.updated', transactionId: 'tx-456', reference: 'IWG-12345678', status: 'APPROVED',
    amountInCents: 1990000, currency: 'COP', paymentMethodType: 'PSE', paymentMethod: null,
    customerEmail: null, finalizedAt: '2026-11-20T10:00:00.000Z',
  };
  const event = results.createIwaGranjaPaymentResult(transaction, 'test');
  assert.equal(event.sourceApp, 'iwagranja');
  assert.equal(event.purpose, 'subscription');
  assert.equal(event.eventId, results.createIwaGranjaPaymentResult(transaction, 'test').eventId);

  const previousUrl = process.env.IWAGRANJA_PAYMENT_RESULT_URL;
  const previousSecret = process.env.IWAGRANJA_PAYMENT_RESULT_SECRET;
  process.env.IWAGRANJA_PAYMENT_RESULT_URL = 'https://biocorral.iwage.co/api/billing/reservas';
  process.env.IWAGRANJA_PAYMENT_RESULT_SECRET = 'result-secret-test';
  try {
    let sent;
    const delivery = await results.deliverIwaGranjaPaymentResult(event, async (url, init) => {
      sent = { url: String(url), init };
      return new Response(JSON.stringify({ ok: true, paymentStatus: 'approved', idempotent: false }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    });
    assert.equal(delivery.ok, true);
    assert.equal(sent.url, 'https://biocorral.iwage.co/api/billing/reservas');
    const rawBody = sent.init.body;
    const timestamp = sent.init.headers['x-reservas-timestamp'];
    // HMAC uses the same timestamp/body framing as the receiver.
    const { createHmac } = await import('node:crypto');
    assert.equal(sent.init.headers['x-reservas-signature'], createHmac('sha256', 'result-secret-test').update(`${timestamp}.${rawBody}`).digest('hex'));
    assert.equal(JSON.parse(rawBody).eventId, event.eventId);
    assert.equal(delivery.status, 200);
  } finally {
    if (previousUrl === undefined) delete process.env.IWAGRANJA_PAYMENT_RESULT_URL;
    else process.env.IWAGRANJA_PAYMENT_RESULT_URL = previousUrl;
    if (previousSecret === undefined) delete process.env.IWAGRANJA_PAYMENT_RESULT_SECRET;
    else process.env.IWAGRANJA_PAYMENT_RESULT_SECRET = previousSecret;
  }
});

test('el receptor confirma revisiones con una respuesta JSON estructurada', async () => {
  const result = await results.classifyIwaGranjaResponse(new Response(JSON.stringify({
    ok: true,
    reviewRequired: true,
    paymentStatus: 'approved',
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }));

  assert.equal(result.ok, true);
  assert.equal(result.classification, 'review_required');
  assert.equal(result.paymentStatus, 'approved');
});

test('una referencia desconocida requiere ventana de recuperación y no se confunde con una ruta 404', async () => {
  const unknownReference = await results.classifyIwaGranjaResponse(new Response(JSON.stringify({
    error: 'Pago no encontrado para la referencia enviada.',
  }), {
    status: 404,
    headers: { 'Content-Type': 'application/json' },
  }));
  const misconfiguredRoute = await results.classifyIwaGranjaResponse(new Response('<html>not found</html>', {
    status: 404,
    headers: { 'Content-Type': 'text/html' },
  }));

  assert.equal(unknownReference.classification, 'reference_unknown');
  assert.equal(misconfiguredRoute.classification, 'integration_error');
});

test('un HTTP 200 vacío o con JSON inesperado no se toma como entrega confirmada', async () => {
  const empty = await results.classifyIwaGranjaResponse(new Response(null, { status: 200 }));
  const malformedContract = await results.classifyIwaGranjaResponse(new Response(JSON.stringify({ ok: true }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  }));

  assert.equal(empty.ok, false);
  assert.equal(empty.classification, 'integration_error');
  assert.equal(malformedContract.ok, false);
  assert.equal(malformedContract.error, 'receiver_response_unexpected');
});

test('reintenta respuestas temporales del proxy aunque no traigan JSON', async () => {
  for (const response of [
    new Response(null, { status: 503 }),
    new Response('<html>Bad Gateway</html>', {
      status: 502,
      headers: { 'Content-Type': 'text/html' },
    }),
    new Response(null, { status: 429, headers: { 'Retry-After': '120' } }),
  ]) {
    const result = await results.classifyIwaGranjaResponse(response);
    assert.equal(result.classification, 'retryable');
    assert.equal(result.error, 'receiver_temporarily_unavailable');
    assert.equal(result.retryAfterMs, response.status === 429 ? 120_000 : null);
  }
});

test('respeta Retry-After únicamente cuando cabe en la ventana configurada', async () => {
  const accepted = await results.classifyIwaGranjaResponse(new Response(JSON.stringify({ error: 'busy' }), {
    status: 429,
    headers: { 'Content-Type': 'application/json', 'Retry-After': '120' },
  }), 1_000_000);
  const ignored = await results.classifyIwaGranjaResponse(new Response(JSON.stringify({ error: 'busy' }), {
    status: 429,
    headers: { 'Content-Type': 'application/json', 'Retry-After': '90000' },
  }), 1_000_000);

  assert.equal(accepted.retryAfterMs, 120_000);
  assert.equal(ignored.retryAfterMs, null);
});

test('el destino del callback de pago exige ruta y origen autorizados y bloquea HTTP en Producción', () => {
  const allowed = ['https://biocorral.iwage.co'];
  assert.equal(
    results.resolveIwaGranjaResultUrl('https://biocorral.iwage.co/api/billing/reservas', allowed, 'production')?.origin,
    'https://biocorral.iwage.co',
  );
  assert.equal(results.resolveIwaGranjaResultUrl('https://evil.example/api/billing/reservas', allowed, 'production'), null);
  assert.equal(results.resolveIwaGranjaResultUrl('https://biocorral.iwage.co/other', allowed, 'production'), null);
  assert.equal(results.resolveIwaGranjaResultUrl('https://biocorral.iwage.co/api/billing/reservas?next=https://evil.example', allowed, 'production'), null);
  assert.equal(results.resolveIwaGranjaResultUrl('http://localhost:3000/api/billing/reservas', ['http://localhost:3000'], 'production'), null);
  assert.equal(
    results.resolveIwaGranjaResultUrl('http://localhost:3000/api/billing/reservas', ['http://localhost:3000'], 'development')?.origin,
    'http://localhost:3000',
  );
});

test('el lease de reintentos evita workers simultáneos y libera solo su propio token', async () => {
  const calls = [];
  const fakeRedis = {
    async set(...args) {
      calls.push(['set', ...args]);
      return calls.filter(([command]) => command === 'set').length === 1 ? 'OK' : null;
    },
    async eval(...args) { calls.push(['eval', ...args]); return 1; },
  };

  const release = await retryLock.acquirePaymentRetryLock(fakeRedis, 'payment-retry-test', 60, 'lease-token-1');
  const competingRun = await retryLock.acquirePaymentRetryLock(fakeRedis, 'payment-retry-test', 60, 'lease-token-2');
  assert.equal(typeof release, 'function');
  assert.equal(competingRun, null);
  await release();
  await release();

  assert.deepEqual(calls[0], ['set', 'payment-retry-test', 'lease-token-1', 'EX', 60, 'NX']);
  assert.equal(calls.filter(([command]) => command === 'eval').length, 1);
  assert.equal(calls.find(([command]) => command === 'eval')[4], 'lease-token-1');
});

test('el scheduler solo llama la ruta autenticada de reintentos y trata 202 como respuesta válida', async () => {
  let sent;
  const result = await retryWorker.triggerPaymentResultRetry({
    endpoint: 'http://reservas_app:4326/api/pagos/reintentar-resultados',
    secret: 'worker-secret-test',
    runtimeEnvironment: 'production',
    fetcher: async (url, init) => {
      sent = { url: String(url), init };
      return new Response(JSON.stringify({ inspected: 0, delivered: 0, failed: 0, skipped: 0, alreadyRunning: true }), {
        status: 202,
        headers: { 'Content-Type': 'application/json' },
      });
    },
  });
  assert.equal(result.ok, true);
  assert.equal(result.status, 202);
  assert.equal(sent.url, 'http://reservas_app:4326/api/pagos/reintentar-resultados');
  assert.equal(sent.init.headers.Authorization, 'Bearer worker-secret-test');

  const blocked = await retryWorker.triggerPaymentResultRetry({
    endpoint: 'http://evil.example/api/pagos/reintentar-resultados',
    secret: 'worker-secret-test',
    runtimeEnvironment: 'production',
    fetcher: async () => { throw new Error('no debe llamarse'); },
  });
  assert.deepEqual(blocked, { ok: false, status: 503, reason: 'endpoint_invalid', payload: null });
});

test('el scheduler no acepta HTTP 200 con HTML o JSON sin reporte de trabajo', async () => {
  const html = await retryWorker.triggerPaymentResultRetry({
    endpoint: 'http://reservas_app:4326/api/pagos/reintentar-resultados',
    secret: 'worker-secret-test',
    runtimeEnvironment: 'production',
    fetcher: async () => new Response('<html>ok</html>', { status: 200, headers: { 'Content-Type': 'text/html' } }),
  });
  const invalidJson = await retryWorker.triggerPaymentResultRetry({
    endpoint: 'http://reservas_app:4326/api/pagos/reintentar-resultados',
    secret: 'worker-secret-test',
    runtimeEnvironment: 'production',
    fetcher: async () => new Response(JSON.stringify({ ok: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    }),
  });

  assert.equal(html.reason, 'retry_endpoint_unexpected_response');
  assert.equal(invalidJson.reason, 'retry_endpoint_unexpected_response');
});

test('el scheduler repite por intervalo y se detiene al recibir SIGTERM', async () => {
  const controller = new AbortController();
  let runs = 0;
  let logged = 0;
  await retryWorker.runPaymentResultRetryScheduler({
    signal: controller.signal,
    intervalMs: 0,
    runOnce: async () => {
      runs += 1;
      if (runs === 2) controller.abort();
      return { ok: true, status: 202, payload: { alreadyRunning: true } };
    },
    logger: { info: () => { logged += 1; }, warn: () => {} },
  });
  assert.equal(runs, 2);
  assert.equal(logged, 2);
});
