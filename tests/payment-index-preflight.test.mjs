import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';

const require = createRequire(import.meta.url);
const migration = require('../strapi/database/migrations/20261120000100-preflight-payment-uniqueness.js');
const wompiMigration = require('../strapi/database/migrations/20261124000100-preflight-wompi-transaction-uniqueness.js');
const paymentSchema = JSON.parse(readFileSync(new URL('../strapi/src/api/pago/content-types/pago/schema.json', import.meta.url), 'utf8'));
const paymentEventSchema = JSON.parse(readFileSync(new URL('../strapi/src/api/pago-evento/content-types/pago-evento/schema.json', import.meta.url), 'utf8'));

function createKnexMock({ tableExists = true, columns, duplicates = [] } = {}) {
  const availableColumns = new Set(columns ?? ['reference_id', 'idempotency_key']);
  const duplicateColumns = new Set(duplicates);
  const queriedColumns = [];

  const knex = (tableName) => {
    assert.equal(tableName, 'pagos');
    let selectedColumn;
    const query = {
      select(column) {
        selectedColumn = column;
        return query;
      },
      whereNotNull(column) {
        assert.equal(column, selectedColumn);
        return query;
      },
      groupBy(column) {
        assert.equal(column, selectedColumn);
        return query;
      },
      havingRaw(sql) {
        assert.equal(sql, 'COUNT(*) > 1');
        return query;
      },
      async first() {
        queriedColumns.push(selectedColumn);
        return duplicateColumns.has(selectedColumn)
          ? { [selectedColumn]: 'valor-duplicado-de-prueba' }
          : undefined;
      },
    };
    return query;
  };

  knex.schema = {
    async hasTable(tableName) {
      assert.equal(tableName, 'pagos');
      return tableExists;
    },
    async hasColumn(tableName, column) {
      assert.equal(tableName, 'pagos');
      return availableColumns.has(column);
    },
  };

  return { knex, queriedColumns };
}

test('el preflight no falla si la tabla pagos aún no existe', async () => {
  const { knex, queriedColumns } = createKnexMock({ tableExists: false });
  await migration.up(knex);
  assert.deepEqual(queriedColumns, []);
});

test('el preflight permite continuar cuando las referencias y claves son únicas', async () => {
  const { knex, queriedColumns } = createKnexMock();
  await migration.up(knex);
  assert.deepEqual(queriedColumns, ['reference_id', 'idempotency_key']);
});

for (const column of ['reference_id', 'idempotency_key']) {
  test(`el preflight bloquea el arranque si hay duplicados en ${column}`, async () => {
    const { knex } = createKnexMock({ duplicates: [column] });
    await assert.rejects(
      migration.up(knex),
      (error) => {
        assert.match(error.message, new RegExp(column));
        assert.doesNotMatch(error.message, /valor-duplicado-de-prueba/);
        return true;
      },
    );
  });
}

function createWompiKnexMock({ tableExists = true, columnExists = true, blank = false, malformed = false, duplicate = false } = {}) {
  const queries = [];
  const knex = (tableName) => {
    assert.equal(tableName, 'pagos');
    const queryState = { selected: null, raw: null, grouped: false };
    const query = {
      select(column) { queryState.selected = column; return query; },
      whereNotNull(column) { assert.equal(column, 'wompi_transaction_id'); return query; },
      andWhereRaw(sql) { queryState.raw = sql; return query; },
      groupBy(column) { queryState.grouped = column; return query; },
      havingRaw(sql) { assert.equal(sql, 'COUNT(*) > 1'); return query; },
      async first() {
        queries.push({ ...queryState });
        if (queryState.raw === "BTRIM(wompi_transaction_id) = ''") return blank ? { id: 1 } : undefined;
        if (queryState.raw === 'wompi_transaction_id <> BTRIM(wompi_transaction_id)') return malformed ? { id: 1 } : undefined;
        if (queryState.grouped === 'wompi_transaction_id') return duplicate ? { wompi_transaction_id: 'private-value' } : undefined;
        return undefined;
      },
    };
    return query;
  };
  knex.schema = {
    async hasTable(tableName) { assert.equal(tableName, 'pagos'); return tableExists; },
    async hasColumn(tableName, column) {
      assert.equal(tableName, 'pagos');
      assert.equal(column, 'wompi_transaction_id');
      return columnExists;
    },
  };
  return { knex, queries };
}

test('el preflight Wompi omite tablas y esquemas anteriores sin esa columna', async () => {
  const missingTable = createWompiKnexMock({ tableExists: false });
  await wompiMigration.up(missingTable.knex);
  assert.deepEqual(missingTable.queries, []);

  const missingColumn = createWompiKnexMock({ columnExists: false });
  await wompiMigration.up(missingColumn.knex);
  assert.deepEqual(missingColumn.queries, []);
});

test('el preflight Wompi acepta IDs no vacíos únicos y no modifica datos', async () => {
  const { knex, queries } = createWompiKnexMock();
  await wompiMigration.up(knex);
  assert.equal(queries.length, 3);
  assert.deepEqual(queries.map((query) => query.selected), ['id', 'id', 'wompi_transaction_id']);
});

for (const issue of ['blank', 'malformed', 'duplicate']) {
  test(`el preflight Wompi detiene el arranque por ${issue} sin exponer IDs`, async () => {
    const { knex } = createWompiKnexMock({ [issue]: true });
    await assert.rejects(wompiMigration.up(knex), (error) => {
      assert.match(error.message, /no se modificaron filas/i);
      assert.doesNotMatch(error.message, /private-value/);
      return true;
    });
  });
}

test('el esquema declara unicidad Wompi y conserva nulos como valores no asignados', () => {
  const wompiAttribute = paymentSchema.attributes.wompi_transaction_id;
  const wompiIndex = paymentSchema.indexes.find((index) => index.name === 'pagos_wompi_transaction_id_unique_idx');
  assert.equal(wompiAttribute.unique, true);
  assert.deepEqual(wompiIndex, {
    name: 'pagos_wompi_transaction_id_unique_idx',
    columns: ['wompi_transaction_id'],
    type: 'unique',
  });
});

test('los índices de la outbox usan el nombre físico created_at de PostgreSQL', () => {
  const deliveryIndex = paymentEventSchema.indexes.find((index) => index.name === 'pago_eventos_delivery_due_idx');
  const referenceIndex = paymentEventSchema.indexes.find((index) => index.name === 'pago_eventos_reference_idx');

  assert.deepEqual(deliveryIndex.columns, ['delivery_status', 'next_retry_at', 'created_at']);
  assert.deepEqual(referenceIndex.columns, ['reference_id', 'created_at']);
});
