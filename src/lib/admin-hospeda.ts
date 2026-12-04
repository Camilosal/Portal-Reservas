const IWAGE_STRAPI_URL = (process.env.IWAGE_STRAPI_URL || '').replace(/\/+$/, '');
const SYNC_TOKEN = (process.env.RESERVAS_SYNC_TOKEN || process.env.SYNC_TOKEN || '').trim();

function requireBridge() {
  if (!IWAGE_STRAPI_URL || !SYNC_TOKEN) {
    throw new Error('La conexión administrativa con Alojamientos (IWAGE_STRAPI_URL / SYNC_TOKEN) no está configurada.');
  }
}

async function bridgeRequest<T>(path: string, body?: Record<string, unknown>): Promise<T> {
  requireBridge();
  const res = await fetch(`${IWAGE_STRAPI_URL}/api/alojamientos-operacion/owner${path}`, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Sync-Token': SYNC_TOKEN,
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(10_000),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const err = new Error(json?.error?.message || 'Error en la operación administrativa de Hospeda.');
    (err as any).status = res.status;
    throw err;
  }
  return json.data as T;
}

export function listarAlojamientosAdmin() {
  return bridgeRequest<any[]>('/admin/properties');
}

export function obtenerDetalleAlojamientoAdmin(documentId: string) {
  return bridgeRequest<any>(`/admin/properties/${encodeURIComponent(documentId)}`);
}

export function guardarIntencionAdmin(documentId: string, body: Record<string, unknown>) {
  return bridgeRequest<any>(`/admin/properties/${encodeURIComponent(documentId)}/intentions`, body);
}

export function guardarSenalAdmin(documentId: string, body: Record<string, unknown>) {
  return bridgeRequest<any>(`/admin/properties/${encodeURIComponent(documentId)}/signals`, body);
}

export function moderarAlojamientoAdmin(documentId: string, body: Record<string, unknown>) {
  return bridgeRequest<any>(`/admin/properties/${encodeURIComponent(documentId)}/moderar`, body);
}
