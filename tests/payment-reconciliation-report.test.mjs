import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { createServer } from 'vite';

const mockStrapiModule = '\0payment-reconciliation-strapi-test-double';
const strapiFactoryPlugin = {
  name: 'payment-reconciliation-strapi-test-double',
  enforce: 'pre',
  resolveId(source) {
    return source === '@strapi/strapi' ? mockStrapiModule : undefined;
  },
  load(id) {
    if (id !== mockStrapiModule) return undefined;
    return 'export const factories = { createCoreController: (_uid, factory) => factory };';
  },
};

const vite = await createServer({
  plugins: [strapiFactoryPlugin],
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
  ssr: { noExternal: ['@strapi/strapi'] },
});
const { default: createController } = await vite.ssrLoadModule(
  '/strapi/src/api/pago-evento/controllers/pago-evento.ts',
);

after(async () => {
  await vite.close();
});

function createReportStrapi(rows) {
  const queries = [];
  const connection = (table) => {
    const state = { table, selected: [], joins: [], filters: [], order: [], limit: null };
    const builder = {
      select(...columns) {
        state.selected.push(...columns);
        return builder;
      },
      leftJoin(...args) {
        state.joins.push(args);
        return builder;
      },
      orderBy(...args) {
        state.order.push(args);
        return builder;
      },
      limit(value) {
        state.limit = value;
        return builder;
      },
      andWhere(columnOrCallback, operator, value) {
        if (typeof columnOrCallback === 'function') {
          state.filters.push({ method: 'andWhereGroup' });
          columnOrCallback(builder);
        } else {
          state.filters.push({
            method: 'andWhere',
            column: columnOrCallback,
            operator: value === undefined ? '=' : operator,
            value: value === undefined ? operator : value,
          });
        }
        return builder;
      },
      where(columnOrCallback, operator, value) {
        if (typeof columnOrCallback === 'function') {
          state.filters.push({ method: 'whereGroup' });
          columnOrCallback(builder);
        } else {
          state.filters.push({ method: 'where', column: columnOrCallback, operator, value });
        }
        return builder;
      },
      orWhere(columnOrCallback, operator, value) {
        if (typeof columnOrCallback === 'function') {
          state.filters.push({ method: 'orWhereGroup' });
          columnOrCallback(builder);
        } else {
          state.filters.push({ method: 'orWhere', column: columnOrCallback, operator, value });
        }
        return builder;
      },
      andWhereRaw(sql, bindings) {
        state.filters.push({ method: 'andWhereRaw', sql, bindings });
        return builder;
      },
      whereILike(column, value) {
        state.filters.push({ method: 'whereILike', column, value });
        return builder;
      },
      orWhereILike(column, value) {
        state.filters.push({ method: 'orWhereILike', column, value });
        return builder;
      },
      then(resolve, reject) {
        return Promise.resolve(rows).then(resolve, reject);
      },
    };
    queries.push(state);
    return builder;
  };
  connection.raw = (sql) => ({ sql });

  return {
    queries,
    strapi: { db: { connection } },
  };
}

function makeContext(query) {
  return {
    query,
    body: undefined,
    badRequest(message) {
      this.status = 400;
      this.body = { error: message };
      return this.body;
    },
  };
}

test('el reporte aplica filtros y mantiene paginación estable por fecha e ID', async () => {
  const fake = createReportStrapi([
    {
      document_id: 'event-1', event_id: 'wompi-1', reference_id: 'IWG-11111111',
      wompi_transaction_id: 'tx-1', environment: 'test', provider_status: 'APPROVED',
      amount_in_cents: '10000', currency: 'COP', payment_document_id: 'payment-1',
      delivery_status: 'pending', delivery_attempts: 1, manual_resend_count: 0,
      last_http_status: null, last_error_code: null, received_at: '2026-11-24T10:00:00.000Z',
      last_attempt_at: null, delivered_at: null, created_at: '2026-11-24T10:00:00.000Z',
      updated_at: '2026-11-24T10:00:00.000Z', financial_status: 'aprobado', financial_paid_at: null,
      review_status: null, review_reason: null,
    },
    {
      document_id: 'event-2', event_id: 'wompi-2', reference_id: 'IWG-22222222',
      wompi_transaction_id: 'tx-2', environment: 'test', provider_status: 'PENDING',
      amount_in_cents: '20000', currency: 'COP', payment_document_id: 'payment-2',
      delivery_status: 'pending', delivery_attempts: 0, manual_resend_count: 0,
      last_http_status: null, last_error_code: null, received_at: '2026-11-24T11:00:00.000Z',
      last_attempt_at: null, delivered_at: null, created_at: '2026-11-24T11:00:00.000Z',
      updated_at: '2026-11-24T11:00:00.000Z', financial_status: null, financial_paid_at: null,
      review_status: 'open', review_reason: 'reference_not_found',
    },
    { document_id: 'event-3' },
  ]);
  const controller = createController({ strapi: fake.strapi });
  const ctx = makeContext({
    pageSize: '2',
    deliveryStatus: 'pending',
    environment: 'test',
    q: 'IWG_%',
    afterCreatedAt: '2026-11-23T00:00:00.000Z',
    afterDocumentId: 'event-0',
  });

  await controller.reconciliation(ctx);

  const [query] = fake.queries;
  assert.equal(query.table, 'pago_eventos as event');
  assert.equal(query.limit, 3);
  assert.deepEqual(query.order, [['event.created_at', 'asc'], ['event.document_id', 'asc']]);
  assert.ok(query.filters.some((filter) => filter.column === 'event.delivery_status' && filter.value === 'pending'));
  assert.ok(query.filters.some((filter) => filter.column === 'event.environment' && filter.value === 'test'));
  assert.ok(query.filters.some((filter) => filter.method === 'whereILike' && filter.value === '%IWG\\_\\%%'));
  assert.ok(query.filters.some((filter) => filter.column === 'event.created_at' && filter.operator === '>' && filter.value === '2026-11-23T00:00:00.000Z'));
  assert.ok(query.filters.some((filter) => filter.column === 'event.document_id' && filter.operator === '>' && filter.value === 'event-0'));
  assert.equal(ctx.body.scope, 'iwagranja/subscription');
  assert.equal(ctx.body.data.length, 2);
  assert.equal(ctx.body.data[0].reference, 'IWG-11111111');
  assert.equal(ctx.body.data[1].reviewReason, 'reference_not_found');
  assert.deepEqual(ctx.body.nextCursor, {
    afterCreatedAt: '2026-11-24T11:00:00.000Z',
    afterDocumentId: 'event-2',
  });
  assert.equal(query.selected.some((column) => String(column).includes('event_payload')), false);
});

test('el reporte rechaza filtros inválidos antes de consultar la base', async () => {
  const fake = createReportStrapi([]);
  const controller = createController({ strapi: fake.strapi });
  const ctx = makeContext({ deliveryStatus: 'unknown', environment: 'production' });

  await controller.reconciliation(ctx);

  assert.equal(ctx.status, 400);
  assert.equal(fake.queries.length, 0);
});

test('el reporte limita el tamaño de página y finaliza el cursor cuando no hay más filas', async () => {
  const fake = createReportStrapi([]);
  const controller = createController({ strapi: fake.strapi });
  const ctx = makeContext({ pageSize: '500' });

  await controller.reconciliation(ctx);

  assert.equal(fake.queries[0].limit, 101);
  assert.deepEqual(ctx.body.data, []);
  assert.equal(ctx.body.nextCursor, null);
});
