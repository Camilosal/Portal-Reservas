import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const readText = (rel) => readFileSync(join(appRoot, rel), 'utf8');

test('KH-11 Jitsi: esquema y controlador de reserva-acompanamiento generan sala opaca, rotan al reprogramar y limpian al cancelar', () => {
  const schema = JSON.parse(
    readText('strapi/src/api/reserva-acompanamiento/content-types/reserva-acompanamiento/schema.json'),
  );
  assert.ok(schema.attributes.modalidad);
  assert.equal(schema.attributes.modalidad.default, 'virtual');
  assert.ok(schema.attributes.meeting_provider);
  assert.ok(schema.attributes.meeting_url);

  const controller = readText('strapi/src/api/reserva-acompanamiento/controllers/reserva-acompanamiento.ts');
  assert.match(controller, /KH11_MEETING_BASE_URL/);
  assert.match(controller, /https:\/\/meet\.jit\.si/);
  assert.match(controller, /randomBytes\(16\)/);
  assert.match(controller, /config\.fileRecordingsEnabled=false/);
  assert.match(controller, /config\.liveStreamingEnabled=false/);
  assert.match(controller, /rotatedMeeting = buildOpaqueJitsiMeetingUrl/);
  assert.match(controller, /meeting_url:\s*null/);
});
