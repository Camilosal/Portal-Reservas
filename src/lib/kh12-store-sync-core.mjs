import { createHash } from 'node:crypto';

const STORE_CLASSIFICATIONS = new Set(['bien_fisico_tienda', 'servicio_fisico_tienda']);

function cleanStr(val) {
  return typeof val === 'string' ? val.trim() : val == null ? '' : String(val).trim();
}

/**
 * Extrae contexto opcional de ruta (`rutaSlug`, `nodoCodigo`) desde `origen_url` o `metadata.ruta_context`.
 */
export function extractRutaContextFromSource(origenUrl, metadata = null) {
  const metaCtx =
    metadata && typeof metadata === 'object' && metadata.ruta_context && typeof metadata.ruta_context === 'object'
      ? metadata.ruta_context
      : null;

  let rutaSlug = cleanStr(metaCtx?.rutaSlug || metaCtx?.ruta_slug);
  let nodoCodigo = cleanStr(metaCtx?.nodoCodigo || metaCtx?.nodo_codigo);

  const rawUrl = cleanStr(origenUrl);
  if (rawUrl && (!rutaSlug || !nodoCodigo)) {
    try {
      const u = new URL(rawUrl, 'https://reservas.invalid');
      if (!rutaSlug) rutaSlug = cleanStr(u.searchParams.get('ruta_slug'));
      if (!nodoCodigo) nodoCodigo = cleanStr(u.searchParams.get('nodo_codigo'));
    } catch {
      // URL inválida: ignorar silenciosamente
    }
  }

  return {
    rutaSlug: rutaSlug || null,
    nodoCodigo: nodoCodigo || null,
  };
}

/**
 * Resuelve el estado destino del nodo externo 2a/2b según el evento operativo en Reservas.
 */
export function resolveStoreNodeTargetState(clasificacion, eventKind) {
  const cls = cleanStr(clasificacion);
  if (!STORE_CLASSIFICATIONS.has(cls)) return null;

  const kind = cleanStr(eventKind);
  if (cls === 'bien_fisico_tienda') {
    if (kind === 'payment.approved' || kind === 'order.confirmed') return 'adquirido';
    return null;
  }

  if (kind === 'reservation.completed') return 'realizado';
  if (kind === 'payment.approved' || kind === 'order.confirmed' || kind === 'reservation.confirmed') {
    return 'reservado';
  }
  return null;
}

/**
 * Construye un evento determinista `kh12.store-sync.v1` para sincronizar nodos 2a/2b en `app_formacion`.
 */
export function buildStoreNodeSyncEvent({
  ordenCodigo = null,
  reservaCodigo = null,
  recurso,
  eventKind = 'payment.approved',
  rutaSlug = null,
  nodoCodigo = null,
  cliente = {},
  occurredAt = null,
} = {}) {
  const recursoSlug = cleanStr(recurso?.slug);
  const clasificacion = cleanStr(recurso?.clasificacion_ecosistema);
  const email = cleanStr(cliente?.email).toLowerCase();
  const ref = cleanStr(ordenCodigo || reservaCodigo);
  const estadoDestino = resolveStoreNodeTargetState(clasificacion, eventKind);

  if (!recursoSlug || !email || !ref || !estadoDestino) {
    return null;
  }

  const digest = createHash('sha256')
    .update(JSON.stringify(['kh12-store-sync-v1', ref, recursoSlug, estadoDestino]))
    .digest('hex');

  return {
    schemaVersion: 'kh12.store-sync.v1',
    eventId: `rsv_store_${digest}`,
    eventType: cleanStr(eventKind) || 'payment.approved',
    occurredAt: cleanStr(occurredAt) || new Date().toISOString(),
    ordenCodigo: cleanStr(ordenCodigo) || null,
    reservaCodigo: cleanStr(reservaCodigo) || null,
    recursoSlug,
    clasificacionEcosistema: clasificacion,
    estadoDestino,
    ...(cleanStr(rutaSlug) ? { rutaSlug: cleanStr(rutaSlug) } : {}),
    ...(cleanStr(nodoCodigo) ? { nodoCodigo: cleanStr(nodoCodigo) } : {}),
    cliente: {
      email,
      nombre: cleanStr(cliente?.nombre) || email.split('@')[0],
      ...(cleanStr(cliente?.documentId || cliente?.reservasClienteId)
        ? { reservasClienteId: cleanStr(cliente?.documentId || cliente?.reservasClienteId) }
        : {}),
      ...(cliente?.reservasUserId ? { reservasUserId: String(cliente.reservasUserId).trim() } : {}),
    },
  };
}
