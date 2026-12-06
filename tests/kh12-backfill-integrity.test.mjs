import test from 'node:test';
import assert from 'node:assert/strict';
import { buildReservasSanitationAndBackfillPlan } from '../scripts/kh12-sanear-y-clasificar-reservas.mjs';

test('sanea prueba/smoke, duplicados de mobiliario y descargables legados preservando reservas existentes', () => {
  const sampleRows = [
    {
      id: 1,
      document_id: 'd1',
      origen: 'iwage_tierras',
      tipo: 'propiedad_visita',
      slug: 'visita-predio-smoke-test-vap-ibague-1',
      nombre: 'Visita Smoke',
      activo: true,
      estado_publicacion: 'publicado',
      url_publica: 'https://iwage.co/tierras/propiedades/smoke',
      metadata: {},
    },
    {
      id: 2,
      document_id: 'd2',
      origen: 'espacios_plus',
      tipo: 'producto',
      slug: 'cabecera-con-nichos',
      nombre: 'Cabecera con nichos',
      activo: true,
      estado_publicacion: 'publicado',
      url_publica: 'https://espaciosplus.com/mobiliario/catalogo/cabecera-con-nichos',
      metadata: {},
    },
    {
      id: 3,
      document_id: 'd3',
      origen: 'espacios_plus',
      tipo: 'producto',
      slug: 'espacios-cabecera-con-nichos',
      nombre: 'Cabecera con nichos',
      activo: true,
      estado_publicacion: 'publicado',
      url_publica: 'https://espaciosplus.com/mobiliario/catalogo/cabecera-con-nichos',
      metadata: {},
    },
    {
      id: 4,
      document_id: 'd4',
      origen: 'espacios_plus',
      tipo: 'producto',
      slug: 'guia-acabados-barnizado',
      nombre: 'Guía acabados',
      activo: true,
      estado_publicacion: 'publicado',
      url_publica: 'https://espaciosplus.com/catalogo-descargable',
      metadata: {},
    },
    {
      id: 5,
      document_id: 'd5',
      origen: 'espacios_plus',
      tipo: 'producto',
      slug: 'frm-ep-guia-acabados-barnizado',
      nombre: 'Guía acabados',
      activo: true,
      estado_publicacion: 'publicado',
      url_publica: 'https://formacion.iwage.co/p/ep-guia-acabados-barnizado',
      metadata: { formacion_recurso_slug: 'ep-guia-acabados-barnizado' },
    },
    {
      id: 6,
      document_id: 'd6',
      origen: 'espacios_plus',
      tipo: 'producto',
      slug: 'checklist-antes-cotizar',
      nombre: 'Checklist antes de cotizar',
      activo: true,
      estado_publicacion: 'publicado',
      url_publica: 'https://espaciosplus.com/catalogo-descargable',
      metadata: {},
    },
  ];

  const formacionSlugs = new Set(['ep-guia-acabados-barnizado', 'ep-checklist-antes-cotizar']);
  const plan = buildReservasSanitationAndBackfillPlan(sampleRows, new Map([[2, 1]]), formacionSlugs);

  assert.equal(plan.every((x) => Boolean(x.clasificacion_ecosistema)), true);
  const smoke = plan.find((x) => x.id === 1);
  assert.equal(smoke.activo, false);
  assert.equal(smoke.estado_publicacion, 'pausado');
  assert.equal(smoke.clasificacion_ecosistema, 'servicio_fisico_tienda');

  const baseMueble = plan.find((x) => x.id === 2);
  const dupMueble = plan.find((x) => x.id === 3);
  assert.equal(baseMueble.activo, true);
  assert.equal(baseMueble.num_reservas, 1);
  assert.equal(dupMueble.activo, false);
  assert.equal(dupMueble.hygieneReason, 'espacios_duplicate_paused');

  const legacyDup = plan.find((x) => x.id === 4);
  assert.equal(legacyDup.clasificacion_ecosistema, 'asociado_formacion');
  assert.equal(legacyDup.activo, false);
  assert.equal(legacyDup.metadata.kh12_canonical_slug, 'frm-ep-guia-acabados-barnizado');

  const legacyNorm = plan.find((x) => x.id === 6);
  assert.equal(legacyNorm.clasificacion_ecosistema, 'asociado_formacion');
  assert.equal(legacyNorm.activo, true);
  assert.equal(legacyNorm.url_publica, 'https://formacion.iwage.co/p/ep-checklist-antes-cotizar');
});
