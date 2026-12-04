import assert from 'node:assert/strict';
import { createServer as createHttpServer } from 'node:http';
import { createRequire } from 'node:module';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';
import { randomUUID } from 'node:crypto';
import { tmpdir } from 'node:os';

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const pgRequire = createRequire(join(appRoot, 'strapi/package.json'));
const { Pool } = pgRequire('pg');
const { createServer: createViteServer } = await import(pathToFileURL(join(appRoot, 'node_modules/vite/dist/node/index.js')));
const databaseUrl = process.env.RESERVAS_TEST_DATABASE_URL;

test('endpoint de intentos resiste carrera PostgreSQL y recupera una respuesta perdida', {
  skip: !databaseUrl,
}, async () => {
  const target = new URL(databaseUrl);
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(target.hostname), 'la DB de integración debe ser local');
  assert.match(target.pathname.toLowerCase(), /test/, 'la DB de integración debe tener nombre de prueba');

  const schemaName = `intent_test_${process.pid}_${Date.now()}`;
  const adminPool = new Pool({ connectionString: databaseUrl, max: 2 });
  await adminPool.query(`CREATE SCHEMA "${schemaName}"`);
  const pool = new Pool({
    connectionString: databaseUrl,
    options: `-c search_path=${schemaName}`,
    max: 10,
  });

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
  const apiSecret = 'postgres-intent-api-test-secret';
  let insertAttempts = 0;
  let updateAttempts = 0;
  let initialLookupCount = 0;
  let releaseInitialLookups;
  const initialLookupsReady = new Promise((resolve) => { releaseInitialLookups = resolve; });
  const asStrapiPayment = (row) => row && ({ ...row, documentId: row.document_id });
  const strapi = createHttpServer(async (request, response) => {
    const requestUrl = new URL(request.url, 'http://127.0.0.1');
    const send = (status, body) => {
      response.writeHead(status, { 'Content-Type': 'application/json' });
      response.end(JSON.stringify(body));
    };

    try {
      if (request.method === 'GET' && requestUrl.pathname === '/api/pagos') {
        const key = requestUrl.searchParams.get('filters[idempotency_key][$eq]');
        const result = await pool.query('SELECT * FROM pagos WHERE idempotency_key = $1 LIMIT 1', [key]);
        if (initialLookupCount < 2) {
          initialLookupCount += 1;
          if (initialLookupCount === 2) releaseInitialLookups();
          await initialLookupsReady;
        }
        send(200, { data: result.rows.map(asStrapiPayment), meta: { pagination: { total: result.rowCount } } });
        return;
      }

      if (request.method === 'POST' && requestUrl.pathname === '/api/pagos') {
        let raw = '';
        for await (const chunk of request) raw += chunk;
        const data = JSON.parse(raw).data;
        insertAttempts += 1;
        const values = [
          `intent-${randomUUID()}`, data.source_app, data.purpose, data.idempotency_key,
          data.intention_fingerprint, data.reference_id, data.return_url, data.environment,
          data.result_delivery_status, data.result_delivery_attempts, data.pasarela, data.estado,
          data.monto, data.moneda, JSON.stringify(data.datos_transaccion ?? {}),
        ];
        const result = await pool.query(
          `INSERT INTO pagos (
            document_id, source_app, purpose, idempotency_key, intention_fingerprint, reference_id,
            return_url, environment, result_delivery_status, result_delivery_attempts, pasarela,
            estado, monto, moneda, datos_transaccion
          ) VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, $15::jsonb)
          RETURNING *`,
          values,
        );
        send(201, { data: asStrapiPayment(result.rows[0]) });
        return;
      }

      if (request.method === 'PUT' && requestUrl.pathname.startsWith('/api/pagos/')) {
        let raw = '';
        for await (const chunk of request) raw += chunk;
        const data = JSON.parse(raw).data;
        updateAttempts += 1;
        const result = await pool.query(
          `UPDATE pagos SET estado = $1, pasarela = $2, datos_transaccion = $3::jsonb
           WHERE document_id = $4 RETURNING *`,
          [data.estado, data.pasarela, JSON.stringify(data.datos_transaccion), requestUrl.pathname.slice('/api/pagos/'.length)],
        );
        if (!result.rowCount) { send(404, { error: 'not found' }); return; }
        send(200, { data: asStrapiPayment(result.rows[0]) });
        return;
      }

      send(404, { error: 'not found' });
    } catch (error) {
      if (error?.code === '23505') {
        send(409, { error: { message: 'Unique constraint violation' } });
        return;
      }
      send(500, { error: error?.message || 'Database error' });
    }
  });

  let vite;
  let serverStarted = false;
  try {
    await pool.query(`
      CREATE TABLE pagos (
        id BIGSERIAL PRIMARY KEY,
        document_id TEXT NOT NULL UNIQUE,
        source_app TEXT,
        purpose TEXT,
        idempotency_key TEXT,
        intention_fingerprint TEXT,
        reference_id TEXT,
        return_url TEXT,
        environment TEXT,
        result_delivery_status TEXT,
        result_delivery_attempts INTEGER,
        pasarela TEXT,
        estado TEXT,
        monto NUMERIC(14, 2),
        moneda TEXT,
        datos_transaccion JSONB
      )
    `);
    await pool.query('CREATE UNIQUE INDEX pagos_reference_id_unique_idx ON pagos(reference_id)');
    await pool.query('CREATE UNIQUE INDEX pagos_idempotency_key_unique_idx ON pagos(idempotency_key)');

    await new Promise((resolve) => strapi.listen(0, '127.0.0.1', resolve));
    serverStarted = true;
    const address = strapi.address();
    if (!address || typeof address === 'string') throw new Error('No se pudo iniciar el adaptador local de Strapi.');

    Object.assign(process.env, {
      APP_URL: 'http://127.0.0.1:4327',
      IWAGRANJA_PAYMENT_API_SECRET: apiSecret,
      IWAGRANJA_PAYMENT_RESULT_URL: 'http://127.0.0.1:62554/api/billing/reservas',
      IWAGRANJA_PAYMENT_RESULT_SECRET: 'postgres-result-test-secret',
      IWAGRANJA_RETURN_ORIGINS: 'http://127.0.0.1:62554',
      NODE_ENV: 'test',
      STRAPI_TOKEN: '',
      STRAPI_URL: `http://127.0.0.1:${address.port}`,
      WOMPI_ENVIRONMENT: 'sandbox',
      WOMPI_EVENTS_SECRET: 'postgres-events-test-secret',
      WOMPI_INTEGRITY_SECRET: 'postgres-integrity-test-secret',
      WOMPI_PRIVATE_KEY: 'prv_test_postgres_intents',
      WOMPI_PUBLIC_KEY: 'pub_test_postgres_intents',
    });

    vite = await createViteServer({
      root: appRoot,
      cacheDir: join(tmpdir(), `reservas-vite-cache-${process.pid}`),
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'silent',
    });
    const { POST } = await vite.ssrLoadModule('/src/pages/api/pagos/intentos.ts');
    const { signServiceRequest } = await vite.ssrLoadModule('/src/lib/payment-intents.ts');
    const signedRequest = (selection) => {
      const rawBody = JSON.stringify(selection);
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
    };

    const key = `pg-${randomUUID()}`;
    const selection = {
      sourceApp: 'iwagranja',
      purpose: 'subscription',
      idempotencyKey: key,
      reference: `IWG-${key}`,
      amountInCents: 1_990_000,
      currency: 'COP',
      description: 'Suscripción Productor de prueba',
      returnUrl: `http://127.0.0.1:62554/configuracion/plan?reference=IWG-${key}`,
    };

    const responses = await Promise.all([
      POST({ request: signedRequest(selection) }),
      POST({ request: signedRequest(selection) }),
    ]);
    const bodies = await Promise.all(responses.map((result) => result.json()));
    const row = (await pool.query('SELECT * FROM pagos WHERE idempotency_key = $1', [`iwagranja:${key}`])).rows[0];
    assert.deepEqual(responses.map((result) => result.status).sort(), [200, 201]);
    assert.equal(insertAttempts, 2, 'las dos solicitudes compitieron por insertar');
    assert.ok(updateAttempts >= 1, 'el checkout ganador quedó guardado');
    assert.ok(row, 'debe persistir un único intento en PostgreSQL');
    assert.equal(row.reference_id, selection.reference);
    assert.equal(Number(row.monto), 19_900);
    assert.equal(bodies[0].intentId, bodies[1].intentId);
    assert.equal(bodies[0].reference, bodies[1].reference);
    assert.equal(bodies[0].checkoutUrl, bodies[1].checkoutUrl);
    assert.match(bodies[0].checkoutUrl, /^https:\/\/checkout\.wompi\.co\/p\//);

    const retryKey = `pg-retry-${randomUUID()}`;
    const retrySelection = {
      ...selection,
      idempotencyKey: retryKey,
      reference: `IWG-${retryKey}`,
    };
    await POST({ request: signedRequest(retrySelection) }); // El cliente pierde esta respuesta.
    const recoveredResponse = await POST({ request: signedRequest(retrySelection) });
    const recoveredBody = await recoveredResponse.json();
    const recoveredRow = (await pool.query(
      'SELECT * FROM pagos WHERE idempotency_key = $1',
      [`iwagranja:${retryKey}`],
    )).rows[0];
    const changedSelectionResponse = await POST({ request: signedRequest({
      ...retrySelection,
      amountInCents: retrySelection.amountInCents + 100,
    }) });
    const totalRows = (await pool.query('SELECT id FROM pagos')).rowCount;

    assert.equal(recoveredResponse.status, 200);
    assert.equal(recoveredBody.intentId, recoveredRow.document_id);
    assert.equal(recoveredBody.checkoutUrl, recoveredRow.datos_transaccion.checkout.checkout_url);
    assert.equal(changedSelectionResponse.status, 409, 'una clave no se reutiliza con otro importe');
    assert.equal(totalRows, 2, 'el reintento recupera la misma fila y no crea otro pago');
  } finally {
    if (vite) await vite.close();
    if (serverStarted) await new Promise((resolve) => strapi.close(resolve));
    for (const key of envKeys) {
      const value = previousEnv.get(key);
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
    await pool.end();
    await adminPool.query(`DROP SCHEMA "${schemaName}" CASCADE`);
    await adminPool.end();
  }
});

const strapiUrl = process.env.RESERVAS_TEST_STRAPI_URL;
const strapiToken = process.env.RESERVAS_TEST_STRAPI_TOKEN;

test('endpoint Astro recupera carreras contra Strapi real y normaliza colisiones a 409', {
  skip: !(databaseUrl && strapiUrl && strapiToken),
}, async () => {
  const target = new URL(databaseUrl);
  const strapiTarget = new URL(strapiUrl);
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(target.hostname), 'la DB de integración debe ser local');
  assert.match(target.pathname.toLowerCase(), /test/, 'la DB de integración debe tener nombre de prueba');
  assert.ok(['127.0.0.1', 'localhost', '::1'].includes(strapiTarget.hostname), 'Strapi de integración debe ser local');
  assert.equal(strapiTarget.username, '');
  assert.equal(strapiTarget.password, '');

  const db = new Pool({ connectionString: databaseUrl, max: 2 });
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
  const serviceSecret = `real-strapi-${randomUUID()}`;
  const key = `strapi-${randomUUID()}`;
  const retryKey = `strapi-retry-${randomUUID()}`;
  const directKey = `iwagranja:direct-${randomUUID()}`;
  const keysToCleanup = [`iwagranja:${key}`, `iwagranja:${retryKey}`, directKey];
  let vite;

  try {
    const database = await db.query('SELECT current_database() AS name');
    assert.match(database.rows[0].name.toLowerCase(), /test/, 'la DB conectada debe ser de prueba');
    Object.assign(process.env, {
      APP_URL: 'http://127.0.0.1:4327',
      IWAGRANJA_PAYMENT_API_SECRET: serviceSecret,
      IWAGRANJA_PAYMENT_RESULT_URL: 'http://127.0.0.1:62554/api/billing/reservas',
      IWAGRANJA_PAYMENT_RESULT_SECRET: 'real-strapi-result-test-secret',
      IWAGRANJA_RETURN_ORIGINS: 'http://127.0.0.1:62554',
      NODE_ENV: 'test',
      STRAPI_TOKEN: strapiToken,
      STRAPI_URL: strapiTarget.origin,
      WOMPI_ENVIRONMENT: 'sandbox',
      WOMPI_EVENTS_SECRET: 'real-strapi-wompi-events-test-secret',
      WOMPI_INTEGRITY_SECRET: 'real-strapi-wompi-integrity-test-secret',
      WOMPI_PRIVATE_KEY: 'prv_test_real_strapi_integration',
      WOMPI_PUBLIC_KEY: 'pub_test_real_strapi_integration',
    });

    const { createServer: createViteServer } = await import(pathToFileURL(join(appRoot, 'node_modules/vite/dist/node/index.js')));
    vite = await createViteServer({
      root: appRoot,
      cacheDir: join(tmpdir(), `reservas-strapi-vite-${process.pid}`),
      server: { middlewareMode: true },
      appType: 'custom',
      logLevel: 'silent',
    });
    const { POST } = await vite.ssrLoadModule('/src/pages/api/pagos/intentos.ts');
    const { signServiceRequest } = await vite.ssrLoadModule('/src/lib/payment-intents.ts');
    const selection = {
      sourceApp: 'iwagranja',
      purpose: 'subscription',
      idempotencyKey: key,
      reference: `IWG-${key}`,
      amountInCents: 1_990_000,
      currency: 'COP',
      description: 'Suscripción Productor de prueba',
      returnUrl: 'http://127.0.0.1:62554/configuracion/plan?reference=integration',
    };
    const signedRequest = (body) => {
      const rawBody = JSON.stringify(body);
      const timestamp = String(Math.floor(Date.now() / 1000));
      return new Request('http://reservas.local/api/pagos/intentos', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'x-iwagranja-timestamp': timestamp,
          'x-iwagranja-signature': signServiceRequest(rawBody, timestamp, serviceSecret),
        },
        body: rawBody,
      });
    };

    const responses = await Promise.all([
      POST({ request: signedRequest(selection) }),
      POST({ request: signedRequest(selection) }),
    ]);
    const bodies = await Promise.all(responses.map((response) => response.json()));
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 201]);
    assert.equal(new Set(bodies.map((body) => body.intentId)).size, 1);
    assert.equal(new Set(bodies.map((body) => body.checkoutUrl)).size, 1);

    const rows = await db.query(
      'SELECT document_id, reference_id, monto, moneda FROM pagos WHERE idempotency_key = $1',
      [`iwagranja:${key}`],
    );
    assert.equal(rows.rowCount, 1, 'la carrera debe dejar un solo registro real');
    assert.equal(rows.rows[0].reference_id, selection.reference);
    assert.equal(Number(rows.rows[0].monto), 19_900);
    assert.equal(rows.rows[0].moneda, 'COP');

    const directPayload = { data: {
      source_app: 'iwagranja',
      purpose: 'subscription',
      idempotency_key: directKey,
      intention_fingerprint: 'same-direct-intent',
      reference_id: `IWG-${randomUUID()}`,
      return_url: selection.returnUrl,
      environment: 'test',
      result_delivery_status: 'pending',
      result_delivery_attempts: 0,
      pasarela: 'wompi',
      estado: 'creado',
      monto: 19_900,
      moneda: 'COP',
      datos_transaccion: { description: selection.description },
    } };
    const createDirectIntent = () => fetch(`${strapiTarget.origin}/api/pagos`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${strapiToken}`,
      },
      body: JSON.stringify(directPayload),
    });
    const duplicateCreates = await Promise.all([createDirectIntent(), createDirectIntent()]);
    assert.deepEqual(duplicateCreates.map((response) => response.status).sort(), [201, 409], 'una carrera en el core API debe devolver 409, no 500');

    const retrySelection = { ...selection, idempotencyKey: retryKey, reference: `IWG-${retryKey}` };
    const firstRetry = await POST({ request: signedRequest(retrySelection) });
    const firstRetryBody = await firstRetry.json();
    const recovered = await POST({ request: signedRequest(retrySelection) });
    const recoveredBody = await recovered.json();
    assert.equal(firstRetry.status, 201);
    assert.equal(recovered.status, 200);
    assert.equal(recoveredBody.checkoutUrl, firstRetryBody.checkoutUrl);

    const changedAmount = await POST({ request: signedRequest({ ...selection, amountInCents: selection.amountInCents + 100 }) });
    assert.equal(changedAmount.status, 409);
  } finally {
    if (vite) await vite.close();
    await db.query('DELETE FROM pagos WHERE idempotency_key = ANY($1::text[])', [keysToCleanup]);
    await db.end();
    for (const envKey of envKeys) {
      const value = previousEnv.get(envKey);
      if (value === undefined) delete process.env[envKey];
      else process.env[envKey] = value;
    }
  }
});
