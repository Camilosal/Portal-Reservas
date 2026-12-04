import type { APIRoute } from 'astro';
import { timingSafeEqual } from 'node:crypto';
import { deliverFormacionOutboxPayload, type FormacionOutboxEventPayload } from '../../../lib/formacion-enrollment-outbox';
import { acquirePaymentRetryLock } from '../../../lib/payment-retry-lock';
import { getRedis } from '../../../lib/redis';
import { strapiAction } from '../../../lib/strapi';

const RETRY_LOCK_KEY = 'jobs:formacion-manual-resend';

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function authorized(request: Request): boolean {
  const expected = (
    process.env.IWAGRANJA_PAYMENT_OUTBOX_SECRET ||
    process.env.RESERVAS_SYNC_TOKEN ||
    ''
  ).trim();
  const bearer = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const syncHeader = (request.headers.get('x-sync-token') || '').trim();
  const provided = bearer || syncHeader;
  if (!expected || !provided) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const POST: APIRoute = async ({ request }) => {
  if (!authorized(request)) {
    return json({ ok: false, error: 'No autorizado.' }, 401);
  }

  let body: Record<string, any>;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'JSON inválido.' }, 400);
  }

  const eventDocumentId = typeof body.eventDocumentId === 'string' ? body.eventDocumentId.trim() : '';
  const eventId = typeof body.eventId === 'string' ? body.eventId.trim() : '';
  const actor = typeof body.actor === 'string' ? body.actor.trim() : '';
  const reason = typeof body.reason === 'string' ? body.reason.trim() : '';
  const evidenceReference = typeof body.evidenceReference === 'string' ? body.evidenceReference.trim() : '';

  if (!eventDocumentId || !eventId || !actor || !reason || !evidenceReference) {
    return json(
      { ok: false, error: 'eventDocumentId, eventId, actor, reason y evidenceReference son obligatorios.' },
      400,
    );
  }

  const redis = getRedis();
  if (!redis) {
    return json({ ok: false, error: 'Redis no disponible para bloquear el reenvío manual.' }, 503);
  }

  const releaseLock = await acquirePaymentRetryLock(redis, `${RETRY_LOCK_KEY}:${eventDocumentId}`, 120).catch(() => null);
  if (!releaseLock) {
    return json({ ok: false, error: 'Reenvío en curso para este evento.' }, 409);
  }

  try {
    await strapiAction(`pago-eventos/${encodeURIComponent(eventDocumentId)}/manual-resend`, 'POST', {
      actor,
      reason,
      evidenceReference,
    });

    const claim = await strapiAction<{
      items: Array<{
        eventDocumentId: string;
        targetApp?: string;
        eventId: string;
        eventPayload: FormacionOutboxEventPayload;
        claimToken: string;
      }>;
    }>('pago-eventos/claim-due', 'POST', {
      limit: 1,
      eventId,
      claimTokenPrefix: 'manual',
    });

    const item = claim?.items?.[0];
    if (!item) {
      return json({ ok: false, error: 'Evento reencolado pero aún no reclamable.' }, 409);
    }

    const delivery = await deliverFormacionOutboxPayload(item.eventPayload);
    const completion = await strapiAction<{ status: string; attempts: number }>('pago-eventos/complete-delivery', 'POST', {
      eventDocumentId: item.eventDocumentId,
      claimToken: item.claimToken,
      delivery,
    });

    return json({ ok: delivery.ok, eventId, ...completion, deliveryStatusHttp: delivery.status });
  } catch (err: any) {
    return json({ ok: false, error: err?.message || 'Error ejecutando recuperación manual.' }, 500);
  } finally {
    await releaseLock().catch(() => {});
  }
};
