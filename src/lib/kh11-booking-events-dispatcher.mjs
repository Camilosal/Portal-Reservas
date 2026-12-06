import { createHash, createHmac } from 'node:crypto';

const BOOKING_EVENT_PATH = '/api/integrations/reservas/booking-event';

function cleanStr(val) {
  return typeof val === 'string' ? val.trim() : val == null ? '' : String(val).trim();
}

export function signBookingEventRequest({ secret, method = 'POST', pathAndQuery = BOOKING_EVENT_PATH, rawBody }) {
  const timestamp = String(Math.floor(Date.now() / 1000));
  const bodyHash = createHash('sha256').update(rawBody || '', 'utf8').digest('hex');
  const message = `${timestamp}.${method.toUpperCase()}.${pathAndQuery}.${bodyHash}`;
  const signature = createHmac('sha256', secret).update(message).digest('hex');
  return { timestamp, signature };
}

/**
 * R1-12: Despachador idempotente y recuperable para eventos durables persistidos en `eventos_outbox_json`.
 * Nunca da por entregado un evento si Formación no confirma HTTP 2xx + `{ ok: true }`.
 */
export async function dispatchPendingBookingEvents({
  reservations = [],
  formacionApiUrl = process.env.FORMACION_API_URL || 'http://formacion_web:4328',
  hmacSecret = process.env.FORMACION_RESERVAS_HMAC_SECRET || '',
  markEventStatusFn,
  fetchFn = globalThis.fetch,
} = {}) {
  const secret = cleanStr(hmacSecret);
  if (!secret) {
    return {
      ok: false,
      code: 'missing_hmac_secret',
      dispatched: 0,
      failed: 0,
      error: 'FORMACION_RESERVAS_HMAC_SECRET no configurado.',
      results: [],
    };
  }

  const baseUrl = cleanStr(formacionApiUrl).replace(/\/+$/, '');
  const list = Array.isArray(reservations) ? reservations : [];
  let dispatched = 0;
  let failed = 0;
  const results = [];

  for (const resRec of list) {
    const outbox = Array.isArray(resRec?.eventos_outbox_json) ? resRec.eventos_outbox_json : [];
    const pending = outbox
      .filter((ev) => ev && cleanStr(ev.deliveryStatus) !== 'delivered')
      .sort((a, b) => Number(a?.versionMonotonica || 0) - Number(b?.versionMonotonica || 0));

    for (const ev of pending) {
      const codigo = cleanStr(ev.reservationCodigo || resRec?.codigo);
      const rawBody = JSON.stringify(ev);
      const sig = signBookingEventRequest({
        secret,
        method: 'POST',
        pathAndQuery: BOOKING_EVENT_PATH,
        rawBody,
      });

      try {
        const resp = await fetchFn(`${baseUrl}${BOOKING_EVENT_PATH}`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'x-formacion-timestamp': sig.timestamp,
            'x-formacion-signature': sig.signature,
          },
          body: rawBody,
          signal: AbortSignal.timeout(10_000),
        });
        const data = await resp.json().catch(() => ({}));
        if (resp.ok && data?.ok) {
          if (typeof markEventStatusFn === 'function') {
            await markEventStatusFn({
              codigo,
              eventId: ev.eventId,
              deliveryStatus: 'delivered',
            });
          }
          dispatched += 1;
          results.push({ codigo, eventId: ev.eventId, deliveryStatus: 'delivered', response: data });
        } else {
          const errMsg = cleanStr(data?.error || `HTTP ${resp.status}`);
          if (typeof markEventStatusFn === 'function') {
            await markEventStatusFn({
              codigo,
              eventId: ev.eventId,
              deliveryStatus: 'failed',
              lastError: errMsg,
            });
          }
          failed += 1;
          results.push({ codigo, eventId: ev.eventId, deliveryStatus: 'failed', error: errMsg });
        }
      } catch (err) {
        const errMsg = cleanStr(err?.message || 'network_error');
        if (typeof markEventStatusFn === 'function') {
          await markEventStatusFn({
            codigo,
            eventId: ev.eventId,
            deliveryStatus: 'failed',
            lastError: errMsg,
          });
        }
        failed += 1;
        results.push({ codigo, eventId: ev.eventId, deliveryStatus: 'failed', error: errMsg });
      }
    }
  }

  return {
    ok: failed === 0,
    dispatched,
    failed,
    results,
  };
}
