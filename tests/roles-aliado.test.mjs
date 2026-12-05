// tests/roles-aliado.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ROLES_ALIADO, normalizarRoles, derivarRoles } from '../src/lib/roles-aliado.mjs';

test('el catalogo tiene los cuatro roles funcionales y no incluye cliente', () => {
  assert.deepEqual([...ROLES_ALIADO], ['titular', 'operador', 'anfitrion_guia', 'proveedor']);
  assert.deepEqual(normalizarRoles(['cliente']), [], 'cliente no es un rol de aliado');
});

test('normalizarRoles dedupa, recorta y descarta valores fuera de catalogo', () => {
  assert.deepEqual(normalizarRoles([' titular ', 'titular', 'fantasma', null]), ['titular']);
  assert.deepEqual(normalizarRoles('no-es-arreglo'), []);
  assert.deepEqual(normalizarRoles(undefined), []);
});

test('derivarRoles mapea los tipos no comodines sin consultar origenes', () => {
  assert.deepEqual(derivarRoles({ tipo: 'anfitrion', origenes: [] }), { roles: ['anfitrion_guia'], pendiente: false });
  assert.deepEqual(derivarRoles({ tipo: 'proveedor', origenes: [] }), { roles: ['proveedor'], pendiente: false });
  assert.deepEqual(derivarRoles({ tipo: 'operador', origenes: [] }), { roles: ['operador'], pendiente: false });
});

test('el comodin se resuelve por origen y marca pendiente si no tiene origenes', () => {
  assert.deepEqual(derivarRoles({ tipo: 'aliado', origenes: ['iwage_gestion'] }), { roles: ['titular'], pendiente: false });
  assert.deepEqual(derivarRoles({ tipo: 'aliado', origenes: ['iwage_naturaleza'] }), { roles: ['anfitrion_guia'], pendiente: false });
  assert.deepEqual(derivarRoles({ tipo: 'aliado', origenes: [] }), { roles: [], pendiente: true });
});

test('un titular que no se liquida solo no recibe operador', () => {
  assert.deepEqual(derivarRoles({ tipo: 'operador', origenes: [], mismoLiquidador: true }).roles, ['operador']);
  assert.deepEqual(derivarRoles({ tipo: 'aliado', origenes: ['iwage_tierras'], mismoLiquidador: true }), { roles: ['titular', 'operador'], pendiente: false });
  assert.deepEqual(derivarRoles({ tipo: 'aliado', origenes: ['iwage_tierras'], mismoLiquidador: false }), { roles: ['titular'], pendiente: false });
});

test('el catalogo esta congelado', () => {
  assert.ok(Object.isFrozen(ROLES_ALIADO));
});

test('los origenes se acumulan y el orden de entrada no cambia el resultado', () => {
  assert.deepEqual(derivarRoles({ tipo: 'aliado', origenes: ['iwage_naturaleza', 'iwage_tierras'] }), { roles: ['titular', 'anfitrion_guia'], pendiente: false });
  assert.deepEqual(derivarRoles({ tipo: 'aliado', origenes: ['iwage_tierras', 'iwage_naturaleza'] }).roles, ['titular', 'anfitrion_guia']);
  assert.deepEqual(derivarRoles({ tipo: 'aliado', origenes: [' iwage_gestion ', 'iwage_gestion'] }).roles, ['titular'], 'recorta y dedupa');
});

test('iwage_hospeda es la misma marca que iwage_gestion', () => {
  assert.deepEqual(derivarRoles({ tipo: 'aliado', origenes: ['iwage_hospeda'] }), { roles: ['titular'], pendiente: false });
});

test('un origen permitido pero de marca de operacion propia queda pendiente', () => {
  assert.deepEqual(derivarRoles({ tipo: 'aliado', origenes: ['iwage_cafe'] }), { roles: [], pendiente: true });
  assert.deepEqual(derivarRoles({ tipo: 'aliado', origenes: ['iwage_granja', 'iwage_meliponas'] }), { roles: [], pendiente: true });
});

