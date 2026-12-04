import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const strapiRoot = join(appRoot, 'strapi');
const databaseUrl = process.env.RESERVAS_TEST_DATABASE_URL;
const PAYMENT_UID = 'api::pago.pago';
const EVENT_UID = 'api::pago-evento.pago-evento';

function createEvent(reference, providerTransactionId, status, amountInCents = 99_000) {
  const eventId = `wompi_${createHash('sha256')
    .update([reference, providerTransactionId, status].join(':'))
    .digest('hex')}`;
  return {
    eventId,
    sourceApp: 'iwagranja',
    purpose: 'subscription',
    reference,
    provider: 'wompi',
    providerTransactionId,
    status,
    amountInCents,
    currency: 'COP',
    paidAt: status === 'APPROVED' ? '2026-11-28T20:00:00.000Z' : null,
    environment: 'test',
  };
}

function createContext(body) {
  return {
    request: { body },
    params: {},
    badRequest(message) {
      this.status = 400;
      this.body = { error: message };
    },
    notFound(message) {
      this.status = 404;
      this.body = { error: message };
    },
  };
}

test('Strapi y PostgreSQL conservan atomicidad, idempotencia y orden del outbox IWG', {
  skip: !databaseUrl,
}, async () => {
  const target = new URL(databaseUrl);
  assert.ok(
    ['127.0.0.1', 'localhost', '::1'].includes(target.hostname),
    'la DB de integración debe ser local',
  );
  const databaseName = decodeURIComponent(target.pathname.replace(/^\//, ''));
  assert.match(databaseName, /test/i, 'la DB de integración debe tener nombre de prueba');

  const envKeys = [
    'ADMIN_JWT_SECRET',
    'API_TOKEN_SALT',
    'APP_KEYS',
    'DATABASE_HOST',
    'DATABASE_NAME',
    'DATABASE_PASSWORD',
    'DATABASE_POOL_MAX',
    'DATABASE_POOL_MIN',
    'DATABASE_PORT',
    'DATABASE_SSL',
    'DATABASE_USERNAME',
    'ENCRYPTION_KEY',
    'HOST',
    'JWT_SECRET',
    'NODE_ENV',
    'PORT',
    'STRAPI_TELEMETRY_DISABLED',
    'TRANSFER_TOKEN_SALT',
  ];
  const previousEnv = new Map(envKeys.map((key) => [key, process.env[key]]));
  let strapi;

  try {
    Object.assign(process.env, {
      ADMIN_JWT_SECRET: 'r3-test-admin-jwt-secret',
      API_TOKEN_SALT: 'r3-test-api-token-salt',
      APP_KEYS: 'r3-test-key-a,r3-test-key-b',
      DATABASE_HOST: target.hostname,
      DATABASE_NAME: databaseName,
      DATABASE_PASSWORD: decodeURIComponent(target.password),
      DATABASE_POOL_MAX: '10',
      DATABASE_POOL_MIN: '0',
      DATABASE_PORT: target.port || '5432',
      DATABASE_SSL: 'false',
      DATABASE_USERNAME: decodeURIComponent(target.username || 'postgres'),
      ENCRYPTION_KEY: 'r3-test-encryption-key',
      HOST: '127.0.0.1',
      JWT_SECRET: 'r3-test-jwt-secret',
      NODE_ENV: 'test',
      PORT: '1337',
      STRAPI_TELEMETRY_DISABLED: 'true',
      TRANSFER_TOKEN_SALT: 'r3-test-transfer-token-salt',
    });

    const strapiRequire = createRequire(join(strapiRoot, 'package.json'));
    const { createStrapi } = strapiRequire('@strapi/strapi');
    strapi = createStrapi({ appDir: strapiRoot, distDir: join(strapiRoot, 'dist') });
    await strapi.load();

    const controller = strapi.controller(EVENT_UID);
    const invoke = async (method, body) => {
      const ctx = createContext(body);
      await controller[method](ctx);
      return ctx;
    };
    const token = randomUUID();
    const reference = `IWG-${token}`;
    const providerTransactionId = `tx-r3-${token}`;
    const payment = await strapi.documents(PAYMENT_UID).create({
      data: {
        reference_id: reference,
        source_app: 'iwagranja',
        purpose: 'subscription',
        environment: 'test',
        monto: 990,
        moneda: 'COP',
        pasarela: 'wompi',
        estado: 'pendiente',
      },
    });
    const approved = createEvent(reference, providerTransactionId, 'APPROVED');
    const pending = createEvent(reference, providerTransactionId, 'PENDING');

    const concurrentResults = await Promise.all([
      invoke('processWompiResult', { event: approved }),
      invoke('processWompiResult', { event: approved }),
      invoke('processWompiResult', { event: pending }),
    ]);
    assert.ok(concurrentResults.every((ctx) => ctx.status === 200));
    assert.equal(concurrentResults.filter((ctx) => ctx.body.eventId === approved.eventId && ctx.body.duplicate).length, 1);
    assert.equal(concurrentResults.filter((ctx) => ctx.body.eventId === approved.eventId && !ctx.body.duplicate).length, 1);

    const paymentAfterConcurrentEvents = await strapi.documents(PAYMENT_UID).findOne({
      documentId: payment.documentId,
    });
    assert.equal(paymentAfterConcurrentEvents.estado, 'aprobado');
    assert.equal(paymentAfterConcurrentEvents.wompi_transaction_id, providerTransactionId);

    const eventRows = await strapi.db.connection('pago_eventos')
      .whereIn('event_id', [approved.eventId, pending.eventId])
      .select('event_id', 'delivery_status', 'event_payload');
    assert.equal(eventRows.length, 2, 'cada estado recibido conserva su evento durable');

    const lateDeclined = createEvent(reference, providerTransactionId, 'DECLINED');
    const caseKey = `${lateDeclined.eventId}:conflicting_terminal_status`;
    const identifier = randomUUID().replaceAll('-', '');
    const functionName = `r3_reject_review_fn_${identifier}`;
    const triggerName = `r3_reject_review_${identifier}`;
    const safeCaseKey = caseKey.replaceAll("'", "''");
    const connection = strapi.db.connection;
    let triggerInstalled = false;

    try {
      await connection.raw(`
        CREATE FUNCTION public.${functionName}() RETURNS trigger
        LANGUAGE plpgsql AS $$
        BEGIN
          IF NEW.case_key = '${safeCaseKey}' THEN
            RAISE EXCEPTION 'synthetic R3 transaction rollback probe' USING ERRCODE = 'P0001';
          END IF;
          RETURN NEW;
        END;
        $$
      `);
      await connection.raw(`
        CREATE TRIGGER ${triggerName}
        BEFORE INSERT ON pago_revisiones
        FOR EACH ROW EXECUTE FUNCTION public.${functionName}()
      `);
      triggerInstalled = true;

      await assert.rejects(
        invoke('processWompiResult', { event: lateDeclined }),
        /synthetic R3 transaction rollback probe/,
      );
    } finally {
      if (triggerInstalled) {
        await connection.raw(`DROP TRIGGER IF EXISTS ${triggerName} ON pago_revisiones`);
      }
      await connection.raw(`DROP FUNCTION IF EXISTS public.${functionName}()`);
    }

    const rolledBackEvent = await connection('pago_eventos')
      .where({ event_id: lateDeclined.eventId })
      .first();
    const rolledBackCase = await connection('pago_revisiones')
      .where({ case_key: caseKey })
      .first();
    assert.equal(rolledBackEvent, undefined, 'evento y revisión revierten juntos si falla su persistencia');
    assert.equal(rolledBackCase, undefined);

    const declinedResults = await Promise.all([
      invoke('processWompiResult', { event: lateDeclined }),
      invoke('processWompiResult', { event: lateDeclined }),
    ]);
    assert.equal(declinedResults.filter((ctx) => ctx.body.duplicate).length, 1);
    assert.ok(declinedResults.every((ctx) => ctx.body.reviewRequired));

    const persistedDeclined = await connection('pago_eventos')
      .where({ event_id: lateDeclined.eventId })
      .first();
    const persistedReview = await connection('pago_revisiones')
      .where({ case_key: caseKey })
      .first();
    assert.equal(persistedDeclined.delivery_status, 'review');
    assert.equal(persistedReview.reason_code, 'conflicting_terminal_status');

    const paymentAfterConflict = await strapi.documents(PAYMENT_UID).findOne({
      documentId: payment.documentId,
    });
    assert.equal(paymentAfterConflict.estado, 'aprobado', 'un DECLINED tardío no revierte una aprobación');

    const claimResults = await Promise.all([
      invoke('claimDue', { eventId: approved.eventId, claimTokenPrefix: 'r3-test-worker-a' }),
      invoke('claimDue', { eventId: approved.eventId, claimTokenPrefix: 'r3-test-worker-b' }),
    ]);
    const claims = claimResults.flatMap((ctx) => ctx.body.items);
    assert.equal(claims.length, 1, 'workers concurrentes obtienen un solo lease para el mismo evento');

    const delivery = {
      classification: 'accepted',
      status: 200,
      error: null,
      retryAfterMs: null,
      paymentStatus: 'approved',
    };
    const completed = await invoke('completeDelivery', {
      eventDocumentId: claims[0].eventDocumentId,
      claimToken: claims[0].claimToken,
      delivery,
    });
    assert.deepEqual(completed.body, { status: 'delivered', attempts: 1, nextRetryAt: null });

    const staleCompletion = await invoke('completeDelivery', {
      eventDocumentId: claims[0].eventDocumentId,
      claimToken: claims[0].claimToken,
      delivery,
    });
    assert.equal(staleCompletion.status, 409);
    assert.equal(staleCompletion.body.error, 'claim_stale');

    const deliveredRow = await connection('pago_eventos')
      .where({ event_id: approved.eventId })
      .first();
    assert.equal(deliveredRow.delivery_status, 'delivered');
    assert.equal(Number(deliveredRow.delivery_attempts), 1);

    const unknownStatus = createEvent(reference, providerTransactionId, 'REFUNDED');
    const unknownStatusResult = await invoke('processWompiResult', { event: unknownStatus });
    assert.equal(unknownStatusResult.status, 200);
    assert.equal(unknownStatusResult.body.reviewRequired, true);
    const unknownStatusRow = await connection('pago_eventos')
      .where({ event_id: unknownStatus.eventId })
      .first();
    assert.equal(unknownStatusRow.delivery_status, 'review');

    const paymentAfterUnknownStatus = await strapi.documents(PAYMENT_UID).findOne({
      documentId: payment.documentId,
    });
    assert.equal(paymentAfterUnknownStatus.estado, 'aprobado', 'REFUNDED no genera un reembolso por inferencia');

    const mismatchScenarios = [
      {
        label: 'amount',
        eventChanges: { amountInCents: 99_001 },
        paymentChanges: {},
        reasonCode: 'amount_or_currency_mismatch',
      },
      {
        label: 'currency',
        eventChanges: { currency: 'USD' },
        paymentChanges: {},
        reasonCode: 'amount_or_currency_mismatch',
      },
      {
        label: 'environment',
        eventChanges: {},
        paymentChanges: { environment: 'prod' },
        reasonCode: 'environment_mismatch',
      },
      {
        label: 'payment-type',
        eventChanges: {},
        paymentChanges: { source_app: 'reservas', purpose: 'order' },
        reasonCode: 'payment_type_mismatch',
      },
      {
        label: 'transaction-owner',
        eventChanges: {},
        paymentChanges: { wompi_transaction_id: `tx-r3-existing-${randomUUID()}` },
        reasonCode: 'reference_has_different_transaction',
      },
    ];

    for (const scenario of mismatchScenarios) {
      const scenarioToken = randomUUID();
      const scenarioReference = `IWG-${scenarioToken}`;
      const scenarioTransactionId = `tx-r3-${scenario.label}-${scenarioToken}`;
      const scenarioPayment = await strapi.documents(PAYMENT_UID).create({
        data: {
          reference_id: scenarioReference,
          source_app: 'iwagranja',
          purpose: 'subscription',
          environment: 'test',
          monto: 990,
          moneda: 'COP',
          pasarela: 'wompi',
          estado: 'pendiente',
          ...scenario.paymentChanges,
        },
      });
      const scenarioEvent = {
        ...createEvent(scenarioReference, scenarioTransactionId, 'APPROVED'),
        ...scenario.eventChanges,
      };
      const scenarioResult = await invoke('processWompiResult', { event: scenarioEvent });
      assert.equal(scenarioResult.status, 200, `${scenario.label} queda registrado para revisión`);
      assert.equal(scenarioResult.body.deliveryStatus, 'review');
      assert.equal(scenarioResult.body.reviewRequired, true);

      const scenarioCase = await connection('pago_revisiones')
        .where({ case_key: `${scenarioEvent.eventId}:${scenario.reasonCode}` })
        .first();
      assert.equal(scenarioCase.reason_code, scenario.reasonCode);
      const scenarioPaymentAfter = await strapi.documents(PAYMENT_UID).findOne({
        documentId: scenarioPayment.documentId,
      });
      assert.equal(scenarioPaymentAfter.estado, 'pendiente', `${scenario.label} no aprueba el pago`);
      assert.equal(
        scenarioPaymentAfter.wompi_transaction_id || null,
        scenario.paymentChanges.wompi_transaction_id || null,
        `${scenario.label} conserva la asociación anterior`,
      );
    }

    const orphan = createEvent(`IWG-${randomUUID()}`, `tx-r3-orphan-${randomUUID()}`, 'APPROVED');
    const orphanResult = await invoke('processWompiResult', { event: orphan });
    assert.equal(orphanResult.status, 200);
    assert.equal(orphanResult.body.deliveryStatus, 'pending');
    assert.equal(orphanResult.body.reviewRequired, true);
    const orphanEvent = await connection('pago_eventos')
      .where({ event_id: orphan.eventId })
      .first();
    const orphanCase = await connection('pago_revisiones')
      .where({ case_key: `${orphan.eventId}:reference_not_found` })
      .first();
    assert.equal(orphanEvent.payment_document_id, null);
    assert.equal(orphanCase.status, 'waiting_reference');
  } finally {
    if (strapi) await strapi.destroy();
    for (const key of envKeys) {
      const value = previousEnv.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  }
});
