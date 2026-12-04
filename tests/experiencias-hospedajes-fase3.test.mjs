import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';
import { calendarioMensual } from '../src/lib/alojamientos-calendario.mjs';

const require = createRequire(import.meta.url);
const ts = require('typescript');

function transpileAndRun(source, mocks = {}, env = {}) {
  const js = ts.transpileModule(source, {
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
    process: { env },
    Response,
    Buffer,
    URLSearchParams,
    fetch: globalThis.fetch,
    AbortSignal: { timeout: () => undefined },
    Date,
    Intl,
    Math,
    Object,
    Array,
    Number,
    String,
    JSON,
    console: { log: () => {}, warn: () => {}, error: () => {} },
  });
  return mod.exports;
}

test('calendarioMensual marca reservas anonimizadas y bloqueos de propietario sin PII', () => {
  const cells = calendarioMensual(
    '2026-11',
    [{ desde: '2026-11-10', hasta: '2026-11-11' }],
    [{ checkin: '2026-11-20', checkout: '2026-11-22', estado: 'confirmada', personas: 3, intencion: 'silencio' }],
  );
  const c10 = cells.find((c) => c?.fecha === '2026-11-10');
  const c20 = cells.find((c) => c?.fecha === '2026-11-20');
  const c21 = cells.find((c) => c?.fecha === '2026-11-21');
  const c22 = cells.find((c) => c?.fecha === '2026-11-22');

  assert.equal(c10?.bloqueado, true);
  assert.equal(c10?.reservado, undefined);
  assert.equal(c20?.reservado, true);
  assert.equal(c21?.reservado, true);
  assert.equal(c22?.reservado, undefined); // checkout day is free
  assert.equal(c20?.reservaInfo?.personas, 3);
  assert.equal(c20?.reservaInfo?.intencion, 'silencio');
  assert.equal('cliente' in (c20?.reservaInfo || {}), false);
});

test('resolverTarifaAnfitrion resuelve tarifa personalizada y rechaza anfitriones ajenos', async () => {
  const source = await readFile(new URL('../src/lib/tarifas-anfitrion.ts', import.meta.url), 'utf8');
  const { resolverTarifaAnfitrion, TarifaAnfitrionError } = transpileAndRun(source);

  const recurso = {
    tipo: 'experiencia',
    slug: 'ruta-aves',
    precio_base: 120000,
    metadata: {
      anfitriones_data: [
        { anfitrion_slug: 'guia-ana', nombre: 'Ana Pérez', precio_personalizado: 165000 },
        { anfitrion_slug: 'guia-luis', nombre: 'Luis', precio_personalizado: 0 },
      ],
    },
  };

  const resAna = await resolverTarifaAnfitrion(recurso, 'guia-ana');
  assert.equal(resAna?.anfitrionSlug, 'guia-ana');
  assert.equal(resAna?.anfitrionNombre, 'Ana Pérez');
  assert.equal(resAna?.precioUnitario, 165000);

  const resLuis = await resolverTarifaAnfitrion(recurso, 'guia-luis');
  assert.equal(resLuis?.precioUnitario, 120000); // fallback to base price

  await assert.rejects(
    () => resolverTarifaAnfitrion(recurso, 'impostor-99'),
    (err) => err instanceof TarifaAnfitrionError && err.status === 400,
  );
  await assert.rejects(
    () => resolverTarifaAnfitrion({ tipo: 'propiedad_estancia', precio_base: 300000 }, 'guia-ana'),
    (err) => err instanceof TarifaAnfitrionError && err.status === 400,
  );
});

