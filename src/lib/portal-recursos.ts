/**
 * Validación de los campos que un aliado puede escribir en sus recursos.
 * Whitelist estricta: estado_publicacion, activo, slug y aliado NUNCA se
 * aceptan del request (los controla el sistema / la moderación).
 */
import { parseConfig } from './disponibilidad';
import {
  suggestEcosystemClassification,
  validateEcosystemClassificationInvariant,
} from './kh12-ecosistema-classifier.mjs';

export const TIPOS_ALIADO = ['experiencia', 'servicio', 'producto', 'taller'] as const;
export const TIPOS_ADMIN_WIZARD = [
  'experiencia', 'paquete', 'propiedad_visita', 'propiedad_estancia',
  'producto', 'servicio', 'taller', 'consulta_gratuita',
  'pedido_cafe', 'polinizacion', 'modelo_vivienda',
] as const;
export const TIPOS_DISPONIBILIDAD_ALIADO = ['slot_horario', 'rango_fechas', 'bajo_consulta'] as const;
export const TIPOS_DISPONIBILIDAD_ALL = ['slot_horario', 'fecha_completa', 'rango_fechas', 'inmediato', 'bajo_consulta'] as const;
export const CATEGORIAS_IWAGE = ['Naturaleza', 'Cultura', 'Bienestar', 'Aventura', 'Gastronomia'] as const;
const ORIGEN_DEFAULT = 'iwage_naturaleza';

/**
 * Slug a partir del nombre (Strapi no autogenera el uid vía API).
 * La unicidad la resuelve el caller (sufijo si ya existe).
 */
export function generarSlugBase(nombre: string): string {
  return nombre
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80) || 'recurso';
}

export interface CamposRecursoAliado {
  nombre?: string;
  descripcion?: string;
  tipo?: string;
  origen?: string;
  clasificacion_ecosistema?: string;
  precio_base?: number | null;
  capacidad_maxima?: number;
  duracion_minutos?: number | null;
  tipo_disponibilidad?: string;
  config_disponibilidad?: Record<string, unknown>;
  metadata?: Record<string, unknown>;
}

/**
 * Extrae y valida los campos permitidos del body de un POST/PUT del aliado.
 * `origenesAliado` sale del registro Aliado (aliado.origenes), nunca del request.
 * Devuelve { data } listo para Strapi o { error } con el motivo.
 */
