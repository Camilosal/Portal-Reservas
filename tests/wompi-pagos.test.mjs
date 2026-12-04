import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

const cacheDir = await mkdtemp(join(tmpdir(), 'iwage-reservas-wompi-test-'));
const server = await createServer({
  cacheDir,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

const wompi = await server.ssrLoadModule('/src/lib/wompi.ts');

after(async () => {
  await server.close();
  await rm(cacheDir, { recursive: true, force: true });
});

test('autodetecta ambiente Sandbox vs Producción por prefijo de llaves Wompi', () => {
  const testCfg = wompi.getWompiConfig({
    publicKey: 'pub_test_abc123',
    privateKey: 'prv_test_xyz789',
    integritySecret: 'test_integrity_123',
    eventsSecret: 'test_events_123',
  });
  assert.equal(testCfg.sandbox, true);
  assert.equal(testCfg.apiBaseUrl, 'https://sandbox.wompi.co/v1');

  const prodCfg = wompi.getWompiConfig({
    publicKey: 'pub_prod_abc123',
    privateKey: 'prv_prod_xyz789',
    integritySecret: 'prod_integrity_123',
    eventsSecret: 'prod_events_123',
  });
  assert.equal(prodCfg.sandbox, false);
  assert.equal(prodCfg.apiBaseUrl, 'https://production.wompi.co/v1');
});

test('WOMPI_ONLINE_ENABLED permite apagar pagos públicos sin afectar la prueba de firma', () => {
  const previous = process.env.WOMPI_ONLINE_ENABLED;
  try {
    process.env.WOMPI_ONLINE_ENABLED = 'false';
    assert.equal(wompi.isWompiOnlineEnabled(), false);
    process.env.WOMPI_ONLINE_ENABLED = 'true';
    assert.equal(wompi.isWompiOnlineEnabled(), true);
  } finally {
    if (previous === undefined) delete process.env.WOMPI_ONLINE_ENABLED;
    else process.env.WOMPI_ONLINE_ENABLED = previous;
  }
});

test('requiere el secreto de eventos para considerar operativo el checkout y separa ambientes', () => {
  assert.equal(wompi.isWompiConfigured({ publicKey: 'pub_test_x', privateKey: '', integritySecret: 'int_x', eventsSecret: 'evt_x', checkoutUrl: '', sandbox: true, apiBaseUrl: '' }), false);
  assert.equal(wompi.isWompiConfigured({ publicKey: 'pub_test_x', privateKey: 'prv_test_x', integritySecret: 'int_x', eventsSecret: 'evt_x', checkoutUrl: '', sandbox: true, apiBaseUrl: '' }), true);
  assert.equal(wompi.wompiEventEnvironmentMatches('test', true), true);
  assert.equal(wompi.wompiEventEnvironmentMatches('prod', true), false);
  assert.equal(wompi.wompiEventEnvironmentMatches('prod', false), true);
  assert.equal(wompi.wompiEventEnvironmentMatches('test', false), false);
});

test('computeWompiIntegritySignature calcula SHA-256 exacto con y sin expirationTime', () => {
  const secret = 'test_integrity_secret_001';
  const expectedNoExp = createHash('sha256')
    .update(`ORD-12345678${15000000}COP${secret}`)
    .digest('hex');
  const actualNoExp = wompi.computeWompiIntegritySignature({
    reference: 'ORD-12345678',
    amountInCents: 15000000,
    currency: 'COP',
    integritySecret: secret,
  });
  assert.equal(actualNoExp, expectedNoExp);

  const exp = '2026-12-31T23:59:59.000Z';
  const expectedWithExp = createHash('sha256')
    .update(`ORD-12345678${15000000}COP${exp}${secret}`)
    .digest('hex');
  const actualWithExp = wompi.computeWompiIntegritySignature({
    reference: 'ORD-12345678',
    amountInCents: 15000000,
    currency: 'COP',
    expirationTime: exp,
    integritySecret: secret,
  });
  assert.equal(actualWithExp, expectedWithExp);
});

test('createWompiCheckout genera URL firmada, normaliza teléfono y falla si faltan llaves', () => {
  assert.throws(
    () =>
      wompi.createWompiCheckout(
        { reference: 'ORD-NOKEYS', amountCop: 50000 },
        { publicKey: '', integritySecret: '' },
      ),
    /Wompi no está configurado/i,
  );

  const res = wompi.createWompiCheckout(
    {
      reference: 'ORD-ABC12345',
      amountCop: 125000,
      currency: 'COP',
      redirectUrl: 'https://reservas.iwage.co/api/pagos/callback',
      expirationTime: '2026-12-01T18:00:00.000Z',
      customer: {
        email: 'cliente@ejemplo.co',
        fullName: 'María López',
        phoneNumber: '+57 302 669 3366',
      },
    },
    {
      publicKey: 'pub_test_demo',
      privateKey: 'prv_test_demo',
      integritySecret: 'int_secret_demo',
      eventsSecret: 'events_secret_demo',
    },
  );

  assert.equal(res.pasarela, 'wompi');
  assert.equal(res.sandbox, true);
  assert.equal(res.amount_in_cents, 12500000);

  const parsed = new URL(res.checkout_url);
  assert.equal(`${parsed.origin}${parsed.pathname}`, 'https://checkout.wompi.co/p/');
  assert.equal(parsed.searchParams.get('public-key'), 'pub_test_demo');
  assert.equal(parsed.searchParams.get('currency'), 'COP');
  assert.equal(parsed.searchParams.get('amount-in-cents'), '12500000');
  assert.equal(parsed.searchParams.get('reference'), 'ORD-ABC12345');
  assert.equal(parsed.searchParams.get('signature:integrity'), res.signature_integrity);
  assert.equal(parsed.searchParams.get('redirect-url'), 'https://reservas.iwage.co/api/pagos/callback');
  assert.equal(parsed.searchParams.get('expiration-time'), '2026-12-01T18:00:00.000Z');
  assert.equal(parsed.searchParams.get('customer-data:email'), 'cliente@ejemplo.co');
  assert.equal(parsed.searchParams.get('customer-data:full-name'), 'María López');
  assert.equal(parsed.searchParams.get('customer-data:phone-number'), '3026693366');
  assert.equal(parsed.searchParams.get('customer-data:phone-number-prefix'), '+57');
});

test('verifyWompiEventSignature valida checksum SHA-256 dinámico, rechaza alteraciones y falla cerrado sin secreto', () => {
  const eventsSecret = 'test_events_secret_xyz';
  const payload = {
    event: 'transaction.updated',
    data: {
      transaction: {
        id: '12045-1700000000-99999',
        amount_in_cents: 12500000,
        reference: 'ORD-ABC12345',
        customer_email: 'cliente@ejemplo.co',
        currency: 'COP',
        payment_method_type: 'NEQUI',
        status: 'APPROVED',
      },
    },
    sent_at: '2026-11-19T01:40:00.000Z',
    timestamp: 1700000100,
    signature: {
      properties: ['transaction.id', 'transaction.status', 'transaction.amount_in_cents'],
      checksum: '',
    },
  };

  const validChecksum = createHash('sha256')
    .update(`12045-1700000000-99999APPROVED12500000${payload.timestamp}${eventsSecret}`)
    .digest('hex');

  // Válido en header aunque body venga vacío
  assert.equal(wompi.verifyWompiEventSignature(payload, validChecksum, eventsSecret), true);

  // Válido en body signature.checksum sin header
  const payloadWithBodyChecksum = {
    ...payload,
    signature: { ...payload.signature, checksum: validChecksum },
  };
  assert.equal(wompi.verifyWompiEventSignature(payloadWithBodyChecksum, null, eventsSecret), true);

  // Rechaza alteración de monto o estado
  const tampered = structuredClone(payloadWithBodyChecksum);
  tampered.data.transaction.amount_in_cents = 100;
  assert.equal(wompi.verifyWompiEventSignature(tampered, validChecksum, eventsSecret), false);

  // Fail-closed cuando no hay secreto configurado
  assert.equal(wompi.verifyWompiEventSignature(payloadWithBodyChecksum, validChecksum, ''), false);

  const parsed = wompi.parseWompiTransactionEvent(payload);
  assert.equal(parsed.eventType, 'transaction.updated');
  assert.equal(parsed.transactionId, '12045-1700000000-99999');
  assert.equal(parsed.reference, 'ORD-ABC12345');
  assert.equal(parsed.status, 'APPROVED');
  assert.equal(parsed.amountInCents, 12500000);
  assert.equal(parsed.paymentMethodType, 'NEQUI');
});

test('voidWompiTransaction llama /v1/transactions/:id/void con Bearer prv_ y detalla error 422', async () => {
  const calls = [];
  const okFetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method, headers: init?.headers });
    return new Response(JSON.stringify({ data: { id: 'tx-99', status: 'VOIDED' } }), { status: 200 });
  };

  const voided = await wompi.voidWompiTransaction(
    'tx-99',
    { publicKey: 'pub_prod_123', privateKey: 'prv_prod_secret' },
    okFetch,
  );
  assert.equal(voided.status, 'VOIDED');
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, 'https://production.wompi.co/v1/transactions/tx-99/void');
  assert.equal(calls[0].method, 'POST');
  assert.equal(calls[0].headers.Authorization, 'Bearer prv_prod_secret');

  const failFetch = async () =>
    new Response(JSON.stringify({ error: { reason: 'Transaction cannot be voided' } }), { status: 422 });
  await assert.rejects(
    () =>
      wompi.voidWompiTransaction(
        'tx-pse',
        { publicKey: 'pub_test_123', privateKey: 'prv_test_secret' },
        failFetch,
      ),
    /Wompi no permitió anular automáticamente.*Transaction cannot be voided/i,
  );
});