test('un tipo fuera del vocabulario o una llamada sin argumentos queda pendiente', () => {
  assert.deepEqual(derivarRoles({ tipo: 'cliente', origenes: ['iwage_gestion'] }), { roles: [], pendiente: true });
  assert.deepEqual(derivarRoles({} ), { roles: [], pendiente: true });
});

test('el operador extra solo lo gana el titular', () => {
  assert.deepEqual(derivarRoles({ tipo: 'aliado', origenes: ['iwage_naturaleza'], mismoLiquidador: true }), { roles: ['anfitrion_guia'], pendiente: false });
  assert.deepEqual(derivarRoles({ tipo: 'anfitrion', origenes: ['iwage_tierras'], mismoLiquidador: true }), { roles: ['anfitrion_guia'], pendiente: false });
});

// Task 6: script de backfill. Se anexa aqui para no alterar los 11 tests anteriores.
const lee = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const { planificarBackfill, cuerpoBackfill, traerTodos, ejecutar } = await import('../scripts/backfill-roles-aliado.mjs');

test('planificarBackfill solo toca aliados con roles vacios y reporta origenes sin mapa', () => {
  const plan = planificarBackfill([
    { id: 1, documentId: 'a1', tipo: 'anfitrion', roles: null },
    { id: 2, documentId: 'a2', tipo: 'aliado', roles: [] },
    { id: 3, documentId: 'a3', tipo: 'proveedor', roles: ['proveedor'] },
    { id: 4, documentId: 'a4', tipo: 'aliado', roles: [] },
  ], { origenesPorAliado: { a1: ['iwage_granja'], a2: ['iwage_tierras', 'iwage_complementos'], a3: [], a4: ['iwage_granja'] } });
  assert.deepEqual(plan.cambios, [
    { id: 1, documentId: 'a1', roles: ['anfitrion_guia'], pendiente: false, sinMapa: ['iwage_granja'] },
    { id: 2, documentId: 'a2', roles: ['titular'], pendiente: false, sinMapa: ['iwage_complementos'] },
    { id: 4, documentId: 'a4', roles: [], pendiente: true, sinMapa: ['iwage_granja'] },
  ]);
  assert.equal(plan.omitidos, 1);
});

test('traerTodos paga hasta pageCount porque maxLimit=100 clampa el pageSize', async () => {
  const rutas = [];
  const total = 237;
  const api = async (path) => {
    rutas.push(path);
    const page = Number((path.match(/pagination\[page\]=(\d+)/) || [])[1] || 1);
    const desde = (page - 1) * 100;
    return {
      data: Array.from({ length: Math.min(100, total - desde) }, (_, i) => ({ documentId: `f${desde + i}` })),
      meta: { pagination: { page, pageCount: 3, total } },
    };
  };
  const filas = await traerTodos(api, 'aliados');
  assert.equal(filas.length, 237);
  assert.equal(rutas.length, 3);
  assert.ok(rutas.every((r) => r.includes('pagination[pageSize]=100')), 'nunca pedir mas de maxLimit');
});

test('traerTodos lanza si el servidor entrega menos filas que el total que declara', async () => {
  const api = async () => ({ data: [{ documentId: 'f1' }], meta: { pagination: { page: 1, pageCount: 1, total: 40 } } });
  await assert.rejects(() => traerTodos(api, 'aliados'), /leidas 1 de 40/);
});

test('cuerpoBackfill preserva metadata, limpia el flag y no reescribe lo igual', () => {
  const pendiente = { documentId: 'a2', roles: [], pendiente: true, sinMapa: ['iwage_granja'] };
  assert.deepEqual(
    cuerpoBackfill(pendiente, { roles: [], metadata: { nota: 'x' } }),
    { data: { roles: [], metadata: { nota: 'x', clasificacion_pendiente: true } } },
  );
  assert.deepEqual(cuerpoBackfill(pendiente, { roles: null }), { data: { roles: [], metadata: { clasificacion_pendiente: true } } });
  const claro = { documentId: 'a2', roles: ['titular'], pendiente: false };
  assert.deepEqual(
    cuerpoBackfill(claro, { roles: [], metadata: { nota: 'x', clasificacion_pendiente: true } }),
    { data: { roles: ['titular'], metadata: { nota: 'x' } } },
    'el flag debe poder volver a false',
  );
  assert.equal(cuerpoBackfill(claro, { roles: ['titular'], metadata: {} }), null, 'nada que escribir: no hay re-PUT');
  assert.deepEqual(cuerpoBackfill(claro, { roles: [], metadata: 'corrupto' }), { data: { roles: ['titular'] } }, 'un metadata no-objeto no se pisa');
});