export function validarCamposRecurso(
  body: Record<string, unknown>,
  origenesAliado: string[] | null,
  opts: { parcial?: boolean; allowAllTypes?: boolean; requireClasificacion?: boolean } = {}
): { data?: Record<string, unknown>; error?: string } {
  const data: Record<string, unknown> = {};
  const tiposPermitidos = opts.allowAllTypes ? TIPOS_ADMIN_WIZARD : TIPOS_ALIADO;
  const dispPermitidos = opts.allowAllTypes ? TIPOS_DISPONIBILIDAD_ALL : TIPOS_DISPONIBILIDAD_ALIADO;

  if (body.nombre !== undefined) {
    const nombre = String(body.nombre).trim();
    if (!nombre) return { error: 'El nombre es obligatorio' };
    if (nombre.length > 150) return { error: 'El nombre no puede superar 150 caracteres' };
    data.nombre = nombre;
  } else if (!opts.parcial) {
    return { error: 'El nombre es obligatorio' };
  }

  if (body.descripcion !== undefined) {
    data.descripcion = String(body.descripcion).trim();
  }

  if (body.tipo !== undefined) {
    if (!(tiposPermitidos as readonly string[]).includes(String(body.tipo))) {
      return { error: `Tipo inválido. Permitidos: ${tiposPermitidos.join(', ')}` };
    }
    data.tipo = body.tipo;
  } else if (!opts.parcial) {
    return { error: 'El tipo es obligatorio' };
  }

  if (body.origen !== undefined) {
    const permitidos = origenesAliado && origenesAliado.length > 0 ? origenesAliado : [ORIGEN_DEFAULT];
    if (!permitidos.includes(String(body.origen))) {
      return { error: `Origen inválido. Permitidos: ${permitidos.join(', ')}` };
    }
    data.origen = body.origen;
  } else if (!opts.parcial) {
    data.origen = origenesAliado && origenesAliado.length > 0 ? origenesAliado[0] : ORIGEN_DEFAULT;
  }

  if (body.precio_base !== undefined) {
    if (body.precio_base === null || body.precio_base === '') {
      data.precio_base = null;
    } else {
      const precio = Number(body.precio_base);
      if (!Number.isFinite(precio) || precio < 0) return { error: 'Precio base inválido' };
      data.precio_base = precio;
    }
  }

  if (body.capacidad_maxima !== undefined) {
    const cap = Number(body.capacidad_maxima);
    if (!Number.isInteger(cap) || cap < 1 || cap > 500) {
      return { error: 'Capacidad máxima inválida (1 a 500)' };
    }
    data.capacidad_maxima = cap;
  }

  if (body.duracion_minutos !== undefined) {
    if (body.duracion_minutos === null || body.duracion_minutos === '') {
      data.duracion_minutos = null;
    } else {
      const dur = Number(body.duracion_minutos);
      if (!Number.isInteger(dur) || dur < 1 || dur > 1440 * 30) {
        return { error: 'Duración en minutos inválida' };
      }
      data.duracion_minutos = dur;
    }
  }

  if (body.tipo_disponibilidad !== undefined) {
    if (!(dispPermitidos as readonly string[]).includes(String(body.tipo_disponibilidad))) {
      return { error: `Tipo de disponibilidad inválido. Permitidos: ${dispPermitidos.join(', ')}` };
    }
    data.tipo_disponibilidad = body.tipo_disponibilidad;
  }

  if (body.config_disponibilidad !== undefined) {
    if (body.config_disponibilidad === null) {
      data.config_disponibilidad = null;
    } else {
      if (typeof body.config_disponibilidad !== 'object') {
        return { error: 'config_disponibilidad debe ser un objeto' };
      }
      // parseConfig completa defaults; validamos lo esencial
      const config = parseConfig(body.config_disponibilidad);
      if (!Array.isArray(config.dias_semana) || config.dias_semana.some((d) => !Number.isInteger(d) || d < 1 || d > 7)) {
        return { error: 'config_disponibilidad.dias_semana inválido (números ISO 1-7)' };
      }
      const horaRe = /^\d{2}:\d{2}$/;
      if (!horaRe.test(config.hora_apertura) || !horaRe.test(config.hora_cierre)) {
        return { error: 'Horas de apertura/cierre inválidas (formato HH:MM)' };
      }
      if (!Number.isInteger(config.duracion_slot_minutos) || config.duracion_slot_minutos < 15) {
        return { error: 'Duración de slot inválida (mínimo 15 minutos)' };
      }
      data.config_disponibilidad = config;
    }
  }

  if (body.metadata !== undefined) {
    if (typeof body.metadata !== 'object' || body.metadata === null) {
      return { error: 'metadata debe ser un objeto' };
    }
    const meta = body.metadata as Record<string, unknown>;
    const metadata: Record<string, unknown> = {};
    const stringList = (raw: unknown, maxItems: number, maxLen: number, label: string): string[] | { error: string } | undefined => {
      if (raw === undefined) return undefined;
      if (!Array.isArray(raw)) return { error: `${label} debe ser una lista` };
      const cleaned = raw
        .map((item) => (typeof item === 'string' ? item.trim().slice(0, maxLen) : ''))
        .filter(Boolean);
      if (cleaned.length > maxItems) return { error: `${label} admite máximo ${maxItems} elementos` };
      return cleaned;
    };

    if (meta.categoria !== undefined) {
      if (!CATEGORIAS_IWAGE.includes(meta.categoria as any)) {
        return { error: `Categoría inválida. Permitidas: ${CATEGORIAS_IWAGE.join(', ')}` };
      }
      metadata.categoria = meta.categoria;
    }
    for (const [sKey, maxLen] of [
      ['resumen', 600],
      ['ubicacion', 200],
      ['ciudad_referencia', 120],
      ['distancia_km', 60],
      ['tiempo_desde_ciudad', 80],
      ['estado_via', 300],
      ['duracion_texto', 120],
      ['cupo_maximo_desc', 120],
      ['descripcion_fondo_impacto', 600],
      ['video_url', 300],
      ['tour_360_url', 300],
      ['seo_titulo', 200],
      ['seo_descripcion', 600],
    ] as const) {
      if (typeof meta[sKey] === 'string') {
        metadata[sKey] = meta[sKey].trim().slice(0, maxLen);
      }
    }
    if (typeof meta.ofrece_transporte === 'boolean') metadata.ofrece_transporte = meta.ofrece_transporte;
    if (meta.nivel_dificultad !== undefined && meta.nivel_dificultad !== null && meta.nivel_dificultad !== '') {
      const n = Number(meta.nivel_dificultad);
      if (Number.isInteger(n) && n >= 1 && n <= 5) metadata.nivel_dificultad = n;
    }
    if (meta.porcentaje_fondo_impacto !== undefined && meta.porcentaje_fondo_impacto !== null && meta.porcentaje_fondo_impacto !== '') {
      const p = Number(meta.porcentaje_fondo_impacto);
      if (Number.isFinite(p) && p >= 0 && p <= 100) metadata.porcentaje_fondo_impacto = p;
    }

    for (const [key, maxItems, label] of [
      ['highlights', 10, 'Highlights'],
      ['includes', 15, 'Inclusiones'],
      ['excludes', 15, 'Exclusiones'],
      ['requirements', 15, 'Requisitos'],
    ] as const) {
      const resList = stringList(meta[key], maxItems, 200, label);
      if (resList && !Array.isArray(resList)) return resList;
      if (resList) metadata[key] = resList;
    }

    if (meta.safety_content !== undefined) {
      if (typeof meta.safety_content !== 'object' || meta.safety_content === null || Array.isArray(meta.safety_content)) {
        return { error: 'safety_content debe ser un objeto' };
      }
      const sc = meta.safety_content as Record<string, unknown>;
      const safetyClean: Record<string, unknown> = {};
      for (const k of ['protocolo', 'capacitacion_primeros_auxilios', 'seguro_accidentes', 'relacion_comunidad', 'title', 'description']) {
        if (typeof sc[k] === 'string' && sc[k].trim()) {
          safetyClean[k] = sc[k].trim().slice(0, 1000);
        }
      }
      if (Array.isArray(sc.features)) {
        const feats = sc.features.map((f) => (typeof f === 'string' ? f.trim().slice(0, 200) : '')).filter(Boolean).slice(0, 12);
        if (feats.length) safetyClean.features = feats;
      }
      metadata.safety_content = safetyClean;
    }

    if (meta.faqs !== undefined) {
      if (!Array.isArray(meta.faqs) || meta.faqs.length > 12) {
        return { error: 'faqs debe ser una lista de máximo 12 preguntas' };
      }
      metadata.faqs = meta.faqs
        .filter((f): f is Record<string, unknown> => Boolean(f && typeof f === 'object'))
        .map((f) => ({
          q: typeof (f.q ?? f.pregunta) === 'string' ? String(f.q ?? f.pregunta).trim().slice(0, 200) : '',
          a: typeof (f.a ?? f.respuesta) === 'string' ? String(f.a ?? f.respuesta).trim().slice(0, 800) : '',
        }))
        .filter((f) => f.q && f.a);
    }

    for (const jKey of ['itinerario_sensorial', 'anfitriones_data', 'optional_addons', 'paquetes_upsell', 'iniciativas_impacto'] as const) {
      if (Array.isArray(meta[jKey])) {
        metadata[jKey] = (meta[jKey] as unknown[]).slice(0, 24);
      }
    }

    if (meta.media_ids !== undefined) {
      if (!Array.isArray(meta.media_ids) || meta.media_ids.length > 12) {
        return { error: 'metadata.media_ids permite máximo 12 archivos' };
      }
      const cleanIds = meta.media_ids
        .map((id) => Number(id))
        .filter((id) => Number.isInteger(id) && id > 0);
      metadata.media_ids = [...new Set(cleanIds)];
    }

    if (meta.imagen_hero_id !== undefined && meta.imagen_hero_id !== null && meta.imagen_hero_id !== '') {
      const heroId = Number(meta.imagen_hero_id);
      if (!Number.isInteger(heroId) || heroId <= 0) {
        return { error: 'imagen_hero_id inválido' };
      }
      metadata.imagen_hero_id = heroId;
    }

    if (meta.imagenes !== undefined) {
      if (!Array.isArray(meta.imagenes) || meta.imagenes.length > 12) {
        return { error: 'metadata.imagenes debe ser una lista de máximo 12 URLs' };
      }
      for (const url of meta.imagenes) {
        if (typeof url !== 'string' || (!/^https:\/\/.+/.test(url) && !/^\/(uploads|images)\/.+/.test(url))) {
          return { error: 'Cada imagen debe ser una URL https:// o /uploads/ válida' };
        }
      }
      metadata.imagenes = meta.imagenes;
    }
    data.metadata = metadata;
  }

  if (body.clasificacion_ecosistema !== undefined || (!opts.parcial && opts.requireClasificacion)) {
    const clsCheck = validateEcosystemClassificationInvariant(
      {
        ...data,
        clasificacion_ecosistema: body.clasificacion_ecosistema,
        url_publica: typeof body.url_publica === 'string' ? body.url_publica : undefined,
      },
      { requireExplicit: Boolean(opts.requireClasificacion) }
    );
    if (!clsCheck.ok || !clsCheck.clasificacion_ecosistema) {
      return { error: clsCheck.error || 'clasificacion_ecosistema inválida' };
    }
    if (!opts.allowAllTypes && clsCheck.clasificacion_ecosistema === 'asociado_formacion') {
      return {
        error: 'Un recurso creado manualmente por aliado no puede marcarse como asociado_formacion; sincronízalo desde Formación.',
      };
    }
    data.clasificacion_ecosistema = clsCheck.clasificacion_ecosistema;
  } else if (!opts.parcial && !data.clasificacion_ecosistema) {
    data.clasificacion_ecosistema = suggestEcosystemClassification({
      ...data,
      url_publica: typeof body.url_publica === 'string' ? body.url_publica : undefined,
    });
  }

  return { data };
}

/** Valida los campos mínimos antes de enviar a aprobación. */
export function validarParaEnvio(recurso: any): string | null {
  if (!recurso.nombre || !String(recurso.nombre).trim()) return 'El recurso necesita un nombre';
  if (!recurso.descripcion || !String(recurso.descripcion).trim()) {
    return 'Agrega una descripción antes de enviar a aprobación';
  }
  if (recurso.requiere_pago !== false && (!recurso.precio_base || Number(recurso.precio_base) <= 0)) {
    return 'Define un precio base antes de enviar a aprobación';
  }
  if (recurso.tipo === 'experiencia' || String(recurso.origen || '').startsWith('iwage_naturaleza')) {
    const meta = recurso.metadata || {};
    const imgs = Array.isArray(meta.imagenes) ? meta.imagenes : [];
    const mediaIds = Array.isArray(meta.media_ids) ? meta.media_ids : [];
    if (imgs.length === 0 && mediaIds.length === 0) {
      return 'Sube al menos una imagen de portada antes de enviar a aprobación';
    }
    if (!meta.safety_content?.protocolo || !String(meta.safety_content.protocolo).trim()) {
      return 'Describe el protocolo de seguridad antes de enviar a aprobación';
    }
  }
  return null;
}
