import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import test from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  classifyReservationLineType,
  computePartnerLiquidationSummary,
  resolveEffectiveCommissionPct,
} from '../src/lib/liquidaciones-core.mjs';

const require = createRequire(import.meta.url);
const ts = require('typescript');

test('KH-09.1 Liquidaciones: combina reservas presenciales y órdenes digitales con override por recurso', () => {
  const recPresencial = {
    documentId: 'rec-pres',
    slug: 'taller-meliponas',
    nombre: 'Taller Presencial Meliponas',
    tipo: 'experiencia',
    tipo_disponibilidad: 'horario_fijo',
    comision_override_pct: null,
  };
  const recDigital = {
    documentId: 'rec-dig',
    slug: 'guia-suelo-vivo',
    nombre: 'Guía Digital Suelo Vivo',
    tipo: 'producto',
    tipo_disponibilidad: 'inmediato',
    comision_override_pct: 12,
  };

  assert.equal(classifyReservationLineType({ recurso: recPresencial }), 'reserva_presencial');
  assert.equal(classifyReservationLineType({ recurso: recDigital }), 'orden_digital');
  assert.equal(resolveEffectiveCommissionPct(recPresencial, 20), 20);
  assert.equal(resolveEffectiveCommissionPct(recDigital, 20), 12);
  assert.equal(resolveEffectiveCommissionPct({ comision_override_pct: 0 }, 20), 0);

  const summary = computePartnerLiquidationSummary({
    defaultCommissionPct: 20,
    reservas: [
      {
        recurso: recPresencial,
        precio_total: 100000,
        confirmada_en: '2026-12-01T10:00:00Z',
      },
      {
        recurso: recDigital,
        precio_total: 50000,
        confirmada_en: '2026-12-01T15:00:00Z',
      },
      {
        recurso: recDigital,
        precio_total: 50000,
        confirmada_en: '2026-12-02T09:00:00Z',
      },
    ],
  });

  assert.equal(summary.comision_porcentaje, 20);
  assert.equal(summary.totales.total_reservas, 3);
  assert.equal(summary.totales.total_reservas_presenciales, 1);
  assert.equal(summary.totales.total_ordenes, 2);
  assert.equal(summary.totales.bruto_reservas, 100000);
  assert.equal(summary.totales.bruto_ordenes, 100000);
  assert.equal(summary.totales.total_bruto, 200000);
  // 20% de 100k = 20k + 12% de 100k = 12k => 32k comisión, 168k neto
  assert.equal(summary.totales.comision, 32000);
  assert.equal(summary.totales.neto, 168000);
});

test('KH-09.1 Sync Recursos: persiste comision_override_pct y origen formacion_aliado con aliado vinculado', async () => {
  const classifier = await import('../src/lib/kh12-ecosistema-classifier.mjs');
  const source = await readFile(new URL('../src/pages/api/admin/recursos/sync.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const createdRecords = [];
  const module = { exports: {} };
  const deps = {
    '../../../../lib/strapi': {
      strapiFetch: async (coll) => {
        if (coll === 'aliados') return { data: [{ documentId: 'aliado-doc-99', activo: true }] };
        return { data: [] };
      },
      strapiCreate: async (_coll, data) => {
        createdRecords.push(data);
        return { data: { documentId: 'rec-new', ...data } };
      },
      strapiUpdate: async () => ({ data: {} }),
      invalidateCache: async () => {},
    },
    '../../../../lib/disponibilidad': {
      generateSlotsForResource: async () => 0,
      generarSlotsIniciales: async () => 0,
      parseConfig: () => ({}),
    },
    '../../../../lib/kh12-ecosistema-classifier.mjs': classifier,
  };

  runInNewContext(js, {
    exports: module.exports,
    module,
    require: (id) => deps[id],
    Response,
    console,
  });

  const res = await module.exports.POST({
    request: {
      json: async () => ({
        nombre: 'Curso Aliado Biocarbón',
        slug: 'curso-aliado-biocarbon',
        tipo: 'producto',
        origen: 'formacion_aliado',
        origen_slug: 'curso-aliado-biocarbon',
        tipo_disponibilidad: 'inmediato',
        comision_override_pct: 15,
        aliado_reservas_document_id: 'aliado-doc-99',
      }),
    },
  });

  assert.equal(res.status, 201);
  assert.equal(createdRecords.length, 1);
  assert.equal(createdRecords[0].origen, 'formacion_aliado');
  assert.equal(createdRecords[0].comision_override_pct, 15);
  assert.equal(createdRecords[0].aliado?.connect?.[0], 'aliado-doc-99');
});

test('KH-09.1 SSO URL Reservas -> Formación: incluye rol=aliado y aliadoId firmado HMAC', async () => {
  const source = await readFile(new URL('../src/lib/formacion-enrollment-outbox.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const module = { exports: {} };
  const ssoSecret = 'sso-secret-kh09-test-1234567890';
  const deps = {
    'node:crypto': crypto,
    './formacion-outbox-core.mjs': {
      assertFormacionResourceEligibleForCheckout: () => ({ ok: true }),
      buildOutboxEventForFormacion: () => null,
      deliverFormacionOutboxPayload: async () => ({ ok: true }),
      extractFormacionTarget: () => null,
      signFormacionCanonical: () => ({ timestamp: '0', signature: 'x' }),
    },
    './strapi': { strapiAction: async () => ({}) },
  };

  runInNewContext(js, {
    exports: module.exports,
    module,
    require: (id) => deps[id],
    Buffer,
    URLSearchParams,
    process: {
      env: {
        FORMACION_PUBLIC_URL: 'https://staging-formacion.iwage.co',
        FORMACION_RESERVAS_SSO_SECRET: ssoSecret,
      },
    },
    console,
  });

  const urlStr = module.exports.buildFormacionSsoUrl({
    email: 'aliado@semillas.co',
    nombre: 'Aliado Semillas',
    reservasUserId: 'usr-1',
    rol: 'aliado',
    aliadoId: 'aliado-doc-99',
    redirectTo: '/operacion/recursos',
  });

  const parsed = new URL(urlStr);
  assert.equal(parsed.pathname, '/auth/sso');
  const encodedPayload = parsed.searchParams.get('payload');
  const sig = parsed.searchParams.get('sig');
  const expectedSig = crypto.createHmac('sha256', ssoSecret).update(encodedPayload).digest('base64url');
  assert.equal(sig, expectedSig);

  const claims = JSON.parse(Buffer.from(encodedPayload, 'base64url').toString('utf8'));
  assert.equal(claims.rol, 'aliado');
  assert.equal(claims.aliadoId, 'aliado-doc-99');
  assert.equal(claims.redirectTo, '/operacion/recursos');
});
