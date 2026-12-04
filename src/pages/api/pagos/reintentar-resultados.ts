import type { APIRoute } from 'astro';
import { timingSafeEqual } from 'node:crypto';
import { strapiAction, strapiFetch } from '../../../lib/strapi';
import { deliverFormacionOutboxPayload, type FormacionOutboxEventPayload } from '../../../lib/formacion-enrollment-outbox';
import { deliverIwaGranjaPaymentResult, type IwaGranjaPaymentResult } from '../../../lib/iwagranja-payment-results';
import { acquirePaymentRetryLock } from '../../../lib/payment-retry-lock';
import { getRedis } from '../../../lib/redis';

const RETRY_LOCK_KEY = 'jobs:iwagranja-payment-results';
const RETRY_LOCK_TTL_SECONDS = 600;
const MAX_ITEMS_PER_RUN = 10;

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function authorized(request: Request): boolean {
  const expected = process.env.IWAGRANJA_PAYMENT_OUTBOX_SECRET?.trim() || '';
  const provided = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  if (!expected || !provided) return false;
  const expectedBuffer = Buffer.from(expected);
  const providedBuffer = Buffer.from(provided);
  return expectedBuffer.length === providedBuffer.length && timingSafeEqual(expectedBuffer, providedBuffer);
}

function paymentResult(value: unknown): value is IwaGranjaPaymentResult {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const event = value as Record<string, unknown>;
  return typeof event.eventId === 'string' &&
    event.sourceApp === 'iwagranja' &&
    event.purpose === 'subscription' &&
    typeof event.reference === 'string' &&
    event.provider === 'wompi' &&
    typeof event.providerTransactionId === 'string' &&
    typeof event.status === 'string' &&
    Number.isSafeInteger(event.amountInCents) &&
    typeof event.currency === 'string' &&
    (event.environment === 'test' || event.environment === 'prod');
}

export const POST: APIRoute = async ({ request }) => {
  if (!process.env.IWAGRANJA_PAYMENT_OUTBOX_SECRET?.trim()) {
    return json({ error: 'El reintento de confirmaciones no está configurado.' }, 503);
  }
  if (!authorized(request)) return json({ error: 'No autorizado.' }, 401);

  const redis = getRedis();
  if (!redis) return json({ error: 'No se pudo proteger la ejecución del reintento.' }, 503);

  let releaseLock: (() => Promise<void>) | null;
  try {
    releaseLock = await acquirePaymentRetryLock(redis, RETRY_LOCK_KEY, RETRY_LOCK_TTL_SECONDS);
  } catch {
    return json({ error: 'No se pudo proteger la ejecución del reintento.' }, 503);
  }
  if (!releaseLock) return json({ inspected: 0, delivered: 0, failed: 0, skipped: 0, alreadyRunning: true }, 202);

  try {
    const legacy = await strapiFetch<Record<string, any>>('pagos', {
      filters: {
        source_app: { $eq: 'iwagranja' },
        purpose: { $eq: 'subscription' },
        result_delivery_status: { $in: ['pending', 'failed'] },
        result_delivery_migrated_at: { $null: true },
      },
      sort: ['createdAt:asc', 'documentId:asc'],
      pagination: { page: 1, pageSize: MAX_ITEMS_PER_RUN },
      fields: [
        'documentId', 'reference_id', 'source_app', 'purpose', 'result_delivery_status',
        'result_delivery_attempts', 'result_delivery_payload', 'result_delivery_last_at',
        'result_delivery_migrated_at', 'environment', 'wompi_transaction_id', 'createdAt',
      ],
    });
    for (const payment of legacy.data) {
      await strapiAction('pago-eventos/import-legacy', 'POST', { paymentDocumentId: payment.documentId });
    }

    const claim = await strapiAction<{
      quarantined?: number;
      items: Array<{
        eventDocumentId: string;
        targetApp?: 'iwagranja' | 'formacion';
        eventId: string;
        eventPayload: unknown;
        claimToken: string;
      }>;
    }>('pago-eventos/claim-due', 'POST', { limit: MAX_ITEMS_PER_RUN, claimTokenPrefix: 'worker' });

    if (!claim || !Array.isArray(claim.items)) {
      return json({ error: 'La bandeja de eventos devolvió una respuesta inesperada.' }, 503);
    }

    let delivered = 0;
    let failed = 0;
    let skipped = 0;
    let reviewed = Math.max(0, Number(claim.quarantined || 0));
    let exhausted = 0;
    for (const item of claim.items) {
      if (!item?.eventDocumentId || !item.claimToken) {
        skipped += 1;
        continue;
      }

      const isFormacion = item.targetApp === 'formacion';
      const delivery = isFormacion
        ? await deliverFormacionOutboxPayload(item.eventPayload as FormacionOutboxEventPayload)
        : paymentResult(item.eventPayload)
          ? await deliverIwaGranjaPaymentResult(item.eventPayload)
          : {
              ok: false,
              status: 0,
              error: 'outbox_payload_invalid',
              classification: 'integration_error' as const,
              paymentStatus: null,
              reviewRequired: false,
              retryAfterMs: null,
            };
      try {
        const completion = await strapiAction<{ status: string }>('pago-eventos/complete-delivery', 'POST', {
          eventDocumentId: item.eventDocumentId,
          claimToken: item.claimToken,
          delivery: {
            classification: delivery.classification,
            status: delivery.status,
            error: delivery.error,
            retryAfterMs: delivery.retryAfterMs,
            paymentStatus: delivery.paymentStatus,
          },
        });
        if (completion.status === 'delivered') delivered += 1;
        else if (completion.status === 'pending') failed += 1;
        else if (completion.status === 'review') reviewed += 1;
        else if (completion.status === 'exhausted') {
          exhausted += 1;
          failed += 1;
        } else skipped += 1;
      } catch (error: any) {
        // El lease expira y libera el evento sin perder su identidad ni su payload.
        console.error('[Pago outbox] No se pudo cerrar el intento:', item.eventId, error?.message || error);
        failed += 1;
      }
    }

    return json({ inspected: claim.items.length + legacy.data.length, delivered, failed, skipped, reviewed, exhausted });
  } catch (error: any) {
    console.error('[Pago outbox] No se pudieron reclamar eventos pendientes:', error?.message || error);
    return json({ error: 'No se pudieron revisar las confirmaciones pendientes.' }, 503);
  } finally {
    await releaseLock().catch(() => {
      console.error('[Pago outbox] No se pudo liberar el bloqueo; expirará automáticamente.');
    });
  }
};
