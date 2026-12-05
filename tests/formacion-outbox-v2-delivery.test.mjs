import { test } from 'node:test';
import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createServer } from 'vite';

test('v2 permanece deshabilitado antes de enviar o persistir eventos', async () => {
  const originalFetch = globalThis.fetch;
  process.env.STRAPI_URL = 'http://strapi.invalid';
  process.env.FORMACION_API_URL = 'http://formacion.invalid';
  process.env.FORMACION_RESERVAS_HMAC_SECRET = 'secreto-sintetico';
  const requests = [];
  globalThis.fetch = async (url) => {
    requests.push(String(url));
    throw new Error('Solicitud externa inesperada');
  };
  const vite = await createServer({
    configFile: false, envFile: false, root: process.cwd(),
    resolve: { alias: { ioredis: join(process.cwd(), 'tests/fixtures/redis-in-memory.mjs') } },
    cacheDir: join(tmpdir(), `kh11-v2-${process.pid}`),
    server: { middlewareMode: true }, appType: 'custom', logLevel: 'silent',
  });
  try {
    const { dispatchFormacionEnrollment } = await vite.ssrLoadModule('/src/lib/formacion-enrollment-outbox.ts');
    const input = {
      identityVersion: 'v2', reference: 'ORD-1', lineId: 'L-1', componentId: 'C-1', beneficiaryId: 'B-1',
      eventType: 'enrollment.paid', recurso: { metadata: { formacion_recurso_slug: 'recurso' } },
      cliente: { email: 'prueba@example.invalid' },
    };
    await assert.rejects(dispatchFormacionEnrollment(input), /permanece deshabilitado/);
    assert.equal(requests.length, 0);
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});
