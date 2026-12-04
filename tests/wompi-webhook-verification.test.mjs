import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { tmpdir } from 'node:os';

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const { createServer: createViteServer } = await import(pathToFileURL(join(appRoot, 'node_modules/vite/dist/node/index.js')));

for (const [prefix, interrupted] of [['ORD', false], ['RSV', false], ['ORD', true], ['RSV', true]]) {
  const description = interrupted ? 'recupera una confirmación interrumpida' : 'usa la referencia canónica';
  test(`el webhook ${description} para ${prefix} y preserva la idempotencia`, async () => {
    const eventSecret = 'webhook-verification-test-secret';
    const transactionId = 'tx-authoritative-001';
    const canonicalReference = `${prefix}-CANONICAL-001`;
    const transaction = {
      id: transactionId,
      reference: canonicalReference,
      status: 'APPROVED',
      amount_in_cents: 120000,
      currency: 'COP',
      payment_method_type: 'CARD',
      finalized_at: '2026-11-20T12:00:00.000Z',
    };
    const reservation = {
      documentId: prefix === 'ORD' ? 'reservation-in-order' : 'reservation-direct',
      estado: 'pendiente_pago',
    };
    let interruptNextReservation = interrupted;
    let payment = {
      documentId: 'payment-canonical-001',
      reference_id: canonicalReference,
      estado: 'pendiente',
      monto: 1200,
      moneda: 'COP',
      reserva: prefix === 'RSV' ? reservation : null,
      orden: prefix === 'ORD' ? {
        documentId: 'order-linked',
        estado: 'pendiente_pago',
        reservas: [reservation],
      } : null,
    };
    const lookedUpReferences = [];
    const updates = [];
    const confirmations = [];
    const originalFetch = globalThis.fetch;
    const envKeys = [
      'STRAPI_URL',
      'STRAPI_TOKEN',
      'WOMPI_PUBLIC_KEY',
      'WOMPI_PRIVATE_KEY',
      'WOMPI_INTEGRITY_SECRET',
      'WOMPI_EVENTS_SECRET',
      'WOMPI_CHECKOUT_URL',
      'N8N_RESERVA_WEBHOOK_URL',
    ];
    const previousEnv = new Map(envKeys.map((key) => [key, process.env[key]]));
    let serverStarted = false;
    let vite;

    const strapi = createHttpServer(async (request, response) => {
      const requestUrl = new URL(request.url, 'http://127.0.0.1');
      const send = (status, body) => {
        response.writeHead(status, { 'Content-Type': 'application/json' });
        response.end(JSON.stringify(body));
      };

      if (request.method === 'GET' && requestUrl.pathname === '/api/pagos') {
        const reference = requestUrl.searchParams.get('filters[reference_id][$eq]');
        const wompiTransactionId = requestUrl.searchParams.get('filters[wompi_transaction_id][$eq]');
        if (reference) lookedUpReferences.push(reference);
        send(200, { data: reference === canonicalReference || wompiTransactionId === transactionId ? [payment] : [] });
        return;
      }

      if (request.method === 'PUT' && requestUrl.pathname === '/api/pagos/payment-canonical-001') {
        let raw = '';
        for await (const chunk of request) raw += chunk;
        const data = JSON.parse(raw).data;
        updates.push(data);
        payment = { ...payment, ...data };
        send(200, { data: payment });
        return;
      }

      if (request.method === 'PUT' && /^\/api\/(ordenes|reservas)\//.test(requestUrl.pathname)) {
        let raw = '';
        for await (const chunk of request) raw += chunk;
        const data = JSON.parse(raw).data;
        if (requestUrl.pathname.startsWith('/api/reservas/') && interruptNextReservation) {
          interruptNextReservation = false;
          send(503, { error: 'Interrupción de prueba' });
          return;
        }
        const target = requestUrl.pathname.startsWith('/api/reservas/') ? reservation : payment.orden;
        Object.assign(target, data);
        confirmations.push({ path: requestUrl.pathname, ...data });
        send(200, { data });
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
        STRAPI_URL: 'http://127.0.0.1:' + address.port,
        STRAPI_TOKEN: '',
        WOMPI_PUBLIC_KEY: 'pub_test_webhook',
        WOMPI_PRIVATE_KEY: 'prv_test_webhook',
        WOMPI_INTEGRITY_SECRET: 'integrity-test-secret',
        WOMPI_EVENTS_SECRET: eventSecret,
        WOMPI_CHECKOUT_URL: 'https://checkout.wompi.co/p/',
        N8N_RESERVA_WEBHOOK_URL: '',
      });

      globalThis.fetch = async (input, init) => {
        const url = String(input);
        if (url === 'https://sandbox.wompi.co/v1/transactions/' + transactionId) {
          assert.equal(init?.method, 'GET');
          assert.equal(init?.headers?.Authorization, 'Bearer prv_test_webhook');
          return new Response(JSON.stringify({ data: transaction }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        return originalFetch(input, init);
      };

      vite = await createViteServer({
        root: appRoot,
        cacheDir: join(tmpdir(), `reservas-webhook-verification-${process.pid}-${prefix}-${interrupted}`),
        server: { middlewareMode: true },
        appType: 'custom',
        logLevel: 'silent',
      });
      const { POST } = await vite.ssrLoadModule('/src/pages/api/pagos/webhook.ts');
      const timestamp = 1795176000;
      const payload = {
        event: 'transaction.updated',
        data: {
          transaction: {
            id: transactionId,
            status: 'APPROVED',
            amount_in_cents: 120000,
            // Wompi's checksum properties below do not include this field.
            reference: 'ORD-ATTACKER-CONTROLLED',
            currency: 'USD',
          },
        },
        environment: 'test',
        timestamp,
        signature: {
          properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'],
          checksum: '',
        },
      };
      const checksum = createHash('sha256')
        .update(transactionId + 'APPROVED120000' + timestamp + eventSecret)
        .digest('hex');
      payload.signature.checksum = checksum;

      const dispatch = () => POST({
        request: new Request('http://reservas.local/api/pagos/webhook', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'x-event-checksum': checksum },
          body: JSON.stringify(payload),
        }),
      });
      if (interrupted) {
        assert.equal((await dispatch()).status, 500);
        assert.equal(payment.estado, 'aprobado');
        assert.equal(reservation.estado, 'pendiente_pago');
      }
      const response = await dispatch();
      const responseBody = await response.json();

      assert.equal(response.status, 200, JSON.stringify(responseBody));
      assert.deepEqual(lookedUpReferences, interrupted ? [canonicalReference, canonicalReference] : [canonicalReference]);
      assert.equal(payment.estado, 'aprobado');
      assert.equal(payment.wompi_transaction_id, transactionId);
      assert.equal(payment.metodo_pago, 'card');
      assert.equal(updates.length, 1);
      assert.equal(updates[0].webhook_payload.data.transaction.reference, 'ORD-ATTACKER-CONTROLLED');
      const expectedPaths = prefix === 'ORD'
        ? ['/api/ordenes/order-linked', '/api/reservas/reservation-in-order']
        : ['/api/reservas/reservation-direct'];
      const expectedConfirmations = expectedPaths.map((path) => ({
        path,
        estado: 'confirmada',
        confirmada_en: transaction.finalized_at,
      }));
      assert.deepEqual(confirmations, expectedConfirmations);

      const replay = await dispatch();
      assert.equal(replay.status, 200);
      assert.equal((await replay.json()).idempotent, true);
      assert.equal(updates.length, 1);
      assert.deepEqual(confirmations, expectedConfirmations);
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
}
