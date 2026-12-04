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
const { planificarBackfill } = await import('../scripts/backfill-roles-aliado.mjs');

test('planificarBackfill solo toca aliados con roles vacios y reporta pendientes', () => {
  const plan = planificarBackfill([
    { id: 1, documentId: 'a1', tipo: 'anfitrion', origenes: [], roles: null },
    { id: 2, documentId: 'a2', tipo: 'aliado', origenes: [], roles: [] },
    { id: 3, documentId: 'a3', tipo: 'proveedor', origenes: [], roles: ['proveedor'] },
  ], { origenesPorAliado: { a1: [], a2: [], a3: [] } });
  assert.deepEqual(plan.cambios, [
    { id: 1, documentId: 'a1', roles: ['anfitrion_guia'], pendiente: false },
    { id: 2, documentId: 'a2', roles: [], pendiente: true },
  ]);
  assert.equal(plan.omitidos, 1);
});

test('el backfill escribe por documentId, como todos los scripts del repo', () => {
  const src = lee('scripts/backfill-roles-aliado.mjs');
  assert.match(src, /\$\{c\.documentId\}/, 'el PUT debe dirigirse al documentId');
  assert.doesNotMatch(src, /\/api\/aliados\/\$\{c\.id\}/, 'Strapi 5 no resuelve PUT por id numerico');
});

test('el dry-run no escribe: la salida de fetch solo ocurre detras de --apply', () => {
  const src = lee('scripts/backfill-roles-aliado.mjs');
  assert.ok(src.indexOf("process.exit(0)") < src.indexOf("method: 'PUT'"), 'hay que salir antes de cualquier escritura');
});
