/**
 * Hidrata un recurso (experiencia) de reservas_strapi con todos sus datos vivos en iwage_strapi,
 * evitando fichas aparentemente vacías cuando el registro maestro vive en iwage_strapi.
 */

const IWAGE_STRAPI_URL = (process.env.IWAGE_STRAPI_URL || '').replace(/\/+$/, '');
const IWAGE_STRAPI_TOKEN = (process.env.IWAGE_STRAPI_TOKEN || '').trim();
const IWAGE_PUBLIC_URL = (process.env.IWAGE_PUBLIC_URL || 'https://iwage.co').replace(/\/+$/, '');
const IWAGE_NATURALEZA_URL = (process.env.IWAGE_NATURALEZA_PUBLIC_URL || 'https://naturaleza.iwage.co').replace(/\/+$/, '');

function resolveMediaUrl(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  const trimmed = raw.trim();
  return trimmed.startsWith('/') ? `${IWAGE_PUBLIC_URL}${trimmed}` : trimmed;
}

export function normalizarFaqs(rawFaqs: unknown): Array<{ q: string; a: string }> {
  if (!Array.isArray(rawFaqs)) return [];
  return rawFaqs
    .filter((f): f is Record<string, any> => Boolean(f && typeof f === 'object'))
    .map((f) => ({
      q: String(f.q ?? f.pregunta ?? '').trim(),
      a: String(f.a ?? f.respuesta ?? '').trim(),
    }))
    .filter((f) => f.q && f.a);
}

export function normalizarSafetyContent(rawSafety: unknown): Record<string, any> {
  if (!rawSafety || typeof rawSafety !== 'object' || Array.isArray(rawSafety)) return {};
  const sc = rawSafety as Record<string, any>;
  const features = Array.isArray(sc.features) ? sc.features.map((x) => String(x).trim()).filter(Boolean) : [];
  const protocolo =
    (typeof sc.protocolo === 'string' && sc.protocolo.trim()) ||
    [
      typeof sc.title === 'string' ? sc.title.trim() : '',
      typeof sc.description === 'string' ? sc.description.trim() : '',
      features.length ? `Medidas clave: ${features.join(' · ')}` : '',
    ]
      .filter(Boolean)
      .join(' — ');
  return {
    ...sc,
    ...(protocolo ? { protocolo } : {}),
    ...(features.length ? { features } : {}),
  };
}

