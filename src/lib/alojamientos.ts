/** Reglas y calendario privados de Iwagé Gestión; se consultan antes de reservar. */
const IWAGE_URL = (process.env.IWAGE_STRAPI_URL || '').replace(/\/$/, '');
const IWAGE_TOKEN = process.env.IWAGE_STRAPI_TOKEN || '';
import { calcularPrecioPaqueteAlojamiento } from './alojamientos-paquetes.mjs';

export interface PreferenciasEstadia {
  mascotas?: boolean;
  menores?: boolean;
  eventos?: boolean;
}

export class RestriccionAlojamientoError extends Error {
  status: number;
  constructor(message: string, status = 409) {
    super(message);
    this.name = 'RestriccionAlojamientoError';
    this.status = status;
  }
}

export async function obtenerFichaOperativaAlojamiento(slug: string): Promise<any | null> {
  const mensajeLlegadaActivo = process.env.FF_ALOJAMIENTOS_MENSAJE_LLEGADA === 'true';
  if (process.env.FF_REGLAS_PROPIETARIO !== 'true' && process.env.FF_INTENCIONES !== 'true' && !mensajeLlegadaActivo) return null;
  if (!IWAGE_URL || !IWAGE_TOKEN) {
    throw new RestriccionAlojamientoError('No se pudieron verificar las condiciones del alojamiento. Intenta de nuevo más tarde.', 503);
  }
  const url = new URL(`${IWAGE_URL}/api/propiedades-gestion`);
  url.searchParams.set('filters[slug][$eq]', slug);
  // `*` también recorre la relación inversa al activo y Strapi 5 rechaza
  // esa expansión. Solo hace falta cargar cada colección un nivel.
  if (process.env.FF_REGLAS_PROPIETARIO === 'true') {
    url.searchParams.set('populate[reglas_propietario]', 'true');
    url.searchParams.set('populate[bloqueos_propietario]', 'true');
  }
  if (process.env.FF_INTENCIONES === 'true' || mensajeLlegadaActivo) {
    url.searchParams.set('populate[paquetes_habilitados][filters][habilitado][$eq]', 'true');
    url.searchParams.set('populate[paquetes_habilitados][populate][paquete][populate][intencion]', 'true');
  }
  if (mensajeLlegadaActivo) {
    url.searchParams.set('populate[senales_verificadas][populate][senal]', 'true');
    url.searchParams.set('populate[reglas_propietario]', 'true');
  }
  url.searchParams.set('pagination[pageSize]', '1');
  let response: Response;
  try {
    response = await fetch(url, {
      headers: { Authorization: `Bearer ${IWAGE_TOKEN}` },
      signal: AbortSignal.timeout(5000),
    });
  } catch {
    throw new RestriccionAlojamientoError('No se pudieron verificar las condiciones del alojamiento. Intenta de nuevo más tarde.', 503);
  }
  if (!response.ok) {
    throw new RestriccionAlojamientoError('No se pudieron verificar las condiciones del alojamiento. Intenta de nuevo más tarde.', 503);
  }
  const payload = await response.json().catch(() => null);
  const property = payload?.data?.[0];
  if (!property) throw new RestriccionAlojamientoError('Este alojamiento no tiene su ficha operativa conectada. No se puede confirmar la reserva todavía.', 503);
  return property;
}

export function cotizarPaqueteAlojamiento(
  property: any,
  input: { slug: string; intencionSlug?: string; personas: number; noches: number },
): any {
  const result = calcularPrecioPaqueteAlojamiento(property, input);
  if (result.error) throw new RestriccionAlojamientoError(result.error, 409);
  return result.quote;
}

export function bloqueosEnRango(property: any, checkin: string, checkout: string): string[] {
  const blocks = property?.bloqueos_propietario || [];
  const nights = new Set<string>();
  for (const block of blocks) {
    if (!block?.desde || !block?.hasta) continue;
    const start = block.desde < checkin ? checkin : block.desde;
    const end = block.hasta >= checkout ? checkout : block.hasta;
    // Las fechas del bloqueo son inclusivas; checkout del huésped es exclusivo.
    for (let day = start; day < checkout && day <= end; day = addDay(day)) nights.add(day);
  }
  return [...nights].sort();
}

function addDay(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, date + 1)).toISOString().slice(0, 10);
}

function numericRuleValue(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value;
  if (typeof value === 'string' && Number.isFinite(Number(value))) return Number(value);
  if (value && typeof value === 'object') {
    const item = value as Record<string, unknown>;
    for (const key of ['max', 'maximo', 'personas', 'noches', 'min', 'minimo', 'valor']) {
      if (typeof item[key] === 'number' && Number.isFinite(item[key])) return item[key] as number;
    }
  }
  return null;
}

export function validarReglasAlojamiento(
  property: any,
  input: { checkin: string; checkout: string; personas: number; preferencias?: PreferenciasEstadia }
): void {
  const rules = (property?.reglas_propietario || []).filter((rule: any) => rule?.activa !== false);
  const preferences = input.preferencias || {};
  for (const rule of rules) {
    if (['mascotas', 'menores', 'eventos'].includes(rule.tipo) && preferences[rule.tipo as keyof PreferenciasEstadia] === true && rule.permitido === false) {
      const labels: Record<string, string> = { mascotas: 'mascotas', menores: 'menores de edad', eventos: 'eventos' };
      throw new RestriccionAlojamientoError(`Este alojamiento no admite ${labels[rule.tipo]}.`);
    }
    if (rule.tipo === 'grupo_max') {
      const max = numericRuleValue(rule.valor);
      if (rule.permitido === false || (max !== null && input.personas > max)) {
        throw new RestriccionAlojamientoError(max !== null ? `Este alojamiento admite hasta ${max} huéspedes.` : 'Este alojamiento no admite grupos.');
      }
    }
    if (rule.tipo === 'estadia_min_noches') {
      const minimo = numericRuleValue(rule.valor);
      const noches = Math.round((Date.parse(`${input.checkout}T00:00:00Z`) - Date.parse(`${input.checkin}T00:00:00Z`)) / 86400000);
      if (minimo !== null && noches < minimo) throw new RestriccionAlojamientoError(`La estadía mínima es de ${minimo} noches.`);
    }
  }
  const blocked = bloqueosEnRango(property, input.checkin, input.checkout);
  if (blocked.length) throw new RestriccionAlojamientoError('El alojamiento está reservado para uso del propietario en una o más de esas fechas. Elige otras fechas.');
}
