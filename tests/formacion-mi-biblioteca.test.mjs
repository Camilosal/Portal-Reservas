import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { dirname, join } from 'node:path';
import test from 'node:test';
import { fileURLToPath, pathToFileURL } from 'node:url';

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));

function withEnv(vars, fn) {
  const prev = {};
  for (const [k, v] of Object.entries(vars)) {
    prev[k] = process.env[k];
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  return Promise.resolve()
    .then(fn)
    .finally(() => {
      for (const [k, v] of Object.entries(prev)) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    });
}

async function loadOutboxModule() {
  const { createServer: createViteServer } = await import(
    pathToFileURL(join(appRoot, 'node_modules/vite/dist/node/index.js'))
  );
  const vite = await createViteServer({
    root: appRoot,
    server: { middlewareMode: true },
    appType: 'custom',
    optimizeDeps: { noDiscovery: true },
    logLevel: 'silent',
  });
  const mod = await vite.ssrLoadModule('/src/lib/formacion-enrollment-outbox.ts');
  return { vite, mod };
}

test('fetchMiBibliotecaFormacion firma HMAC canónico y parsea biblioteca desde Formación', async () => {
  const { vite, mod } = await loadOutboxModule();
  const secret = 'kh04-hmac-test-secret';
  const originalFetch = globalThis.fetch;
  let capturedHeaders = null;
  let capturedUrl = '';

  globalThis.fetch = async (url, init) => {
    capturedUrl = String(url);
    capturedHeaders = init?.headers || {};
    return new Response(
      JSON.stringify({
        ok: true,
        subjectKey: 'subj_abc',
        grantsCount: 1,
        items: [
          {
            recursoDocumentId: 'rec_1',
            recursoSlug: 'guia-test',
            titulo: 'Guía Técnica',
            subtitulo: null,
            tipoRecurso: 'guia',
            modalidadEntrega: 'descargable',
            licenciaActual: 'abierta_cc_by',
            marcaNombre: 'Espacios Plus',
            programaSlug: null,
            accesoVigente: true,
            origenes: [{ grantCodigo: 'GR-1', estado: 'activo', activoVigente: true, origenActivacion: 'compra_reservas' }],
            versionesAccesibles: [{ semver: '1.0.0', activos: [{ assetKey: 'a-1', titulo: 'PDF', formato: 'pdf', downloadUrl: '/api/assets/a-1/download' }] }],
          },
        ],
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };

  try {
    await withEnv({ FORMACION_API_URL: 'http://formacion.local', FORMACION_RESERVAS_HMAC_SECRET: secret }, async () => {
      const res = await mod.fetchMiBibliotecaFormacion({ email: 'Persona@Ejemplo.com' });
      assert.equal(res.ok, true);
      assert.equal(res.subjectKey, 'subj_abc');
      assert.equal(res.items.length, 1);
      assert.equal(res.items[0].recursoSlug, 'guia-test');

      const parsedUrl = new URL(capturedUrl);
      const pathAndQuery = `${parsedUrl.pathname}${parsedUrl.search}`;
      const ts = capturedHeaders['x-formacion-timestamp'];
      const sig = capturedHeaders['x-formacion-signature'];
      const emptyHash = crypto.createHash('sha256').update('').digest('hex');
      const expected = crypto.createHmac('sha256', secret).update(`${ts}.GET.${pathAndQuery}.${emptyHash}`).digest('hex');
      assert.equal(sig, expected);
    });
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});

test('fetchMiBibliotecaFormacion falla de forma segura si Formación responde 503 o falta config', async () => {
  const { vite, mod } = await loadOutboxModule();
  const originalFetch = globalThis.fetch;
  try {
    await withEnv({ FORMACION_API_URL: '', FORMACION_RESERVAS_HMAC_SECRET: '' }, async () => {
      const unconfigured = await mod.fetchMiBibliotecaFormacion({ email: 'user@ejemplo.com' });
      assert.equal(unconfigured.ok, false);
      assert.deepEqual(unconfigured.items, []);
    });

    globalThis.fetch = async () => new Response(JSON.stringify({ ok: false, error: 'Servicio no disponible' }), { status: 503 });
    await withEnv({ FORMACION_API_URL: 'http://formacion.local', FORMACION_RESERVAS_HMAC_SECRET: 'sec' }, async () => {
      const downed = await mod.fetchMiBibliotecaFormacion({ email: 'user@ejemplo.com' });
      assert.equal(downed.ok, false);
      assert.deepEqual(downed.items, []);
      assert.match(downed.error || '', /Servicio no disponible/);
    });
  } finally {
    globalThis.fetch = originalFetch;
    await vite.close();
  }
});
