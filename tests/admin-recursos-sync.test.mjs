import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const classifier = await import('../src/lib/kh12-ecosistema-classifier.mjs');
const source = await readFile(new URL('../src/pages/api/admin/recursos/sync.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function createHandler({ existing = [], created = {}, updated = {}, calls = [] } = {}) {
  const module = { exports: {} };
  const dependencies = {
    '../../../../lib/strapi': {
      strapiFetch: async (...args) => { calls.push(['fetch', ...args]); return { data: existing }; },
      strapiCreate: async (...args) => { calls.push(['create', ...args]); return { data: created }; },
      strapiUpdate: async (...args) => { calls.push(['update', ...args]); return { data: updated }; },
      invalidateCache: async (...args) => { calls.push(['invalidate', ...args]); },
    },
    '../../../../lib/disponibilidad': {
      generateSlotsForResource: async () => 0,
      generarSlotsIniciales: async () => 0,
      reconciliarSlotsRecurso: async (...args) => { calls.push(['reconcile', ...args]); return 2; },
      parseConfig: (cfg) => cfg || {},
    },
    '../../../../lib/kh12-ecosistema-classifier.mjs': classifier,
  };
  runInNewContext(js, {
    exports: module.exports,
    module,
    require: (id) => {
      if (!(id in dependencies)) throw new Error(`Unexpected module: ${id}`);
      return dependencies[id];
    },
    Response,
    console,
  });
  return { handler: module.exports.POST, calls };
}

const payload = {
  nombre: 'Alojamiento QA',
  slug: 'alojamiento-qa',
  tipo: 'propiedad_estancia',
  origen: 'iwage_gestion',
  origen_slug: 'alojamiento-qa',
  tipo_disponibilidad: 'rango_fechas',
};

async function post(handler, body) {
  return handler({ request: { json: async () => body } });
}

for (const [label, setup, expectedStatus] of [
  ['create', { created: { documentId: 'qa-doc', ...payload } }, 201],
  ['update', { existing: [{ documentId: 'qa-doc' }], updated: { documentId: 'qa-doc', ...payload } }, 200],
  ['retire', { existing: [{ documentId: 'qa-doc' }] }, 200],
]) {
  test(`la sincronización de recursos invalida la caché al ${label}`, async () => {
    const { handler, calls } = createHandler(setup);
    const body = label === 'retire' ? { origen: payload.origen, origen_slug: payload.origen_slug, accion: 'retirar' } : payload;
    const response = await post(handler, body);
    assert.equal(response.status, expectedStatus);
    assert.equal(calls.filter(([name, pattern]) => name === 'invalidate' && pattern === 'recursos').length, 1);
  });
}

test('al actualizar slot_horario reconcilia slots obsoletos e invalida disp:<slug>:', async () => {
  const slotPayload = {
    ...payload,
    tipo_disponibilidad: 'slot_horario',
    config_disponibilidad: { fecha_desde: '2027-01-16', fecha_hasta: '2027-01-16', dias_semana: [6] },
  };
  const { handler, calls } = createHandler({ existing: [{ documentId: 'qa-doc' }], updated: { documentId: 'qa-doc', ...slotPayload } });
  const response = await post(handler, slotPayload);
  assert.equal(response.status, 200);
  assert.equal(calls.some(([name]) => name === 'reconcile'), true);
  assert.equal(calls.some(([name, pattern]) => name === 'invalidate' && pattern === 'disp:alojamiento-qa:'), true);
});
