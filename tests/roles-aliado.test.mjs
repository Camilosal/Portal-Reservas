// tests/roles-aliado.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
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
