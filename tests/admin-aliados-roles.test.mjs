// tests/admin-aliados-roles.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const lee = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');
const schema = JSON.parse(lee('strapi/src/api/aliado/content-types/aliado/schema.json'));

test('aliado declara roles aditivo y conserva tipo intacto', () => {
  assert.equal(schema.attributes.roles.type, 'json');
  assert.deepEqual(schema.attributes.roles.default, []);
  assert.notEqual(schema.attributes.roles.required, true, 'roles no puede ser obligatorio: [] es estado legal');
  assert.equal(schema.options.draftAndPublish, false, 'KH-10 no cambia el ciclo de publicacion');
  assert.deepEqual(schema.attributes.tipo.enum, ['operador', 'aliado', 'anfitrion', 'proveedor']);
});

// (ruta, llamada que escribe, regex que prueba que el payload persiste roles)
const CONTRATO = [
  ['src/pages/api/admin/aliados/index.ts', 'strapiCreate', /strapiCreate<any>\('aliados',\s*\{[\s\S]*?\broles,/],
  ['src/pages/api/admin/aliados/[id].ts', 'strapiUpdate', /patch\.roles\s*=\s*roles/],
];

for (const [ruta, llamada, persiste] of CONTRATO) {
  test(`${ruta} valida roles contra el catalogo antes de escribir`, () => {
    const src = lee(ruta);
    assert.match(src, /from '.*roles-aliado/);
    assert.match(src, /normalizarRoles/);
    assert.match(src, /Roles de aliado inválidos/);
    assert.match(src, /!Array\.isArray\(body\.roles\)/, 'un payload no-array no debe borrarselo en silencio');
    assert.match(src, persiste, 'el guard valida pero el payload nunca persiste roles');
    const escribe = src.indexOf(llamada + '<'); // la llamada (strapiCreate<any>), no la importación
    assert.ok(escribe > -1, `no existe la llamada ${llamada}`);
    assert.ok(src.indexOf('Roles de aliado inválidos') < escribe, 'el guard debe rechazar antes de escribir');
  });
}