test('ejecutar no escribe sin aplicar y con aplicar escribe por documentId', async () => {
  const urls = [];
  const api = async (path) => {
    urls.push(path);
    return path.startsWith('/api/aliados')
    ? { data: [{ id: 7, documentId: 'a7', tipo: 'aliado', roles: [], metadata: { nota: 'x' } }], meta: { pagination: { page: 1, pageCount: 1, total: 1 } } }
    : { data: [{ origen: 'iwage_tierras', aliado: { documentId: 'a7' } }], meta: { pagination: { page: 1, pageCount: 1, total: 1 } } };
  };
  const llamadas = [];
  const escribir = async (documentId, body) => { llamadas.push([documentId, body]); return true; };
  const log = [];
  const dry = await ejecutar({ api, escribir, aplicar: false, log: (m) => log.push(m) });
  assert.equal(llamadas.length, 0, 'el dry-run no toca la escritura');
  assert.deepEqual(dry.cambios.map((c) => c.documentId), ['a7']);
  assert.match(log[0], /^DRY-RUN: 1 cambios, 0 ya poblados, 0 pendientes/);
  const mojado = await ejecutar({ api, escribir, aplicar: true, log: () => {} });
  assert.deepEqual(llamadas, [['a7', { data: { roles: ['titular'] } }]]);
  assert.equal(mojado.escritos, 1);
  assert.deepEqual(mojado.fallos, []);
  // ADR-008 §3.3: los roles se derivan solo de recursos activos; el url registrado prueba que el
  // filtro viaja en la llamada real y no solo en el codigo fuente.
  const recursos = urls.filter((u) => u.startsWith('/api/recursos-reservables'));
  const aliados = urls.filter((u) => u.startsWith('/api/aliados'));
  assert.ok(recursos.length >= 1 && aliados.length >= 1, 'ejecutar debe listar ambas colecciones');
  assert.ok(
    recursos.every((u) => u.includes('filters[activo][$eq]=true')),
    'recursos-reservables debe pedirse con filtro de activos: un recurso dado de baja derivaria roles para siempre',
  );
  assert.ok(
    aliados.every((u) => !u.includes('filters[activo]')),
    'los aliados se listan todos: el filtro de vigencia es de recursos, no de aliados',
  );
});

test('el backfill escribe por documentId, como todos los scripts del repo', () => {
  const src = lee('scripts/backfill-roles-aliado.mjs');
  assert.match(src, /\/api\/aliados\/\$\{documentId\}/, 'el PUT debe dirigirse al documentId');
  assert.doesNotMatch(src, /\/api\/aliados\/\$\{(?:c\.id|id)\}/, 'Strapi 5 no resuelve PUT por id numerico');
});

test('el bloque CLI esta protegido por el guard estricto y exige token', () => {
  const src = lee('scripts/backfill-roles-aliado.mjs');
  assert.match(src, /import\.meta\.url === pathToFileURL\(process\.argv\[1\]/, 'guard estricto: importar el modulo no ejecuta nada');
  assert.match(src, /STRAPI_TOKEN es obligatorio/);
  assert.match(src, /aplicar: process\.argv\.includes\('--apply'\)/);
});

test('ORIGENES_MAPEADOS es la fuente unica del catalogo de origenes', async () => {
  const { ORIGENES_MAPEADOS } = await import('../src/lib/roles-aliado.mjs');
  assert.deepEqual([...ORIGENES_MAPEADOS].sort(), ['iwage_gestion', 'iwage_hospeda', 'iwage_naturaleza', 'iwage_tierras']);
});
