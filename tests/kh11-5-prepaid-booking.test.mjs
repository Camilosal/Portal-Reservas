import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import { isKh11FlagEnabled } from '../src/lib/kh11-commerce-core.mjs';

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const readText = (rel) => readFileSync(join(appRoot, rel), 'utf8');

test('KH-11.5 esquema Strapi reserva-acompanamiento y endpoint privado con HMAC y flag apagado por defecto', () => {
  const schema = JSON.parse(
    readText('strapi/src/api/reserva-acompanamiento/content-types/reserva-acompanamiento/schema.json'),
  );
  assert.equal(schema.collectionName, 'reservas_acompanamiento');
  assert.equal(schema.options.draftAndPublish, false);
  assert.equal(schema.attributes.operacion_id.unique, true);
  assert.equal(schema.attributes.operacion_id.required, true);
  assert.deepEqual(schema.attributes.cobertura.enum, ['derecho_preadquirido']);
  assert.equal(schema.attributes.importe_cobrar_minor.default, 0);
  assert.equal(schema.attributes.version_monotonica.default, 1);

  assert.equal(isKh11FlagEnabled('KH11_BOOKING_ENABLED', {}), false);

  const endpointSrc = readText('src/pages/api/integrations/formacion/reservas-prepagadas.ts');
  assert.match(endpointSrc, /timingSafeEqual/);
  assert.match(endpointSrc, /KH11_BOOKING_ENABLED/);
  assert.match(endpointSrc, /kh11_booking_disabled/);
});
