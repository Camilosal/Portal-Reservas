import { signFormacionCanonical } from './formacion-outbox-core.mjs';
import {
  buildStoreNodeSyncEvent,
  extractRutaContextFromSource,
} from './kh12-store-sync-core.mjs';

function getFormacionApiUrl(): string {
  return (process.env.FORMACION_API_URL || 'http://formacion_app:80').replace(/\/+$/, '');
}

export async function dispatchStoreNodeSyncEvents(input: {
  orden?: Record<string, any> | null;
  reservas?: Array<Record<string, any>>;
  reservaSingle?: Record<string, any> | null;
  eventKind: 'payment.approved' | 'order.confirmed' | 'reservation.confirmed' | 'reservation.completed';
  cliente?: Record<string, any> | null;
  origenUrl?: string | null;
}): Promise<{ dispatchedCount: number; skipped?: boolean; reason?: string; outcomes: Array<Record<string, any>> }> {
  const secret = (process.env.FORMACION_RESERVAS_HMAC_SECRET || '').trim();
  if (!secret) {
    return { dispatchedCount: 0, skipped: true, reason: 'missing_hmac_secret', outcomes: [] };
  }

  const list = Array.isArray(input.reservas) && input.reservas.length > 0
    ? input.reservas
    : input.reservaSingle
      ? [input.reservaSingle]
      : [];
  if (list.length === 0) {
    return { dispatchedCount: 0, skipped: true, reason: 'no_reservas', outcomes: [] };
  }

  const { rutaSlug, nodoCodigo } = extractRutaContextFromSource(
    input.origenUrl || input.orden?.origen_url || input.reservaSingle?.origen_url,
    input.orden?.metadata,
  );

  const cliente = input.cliente || input.orden?.cliente || input.reservaSingle?.cliente || {};
  const seen = new Set<string>();
  const payloads: Array<Record<string, any>> = [];

  for (const r of list) {
    const payload = buildStoreNodeSyncEvent({
      ordenCodigo: input.orden?.codigo || null,
      reservaCodigo: r?.codigo || null,
      recurso: r?.recurso || null,
      eventKind: input.eventKind,
      rutaSlug,
      nodoCodigo,
      cliente,
    });
    if (!payload || seen.has(payload.eventId)) continue;
    seen.add(payload.eventId);
    payloads.push(payload);
  }

  if (payloads.length === 0) {
    return { dispatchedCount: 0, skipped: true, reason: 'no_store_nodes', outcomes: [] };
  }

  const pathAndQuery = '/api/integrations/reservas/route-node-sync';
  const targetUrl = `${getFormacionApiUrl()}${pathAndQuery}`;
  const outcomes: Array<Record<string, any>> = [];
  let dispatchedCount = 0;

  for (const payload of payloads) {
    const rawBody = JSON.stringify(payload);
    const signed = signFormacionCanonical({
      secret,
      method: 'POST',
      pathAndQuery,
      rawBody,
    });
    try {
      const res = await fetch(targetUrl, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-Formacion-Timestamp': signed.timestamp,
          'X-Formacion-Signature': signed.signature,
        },
        body: rawBody,
        signal: AbortSignal.timeout(5000),
      });
      if (res.ok) dispatchedCount += 1;
      outcomes.push({ eventId: payload.eventId, status: res.status, ok: res.ok });
    } catch (err: any) {
      outcomes.push({
        eventId: payload.eventId,
        status: 0,
        ok: false,
        error: String(err?.message || 'network_error').slice(0, 100),
      });
    }
  }

  return { dispatchedCount, outcomes };
}
