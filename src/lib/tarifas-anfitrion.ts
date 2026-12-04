export class TarifaAnfitrionError extends Error {
  status: number;
  constructor(message: string, status = 400) {
    super(message);
    this.status = status;
  }
}

export interface ResolucionTarifaAnfitrion {
  anfitrionSlug: string;
  anfitrionNombre: string | null;
  precioUnitario: number;
}

const SLUG_RE = /^[a-z0-9][a-z0-9-]{0,119}$/;

/**
 * Valida en servidor que `anfitrion_slug` corresponda a la experiencia y
 * resuelve su tarifa personalizada (`anfitriones_data[].precio_personalizado`),
 * evitando confiar en precios enviados por el navegador o solo texto libre.
 */
export async function resolverTarifaAnfitrion(
  recurso: Record<string, any>,
  rawAnfitrionSlug: unknown,
  fetcher: typeof fetch = fetch,
): Promise<ResolucionTarifaAnfitrion | null> {
  if (rawAnfitrionSlug === undefined || rawAnfitrionSlug === null || rawAnfitrionSlug === '') {
    return null;
  }
  const slug = String(rawAnfitrionSlug).trim();
  if (!SLUG_RE.test(slug)) {
    throw new TarifaAnfitrionError('El identificador del anfitrión no es válido.');
  }
  if (recurso?.tipo !== 'experiencia') {
    throw new TarifaAnfitrionError('La selección de anfitrión solo aplica a experiencias.');
  }

  let expData: any = null;
  const metaHosts = recurso?.metadata?.anfitriones_data;
  if (Array.isArray(metaHosts) && metaHosts.length > 0) {
    expData = { anfitriones_data: metaHosts, anfitriones: [] };
  }

  const iwageStrapiUrl = (process.env.IWAGE_STRAPI_URL || '').replace(/\/+$/, '');
  const expSlug = String(recurso.origen_slug || recurso.slug || '').trim();
  if (!expData && iwageStrapiUrl && expSlug) {
    try {
      const qs = new URLSearchParams({
        'filters[slug][$eq]': expSlug,
        'fields[0]': 'slug',
        'fields[1]': 'anfitriones_data',
        'populate[0]': 'anfitriones',
      });
      const res = await fetcher(`${iwageStrapiUrl}/api/experiencias?${qs.toString()}`, {
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) {
        const json = await res.json();
        expData = json?.data?.[0] || null;
      }
    } catch {
      // Fallback abajo si CMS no responde temporalmente
    }
  }

  const anfitrionesRel: any[] = Array.isArray(expData?.anfitriones) ? expData.anfitriones : [];
  const anfitrionesData: any[] = Array.isArray(expData?.anfitriones_data) ? expData.anfitriones_data : [];

  const relMatch = anfitrionesRel.find((h) => h?.slug === slug);
  const dataMatch = anfitrionesData.find(
    (d) => d?.anfitrion_id === slug || d?.anfitrion_slug === slug || d?.slug === slug,
  );

  if (!relMatch && !dataMatch) {
    throw new TarifaAnfitrionError('El anfitrión seleccionado no está asociado a esta experiencia.');
  }

  const precioPersonalizado = Number(dataMatch?.precio_personalizado);
  const precioBase = Number(recurso?.precio_base || 0);
  const precioUnitario = Number.isFinite(precioPersonalizado) && precioPersonalizado > 0
    ? precioPersonalizado
    : precioBase;

  return {
    anfitrionSlug: slug,
    anfitrionNombre: relMatch?.nombre || dataMatch?.nombre || null,
    precioUnitario,
  };
}
