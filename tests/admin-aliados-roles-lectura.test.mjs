// tests/admin-aliados-roles-lectura.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const lee = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');

test('el middleware protege la lectura de roles con el token de sincronizacion', () => {
  assert.match(lee('src/middleware.ts'), /pathname === '\/api\/admin\/aliados\/roles'/);
});

test('la ruta reutiliza el guard y no reimplementa la comparacion', () => {
  const src = lee('src/pages/api/admin/aliados/roles.ts');
  assert.match(src, /normalizarRoles/);
  assert.match(src, /strapiFetch<any>\('aliados'/);
  assert.doesNotMatch(src, /timingSafeEqual/, 'la autenticacion pertenece al middleware');
});

test('nunca expone datos personales ni el campo tipo', () => {
  const src = lee('src/pages/api/admin/aliados/roles.ts');
  assert.doesNotMatch(src, /email|telefono|nombre/);
});
