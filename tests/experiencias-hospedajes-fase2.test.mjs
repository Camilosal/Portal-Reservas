import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { runInNewContext } from 'node:vm';

const require = createRequire(import.meta.url);
const ts = require('typescript');

test('POST /api/admin/recursos/[id]/moderar soporta solicitar_ajustes y bloquea auto-moderación por el aliado', async () => {
  const source = await readFile(new URL('../src/pages/api/admin/recursos/[id]/moderar.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;

  const updates = [];
  const syncCalls = [];
  const fakeRecurso = {
    documentId: 'rec-1',
    nombre: 'Caminata Río Combeima',
    slug: 'caminata-rio-combeima',
    estado_publicacion: 'pendiente_aprobacion',
    aliado: { documentId: 'aliado-1', nombre: 'Pedro Aliado', email: 'pedro@finca.co' },
  };
  const mocks = {
    '../../../../../lib/strapi': {
      strapiFetch: async () => ({ data: [fakeRecurso] }),
      strapiUpdate: async (_ct, id, data) => { updates.push({ id, data }); return { data: { documentId: id, ...data } }; },
      invalidateCache: async () => {},
    },
    '../../../../../lib/disponibilidad': { generarSlotsIniciales: async () => 10 },
    '../../../../../lib/sync-iwage': { sincronizarExperienciaIwage: async (rec, pub, opts) => syncCalls.push({ rec, pub, opts }) },
    '../../../../../lib/notificar': { notificarRecursoN8n: async () => {} },
  };
  const mod = { exports: {} };
  runInNewContext(js, {
    exports: mod.exports,
    module: mod,
    require: (id) => mocks[id] || require(id),
    process: { env: { ADMIN_USER: 'equipo-iwage' } },
    Response,
    console,
  });

  // Rechaza auto-moderación del aliado
  const selfRes = await mod.exports.POST({
    params: { id: 'rec-1' },
    request: new Request('http://localhost/api/admin/recursos/rec-1/moderar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accion: 'aprobar', verificador: 'pedro@finca.co' }),
    }),
  });
  assert.equal(selfRes.status, 403);

  // Soporta solicitar_ajustes
  const ajRes = await mod.exports.POST({
    params: { id: 'rec-1' },
    request: new Request('http://localhost/api/admin/recursos/rec-1/moderar', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accion: 'solicitar_ajustes', notas: 'Detallar punto de encuentro exacto', verificador: 'Validador 1' }),
    }),
  });
  assert.equal(ajRes.status, 200);
  assert.equal(updates[0].data.estado_publicacion, 'ajustes_solicitados');
  assert.equal(syncCalls[0].pub, false);
  assert.equal(syncCalls[0].opts.estado_revision, 'ajustes_solicitados');
});

test('hospeda-admin.astro expone filas compactas sin fichas abiertas por defecto y enlaces de ficha Admin y vtok', () => {
  const src = fs.readFileSync(new URL('../src/pages/hospeda-admin.astro', import.meta.url), 'utf8');
  assert.match(src, /Abrir ficha/);
  assert.match(src, /Cerrar ficha ✕/);
  assert.match(src, /Diligenciar \/ acompañar/);
  assert.match(src, /\/hospeda-admin\/ficha\?id=/);
  assert.match(src, /selectedId &&/);
  assert.match(src, /Solicitar ajustes/);

  const recSrc = fs.readFileSync(new URL('../src/pages/recursos.astro', import.meta.url), 'utf8');
  assert.match(recSrc, /Diligenciar \/ ver ficha/);
  assert.match(recSrc, /\/recursos\/ficha\?id=/);

  const wizSrc = fs.readFileSync(new URL('../src/components/HospedaFichaWizard.astro', import.meta.url), 'utf8');
  assert.match(wizSrc, /prop\.amenidades/);
  assert.match(wizSrc, /codigo_conducta/);
  assert.match(wizSrc, /highlights/);
});

test('hidratarRecursoDesdeCms carga datos completos del CMS cuando Reservas está vacío', async () => {
  const source = await readFile(new URL('../src/lib/experiencia-cms.ts', import.meta.url), 'utf8');
  const js = ts.transpileModule(source, {
    compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
  }).outputText;
  const mod = { exports: {} };
  runInNewContext(js, {
    exports: mod.exports,
    module: mod,
    process: { env: { IWAGE_STRAPI_URL: 'http://iwage_strapi:1337', IWAGE_PUBLIC_URL: 'https://iwage.co' } },
    URLSearchParams,
    AbortSignal: { timeout: () => undefined },
    fetch: async () => ({
      ok: true,
      json: async () => ({
        data: [
          {
            titulo: 'Amanecer en el Bosque de Niebla',
            slug: 'amanecer-en-el-bosque-de-niebla',
            resumen: 'Caminata al alba entre guaduales centenarios.',
            categoria: 'Naturaleza',
            ubicacion: 'Vereda La Palma, Juntas',
            ciudad_referencia: 'Ibagué Centro',
            distancia_km: '28 km',
            duracion: '5 horas',
            precio_desde: 185000,
            highlights: ['Avistamiento de tangaras'],
            includes: ['Desayuno campesino'],
            safety_content: { title: 'Segura', description: 'Radio VHF en zona', features: ['Botiquín'] },
            faqs: [{ pregunta: '¿Qué pasa si llueve?', respuesta: 'Se reprograma.' }],
            imagen_hero: { id: 91, url: '/uploads/alba.webp' },
            galeria: [{ id: 92, url: '/uploads/alba2.webp' }],
          },
        ],
      }),
    }),
  });

  const hydrated = await mod.exports.hidratarRecursoDesdeCms({
    documentId: 'exp-14',
    slug: 'amanecer-en-el-bosque-de-niebla',
    tipo: 'experiencia',
    nombre: 'Amanecer en el Bosque de Niebla',
    descripcion: null,
    metadata: null,
  });

  assert.equal(hydrated.cms_hidratado, true);
  assert.equal(hydrated.descripcion, 'Caminata al alba entre guaduales centenarios.');
  assert.equal(hydrated.metadata.ciudad_referencia, 'Ibagué Centro');
  assert.match(hydrated.metadata.safety_content.protocolo, /Radio VHF en zona/);
  assert.equal(hydrated.metadata.faqs[0].q, '¿Qué pasa si llueve?');
  assert.equal(hydrated.metadata.faqs[0].a, 'Se reprograma.');
  assert.equal(hydrated.metadata.imagenes[0], 'https://iwage.co/uploads/alba.webp');
  assert.equal(JSON.stringify(hydrated.metadata.media_ids), JSON.stringify([91, 92]));
});

test('portal /mi-cuenta dashboard expone alojamientos y experiencias editables', async () => {
  const indexSrc = await readFile(new URL('../src/pages/mi-cuenta/index.astro', import.meta.url), 'utf8');
  assert.match(indexSrc, /listarAlojamientosPropios/);
  assert.match(indexSrc, /\/mi-cuenta\/alojamientos\?activo=/);
  assert.match(indexSrc, /\/mi-cuenta\/recursos\//);
});
