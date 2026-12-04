import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import test from 'node:test';
import assert from 'node:assert/strict';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = await readFile(new URL('../src/lib/disponibilidad.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function loadDisponibilidad({ slot, calls = [] }) {
  const module = { exports: {} };
  const redis = {
    set: async (...args) => { calls.push(['redis:set', ...args]); return 'OK'; },
    eval: async (...args) => { calls.push(['redis:eval', ...args]); return 1; },
  };
  const dependencies = {
    './strapi': {
      strapiFetch: async (...args) => { calls.push(['fetch', ...args]); return { data: [{ ...slot }] }; },
      strapiCreate: async (...args) => { calls.push(['create', ...args]); return { data: {} }; },
      strapiUpdate: async (...args) => { calls.push(['update', ...args]); return { data: {} }; },
      invalidateCache: async (...args) => { calls.push(['invalidate', ...args]); },
    },
    './redis': { getRedis: () => redis },
  };
  runInNewContext(js, {
    exports: module.exports,
    module,
    require: (id) => dependencies[id] || require(id),
  });
  return { api: module.exports, calls };
}

const slot = {
  documentId: 'qa-slot-1',
  capacidad_total: 5,
  capacidad_ocupada: 1,
  estado: 'abierto',
  recurso: { slug: 'granja-visita-guiada' },
};

test('ocuparSlot invalida la disponibilidad cacheada del recurso después de ocupar cupo', async () => {
  const { api, calls } = loadDisponibilidad({ slot });
  const result = await api.ocuparSlot(slot.documentId, 1, true, slot.recurso.slug);

  assert.equal(result, true);
  assert.equal(calls.some(([name, contentType, id, data]) => name === 'update' && contentType === 'disponibilidades' && id === slot.documentId && data.capacidad_ocupada === 2), true);
  assert.equal(calls.some(([name, pattern]) => name === 'invalidate' && pattern === 'disp:granja-visita-guiada:'), true);
});

test('liberarSlot invalida la disponibilidad cacheada después de restaurar cupo', async () => {
  const { api, calls } = loadDisponibilidad({ slot });
  await api.liberarSlot(slot.documentId, 1);

  assert.equal(calls.some(([name, contentType, id, data]) => name === 'update' && contentType === 'disponibilidades' && id === slot.documentId && data.capacidad_ocupada === 0), true);
  assert.equal(calls.some(([name, pattern]) => name === 'invalidate' && pattern === 'disp:granja-visita-guiada:'), true);
});
