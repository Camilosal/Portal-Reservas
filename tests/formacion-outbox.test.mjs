import assert from 'node:assert/strict';
import { createHmac, createHash } from 'node:crypto';
import { createServer as createHttpServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { test } from 'node:test';

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));

test('formacion-enrollment-outbox detecta recursos de formación, firma HMAC y genera SSO válido', async () => {
  const { createServer: createViteServer } = await import(pathToFileURL(join(appRoot, 'node_modules/vite/dist/node/index.js')));
  const received = [];
  const server = createHttpServer(async (req, res) => {
    let raw = '';
    for await (const ch of req) raw += ch;
    received.push({ headers: req.headers, raw, url: req.url, method: req.method });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, enrollmentStatus: 'active' }));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;

  process.env.FORMACION_API_URL = `http://127.0.0.1:${port}`;
  process.env.FORMACION_PUBLIC_URL = 'https://formacion.iwage.co';
  process.env.FORMACION_RESERVAS_HMAC_SECRET = 'test-reservas-hmac';
  process.env.FORMACION_RESERVAS_SSO_SECRET = 'test-reservas-sso';

  const vite = await createViteServer({ root: appRoot, server: { middlewareMode: true }, appType: 'custom' });
  try {
    const mod = await vite.ssrLoadModule('/src/lib/formacion-enrollment-outbox.ts');

    assert.equal(mod.extractFormacionTarget({ metadata: null }), null);
    const target = mod.extractFormacionTarget({ metadata: { formacion_slug: 'taller-meliponicultura-basica', formacion_programa_id: 'prog_1' } });
    assert.equal(target.programaSlug, 'taller-meliponicultura-basica');

    const skip = await mod.dispatchFormacionEnrollment({
      eventType: 'enrollment.paid',
      reference: 'RSV-001',
      recurso: { metadata: {} },
      cliente: { email: 'a@b.co' },
    });
    assert.equal(skip.skipped, true);

    const ok = await mod.dispatchFormacionEnrollment({
      eventType: 'enrollment.paid',
      reference: 'RSV-002',
      transactionId: 'tx_2',
      recurso: { metadata: { formacion_slug: 'taller-meliponicultura-basica', formacion_programa_id: 'prog_1' } },
      cliente: { email: 'Alumno@Iwage.co', nombre: 'Alumno', documentId: 'cli_1' },
    });
    assert.equal(ok.dispatched, true);
    assert.equal(received.length, 1);

    const req = received[0];
    const ts = req.headers['x-formacion-timestamp'];
    const sig = req.headers['x-formacion-signature'];
    const bodyHash = createHash('sha256').update(req.raw, 'utf8').digest('hex');
    const expectedSig = createHmac('sha256', 'test-reservas-hmac').update(`${ts}.POST.${req.url}.${bodyHash}`).digest('hex');
    assert.equal(sig, expectedSig);

    const ssoUrl = mod.buildFormacionSsoUrl({ email: 'Cliente@Iwage.co', nombre: 'Cliente', reservasClienteId: 'cli_99' });
    const parsedUrl = new URL(ssoUrl);
    assert.equal(parsedUrl.pathname, '/auth/sso');
    assert.equal(parsedUrl.searchParams.get('source'), 'reservas');
    const payload = parsedUrl.searchParams.get('payload');
    const ssoSig = parsedUrl.searchParams.get('sig');
    assert.equal(ssoSig, createHmac('sha256', 'test-reservas-sso').update(payload).digest('base64url'));
  } finally {
    await vite.close();
    server.close();
  }
});
