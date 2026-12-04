import { createHmac } from 'node:crypto';

export class AdminVapError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = 'AdminVapError';
    this.status = status;
  }
}

function getConfig(): { baseUrl: string; token: string } {
  const baseUrl = (process.env.IWAGE_STRAPI_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.IWAGE_VAP_API_TOKEN || '').trim();
  if (!baseUrl || !token) {
    throw new AdminVapError('El puente con Iwagé Strapi VAP no está configurado en Reservas.', 503);
  }
  return { baseUrl, token };
}

async function fetchStrapiAdminVap<T>(
  path: string,
  method: 'GET' | 'POST' = 'GET',
  body?: unknown,
  fetcher: typeof fetch = fetch,
): Promise<T> {
  const { baseUrl, token } = getConfig();
  const res = await fetcher(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Vap-Token': token,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json?.error?.message || json?.error || `Error Strapi VAP (${res.status}).`;
    throw new AdminVapError(msg, res.status);
  }
  return (json?.data ?? json) as T;
}

export interface BandejaEquipoVapRespuesta {
  conteos: {
    por_validar_inicio: number;
    en_carga_propietario: number;
    ajustes_pendientes: number;
    listo_para_dictamen: number;
    publicada: number;
    vencida: number;
  };
  total: number;
  items: any[];
}

export async function obtenerBandejaEquipoVap(
  params: { filtro?: string; q?: string; limit?: number } = {},
  fetcher: typeof fetch = fetch,
): Promise<BandejaEquipoVapRespuesta> {
  const qs = new URLSearchParams();
  if (params.filtro) qs.set('filtro', params.filtro);
  if (params.q) qs.set('q', params.q);
  if (params.limit) qs.set('limit', String(params.limit));
  const queryStr = qs.toString() ? `?${qs.toString()}` : '';
  return await fetchStrapiAdminVap<BandejaEquipoVapRespuesta>(
    `/api/evaluaciones-vap/bandeja-equipo${queryStr}`,
    'GET',
    undefined,
    fetcher,
  );
}

export async function obtenerExpedienteAdminVap(
  ref: string,
  fetcher: typeof fetch = fetch,
): Promise<Record<string, any>> {
  const clean = ref.trim();
  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(clean)) {
    throw new AdminVapError('Referencia de expediente inválida.', 400);
  }
  return await fetchStrapiAdminVap<Record<string, any>>(
    `/api/evaluaciones-vap/expediente/${encodeURIComponent(clean)}?incluir_notas=1`,
    'GET',
    undefined,
    fetcher,
  );
}

