// tests/admin-aliados-roles-lectura.test.mjs
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

const lee = (p) => readFileSync(fileURLToPath(new URL(`../${p}`, import.meta.url)), 'utf8');

const CLAVE_GUARD = `pathname === '/api/admin/aliados/roles'`;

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

// El contrato real del reconciliador: solo GET, roles normalizados en el call site,
// busqueda acotada al documentId pedido, y 400/404 distinguibles.
test('la ruta ancla el export GET, la normalizacion del payload y las ramas de error', () => {
  const src = lee('src/pages/api/admin/aliados/roles.ts');
  assert.match(src, /export const GET: APIRoute/, 'la pagina debe exportar GET: otro metodo no la monta en la ruta');
  assert.match(src, /roles:\s*normalizarRoles\(/, 'el payload debe normalizar en el lugar de llamada, no devolver roles crudo');
  assert.match(src, /filters:\s*\{\s*documentId:\s*\{\s*\$eq:\s*aliadoId\s*\}\s*\}/, 'sin el filtro por documentId la ruta devolveria el primer aliado de la pagina');
  assert.match(src, /error:\s*'falta_aliado'\s*\},\s*400/, 'parametro ausente es 400, no 404: el reconciliador contaria el aliado como borrado');
  assert.match(src, /error:\s*'aliado_no_encontrado'\s*\},\s*404/, 'un aliado inexistente debe responder 404 con su codigo de error');
});

// Afirmacion estructural, no substring: la cadena del pathname puede existir en un
// comentario o despues del guard de sesion y el match plano seguiria verde.
test('el pathname de roles vive dentro del guard de token de servicio, antes del de sesion', () => {
  const src = lee('src/middleware.ts');
  const desmarque = src.indexOf('Service token auth for internal sync endpoint');
  const clave = src.indexOf(CLAVE_GUARD);
  const publico = src.indexOf('if (!isPublic)');

  assert.ok(desmarque > -1, 'no existe el marcador del bloque de token de servicio');
  assert.ok(clave > -1, 'no existe la entrada de ruta de roles en el middleware');
  assert.ok(publico > -1, 'no existe el guard de sesion if (!isPublic)');

  // dentro de la condicion entre parentesis cuyo cuerpo abre con const syncToken
  assert.match(
    src,
    /(?:^|\n)[ \t]*\|\|[ \t]*pathname === '\/api\/admin\/aliados\/roles'[ \t]*\n[ \t]*\) \{\n[ \t]*const syncToken\b/,
    'el termino de roles debe estar ACTIVO en la condicion: la regex vieja (if ([^)]*...)) matcheaba tambien con el termino comentado, porque [^)]* atraviesa el texto del comentario',
  );
  assert.ok(desmarque < clave, 'la entrada de roles debe ir despues del marcador del guard de token');
  assert.ok(clave < publico, 'la entrada de roles debe ir antes de if (!isPublic): despues cae en autenticacion por cookie y el reconciliador recibe 401');

  const cuerpo = src.slice(clave, publico);
  assert.match(cuerpo, /if \(!matches\)[\s\S]*?status: 401/, 'el guard debe cortar sin token valido con 401');
});
