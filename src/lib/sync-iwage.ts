/**
 * Sync inverso: recurso de aliado aprobado → experiencia en iwage_strapi.
 * Best-effort: los errores solo se loguean, nunca bloquean la moderación
 * ni las transiciones de estado del aliado.
 */

const IWAGE_STRAPI_URL = process.env.IWAGE_STRAPI_URL || '';
const SYNC_TOKEN = process.env.SYNC_TOKEN || '';

/** Humaniza duración en minutos: 90 → "1.5 horas", 60 → "1 hora", 45 → "45 minutos". */
function humanizarDuracion(minutos: number | null | undefined): string | null {
  if (!minutos || minutos <= 0) return null;
  if (minutos < 60) return `${minutos} minutos`;
  const horas = minutos / 60;
  const redondeadas = Math.round(horas * 10) / 10;
  return redondeadas === 1 ? '1 hora' : `${redondeadas} horas`;
}

/**
 * Crea/actualiza (o despublica) la experiencia espejo del recurso en iwage_strapi.
 * Solo aplica a recursos con aliado y origen iwage_*.
 */
export async function sincronizarExperienciaIwage(
  recurso: any,
  publicado: boolean,
  opts: { estado_revision?: string; verificada_por?: string | null } = {},
): Promise<void> {
  if (!IWAGE_STRAPI_URL || !SYNC_TOKEN) {
    console.log('[SyncIwage] IWAGE_STRAPI_URL / SYNC_TOKEN no configurados, se omite sync');
    return;
  }
  if (!recurso?.slug) return;
  if (!recurso.aliado) {
    console.log(`[SyncIwage] Recurso ${recurso.slug} sin aliado, se omite sync`);
    return;
  }
  if (!String(recurso.origen || '').startsWith('iwage_')) {
    console.log(`[SyncIwage] Recurso ${recurso.slug} con origen ${recurso.origen}, se omite sync`);
    return;
  }

  const metadata = recurso.metadata || {};
  const imagenes: string[] = Array.isArray(metadata.imagenes) ? metadata.imagenes.filter((u: unknown): u is string => typeof u === 'string' && u.trim().length > 0) : [];
  const rawMediaIds: number[] = Array.isArray(metadata.media_ids)
    ? metadata.media_ids
        .map((entry: unknown) => (typeof entry === 'number' ? entry : typeof (entry as any)?.id === 'number' ? Number((entry as any).id) : NaN))
        .filter((id: number) => Number.isInteger(id) && id > 0)
    : [];
  const imagenHeroId = Number.isInteger(Number(metadata.imagen_hero_id)) && Number(metadata.imagen_hero_id) > 0
    ? Number(metadata.imagen_hero_id)
    : rawMediaIds[0] ?? null;
  const descripcion = recurso.descripcion || '';

  const payload = {
    publicado,
    ...(opts.estado_revision ? { estado_revision: opts.estado_revision } : {}),
    ...(opts.verificada_por ? { verificada_por: opts.verificada_por } : {}),
    experiencia: {
      titulo: recurso.nombre,
      slug: recurso.slug,
      categoria: metadata.categoria || 'Naturaleza',
      precio_desde: recurso.precio_base ?? null,
      duracion: (typeof metadata.duracion_texto === 'string' && metadata.duracion_texto.trim())
        ? metadata.duracion_texto.trim()
        : humanizarDuracion(recurso.duracion_minutos),
      cupo_maximo_desc: (typeof metadata.cupo_maximo_desc === 'string' && metadata.cupo_maximo_desc.trim())
        ? metadata.cupo_maximo_desc.trim()
        : (recurso.capacidad_maxima ? `hasta ${recurso.capacidad_maxima} personas` : null),
      tipo_propiedad: 'local-partner',
      imagen_hero_id: imagenHeroId,
      galeria_ids: rawMediaIds,
      imagen_hero_url: imagenes[0] || null,
      galeria_urls: imagenes,
      resumen: typeof metadata.resumen === 'string' && metadata.resumen.trim() ? metadata.resumen.trim() : descripcion || null,
      ...(typeof metadata.ubicacion === 'string' && metadata.ubicacion.trim() ? { ubicacion: metadata.ubicacion.trim() } : {}),
      ...(typeof metadata.ciudad_referencia === 'string' && metadata.ciudad_referencia.trim() ? { ciudad_referencia: metadata.ciudad_referencia.trim() } : {}),
      ...(typeof metadata.distancia_km === 'string' && metadata.distancia_km.trim() ? { distancia_km: metadata.distancia_km.trim() } : {}),
      ...(typeof metadata.tiempo_desde_ciudad === 'string' && metadata.tiempo_desde_ciudad.trim() ? { tiempo_desde_ciudad: metadata.tiempo_desde_ciudad.trim() } : {}),
      ...(typeof metadata.estado_via === 'string' && metadata.estado_via.trim() ? { estado_via: metadata.estado_via.trim() } : {}),
      ...(typeof metadata.ofrece_transporte === 'boolean' ? { ofrece_transporte: metadata.ofrece_transporte } : {}),
      ...(typeof metadata.nivel_dificultad === 'number' ? { nivel_dificultad: metadata.nivel_dificultad } : {}),
      ...(typeof metadata.porcentaje_fondo_impacto === 'number' ? { porcentaje_fondo_impacto: metadata.porcentaje_fondo_impacto } : {}),
      ...(typeof metadata.descripcion_fondo_impacto === 'string' && metadata.descripcion_fondo_impacto.trim() ? { descripcion_fondo_impacto: metadata.descripcion_fondo_impacto.trim() } : {}),
      ...(typeof metadata.video_url === 'string' && metadata.video_url.trim() ? { video_url: metadata.video_url.trim() } : {}),
      ...(typeof metadata.tour_360_url === 'string' && metadata.tour_360_url.trim() ? { tour_360_url: metadata.tour_360_url.trim() } : {}),
      ...(typeof metadata.seo_titulo === 'string' && metadata.seo_titulo.trim() ? { seo_titulo: metadata.seo_titulo.trim() } : {}),
      ...(Array.isArray(metadata.requirements) ? { requirements: metadata.requirements } : {}),
      ...(Array.isArray(metadata.includes) ? { includes: metadata.includes } : {}),
      ...(Array.isArray(metadata.excludes) ? { excludes: metadata.excludes } : {}),
      ...(metadata.safety_content && typeof metadata.safety_content === 'object' ? { safety_content: metadata.safety_content } : {}),
      ...(Array.isArray(metadata.faqs) ? {
        faqs: metadata.faqs.map((f: any) => ({
          pregunta: f.pregunta || f.q || '',
          respuesta: f.respuesta || f.a || '',
        })).filter((f: any) => f.pregunta && f.respuesta),
      } : {}),
      ...(Array.isArray(metadata.itinerario_sensorial) ? { itinerario_sensorial: metadata.itinerario_sensorial } : {}),
      ...(Array.isArray(metadata.anfitriones_data) ? { anfitriones_data: metadata.anfitriones_data } : {}),
      ...(Array.isArray(metadata.optional_addons) ? { optional_addons: metadata.optional_addons } : {}),
      ...(Array.isArray(metadata.paquetes_upsell) ? { paquetes_upsell: metadata.paquetes_upsell } : {}),
      ...(Array.isArray(metadata.iniciativas_impacto) ? { iniciativas_impacto: metadata.iniciativas_impacto } : {}),
      seo_descripcion: (typeof metadata.seo_descripcion === 'string' && metadata.seo_descripcion.trim()) ? metadata.seo_descripcion.trim() : (descripcion || null),
      highlights: Array.isArray(metadata.highlights) && metadata.highlights.length > 0 ? metadata.highlights : descripcion ? [descripcion] : [],
      etiquetas_personalizadas: {
        origen: 'app_reservas',
        recurso_slug: recurso.slug,
        aliado: recurso.aliado?.nombre || recurso.aliado?.documentId || null,
      },
    },
  };

  try {
    const res = await fetch(`${IWAGE_STRAPI_URL}/api/experiencias/sync-aliado`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'X-Sync-Token': SYNC_TOKEN,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(8000),
    });

    if (!res.ok) {
      const body = await res.text();
      console.warn(`[SyncIwage] Sync de ${recurso.slug} falló (${res.status}): ${body.slice(0, 300)}`);
    } else {
      console.log(`[SyncIwage] Experiencia sincronizada: ${recurso.slug} (publicado=${publicado})`);
    }
  } catch (err: any) {
    console.warn(`[SyncIwage] Error sincronizando ${recurso.slug}: ${err.message}`);
  }
}
