import assert from 'node:assert/strict';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import { createServer } from 'vite';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
import {
  buildAcquisitionQuoteSnapshot,
  signAcquisitionSnapshot,
} from '../src/lib/kh11-commerce-core.mjs';
import { buildOutboxEventsFromSnapshot } from '../src/lib/formacion-outbox-core.mjs';

test('KH-12.6 (Reservas): buildOutboxEventsFromSnapshot emite eventos v2 deterministas con origen paquete y montos netos descontados', () => {
  const built = buildAcquisitionQuoteSnapshot({
    snapshotId: 'snp_ruta_meli_01',
    issuedAt: '2026-12-06T12:00:00Z',
    expiresAt: '2099-01-01T00:00:00Z',
    moneda: 'COP',
    lineas: [
      {
        linea_id: 'L-1',
        oferta_codigo: 'OF-CURSO-COS',
        titulo: 'Curso Cosecha Segura',
        componentes: [
          {
            componente_id: 'C-1-1',
            tipo_componente: 'contenido',
            recurso_id: 'rec-cos',
            recurso_slug: 'curso-cosecha',
            version_id: 'ver-cos-1',
            sku_id: 'SKU-COS-1',
            sku_revision: 1,
            beneficiario_subject_key: 'est:ana_1',
            cantidad_comercial: 1,
            participantes: 1,
            unidades_prestacion: 0,
            precio_unitario_minor: 15_000_000,
            descuento_minor: 3_000_000,
            impuesto_minor: 0,
            autorizado_monto_cero: false,
          },
        ],
      },
      {
        linea_id: 'L-2',
        oferta_codigo: 'OF-MENT-2',
        titulo: 'Mentoría Colmenar',
        componentes: [
          {
            componente_id: 'C-2-1',
            tipo_componente: 'acompanamiento',
            recurso_id: 'rec-ment',
            recurso_slug: 'mentoria-colmenar',
            version_id: 'ver-ment-1',
            sku_id: 'SKU-MENT-1',
            sku_revision: 1,
            beneficiario_subject_key: 'est:ana_1',
            cantidad_comercial: 1,
            participantes: 1,
            unidades_prestacion: 2,
            precio_unitario_minor: 20_000_000,
            descuento_minor: 4_000_000,
            impuesto_minor: 0,
            autorizado_monto_cero: false,
          },
        ],
      },
    ],
    politicasRef: {
      origen: 'paquete_ruta',
      es_paquete_ruta: true,
      paquete_ruta_slug: 'implementar-mi-meliponario',
      paquete_codigo: 'pkg-meli-20',
      descuento_pct: 20,
    },
  });

  assert.equal(built.ok, true);
  assert.equal(built.snapshot.total_minor, 28_000_000);

  const events = buildOutboxEventsFromSnapshot({
    snapshot: built.snapshot,
    ordenCodigo: 'ORD-RUTA-10',
    eventType: 'enrollment.paid',
    cliente: { email: 'ana@example.invalid', nombre: 'Ana' },
    origenActivacion: 'pago_reservas',
    occurredAt: '2026-12-06T12:05:00Z',
  });

  assert.equal(events.length, 2);
  assert.equal(events[0].origenActivacion, 'paquete');
  assert.equal(events[0].isRoutePackage, true);
  assert.equal(events[0].paqueteRutaSlug, 'implementar-mi-meliponario');
  assert.equal(events[0].precioUnitarioMinor, 15_000_000);
  assert.equal(events[0].descuentoMinor, 3_000_000);
  assert.equal(events[0].amountInCents, 12_000_000);
  assert.equal(events[0].recursos[0].recursoSlug, 'curso-cosecha');
  assert.equal(events[0].recursos[0].descuentoMinor, 3_000_000);

  assert.equal(events[1].origenActivacion, 'paquete');
  assert.equal(events[1].tipoComponente, 'acompanamiento');
  assert.equal(events[1].unidadesPrestacion, 2);
  assert.equal(events[1].descuentoMinor, 4_000_000);
  assert.equal(events[1].amountInCents, 16_000_000);
});

