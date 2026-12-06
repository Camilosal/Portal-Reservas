import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');

function loadTs(relPath, mocks = {}) {
  return readFile(new URL(relPath, import.meta.url), 'utf8').then((src) => {
    const js = ts.transpileModule(src, {
      compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
    }).outputText;
    const mod = { exports: {} };
    runInNewContext(js, {
      exports: mod.exports,
      module: mod,
      require: (id) => {
        if (id in mocks) return mocks[id];
        return require(id);
      },
      process,
      Buffer,
      URL,
      URLSearchParams,
      Headers,
      Response,
      Request,
      FormData,
      File: globalThis.File,
      AbortSignal,
      console,
    });
    return mod.exports;
  });
}

test('hospeda-vtok firma y verifica enlaces de acompañamiento por propertyDocumentId', async () => {
  const vtokMod = await loadTs('../src/lib/hospeda-vtok.ts');
  const secret = 'test-vap-hmac-secret-123';
  const now = 1_760_000_000_000;
  const token = vtokMod.crearTokenVerificadorHospeda({
    propertyDocumentId: 'prop-doc-1',
    actor: 'Carlos Verificador',
    ttlSeconds: 3600,
    ahoraMs: now,
    secret,
  });
  assert.ok(token);
  const ok = vtokMod.verificarTokenVerificadorHospeda(token, 'prop-doc-1', { secret, ahoraMs: now + 1000 });
  assert.equal(ok?.origen, 'cuenta_verificador');
  assert.equal(ok?.actor, 'Carlos Verificador');
  assert.equal(vtokMod.verificarTokenVerificadorHospeda(token, 'otro-doc', { secret, ahoraMs: now + 1000 }), null);
  assert.equal(vtokMod.verificarTokenVerificadorHospeda(`${token.slice(0, -2)}aa`, 'prop-doc-1', { secret, ahoraMs: now + 1000 }), null);
  assert.equal(vtokMod.verificarTokenVerificadorHospeda(token, 'prop-doc-1', { secret, ahoraMs: now + 3600_001 }), null);

  const linkFromLoopback = vtokMod.crearEnlaceFichaVerificadorHospeda({
    originUrl: 'http://localhost:4326',
    propertyDocumentId: 'prop-doc-1',
    actor: 'Carlos Verificador',
    secret,
  });
  assert.equal(linkFromLoopback.startsWith('https://reservas.iwage.co/mi-cuenta/alojamientos/ficha?'), true);

  const linkFromForwarded = vtokMod.crearEnlaceFichaVerificadorHospeda({
    originUrl: 'http://localhost:4326',
    headers: new Headers({ 'x-forwarded-host': 'staging.reservas.iwage.co', 'x-forwarded-proto': 'https' }),
    propertyDocumentId: 'prop-doc-1',
    actor: 'Carlos Verificador',
    secret,
  });
  assert.equal(linkFromForwarded.startsWith('https://staging.reservas.iwage.co/mi-cuenta/alojamientos/ficha?'), true);
});

test('portal-recursos valida los 4 pasos de experiencias y exige portada + protocolo al enviar', async () => {
  const classifier = await import('../src/lib/kh12-ecosistema-classifier.mjs');
  const recursosMod = await loadTs('../src/lib/portal-recursos.ts', {
    './disponibilidad': { parseConfig: (v) => v },
    './kh12-ecosistema-classifier.mjs': classifier,
  });

  const { data, error } = recursosMod.validarCamposRecurso(
    {
      nombre: 'Avistamiento en Ambalá',
      descripcion: 'Caminata de interpretación ambiental',
      tipo: 'experiencia',
      precio_base: 150000,
      capacidad_maxima: 8,
      duracion_minutos: 180,
      metadata: {
        categoria: 'Naturaleza',
        ubicacion: 'Vereda Ambalá, Ibagué',
        highlights: ['Aves locales', 'Café campesino'],
        safety_content: { protocolo: 'Radio VHF y botiquín certificado' },
        media_ids: [101],
        imagen_hero_id: 101,
        imagenes: ['https://iwage.co/uploads/foto1.webp'],
      },
    },
    ['iwage_naturaleza'],
  );
  assert.equal(error, undefined);
  assert.equal(data.metadata.imagen_hero_id, 101);
  assert.equal(data.metadata.safety_content.protocolo, 'Radio VHF y botiquín certificado');

  assert.match(
    recursosMod.validarParaEnvio({
      nombre: 'Sin foto',
      descripcion: 'Texto',
      tipo: 'experiencia',
      precio_base: 90000,
      metadata: { safety_content: { protocolo: 'OK' } },
    }),
    /portada/i,
  );
  assert.equal(
    recursosMod.validarParaEnvio({
      nombre: 'Completa',
      descripcion: 'Texto',
      tipo: 'experiencia',
      precio_base: 90000,
      metadata: {
        media_ids: [101],
        imagenes: ['https://iwage.co/uploads/a.webp'],
        safety_content: { protocolo: 'Protocolo verificado' },
      },
    }),
    null,
  );
});

test('upload de medios valida sesión y formatos y ficha Hospeda usa PortalLayout', () => {
  const uploadSrc = fs.readFileSync(new URL('../src/pages/api/portal/media/upload.ts', import.meta.url), 'utf8');
  assert.match(uploadSrc, /ALLOWED_MIME_TYPES/);
  assert.match(uploadSrc, /application\/pdf/);
  assert.match(uploadSrc, /IWAGE_UPLOAD_API_TOKEN/);

  const fichaSrc = fs.readFileSync(new URL('../src/pages/mi-cuenta/alojamientos/ficha.astro', import.meta.url), 'utf8');
  assert.match(fichaSrc, /<PortalLayout\b/);
  assert.match(fichaSrc, /<HospedaFichaWizard\b/);

  const wizardSrc = fs.readFileSync(new URL('../src/components/HospedaFichaWizard.astro', import.meta.url), 'utf8');
  assert.match(wizardSrc, /rnt_estado/);
});