export async function hidratarRecursoDesdeCms(recurso: any, fetcher: typeof fetch = fetch): Promise<any> {
  if (!recurso || typeof recurso !== 'object') return recurso;
  const slug = String(recurso.origen_slug || recurso.slug || '').trim();
  if (!IWAGE_STRAPI_URL || !slug || (recurso.tipo && recurso.tipo !== 'experiencia')) {
    return recurso;
  }

  try {
    const qs = new URLSearchParams({
      'filters[slug][$eq]': slug,
      'populate[0]': 'imagen_hero',
      'populate[1]': 'galeria',
      'populate[2]': 'anfitriones',
      'pagination[pageSize]': '1',
    });
    const headers: Record<string, string> = {};
    if (IWAGE_STRAPI_TOKEN) headers.Authorization = `Bearer ${IWAGE_STRAPI_TOKEN}`;

    const res = await fetcher(`${IWAGE_STRAPI_URL}/api/experiencias?${qs.toString()}`, {
      headers,
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return recurso;
    const json = await res.json();
    const cms = json?.data?.[0];
    if (!cms) return recurso;

    const existingMeta = recurso.metadata && typeof recurso.metadata === 'object' ? recurso.metadata : {};
    const cmsHeroUrl = resolveMediaUrl(cms.imagen_hero?.url);
    const cmsGalUrls = Array.isArray(cms.galeria) ? cms.galeria.map((g: any) => resolveMediaUrl(g?.url)).filter(Boolean) : [];
    const cmsMediaIds: number[] = [];
    if (typeof cms.imagen_hero?.id === 'number') cmsMediaIds.push(cms.imagen_hero.id);
    for (const g of Array.isArray(cms.galeria) ? cms.galeria : []) {
      if (typeof g?.id === 'number' && !cmsMediaIds.includes(g.id)) cmsMediaIds.push(g.id);
    }
    const combinedCmsImgs = [cmsHeroUrl, ...cmsGalUrls.filter((u: string) => u !== cmsHeroUrl)].filter(Boolean);

    const existingImgs = Array.isArray(existingMeta.imagenes) && existingMeta.imagenes.length > 0 ? existingMeta.imagenes : null;
    const existingIds = Array.isArray(existingMeta.media_ids) && existingMeta.media_ids.length > 0 ? existingMeta.media_ids : null;

    const hydratedMeta = {
      ...existingMeta,
      categoria: existingMeta.categoria || cms.categoria || 'Naturaleza',
      resumen: existingMeta.resumen || cms.resumen || '',
      ubicacion: existingMeta.ubicacion || cms.ubicacion || '',
      ciudad_referencia: existingMeta.ciudad_referencia || cms.ciudad_referencia || '',
      distancia_km: existingMeta.distancia_km || cms.distancia_km || '',
      tiempo_desde_ciudad: existingMeta.tiempo_desde_ciudad || cms.tiempo_desde_ciudad || '',
      estado_via: existingMeta.estado_via || cms.estado_via || '',
      ofrece_transporte: existingMeta.ofrece_transporte ?? Boolean(cms.ofrece_transporte),
      ubicacion_latitud: existingMeta.ubicacion_latitud ?? cms.ubicacion_latitud ?? null,
      ubicacion_longitud: existingMeta.ubicacion_longitud ?? cms.ubicacion_longitud ?? null,
      duracion_texto: existingMeta.duracion_texto || cms.duracion || '',
      cupo_maximo_desc: existingMeta.cupo_maximo_desc || cms.cupo_maximo_desc || '',
      nivel_dificultad: existingMeta.nivel_dificultad ?? cms.nivel_dificultad ?? null,
      porcentaje_fondo_impacto: existingMeta.porcentaje_fondo_impacto ?? cms.porcentaje_fondo_impacto ?? null,
      descripcion_fondo_impacto: existingMeta.descripcion_fondo_impacto || cms.descripcion_fondo_impacto || '',
      video_url: existingMeta.video_url || cms.video_url || '',
      tour_360_url: existingMeta.tour_360_url || cms.tour_360_url || '',
      seo_titulo: existingMeta.seo_titulo || cms.seo_titulo || '',
      seo_descripcion: existingMeta.seo_descripcion || cms.seo_descripcion || '',
      highlights: Array.isArray(existingMeta.highlights) && existingMeta.highlights.length > 0 ? existingMeta.highlights : (cms.highlights || []),
      includes: Array.isArray(existingMeta.includes) && existingMeta.includes.length > 0 ? existingMeta.includes : (cms.includes || []),
      excludes: Array.isArray(existingMeta.excludes) && existingMeta.excludes.length > 0 ? existingMeta.excludes : (cms.excludes || []),
      requirements: Array.isArray(existingMeta.requirements) && existingMeta.requirements.length > 0 ? existingMeta.requirements : (cms.requirements || []),
      safety_content: normalizarSafetyContent(
        existingMeta.safety_content && Object.keys(existingMeta.safety_content).length > 0
          ? existingMeta.safety_content
          : cms.safety_content,
      ),
      faqs: normalizarFaqs(
        Array.isArray(existingMeta.faqs) && existingMeta.faqs.length > 0 ? existingMeta.faqs : cms.faqs,
      ),
      itinerario_sensorial: Array.isArray(existingMeta.itinerario_sensorial) && existingMeta.itinerario_sensorial.length > 0
        ? existingMeta.itinerario_sensorial
        : (cms.itinerario_sensorial || []),
      anfitriones_data: Array.isArray(existingMeta.anfitriones_data) && existingMeta.anfitriones_data.length > 0
        ? existingMeta.anfitriones_data
        : (cms.anfitriones_data || []),
      optional_addons: Array.isArray(existingMeta.optional_addons) && existingMeta.optional_addons.length > 0
        ? existingMeta.optional_addons
        : (cms.optional_addons || []),
      paquetes_upsell: Array.isArray(existingMeta.paquetes_upsell) && existingMeta.paquetes_upsell.length > 0
        ? existingMeta.paquetes_upsell
        : (cms.paquetes_upsell || []),
      iniciativas_impacto: Array.isArray(existingMeta.iniciativas_impacto) && existingMeta.iniciativas_impacto.length > 0
        ? existingMeta.iniciativas_impacto
        : (cms.iniciativas_impacto || []),
      etiquetas_personalizadas: existingMeta.etiquetas_personalizadas || cms.etiquetas_personalizadas || null,
      imagenes: existingImgs || combinedCmsImgs,
      media_ids: existingIds || cmsMediaIds,
      imagen_hero_id: existingMeta.imagen_hero_id || cms.imagen_hero?.id || cmsMediaIds[0] || null,
    };

    return {
      ...recurso,
      nombre: recurso.nombre || cms.titulo,
      descripcion: (typeof recurso.descripcion === 'string' && recurso.descripcion.trim())
        ? recurso.descripcion
        : (cms.resumen || cms.seo_descripcion || ''),
      precio_base: recurso.precio_base ?? cms.precio_desde ?? null,
      imagen_url: recurso.imagen_url || combinedCmsImgs[0] || null,
      url_publica: recurso.url_publica || `${IWAGE_NATURALEZA_URL}/naturaleza/experiencias/${cms.slug}`,
      cms_hidratado: true,
      cms_estado_revision: cms.estado_revision || null,
      cms_publicado: cms.publicado === true,
      metadata: hydratedMeta,
    };
  } catch {
    return recurso;
  }
}
