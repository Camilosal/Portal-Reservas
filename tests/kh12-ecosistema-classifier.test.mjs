import test from 'node:test';
import assert from 'node:assert/strict';
import {
  ECOSYSTEM_CLASSIFICATIONS,
  hasFormacionLink,
  isEligibleForKnowledgeRoutes,
  suggestEcosystemClassification,
  validateEcosystemClassificationInvariant,
} from '../src/lib/kh12-ecosistema-classifier.mjs';

test('ECOSYSTEM_CLASSIFICATIONS contiene exactamente los 4 grupos definidos en ADR-010', () => {
  assert.deepEqual(ECOSYSTEM_CLASSIFICATIONS, [
    'asociado_formacion',
    'bien_fisico_tienda',
    'servicio_fisico_tienda',
    'servicio_tecnico_pendiente_formacion',
  ]);
});

test('clasifica determinísticamente Grupo 1, 2a, 2b y 2c', () => {
  assert.equal(
    suggestEcosystemClassification({
      origen: 'iwage_meliponas',
      tipo: 'producto',
      slug: 'frm-meli-trazabilidad-cosecha-miel',
      url_publica: 'https://formacion.iwage.co/p/meli-trazabilidad-cosecha-miel',
    }),
    'asociado_formacion',
  );
  assert.equal(
    suggestEcosystemClassification({
      origen: 'iwage_meliponas',
      tipo: 'producto',
      slug: 'meliponas-caja-af-estandar',
      url_publica: 'https://meliponas.iwage.co/meliponas/tienda',
    }),
    'bien_fisico_tienda',
  );
  assert.equal(
    suggestEcosystemClassification({
      origen: 'iwage_gestion',
      tipo: 'propiedad_estancia',
      slug: 'casa-bioclimatica-en-guamo',
    }),
    'servicio_fisico_tienda',
  );
  assert.equal(
    suggestEcosystemClassification({
      origen: 'iwage_complementos',
      tipo: 'complemento',
      slug: 'complemento-cafe-origen-llevar',
    }),
    'bien_fisico_tienda',
  );
  assert.equal(
    suggestEcosystemClassification({
      origen: 'iwage_complementos',
      tipo: 'complemento',
      slug: 'complemento-cabalgata-al-rio',
    }),
    'servicio_fisico_tienda',
  );
  assert.equal(
    suggestEcosystemClassification({
      origen: 'marca_personal',
      tipo: 'servicio',
      slug: 'consultoria-sostenibilidad',
    }),
    'servicio_tecnico_pendiente_formacion',
  );
});

test('exige clasificacion_ecosistema cuando requireExplicit=true y rechaza conflictos de invariante', () => {
  const missing = validateEcosystemClassificationInvariant(
    { origen: 'iwage_meliponas', tipo: 'producto', slug: 'nuevo-item' },
    { requireExplicit: true },
  );
  assert.equal(missing.ok, false);
  assert.equal(missing.code, 'clasificacion_ecosistema_required');

  const conflictGroup1 = validateEcosystemClassificationInvariant({
    origen: 'iwage_meliponas',
    tipo: 'producto',
    url_publica: 'https://formacion.iwage.co/p/curso-1',
    clasificacion_ecosistema: 'bien_fisico_tienda',
  });
  assert.equal(conflictGroup1.ok, false);
  assert.equal(conflictGroup1.code, 'ecosystem_classification_conflict');

  const conflict2c = validateEcosystemClassificationInvariant({
    origen: 'marca_personal',
    tipo: 'servicio',
    clasificacion_ecosistema: 'bien_fisico_tienda',
  });
  assert.equal(conflict2c.ok, false);
  assert.equal(conflict2c.code, 'ecosystem_classification_conflict');

  const fakeGroup1 = validateEcosystemClassificationInvariant(
    { origen: 'iwage_meliponas', tipo: 'producto', clasificacion_ecosistema: 'asociado_formacion' },
    { requireExplicit: true },
  );
  assert.equal(fakeGroup1.ok, false);
  assert.equal(fakeGroup1.code, 'formacion_link_required_for_group1');
});

test('isEligibleForKnowledgeRoutes solo admite 2a y 2b activos, publicados y sin marca de higiene', () => {
  assert.equal(
    isEligibleForKnowledgeRoutes({
      clasificacion_ecosistema: 'bien_fisico_tienda',
      activo: true,
      estado_publicacion: 'publicado',
    }),
    true,
  );
  assert.equal(
    isEligibleForKnowledgeRoutes({
      clasificacion_ecosistema: 'servicio_tecnico_pendiente_formacion',
      activo: true,
      estado_publicacion: 'publicado',
    }),
    false,
  );
  assert.equal(
    isEligibleForKnowledgeRoutes({
      clasificacion_ecosistema: 'bien_fisico_tienda',
      activo: true,
      estado_publicacion: 'publicado',
      metadata: { kh12_hygiene_status: 'espacios_duplicate_paused' },
    }),
    false,
  );
  assert.equal(hasFormacionLink({ metadata: { formacion_recurso_id: 'doc-1' } }), true);
});