test('llegadas.ts envía recordatorio día previo de experiencia y evita duplicados', async () => {
  const source = await readFile(new URL('../src/pages/api/admin/alojamientos/llegadas.ts', import.meta.url), 'utf8');
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(Date.now() + 86_400_000));
  const tomorrow = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  const manana = `${tomorrow.year}-${tomorrow.month}-${tomorrow.day}`;

  const sentEmails = [];
  const updates = [];
  const mod = transpileAndRun(source, {
    '../../../../lib/strapi': {
      strapiFetch: async (_col, opts) => {
        if (opts?.filters?.recurso?.tipo?.$eq === 'experiencia') {
          return {
            data: [
              {
                documentId: 'r-exp-1',
                codigo: 'IWG-EXP-1',
                cliente: { nombre: 'Camila', email: 'camila@example.com' },
                recurso: { nombre: 'Bosque de Niebla' },
                disponibilidad: { fecha: manana, hora_inicio: '07:00:00' },
                metadata: {},
              },
              {
                documentId: 'r-exp-2',
                codigo: 'IWG-EXP-2',
                cliente: { nombre: 'Ya enviada', email: 'dup@example.com' },
                recurso: { nombre: 'Bosque de Niebla' },
                disponibilidad: { fecha: manana, hora_inicio: '07:00:00' },
                metadata: { recordatorio_enviado_en: '2026-11-18T12:00:00.000Z' },
              },
            ],
          };
        }
        return { data: [] };
      },
      strapiUpdate: async (col, docId, payload) => {
        updates.push({ col, docId, payload });
        return { data: { documentId: docId } };
      },
    },
    '../../../../lib/correo': {
      correoConfigurado: () => true,
      enviarCorreoCliente: async (mail) => {
        sentEmails.push(mail);
        return 'msg-123';
      },
    },
    '../../../../lib/alojamientos': {
      obtenerFichaOperativaAlojamiento: async () => null,
    },
    '../../../../lib/alojamientos-mensaje-llegada.mjs': {
      crearMensajeLlegada: () => ({ asunto: 'Hola', texto: 'Llegada' }),
    },
  }, {
    RESERVAS_SYNC_TOKEN: 'secret-sync-token',
    FF_ALOJAMIENTOS_MENSAJE_LLEGADA: 'true',
  });

  const res = await mod.POST({
    request: { headers: { get: (h) => (h === 'X-Sync-Token' ? 'secret-sync-token' : null) } },
  });
  assert.equal(res.status, 200);
  const body = await res.json();
  assert.equal(body.data.experiencias_encontradas, 1);
  assert.equal(body.data.experiencias_enviadas, 1);
  assert.equal(sentEmails.length, 1);
  assert.equal(sentEmails[0].para, 'camila@example.com');
  assert.equal(updates.length, 1);
  assert.equal(updates[0].docId, 'r-exp-1');
  assert.equal(Boolean(updates[0].payload.metadata?.recordatorio_enviado_en), true);
});

test('liquidaciones admin calcula comisión y exige referencia bancaria + inmutabilidad al pagar', async () => {
  const indexSrc = await readFile(new URL('../src/pages/api/admin/liquidaciones/index.ts', import.meta.url), 'utf8');
  const idSrc = await readFile(new URL('../src/pages/api/admin/liquidaciones/[id].ts', import.meta.url), 'utf8');

  const liquidacionesCore = await import('../src/lib/liquidaciones-core.mjs');
  const createdPayloads = [];
  const indexMod = transpileAndRun(indexSrc, {
    '../../../../lib/liquidaciones-core.mjs': liquidacionesCore,
    '../../../../lib/strapi': {
      invalidateCache: async () => {},
      strapiFetch: async (col) => {
        if (col === 'aliados') return { data: [{ documentId: 'al-1', comision_porcentaje: 15 }] };
        if (col === 'reservas') return { data: [{ precio_total: 200000 }, { precio_total: 100000 }] };
        if (col === 'liquidaciones-aliados') return { data: [] };
        return { data: [] };
      },
      strapiCreate: async (col, data) => {
        createdPayloads.push({ col, data });
        return { data: { documentId: 'liq-1', ...data } };
      },
      strapiUpdate: async () => ({ data: {} }),
    },
  });

  const postRes = await indexMod.POST({
    request: { json: async () => ({ periodo: '2026-11', aliadoDocumentId: 'al-1' }) },
  });
  assert.equal(postRes.status, 201);
  assert.equal(createdPayloads[0].data.total_bruto, 300000);
  assert.equal(createdPayloads[0].data.comision, 45000);
  assert.equal(createdPayloads[0].data.neto, 255000);
  assert.equal(createdPayloads[0].data.estado, 'borrador');

  let estadoActual = 'aprobada';
  const idMod = transpileAndRun(idSrc, {
    '../../../../lib/strapi': {
      invalidateCache: async () => {},
      strapiFetch: async () => ({ data: [{ documentId: 'liq-1', estado: estadoActual }] }),
      strapiUpdate: async (_col, _id, patch) => {
        estadoActual = patch.estado;
        return { data: { documentId: 'liq-1', ...patch } };
      },
    },
  });

  const sinRef = await idMod.PUT({
    params: { id: 'liq-1' },
    request: { json: async () => ({ estado: 'pagada' }) },
  });
  assert.equal(sinRef.status, 400);

  const pagadaOk = await idMod.PUT({
    params: { id: 'liq-1' },
    request: { json: async () => ({ estado: 'pagada', referencia_pago: 'TRF-998811' }) },
  });
  assert.equal(pagadaOk.status, 200);

  const revertir = await idMod.PUT({
    params: { id: 'liq-1' },
    request: { json: async () => ({ estado: 'borrador' }) },
  });
  assert.equal(revertir.status, 409);
});