test('KH-12.6 (Reservas): /api/ordenes valida correspondencia 1:1 y usa total_minor descontado en snapshot de paquete firmado', async () => {
  const originalFetch = globalThis.fetch;
  const prevEnv = {
    STRAPI_URL: process.env.STRAPI_URL,
    STRAPI_TOKEN: process.env.STRAPI_TOKEN,
    WOMPI_ENABLED: process.env.WOMPI_ENABLED,
    WOMPI_PUBLIC_KEY: process.env.WOMPI_PUBLIC_KEY,
    WOMPI_PRIVATE_KEY: process.env.WOMPI_PRIVATE_KEY,
    WOMPI_INTEGRITY_SECRET: process.env.WOMPI_INTEGRITY_SECRET,
    WOMPI_EVENTS_SECRET: process.env.WOMPI_EVENTS_SECRET,
    KH11_CHECKOUT_ENABLED: process.env.KH11_CHECKOUT_ENABLED,
    FORMACION_RESERVAS_HMAC_SECRET: process.env.FORMACION_RESERVAS_HMAC_SECRET,
  };

  process.env.STRAPI_URL = 'http://strapi-mock.invalid';
  process.env.STRAPI_TOKEN = 'tok-strapi-mock';
  process.env.WOMPI_ENABLED = 'true';
  process.env.WOMPI_PUBLIC_KEY = 'pub_test_kh12';
  process.env.WOMPI_PRIVATE_KEY = 'prv_test_kh12';
  process.env.WOMPI_INTEGRITY_SECRET = 'sec_integrity_kh12';
  process.env.WOMPI_EVENTS_SECRET = 'sec_events_kh12';
  process.env.KH11_CHECKOUT_ENABLED = 'true';
  process.env.FORMACION_RESERVAS_HMAC_SECRET = 'hmac-secret-kh12-phase2b';

  const built = buildAcquisitionQuoteSnapshot({
    snapshotId: 'snp_ruta_ord_1',
    issuedAt: '2026-12-06T12:00:00Z',
    expiresAt: '2099-01-01T00:00:00Z',
    moneda: 'COP',
    lineas: [
      {
        linea_id: 'L-1',
        oferta_codigo: 'OF-COS',
        componentes: [
          {
            componente_id: 'C-1-1',
            tipo_componente: 'contenido',
            recurso_id: 'rec-cos',
            recurso_slug: 'curso-cosecha',
            version_id: 'v1',
            sku_id: 'sku-cos',
            sku_revision: 1,
            beneficiario_subject_key: 'est:ana_1',
            cantidad_comercial: 1,
            participantes: 1,
            unidades_prestacion: 0,
            precio_unitario_minor: 15_000_000,
            descuento_minor: 3_000_000,
          },
        ],
      },
      {
        linea_id: 'L-2',
        oferta_codigo: 'OF-MENT',
        componentes: [
          {
            componente_id: 'C-2-1',
            tipo_componente: 'acompanamiento',
            recurso_id: 'rec-ment',
            recurso_slug: 'mentoria-colmenar',
            version_id: 'v1',
            sku_id: 'sku-ment',
            sku_revision: 1,
            beneficiario_subject_key: 'est:ana_1',
            cantidad_comercial: 1,
            participantes: 1,
            unidades_prestacion: 2,
            precio_unitario_minor: 20_000_000,
            descuento_minor: 4_000_000,
          },
        ],
      },
    ],
    politicasRef: {
      origen: 'paquete_ruta',
      es_paquete_ruta: true,
      paquete_ruta_slug: 'implementar-mi-meliponario',
      paquete_codigo: 'pkg-meli-20',
      descuento_pct: 20,
    },
  });
  const signedSnapshot = signAcquisitionSnapshot(built.snapshot, process.env.FORMACION_RESERVAS_HMAC_SECRET);

  const createdOrders = [];
  const createdPagos = [];
  let seq = 1;

  const mockRecursos = {
    'frm-curso-cosecha': {
      documentId: 'res-cos',
      slug: 'frm-curso-cosecha',
      nombre: 'Curso Cosecha Segura',
      tipo: 'taller',
      origen: 'iwage_meliponas',
      clasificacion_ecosistema: 'asociado_formacion',
      requiere_pago: true,
      precio_base: 150000,
      moneda: 'COP',
      activo: true,
      estado_publicacion: 'publicado',
      usa_disponibilidad_horaria: false,
      formacion_recurso_slug: 'curso-cosecha',
    },
    'frm-mentoria-colmenar': {
      documentId: 'res-ment',
      slug: 'frm-mentoria-colmenar',
      nombre: 'Mentoría Colmenar',
      tipo: 'servicio',
      origen: 'iwage_meliponas',
      clasificacion_ecosistema: 'asociado_formacion',
      requiere_pago: true,
      precio_base: 200000,
      moneda: 'COP',
      activo: true,
      estado_publicacion: 'publicado',
      usa_disponibilidad_horaria: false,
      formacion_recurso_slug: 'mentoria-colmenar',
    },
    'caja-extra': {
      documentId: 'res-caja',
      slug: 'caja-extra',
      nombre: 'Caja Extra',
      tipo: 'producto',
      origen: 'iwage_meliponas',
      clasificacion_ecosistema: 'bien_fisico_tienda',
      requiere_pago: true,
      precio_base: 50000,
      moneda: 'COP',
      activo: true,
      estado_publicacion: 'publicado',
      usa_disponibilidad_horaria: false,
    },
  };

  globalThis.fetch = async (url, init = {}) => {
    const u = new URL(String(url));
    const method = (init.method || 'GET').toUpperCase();
    const body = init.body ? JSON.parse(String(init.body)) : {};

    if (u.pathname === '/api/clientes' && method === 'GET') {
      return new Response(
        JSON.stringify({ data: [{ documentId: 'cli-1', email: 'ana@example.invalid', nombre: 'Ana' }] }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.pathname === '/api/recursos-reservables' && method === 'GET') {
      const slug = u.searchParams.get('filters[slug][$eq]') || '';
      const found = mockRecursos[slug] ? [mockRecursos[slug]] : [];
      return new Response(JSON.stringify({ data: found }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.pathname === '/api/ordenes' && method === 'POST') {
      const rec = { documentId: `ord-${seq++}`, ...body.data };
      createdOrders.push(rec);
      return new Response(JSON.stringify({ data: rec }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.pathname === '/api/reservas' && method === 'POST') {
      return new Response(
        JSON.stringify({ data: { documentId: `rsv-${seq++}`, ...body.data } }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }
    if (u.pathname === '/api/pagos' && method === 'POST') {
      const rec = { documentId: `pay-${seq++}`, ...body.data };
      createdPagos.push(rec);
      return new Response(JSON.stringify({ data: rec }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.pathname.startsWith('/api/pagos/') && method === 'PUT') {
      return new Response(JSON.stringify({ data: { documentId: 'pay-upd', ...body.data } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    if (u.pathname.startsWith('/api/')) {
      return new Response(JSON.stringify({ data: [] }), { status: 200, headers: { 'Content-Type': 'application/json' } });
    }
    return new Response('{}', { status: 200, headers: { 'Content-Type': 'application/json' } });
  };

  const vite = await createServer({
    configFile: false,
    envFile: false,
    root: ROOT,
    resolve: { alias: { ioredis: join(ROOT, 'tests/fixtures/redis-in-memory.mjs') } },
    cacheDir: join(tmpdir(), `kh12-p2b-ord-${process.pid}`),
    server: { middlewareMode: true },
    appType: 'custom',
    logLevel: 'silent',
  });

  try {
    const { POST } = await vite.ssrLoadModule('/src/pages/api/ordenes/index.ts');

    // Caso 1: paquete válido con descuento 20% -> total 280.000 COP (no 350.000)
    const okRes = await POST({
      request: new Request('http://127.0.0.1/api/ordenes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            { recurso_slug: 'frm-curso-cosecha', cantidad_personas: 1 },
            { recurso_slug: 'frm-mentoria-colmenar', cantidad_personas: 1 },
          ],
          cliente: { nombre: 'Ana Rojas', email: 'ana@example.invalid', telefono: '3001234567' },
          metodo_pago: 'online',
          kh11_snapshot: signedSnapshot,
        }),
      }),
    });
    const okJson = await okRes.json();
    assert.equal(okRes.status, 201, JSON.stringify(okJson));
    assert.equal(okJson.data.precio_total, 280000);
    assert.equal(createdOrders.length, 1);
    assert.equal(createdOrders[0].precio_total, 280000);
    assert.equal(createdPagos[0].monto, 280000);
    assert.ok(String(okJson.data.checkout_url).includes('amount-in-cents=28000000'));

    // Caso 2: intento de mezclar un bien de tienda ajeno al snapshot
    const mixRes = await POST({
      request: new Request('http://127.0.0.1/api/ordenes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [
            { recurso_slug: 'frm-curso-cosecha', cantidad_personas: 1 },
            { recurso_slug: 'frm-mentoria-colmenar', cantidad_personas: 1 },
            { recurso_slug: 'caja-extra', cantidad_personas: 1 },
          ],
          cliente: { nombre: 'Ana Rojas', email: 'ana@example.invalid', telefono: '3001234567' },
          metodo_pago: 'online',
          kh11_snapshot: signedSnapshot,
        }),
      }),
    });
    const mixJson = await mixRes.json();
    assert.equal(mixRes.status, 409);
    assert.equal(mixJson.code, 'snapshot_items_mismatch');
  } finally {
    globalThis.fetch = originalFetch;
    for (const [k, v] of Object.entries(prevEnv)) {
      if (v === undefined) delete process.env[k];
      else process.env[k] = v;
    }
    await vite.close();
  }
});
