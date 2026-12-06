export const ECOSYSTEM_CLASSIFICATIONS = [
  'asociado_formacion',
  'bien_fisico_tienda',
  'servicio_fisico_tienda',
  'servicio_tecnico_pendiente_formacion',
];

export const ROUTE_ELIGIBLE_CLASSIFICATIONS = [
  'bien_fisico_tienda',
  'servicio_fisico_tienda',
];

const TANGIBLE_COMPLEMENT_SLUGS = new Set([
  'complemento-cafe-origen-llevar',
  'complemento-mercado-artesanias',
]);

const PHYSICAL_GOOD_ONLY_TYPES = new Set(['pedido_cafe', 'modelo_vivienda']);
const TECH_OR_ADVISORY_ONLY_TYPES = new Set(['servicio', 'consulta_gratuita']);

function cleanStr(val) {
  return typeof val === 'string' ? val.trim() : val == null ? '' : String(val).trim();
}

export function hasFormacionLink({ origen = '', slug = '', origen_slug = '', url_publica = '', metadata = null } = {}) {
  const cleanOrig = cleanStr(origen).toLowerCase();
  const url = cleanStr(url_publica).toLowerCase();
  const s = cleanStr(slug).toLowerCase();
  const os = cleanStr(origen_slug).toLowerCase();
  const meta = metadata && typeof metadata === 'object' ? metadata : {};

  if (cleanOrig === 'formacion_aliado') return true;
  if (url.includes('formacion.iwage.co')) return true;
  if (url.includes('espaciosplus.com/catalogo-descargable')) return true;
  if (url.includes('camilosalazar.co/es/recursos/')) return true;
  if (cleanStr(meta.formacion_recurso_id) || cleanStr(meta.formacion_recurso_slug)) return true;
  if (cleanStr(meta.recurso_conocimiento_slug) || cleanStr(meta.recursoSlug) || cleanStr(meta.formacion_slug)) return true;
  if (cleanStr(meta.recurso_document_id) || cleanStr(meta.recursoDocumentId)) return true;
  if (s.startsWith('frm-') || os.startsWith('frm-')) return true;
  return false;
}

/**
 * Sugiere la clasificación canónica del ecosistema según origen, tipo, URL y metadatos.
 */
export function suggestEcosystemClassification(input = {}) {
  const origen = cleanStr(input.origen);
  const tipo = cleanStr(input.tipo);
  const slug = cleanStr(input.slug);

  if (hasFormacionLink(input)) {
    return 'asociado_formacion';
  }

  if (origen === 'iwage_complementos' && tipo === 'complemento') {
    return TANGIBLE_COMPLEMENT_SLUGS.has(slug)
      ? 'bien_fisico_tienda'
      : 'servicio_fisico_tienda';
  }

  if (['producto', 'pedido_cafe', 'modelo_vivienda'].includes(tipo)) {
    return 'bien_fisico_tienda';
  }

  if (['propiedad_estancia', 'propiedad_visita', 'experiencia', 'paquete', 'polinizacion', 'complemento'].includes(tipo)) {
    return 'servicio_fisico_tienda';
  }

  if (['servicio', 'consulta_gratuita', 'taller'].includes(tipo)) {
    return 'servicio_tecnico_pendiente_formacion';
  }

  return 'servicio_tecnico_pendiente_formacion';
}

/**
 * Valida la clasificación del ecosistema y sus invariantes estructurales (D-KH12-03 / D-KH12-09).
 */
export function validateEcosystemClassificationInvariant(payload = {}, { requireExplicit = false } = {}) {
  const raw = cleanStr(payload.clasificacion_ecosistema);
  const formacionLinked = hasFormacionLink(payload);
  const tipo = cleanStr(payload.tipo);

  if (!raw) {
    if (requireExplicit && !formacionLinked) {
      return {
        ok: false,
        code: 'clasificacion_ecosistema_required',
        error: 'clasificacion_ecosistema es obligatoria para todo recurso nuevo o editado fuera de Formación.',
        clasificacion_ecosistema: null,
      };
    }
    const inferred = suggestEcosystemClassification(payload);
    return { ok: true, code: null, error: null, clasificacion_ecosistema: inferred, inferred: true };
  }

  if (!ECOSYSTEM_CLASSIFICATIONS.includes(raw)) {
    return {
      ok: false,
      code: 'invalid_clasificacion_ecosistema',
      error: `clasificacion_ecosistema inválida (${raw}). Permitidas: ${ECOSYSTEM_CLASSIFICATIONS.join(', ')}.`,
      clasificacion_ecosistema: null,
    };
  }

  if (formacionLinked && raw !== 'asociado_formacion') {
    return {
      ok: false,
      code: 'ecosystem_classification_conflict',
      error: 'Un recurso vinculado a Formación debe clasificarse obligatoriamente como asociado_formacion (Grupo 1).',
      clasificacion_ecosistema: null,
    };
  }

  if (raw === 'asociado_formacion' && !formacionLinked && requireExplicit) {
    return {
      ok: false,
      code: 'formacion_link_required_for_group1',
      error: 'Solo los recursos sincronizados o vinculados a app_formacion pueden clasificarse como asociado_formacion.',
      clasificacion_ecosistema: null,
    };
  }

  if (PHYSICAL_GOOD_ONLY_TYPES.has(tipo) && raw === 'servicio_tecnico_pendiente_formacion') {
    return {
      ok: false,
      code: 'ecosystem_classification_conflict',
      error: `El tipo ${tipo} corresponde a bien_fisico_tienda y no puede clasificarse como servicio_tecnico_pendiente_formacion.`,
      clasificacion_ecosistema: null,
    };
  }

  if (TECH_OR_ADVISORY_ONLY_TYPES.has(tipo) && raw === 'bien_fisico_tienda') {
    return {
      ok: false,
      code: 'ecosystem_classification_conflict',
      error: `El tipo ${tipo} corresponde a servicio técnico/asesoría (Grupo 2c) o servicio físico y no puede clasificarse como bien_fisico_tienda.`,
      clasificacion_ecosistema: null,
    };
  }

  return { ok: true, code: null, error: null, clasificacion_ecosistema: raw, inferred: false };
}

export function isEligibleForKnowledgeRoutes(recurso = {}) {
  const cls = cleanStr(recurso.clasificacion_ecosistema);
  const activo = recurso.activo !== false;
  const estado = cleanStr(recurso.estado_publicacion || 'publicado');
  const meta = recurso.metadata && typeof recurso.metadata === 'object' ? recurso.metadata : {};
  const hygiene = cleanStr(meta.kh12_hygiene_status);
  if (hygiene) return false;
  return activo && estado === 'publicado' && ROUTE_ELIGIBLE_CLASSIFICATIONS.includes(cls);
}