export async function ejecutarAccionEquipoVap(
  ref: string,
  accion: string,
  payload: Record<string, any>,
  fetcher: typeof fetch = fetch,
): Promise<Record<string, any>> {
  const cleanRef = ref.trim();
  if (accion === 'vencer_expiradas') {
    return await fetchStrapiAdminVap<Record<string, any>>(
      '/api/evaluaciones-vap/vencer-expiradas',
      'POST',
      {},
      fetcher,
    );
  }

  if (!/^[a-zA-Z0-9_-]{4,80}$/.test(cleanRef)) {
    throw new AdminVapError('Referencia de expediente inválida.', 400);
  }

  if (accion === 'validar_ficha_inicial') {
    return await fetchStrapiAdminVap<Record<string, any>>(
      `/api/evaluaciones-vap/${encodeURIComponent(cleanRef)}/validar-ficha-inicial`,
      'POST',
      {
        validador: String(payload.validador || payload.operador || '').trim(),
        ...(payload.notas_internas ? { notas_internas: String(payload.notas_internas).trim() } : {}),
      },
      fetcher,
    );
  }

  if (accion === 'validar_completitud') {
    return await fetchStrapiAdminVap<Record<string, any>>(
      `/api/evaluaciones-vap/${encodeURIComponent(cleanRef)}/validar-completitud`,
      'POST',
      {
        validador: String(payload.validador || payload.operador || '').trim(),
        ...(payload.notas_internas ? { notas_internas: String(payload.notas_internas).trim() } : {}),
      },
      fetcher,
    );
  }

  if (accion === 'solicitar_ajustes_propietario') {
    return await fetchStrapiAdminVap<Record<string, any>>(
      `/api/evaluaciones-vap/${encodeURIComponent(cleanRef)}/solicitar-ajustes`,
      'POST',
      {
        validador: String(payload.validador || payload.solicitada_por || payload.operador || '').trim(),
        solicitudes_ajuste: Array.isArray(payload.solicitudes_ajuste)
          ? payload.solicitudes_ajuste
          : Array.isArray(payload.solicitudes)
            ? payload.solicitudes
            : [],
        ...(payload.notas_internas ? { notas_internas: String(payload.notas_internas).trim() } : {}),
      },
      fetcher,
    );
  }

  if (accion === 'emitir_dictamen') {
    return await fetchStrapiAdminVap<Record<string, any>>(
      `/api/evaluaciones-vap/${encodeURIComponent(cleanRef)}/emitir-dictamen`,
      'POST',
      {
        auditor: String(payload.auditor || payload.operador || '').trim(),
        aprobado_por: String(payload.aprobado_por || payload.auditor || payload.operador || '').trim(),
        entidad_revisora: String(payload.entidad_revisora || 'Iwagé Verificación Técnica').trim(),
        conclusion_auditor: String(payload.conclusion_auditor || '').trim(),
        nota_transparencia: String(payload.nota_transparencia || '').trim(),
        ...(payload.fecha_visita ? { fecha_visita: String(payload.fecha_visita) } : {}),
        ...(payload.fecha_aprobacion ? { fecha_aprobacion: String(payload.fecha_aprobacion) } : {}),
        ...(payload.fecha_vencimiento ? { fecha_vencimiento: String(payload.fecha_vencimiento) } : {}),
        publicado: payload.publicado !== false,
        publicar_propiedad: Boolean(payload.publicar_propiedad),
      },
      fetcher,
    );
  }

  throw new AdminVapError(`Acción de equipo desconocida: ${accion}`, 400);
}

/**
 * Firma un token HMAC-SHA256 de acompañamiento (`cuenta_verificador`) válido
 * contra `/api/tierras/vap-expediente` usando IWAGE_VAP_API_TOKEN.
 */
export function crearTokenAsistenciaVerificadorVap(params: {
  ref: string;
  codigo?: string | null;
  actor: string;
  ttlSeconds?: number;
  secret?: string;
  ahoraMs?: number;
}): string | null {
  const ref = String(params.ref || '').trim();
  const actor = String(params.actor || '').trim().slice(0, 120);
  const key = (params.secret ?? process.env.IWAGE_VAP_API_TOKEN ?? '').trim();
  if (!ref || actor.length < 2 || !key) return null;

  const ahoraMs = params.ahoraMs ?? Date.now();
  const ttlMs = Math.max(300, Math.min(86400 * 7, Number(params.ttlSeconds || 43200))) * 1000;
  const payload = {
    ref,
    ...(params.codigo ? { codigo: String(params.codigo).trim() } : {}),
    actor,
    origen: 'cuenta_verificador' as const,
    exp: ahoraMs + ttlMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigHex = createHmac('sha256', key)
    .update(`iwage-vap-assist:${payloadB64}`)
    .digest('hex');
  return `${payloadB64}.${sigHex}`;
}

export function crearEnlaceFichaVerificadorVap(params: {
  tierrasPublicUrl: string;
  ref: string;
  codigo?: string | null;
  actor: string;
  secret?: string;
  ahoraMs?: number;
}): string {
  const base = (params.tierrasPublicUrl || 'https://tierras.iwage.co').replace(/\/+$/, '');
  const ref = String(params.ref || '').trim();
  const token = crearTokenAsistenciaVerificadorVap(params);
  const qs = new URLSearchParams();
  if (params.codigo) {
    qs.set('codigo', String(params.codigo).trim());
  } else if (ref) {
    qs.set('folio', ref);
  }
  if (token) qs.set('vtok', token);
  return `${base}/tierras/herramientas/expediente-vap?${qs.toString()}`;
}
