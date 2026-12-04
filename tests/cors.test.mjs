import test from 'node:test';
import assert from 'node:assert/strict';
import { buildCorsHeaders, isAllowedCorsOrigin } from '../src/lib/cors.ts';

test('permite iwage.co y todos los subdominios de marca *.iwage.co', () => {
  const validos = [
    'https://iwage.co',
    'https://www.iwage.co',
    'https://hospeda.iwage.co',
    'https://granja.iwage.co',
    'https://meliponas.iwage.co',
    'https://cafe.iwage.co',
    'https://tierras.iwage.co',
    'https://naturaleza.iwage.co',
    'https://gallinero.iwage.co',
    'https://espaciosplus.com',
    'https://www.espaciosplus.com',
    'http://localhost:4325',
  ];

  for (const origin of validos) {
    assert.equal(isAllowedCorsOrigin(origin), true, `Debió permitir ${origin}`);
    const headers = buildCorsHeaders(origin);
    assert.equal(headers['Access-Control-Allow-Origin'], origin);
    assert.equal(headers.Vary, 'Origin');
  }
});

test('rechaza orígenes externos o maliciosos en CORS', () => {
  const invalidos = [
    null,
    undefined,
    '',
    'http://hospeda.iwage.co',
    'https://notiwage.co',
    'https://iwage.co.evil.com',
    'https://iwage.co@evil.com',
    'https://hospeda.iwage.co:8443',
    'https://hospeda.iwage.co/ruta',
    'https://evil.com',
  ];

  for (const origin of invalidos) {
    assert.equal(isAllowedCorsOrigin(origin), false, `Debió rechazar ${String(origin)}`);
    assert.deepEqual(buildCorsHeaders(origin), {});
  }
});
