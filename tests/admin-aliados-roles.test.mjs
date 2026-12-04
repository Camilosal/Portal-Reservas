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
  assert.deepEqual(schema.attributes.tipo.enum, ['operador', 'aliado', 'anfitrion', 'proveedor']);
});

for (const ruta of ['src/pages/api/admin/aliados/index.ts', 'src/pages/api/admin/aliados/[id].ts']) {
  test(`${ruta} valida roles contra el catalogo antes de escribir`, () => {
    const src = lee(ruta);
    assert.match(src, /from '.*roles-aliado/);
    assert.match(src, /normalizarRoles/);
    assert.match(src, /Roles de aliado inválidos/);
  });
}
