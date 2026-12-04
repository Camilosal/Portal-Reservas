import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');

test('sincronizarExperienciaIwage envía imagen_hero_id y galeria_ids reales desde metadata', async () => {
  const source = await readFile(new URL('../src/lib/sync-iwage.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const sent = [];
  const module = { exports: {} };
  runInNewContext(js, {
    exports: module.exports,
    module,
    process: { env: { IWAGE_STRAPI_URL: 'http://iwage_strapi:1337', SYNC_TOKEN: 'sync-secret' } },
    AbortSignal: { timeout: () => undefined },
    fetch: async (url, init) => {
      sent.push({ url, body: JSON.parse(init.body) });
      return { ok: true, status: 200, text: async () => '{}' };
    },
    console: { log: () => {}, warn: () => {} },
  });

  await module.exports.sincronizarExperienciaIwage({
    nombre: 'Avistamiento en Ambalá',
    slug: 'avistamiento-ambala',
    origen: 'iwage_naturaleza',
    precio_base: 140000,
    capacidad_maxima: 8,
    duracion_minutos: 180,
    descripcion: 'Recorrido guiado de aves',
    aliado: { nombre: 'Reserva Ambalá' },
    metadata: {
      categoria: 'Naturaleza',
      media_ids: [41, 42],
      imagenes: ['https://iwage.co/uploads/hero.webp', 'https://iwage.co/uploads/gal.webp'],
    },
  }, true);

  assert.equal(sent.length, 1);
  assert.equal(sent[0].url, 'http://iwage_strapi:1337/api/experiencias/sync-aliado');
  assert.equal(sent[0].body.publicado, true);
  assert.equal(sent[0].body.experiencia.imagen_hero_id, 41);
  assert.deepEqual(sent[0].body.experiencia.galeria_ids, [41, 42]);
});
