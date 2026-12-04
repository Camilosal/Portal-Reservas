import { createHash, randomUUID } from 'node:crypto';
import { factories } from '@strapi/strapi';

const PAYMENT_UID: any = 'api::pago.pago';
const EVENT_UID: any = 'api::pago-evento.pago-evento';
const REVIEW_UID: any = 'api::pago-revision.pago-revision';
const RETRY_DELAYS_MS = [30_000, 120_000, 600_000, 1_800_000, 7_200_000, 86_400_000];
const MAX_AUTOMATIC_ATTEMPTS = RETRY_DELAYS_MS.length + 1;
const UNKNOWN_REFERENCE_WINDOW_MS = 10 * 60_000;
const CLAIM_TTL_MS = 90_000;
const WompiStatus = new Set(['PENDING', 'APPROVED', 'DECLINED', 'ERROR', 'VOIDED']);
const PaymentFinalStates = new Set(['aprobado', 'rechazado', 'error', 'anulado', 'reembolsado']);

type IwaResult = {
  eventId: string;
  sourceApp: 'iwagranja';
  purpose: 'subscription';
  reference: string;
  provider: 'wompi';
  providerTransactionId: string;
  status: string;
  amountInCents: number;
  currency: string;
  paidAt: string | null;
  environment: 'test' | 'prod';
};

type DeliveryResult = {
  classification: 'accepted' | 'review_required' | 'reference_unknown' | 'invalid_event' | 'retryable' | 'integration_error';
  status: number;
  error: string | null;
  retryAfterMs: number | null;
  paymentStatus: string | null;
};

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

function isUniqueWompiTransactionError(error: unknown): boolean {
  const seen = new Set<object>();
  let current: unknown = error;
  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const candidate = current as { code?: unknown; constraint?: unknown; cause?: unknown; original?: unknown; parent?: unknown };
    if (candidate.code === '23505' && candidate.constraint === 'pagos_wompi_transaction_id_unique_idx') return true;
    current = candidate.cause ?? candidate.original ?? candidate.parent;
  }
  return false;
}

function expectedEventId(event: IwaResult): string {
  const digest = createHash('sha256')
    .update([event.reference, event.providerTransactionId, event.status].join(':'))
    .digest('hex');
  return `wompi_${digest}`;
}

function validateEvent(value: unknown): value is IwaResult {
  if (!isRecord(value)) return false;
  const event = value as IwaResult;
  return event.sourceApp === 'iwagranja' &&
    event.purpose === 'subscription' &&
    event.provider === 'wompi' &&
    /^IWG-[A-Za-z0-9-]{8,100}$/.test(event.reference) &&
    typeof event.providerTransactionId === 'string' && event.providerTransactionId.trim().length > 0 &&
    typeof event.status === 'string' && event.status.trim().length > 0 && event.status.length <= 40 &&
    Number.isSafeInteger(event.amountInCents) && event.amountInCents > 0 &&
    typeof event.currency === 'string' && /^[A-Z]{3}$/.test(event.currency) &&
    (event.environment === 'test' || event.environment === 'prod') &&
    (event.paidAt === null || (typeof event.paidAt === 'string' && Number.isFinite(Date.parse(event.paidAt)))) &&
    event.eventId === expectedEventId(event);
}

function paymentStatusFor(providerStatus: string): string | null {
  switch (providerStatus) {
    case 'PENDING': return 'pendiente';
    case 'APPROVED': return 'aprobado';
    case 'DECLINED': return 'rechazado';
    case 'ERROR': return 'error';
    case 'VOIDED': return 'anulado';
    default: return null;
  }
}

function addMilliseconds(value: Date, milliseconds: number): Date {
  return new Date(value.getTime() + milliseconds);
}

function sanitizeDetails(value: Record<string, unknown>): Record<string, unknown> {
  const safe: Record<string, unknown> = {};
  for (const [key, field] of Object.entries(value)) {
    if (typeof field === 'string') safe[key] = field.slice(0, 160);
    else if (typeof field === 'number' && Number.isFinite(field)) safe[key] = field;
    else if (typeof field === 'boolean' || field === null) safe[key] = field;
  }
  return safe;
}

async function inspectLocalPayment(strapi: any, trx: any, event: IwaResult, forceConflictReview = false) {
  const documents = strapi.documents;
  let payment = await documents(PAYMENT_UID).findFirst({ filters: { reference_id: event.reference } });
  if (payment?.documentId) {
    await trx('pagos').where({ document_id: payment.documentId }).forUpdate().first();
    payment = await documents(PAYMENT_UID).findOne({ documentId: payment.documentId });
  }

  const transactionOwner = await documents(PAYMENT_UID).findFirst({
    filters: { wompi_transaction_id: event.providerTransactionId },
  });
  let reasonCode: string | null = forceConflictReview ? 'transaction_already_linked' : null;
  let caseStatus: 'waiting_reference' | 'open' = 'open';
  const reasonDetails: Record<string, unknown> = {
    providerStatus: event.status,
    receivedAmountInCents: event.amountInCents,
    receivedCurrency: event.currency,
  };

  if (!payment) {
    reasonCode = reasonCode || 'reference_not_found';
    caseStatus = 'waiting_reference';
  } else if (payment.source_app !== 'iwagranja' || payment.purpose !== 'subscription') {
    reasonCode = reasonCode || 'payment_type_mismatch';
  } else if (payment.environment !== event.environment) {
    reasonCode = reasonCode || 'environment_mismatch';
    reasonDetails.expectedEnvironment = String(payment.environment || '');
  } else {
    const expectedAmount = Math.round(Number(payment.monto || 0) * 100);
    const expectedCurrency = String(payment.moneda || 'COP').toUpperCase();
    if (expectedAmount !== event.amountInCents || expectedCurrency !== event.currency) {
      reasonCode = reasonCode || 'amount_or_currency_mismatch';
      reasonDetails.expectedAmountInCents = expectedAmount;
      reasonDetails.expectedCurrency = expectedCurrency;
    }
  }

  if (!reasonCode && transactionOwner && transactionOwner.documentId !== payment?.documentId) {
    reasonCode = 'transaction_already_linked';
    reasonDetails.ownerReference = String(transactionOwner.reference_id || '').slice(0, 160);
  }
  if (!reasonCode && !WompiStatus.has(event.status)) reasonCode = 'provider_status_unknown';

  let nextPaymentStatus: string | null = null;
  if (!reasonCode && payment) {
    nextPaymentStatus = paymentStatusFor(event.status);
    if (payment.wompi_transaction_id && payment.wompi_transaction_id !== event.providerTransactionId) {
      reasonCode = 'reference_has_different_transaction';
      reasonDetails.existingTransactionId = String(payment.wompi_transaction_id).slice(0, 160);
    } else if (event.status === 'VOIDED' && payment.estado === 'aprobado') {
      reasonCode = 'voided_after_approved_requires_review';
    } else if (
      nextPaymentStatus &&
      PaymentFinalStates.has(String(payment.estado)) &&
      payment.estado !== nextPaymentStatus &&
      !(event.status === 'PENDING')
    ) {
      reasonCode = 'conflicting_terminal_status';
      reasonDetails.currentPaymentStatus = String(payment.estado);
      reasonDetails.receivedPaymentStatus = nextPaymentStatus;
    }
  }
  return { payment, reasonCode, reasonDetails, caseStatus, nextPaymentStatus };
}

async function applyLocalPaymentResult(strapi: any, payment: { documentId: string; estado?: string; pagado_en?: string }, event: IwaResult, nextPaymentStatus: string, receivedAt: string) {
  const documents = strapi.documents;
  const update: Record<string, unknown> = {
    pasarela: 'wompi',
    wompi_transaction_id: event.providerTransactionId,
  };
  if (nextPaymentStatus === 'pendiente') {
    if (!PaymentFinalStates.has(String(payment.estado))) update.estado = 'pendiente';
  } else if (!PaymentFinalStates.has(String(payment.estado)) || payment.estado === nextPaymentStatus) {
    update.estado = nextPaymentStatus;
    if (nextPaymentStatus === 'aprobado' && !payment.pagado_en) {
      update.pagado_en = event.paidAt || receivedAt;
    }
    if (['anulado', 'rechazado', 'error'].includes(nextPaymentStatus)) update.expirado_en = receivedAt;
  }
  await documents(PAYMENT_UID).update({ documentId: payment.documentId, data: update });
}

export default factories.createCoreController(EVENT_UID, ({ strapi }) => ({
  async importLegacyResult(ctx) {
    const paymentDocumentId = typeof ctx.request.body?.paymentDocumentId === 'string'
      ? ctx.request.body.paymentDocumentId.trim()
      : '';
    if (!paymentDocumentId) return ctx.badRequest('El pago de origen es obligatorio.');

    const imported = await strapi.db.transaction(async ({ trx }) => {
      const payment = await strapi.documents(PAYMENT_UID).findOne({ documentId: paymentDocumentId });
      if (!payment) return { skipped: true, reason: 'payment_missing' };
      if (payment.result_delivery_migrated_at) return { skipped: true, reason: 'already_imported' };
      if (payment.source_app !== 'iwagranja' || payment.purpose !== 'subscription' ||
        !['pending', 'failed'].includes(String(payment.result_delivery_status))) {
        return { skipped: true, reason: 'not_legacy_outbox' };
      }

      const now = new Date().toISOString();
      const candidate = payment.result_delivery_payload;
      if (!validateEvent(candidate) || candidate.reference !== payment.reference_id) {
        const caseKey = `legacy-invalid:${payment.documentId}`;
        const existingCase = await strapi.documents(REVIEW_UID).findFirst({ filters: { case_key: caseKey } });
        if (!existingCase) {
          await strapi.documents(REVIEW_UID).create({
            data: {
              case_key: caseKey,
              payment_document_id: payment.documentId,
              reference_id: String(payment.reference_id || '').slice(0, 160) || null,
              wompi_transaction_id: String(payment.wompi_transaction_id || '').slice(0, 160) || null,
              environment: payment.environment || null,
              reason_code: 'legacy_outbox_payload_invalid',
              reason_details: { eventPayloadPresent: Boolean(candidate), referenceMatches: candidate?.reference === payment.reference_id },
              status: 'open',
              opened_at: now,
            },
          });
        }
        await trx('pagos').where({ document_id: payment.documentId }).update({
          result_delivery_migrated_at: now,
          updated_at: now,
        });
        return { skipped: true, reviewRequired: true, reason: 'legacy_payload_invalid' };
      }

      const existingEvent = await strapi.documents(EVENT_UID).findFirst({ filters: { event_id: candidate.eventId } });
      if (!existingEvent) {
        const attempts = Math.min(MAX_AUTOMATIC_ATTEMPTS, Math.max(0, Number(payment.result_delivery_attempts || 0)));
        const exhausted = attempts >= MAX_AUTOMATIC_ATTEMPTS;
        const receivedAt = payment.result_delivery_last_at || payment.createdAt || now;
        const createdEvent = await strapi.documents(EVENT_UID).create({
          data: {
            event_id: candidate.eventId,
            reference_id: candidate.reference,
            wompi_transaction_id: candidate.providerTransactionId,
            environment: candidate.environment,
            provider_status: candidate.status,
            amount_in_cents: String(candidate.amountInCents),
            currency: candidate.currency,
            event_payload: candidate,
            payment_document_id: payment.documentId,
            delivery_status: exhausted ? 'exhausted' : 'pending',
            delivery_attempts: attempts,
            manual_resend_count: 0,
            next_retry_at: exhausted ? null : now,
            last_attempt_at: payment.result_delivery_last_at || null,
            last_error_code: 'legacy_event_imported',
            received_at: receivedAt,
          },
        });

        if (exhausted) {
          await createReviewCase(strapi, {
            event: candidate,
            eventDocumentId: createdEvent.documentId,
            paymentDocumentId: payment.documentId,
            reasonCode: 'legacy_delivery_attempts_exhausted',
            reasonDetails: { attempts },
            status: 'open',
            openedAt: now,
          });
        }
      }

      await trx('pagos').where({ document_id: payment.documentId }).update({
        result_delivery_migrated_at: now,
        updated_at: now,
      });
      return { imported: true, eventId: candidate.eventId };
    });

    ctx.body = imported;
  },

  async processWompiResult(ctx) {
    const event = ctx.request.body?.event;
    if (!validateEvent(event)) return ctx.badRequest('El resultado de Wompi no es válido.');

    const receivedAt = new Date().toISOString();
    const persist = async (forceConflictReview = false) => strapi.db.transaction(async ({ trx }) => {
      // Serializa reclamaciones concurrentes de una misma transacción Wompi.
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [event.providerTransactionId]);

      const documents = strapi.documents;
      const existing = await documents(EVENT_UID).findFirst({ filters: { event_id: event.eventId } });
      if (existing) {
        return {
          eventId: event.eventId,
          eventDocumentId: existing.documentId,
          deliveryStatus: existing.delivery_status,
          duplicate: true,
          reviewRequired: existing.delivery_status === 'review' || existing.delivery_status === 'exhausted',
        };
      }

      const { payment, reasonCode, reasonDetails, caseStatus, nextPaymentStatus } =
        await inspectLocalPayment(strapi, trx, event, forceConflictReview);
      const blocked = reasonCode !== null && reasonCode !== 'reference_not_found';

      const createdEvent = await documents(EVENT_UID).create({
        data: {
          event_id: event.eventId,
          reference_id: event.reference,
          wompi_transaction_id: event.providerTransactionId,
          environment: event.environment,
          provider_status: event.status,
          amount_in_cents: String(event.amountInCents),
          currency: event.currency,
          event_payload: event,
          payment_document_id: payment?.documentId || null,
          delivery_status: blocked ? 'review' : 'pending',
          delivery_attempts: 0,
          manual_resend_count: 0,
          next_retry_at: blocked ? null : receivedAt,
          received_at: receivedAt,
        },
      });

      if (reasonCode) {
        await createReviewCase(strapi, {
          event,
          eventDocumentId: createdEvent.documentId,
          paymentDocumentId: payment?.documentId || null,
          reasonCode,
          reasonDetails,
          status: caseStatus,
          openedAt: receivedAt,
        });
      } else if (payment && nextPaymentStatus) {
        await applyLocalPaymentResult(strapi, payment, event, nextPaymentStatus, receivedAt);
      }

      return {
        eventId: event.eventId,
        eventDocumentId: createdEvent.documentId,
        deliveryStatus: createdEvent.delivery_status,
        duplicate: false,
        reviewRequired: Boolean(reasonCode),
      };
    });

    try {
      ctx.body = await persist(false);
      ctx.status = 200;
    } catch (error) {
      if (!isUniqueWompiTransactionError(error)) throw error;
      ctx.body = await persist(true);
      ctx.status = 200;
    }
  },

  async claimDue(ctx) {
    const now = new Date();
    const eventId = typeof ctx.request.body?.eventId === 'string' ? ctx.request.body.eventId : null;
    const requestedLimit = Number(ctx.request.body?.limit || 10);
    const limit = Number.isInteger(requestedLimit) ? Math.max(1, Math.min(requestedLimit, 20)) : 10;
    const tokenPrefix = typeof ctx.request.body?.claimTokenPrefix === 'string'
      ? ctx.request.body.claimTokenPrefix.slice(0, 80)
      : 'worker';

    const claimed = await strapi.db.transaction(async ({ trx }) => {
      const query = trx('pago_eventos')
        .select('document_id', 'target_app', 'event_id', 'event_payload', 'delivery_attempts', 'received_at', 'last_error_code', 'payment_document_id')
        .where('delivery_status', 'pending')
        .where((builder: any) => builder.whereNull('next_retry_at').orWhere('next_retry_at', '<=', now.toISOString()))
        .andWhere((builder: any) => builder.whereNull('claim_until').orWhere('claim_until', '<=', now.toISOString()))
        .orderBy('next_retry_at', 'asc')
        .orderBy('created_at', 'asc')
        .orderBy('document_id', 'asc')
        .forUpdate()
        .skipLocked()
        .limit(eventId ? 1 : limit);
      if (eventId) query.andWhere('event_id', eventId);

      const rows = await query;
      const result = [];
      let quarantined = 0;
      for (const row of rows) {
        const receivedAtMs = Date.parse(String(row.received_at || ''));
        const unknownReferenceExpired = row.last_error_code === 'receiver_reference_unknown' &&
          Number.isFinite(receivedAtMs) && now.getTime() - receivedAtMs >= UNKNOWN_REFERENCE_WINDOW_MS;
        if (unknownReferenceExpired) {
          await trx('pago_eventos').where({ document_id: row.document_id }).update({
            delivery_status: 'review',
            claim_token: null,
            claim_until: null,
            next_retry_at: null,
            updated_at: now.toISOString(),
          });
          const event = await strapi.documents(EVENT_UID).findOne({ documentId: row.document_id });
          if (!event) continue;
          await createReviewCase(strapi, {
            event: event.event_payload as IwaResult,
            eventDocumentId: event.documentId,
            paymentDocumentId: event.payment_document_id,
            reasonCode: 'reference_unknown_timeout',
            reasonDetails: { windowMinutes: 10, attempts: Number(row.delivery_attempts || 0) },
            status: event.payment_document_id ? 'open' : 'waiting_reference',
            openedAt: now.toISOString(),
          });
          quarantined += 1;
          continue;
        }

        const payload = typeof row.event_payload === 'string' ? JSON.parse(row.event_payload) : row.event_payload;
        if (row.target_app !== 'formacion' && validateEvent(payload)) {
          const { payment, reasonCode, reasonDetails, caseStatus, nextPaymentStatus } =
            await inspectLocalPayment(strapi, trx, payload);
          if (reasonCode) {
            const waiting = reasonCode === 'reference_not_found' && Number.isFinite(receivedAtMs) &&
              now.getTime() - receivedAtMs < UNKNOWN_REFERENCE_WINDOW_MS;
            const finalReason = reasonCode === 'reference_not_found' && !waiting ? 'reference_unknown_timeout' : reasonCode;
            await trx('pago_eventos').where({ document_id: row.document_id }).update({
              delivery_status: waiting ? 'pending' : 'review',
              next_retry_at: waiting ? addMilliseconds(now, Math.min(
                RETRY_DELAYS_MS[0], receivedAtMs + UNKNOWN_REFERENCE_WINDOW_MS - now.getTime(),
              )).toISOString() : null,
              claim_token: null,
              claim_until: null,
              last_error_code: finalReason,
              updated_at: now.toISOString(),
            });
            await createReviewCase(strapi, {
              event: payload,
              eventDocumentId: row.document_id,
              paymentDocumentId: payment?.documentId || null,
              reasonCode: finalReason,
              reasonDetails,
              status: caseStatus,
              openedAt: now.toISOString(),
            });
            if (!waiting) quarantined += 1;
            continue;
          }

          if (payment && nextPaymentStatus && (
            payment.wompi_transaction_id !== payload.providerTransactionId ||
            (!PaymentFinalStates.has(String(payment.estado)) && payment.estado !== nextPaymentStatus)
          )) {
            const receivedAt = Number.isFinite(receivedAtMs) ? new Date(receivedAtMs).toISOString() : now.toISOString();
            await applyLocalPaymentResult(strapi, payment, payload, nextPaymentStatus, receivedAt);
          }
          if (payment && row.payment_document_id !== payment.documentId) {
            await trx('pago_eventos').where({ document_id: row.document_id })
              .update({ payment_document_id: payment.documentId });
          }
        }

        const token = `${tokenPrefix}:${randomUUID()}`;
        await trx('pago_eventos').where({ document_id: row.document_id }).update({
          claim_token: token,
          claim_until: addMilliseconds(now, CLAIM_TTL_MS).toISOString(),
          updated_at: now.toISOString(),
        });
        result.push({
          eventDocumentId: row.document_id,
          targetApp: row.target_app || 'iwagranja',
          eventId: row.event_id,
          eventPayload: payload,
          deliveryAttempts: Number(row.delivery_attempts || 0),
          receivedAt: row.received_at,
          claimToken: token,
        });
      }
      return { items: result, quarantined };
    });

    ctx.body = claimed;
  },

  async completeDelivery(ctx) {
    const eventDocumentId = typeof ctx.request.body?.eventDocumentId === 'string' ? ctx.request.body.eventDocumentId : '';
    const claimToken = typeof ctx.request.body?.claimToken === 'string' ? ctx.request.body.claimToken : '';
    const delivery = ctx.request.body?.delivery as DeliveryResult;
    if (!eventDocumentId || !claimToken || !isRecord(delivery) ||
      !['accepted', 'review_required', 'reference_unknown', 'invalid_event', 'retryable', 'integration_error'].includes(delivery.classification)) {
      return ctx.badRequest('El resultado de entrega no es válido.');
    }

    const now = new Date();
    const completed = await strapi.db.transaction(async ({ trx }) => {
      const row = await trx('pago_eventos').where({ document_id: eventDocumentId }).forUpdate().first();
      if (!row) return { missing: true };
      if (row.claim_token !== claimToken) return { stale: true };

      const eventPayload = typeof row.event_payload === 'string' ? JSON.parse(row.event_payload) : row.event_payload;
      const event = eventPayload as IwaResult;
      const attempts = Math.max(0, Number(row.delivery_attempts || 0)) + 1;
      const receivedAtMs = Date.parse(String(row.received_at || now.toISOString()));
      const eventAgeMs = Math.max(0, now.getTime() - (Number.isFinite(receivedAtMs) ? receivedAtMs : now.getTime()));
      let status: 'pending' | 'delivered' | 'review' | 'exhausted' = 'pending';
      let nextRetryAt: string | null = null;
      let errorCode = typeof delivery.error === 'string' ? delivery.error.slice(0, 100) : null;
      const reasonDetails: Record<string, unknown> = {
        classification: delivery.classification,
        httpStatus: Number.isInteger(delivery.status) ? delivery.status : null,
        paymentStatus: typeof delivery.paymentStatus === 'string' ? delivery.paymentStatus : null,
      };
      const retryDelay = RETRY_DELAYS_MS[Math.min(Math.max(attempts - 1, 0), RETRY_DELAYS_MS.length - 1)];

      if (delivery.classification === 'accepted') {
        status = 'delivered';
        errorCode = null;
      } else if (delivery.classification === 'review_required') {
        status = 'review';
        errorCode = 'receiver_review_required';
      } else if (delivery.classification === 'reference_unknown') {
        errorCode = 'receiver_reference_unknown';
        if (attempts >= MAX_AUTOMATIC_ATTEMPTS || eventAgeMs >= UNKNOWN_REFERENCE_WINDOW_MS) status = 'review';
        else nextRetryAt = addMilliseconds(now, Math.min(retryDelay, UNKNOWN_REFERENCE_WINDOW_MS - eventAgeMs)).toISOString();
      } else if (delivery.classification === 'retryable') {
        if (attempts >= MAX_AUTOMATIC_ATTEMPTS) status = 'exhausted';
        else nextRetryAt = addMilliseconds(now, Math.max(retryDelay, Number(delivery.retryAfterMs || 0))).toISOString();
      } else {
        status = 'review';
      }

      if (status !== 'pending') {
        const reviewEvent = {
          ...(event as any),
          eventId: (event as any)?.eventId || row.event_id,
          reference: (event as any)?.reference || row.reference_id,
          providerTransactionId: (event as any)?.providerTransactionId || row.wompi_transaction_id || row.event_id,
          environment: (event as any)?.environment || row.environment || 'test',
        };
        await createReviewCase(strapi, {
          event: reviewEvent,
          eventDocumentId,
          paymentDocumentId: row.payment_document_id || null,
          reasonCode: delivery.classification === 'accepted'
            ? 'delivery_completed'
            : delivery.classification === 'review_required'
              ? 'receiver_review_required'
              : delivery.classification === 'reference_unknown'
                ? 'reference_unknown_timeout'
                : delivery.classification === 'retryable'
                  ? 'delivery_attempts_exhausted'
                  : delivery.classification === 'invalid_event'
                    ? 'receiver_rejected_event'
                    : 'delivery_integration_error',
          reasonDetails: sanitizeDetails(reasonDetails),
          status: row.payment_document_id ? 'open' : 'waiting_reference',
          openedAt: now.toISOString(),
          createOnlyWhenReview: status !== 'delivered',
        });
      }

      if (delivery.classification === 'accepted') {
        await trx('pago_revisiones')
          .where({ event_document_id: eventDocumentId, status: 'waiting_reference' })
          .whereIn('reason_code', ['reference_not_found', 'reference_unknown_timeout'])
          .update({
            status: 'resolved',
            resolved_at: now.toISOString(),
            resolved_by: 'system:iwagranja_ack',
            resolution: 'IwaGranja confirmó la recepción y aplicación idempotente del mismo evento.',
            evidence_reference: event.eventId,
            updated_at: now.toISOString(),
          });
      }

      await trx('pago_eventos').where({ document_id: eventDocumentId }).update({
        delivery_status: status,
        delivery_attempts: attempts,
        next_retry_at: nextRetryAt,
        last_attempt_at: now.toISOString(),
        last_http_status: Number.isInteger(delivery.status) ? delivery.status : null,
        last_error_code: errorCode,
        claim_token: null,
        claim_until: null,
        delivered_at: status === 'delivered' ? now.toISOString() : null,
        updated_at: now.toISOString(),
      });
      return { status, attempts, nextRetryAt };
    });

    if ('missing' in completed) return ctx.notFound('El evento no existe.');
    if ('stale' in completed) {
      ctx.status = 409;
      ctx.body = { error: 'claim_stale' };
      return;
    }
    ctx.body = completed;
  },

  async manualResend(ctx) {
    const documentId = String(ctx.params.documentId || '');
    const actor = typeof ctx.request.body?.actor === 'string' ? ctx.request.body.actor.trim().slice(0, 160) : '';
    const reason = typeof ctx.request.body?.reason === 'string' ? ctx.request.body.reason.trim().slice(0, 1000) : '';
    const evidence = typeof ctx.request.body?.evidenceReference === 'string'
      ? ctx.request.body.evidenceReference.trim().slice(0, 500)
      : '';
    if (!actor || !reason || !evidence) return ctx.badRequest('Actor, motivo y referencia de evidencia son obligatorios.');

    const updated = await strapi.db.transaction(async ({ trx }) => {
      const row = await trx('pago_eventos').where({ document_id: documentId }).forUpdate().first();
      if (!row) return null;
      const now = new Date().toISOString();
      await trx('pago_eventos').where({ document_id: documentId }).update({
        delivery_status: 'pending',
        delivery_attempts: 0,
        manual_resend_count: Number(row.manual_resend_count || 0) + 1,
        next_retry_at: now,
        claim_token: null,
        claim_until: null,
        last_error_code: null,
        last_http_status: null,
        last_manual_resend_by: actor,
        last_manual_resend_at: now,
        last_manual_resend_reason: reason,
        last_manual_resend_evidence: evidence,
        updated_at: now,
      });
      return { documentId, eventId: row.event_id, manualResendCount: Number(row.manual_resend_count || 0) + 1 };
    });

    if (!updated) return ctx.notFound('El evento no existe.');
    ctx.body = updated;
  },

  async resolveReview(ctx) {
    const documentId = String(ctx.params.documentId || '');
    const actor = typeof ctx.request.body?.actor === 'string' ? ctx.request.body.actor.trim().slice(0, 160) : '';
    const resolution = typeof ctx.request.body?.resolution === 'string' ? ctx.request.body.resolution.trim().slice(0, 2000) : '';
    const evidence = typeof ctx.request.body?.evidenceReference === 'string'
      ? ctx.request.body.evidenceReference.trim().slice(0, 500)
      : '';
    if (!actor || !resolution || !evidence) return ctx.badRequest('Actor, resolución y referencia de evidencia son obligatorios.');

    const resolved = await strapi.db.transaction(async ({ trx }) => {
      const row = await trx('pago_revisiones').where({ document_id: documentId }).forUpdate().first();
      if (!row || row.status === 'resolved') return null;
      const now = new Date().toISOString();
      await trx('pago_revisiones').where({ document_id: documentId }).update({
        status: 'resolved',
        resolved_at: now,
        resolved_by: actor,
        resolution,
        evidence_reference: evidence,
        updated_at: now,
      });
      return { documentId, status: 'resolved', resolvedAt: now };
    });

    if (!resolved) return ctx.notFound('El caso no existe o ya está cerrado.');
    ctx.body = resolved;
  },

  async recordSharedPaymentReview(ctx) {
    const input = ctx.request.body || {};
    const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
    const transactionId = typeof input.transactionId === 'string' ? input.transactionId.trim() : '';
    const environment = input.environment;
    const status = typeof input.providerStatus === 'string' ? input.providerStatus.trim().slice(0, 40) : '';
    const reasonCode = typeof input.reasonCode === 'string' ? input.reasonCode.trim() : '';
    const amountInCents = input.amountInCents;
    const currency = typeof input.currency === 'string' ? input.currency.trim().toUpperCase() : '';
    if (!/^(ORD|RSV)-[A-Za-z0-9-]{5,100}$/i.test(reference) || !transactionId || transactionId.length > 160 ||
      !['test', 'prod'].includes(environment) || !WompiStatus.has(status) ||
      ![
        'voided_after_approved',
        'conflicting_terminal_status',
        'transaction_already_linked',
        'reference_has_different_transaction',
      ].includes(reasonCode) ||
      !Number.isSafeInteger(amountInCents) || typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
      return ctx.badRequest('El evento de revisión de pago no es válido.');
    }

    const eventId = `wompi_${createHash('sha256').update([reference, transactionId, status].join(':')).digest('hex')}`;
    const caseKey = `${eventId}:${reasonCode}`;
    const openedAt = new Date().toISOString();
    const result = await strapi.db.transaction(async () => {
      const existing = await strapi.documents(REVIEW_UID).findFirst({ filters: { case_key: caseKey } });
      if (existing) return { documentId: existing.documentId, duplicate: true };
      const payment = await strapi.documents(PAYMENT_UID).findFirst({ filters: { reference_id: reference } });
      const review = await strapi.documents(REVIEW_UID).create({
        data: {
          case_key: caseKey,
          event_id: eventId,
          payment_document_id: payment?.documentId || null,
          reference_id: reference,
          wompi_transaction_id: transactionId,
          environment,
          reason_code: reasonCode,
          reason_details: { providerStatus: status, amountInCents, currency },
          status: 'open',
          opened_at: openedAt,
        },
      });
      return { documentId: review.documentId, duplicate: false };
    });

    ctx.body = { ...result, reviewRequired: true };
  },

  async reconciliation(ctx) {
    const requestedPageSize = Number(ctx.query.pageSize || 50);
    const pageSize = Number.isInteger(requestedPageSize) ? Math.max(1, Math.min(requestedPageSize, 100)) : 50;
    const deliveryStatus = typeof ctx.query.deliveryStatus === 'string' ? ctx.query.deliveryStatus : '';
    const environment = typeof ctx.query.environment === 'string' ? ctx.query.environment : '';
    const search = typeof ctx.query.q === 'string' ? ctx.query.q.trim().slice(0, 160) : '';
    const afterCreatedAt = typeof ctx.query.afterCreatedAt === 'string' ? ctx.query.afterCreatedAt : '';
    const afterDocumentId = typeof ctx.query.afterDocumentId === 'string' ? ctx.query.afterDocumentId : '';
    if (deliveryStatus && !['pending', 'delivered', 'review', 'exhausted'].includes(deliveryStatus)) {
      return ctx.badRequest('El estado de entrega no es válido.');
    }
    if (environment && !['test', 'prod'].includes(environment)) return ctx.badRequest('El ambiente no es válido.');

    const query = strapi.db.connection('pago_eventos as event')
      .select(
        'event.document_id', 'event.event_id', 'event.reference_id', 'event.wompi_transaction_id', 'event.environment',
        'event.provider_status', 'event.amount_in_cents', 'event.currency', 'event.payment_document_id', 'event.delivery_status',
        'event.delivery_attempts', 'event.manual_resend_count', 'event.last_http_status', 'event.last_error_code',
        'event.received_at', 'event.last_attempt_at', 'event.delivered_at', 'event.created_at', 'event.updated_at',
        'payment.estado as financial_status', 'payment.pagado_en as financial_paid_at',
        strapi.db.connection.raw("(SELECT status FROM pago_revisiones WHERE event_document_id = event.document_id AND status <> 'resolved' ORDER BY opened_at DESC LIMIT 1) as review_status"),
        strapi.db.connection.raw("(SELECT reason_code FROM pago_revisiones WHERE event_document_id = event.document_id AND status <> 'resolved' ORDER BY opened_at DESC LIMIT 1) as review_reason"),
      )
      .leftJoin('pagos as payment', 'payment.document_id', 'event.payment_document_id')
      .orderBy('event.created_at', 'asc')
      .orderBy('event.document_id', 'asc')
      .limit(pageSize + 1);
    if (deliveryStatus) query.andWhere('event.delivery_status', deliveryStatus);
    if (environment) query.andWhere('event.environment', environment);
    if (search) {
      const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
      query.andWhere((builder: any) => builder
        .whereILike('event.reference_id', pattern)
        .orWhereILike('event.wompi_transaction_id', pattern));
    }
    if (afterCreatedAt && afterDocumentId) {
      query.andWhere((builder: any) => builder
        .where('event.created_at', '>', afterCreatedAt)
        .orWhere((sameTimestamp: any) => sameTimestamp
          .where('event.created_at', '=', afterCreatedAt)
          .andWhere('event.document_id', '>', afterDocumentId)));
    }

    const rows = await query;
    const hasMore = rows.length > pageSize;
    const selected = rows.slice(0, pageSize);
    const last = selected[selected.length - 1];
    ctx.body = {
      scope: 'iwagranja/subscription',
      data: selected.map((row: Record<string, any>) => ({
        eventId: row.event_id,
        reference: row.reference_id,
        environment: row.environment,
        amountInCents: Number(row.amount_in_cents),
        currency: row.currency,
        paymentStatus: row.provider_status,
        financialStatus: row.financial_status || null,
        financialPaidAt: row.financial_paid_at || null,
        reviewStatus: row.review_status || null,
        reviewReason: row.review_reason || null,
        wompiTransactionId: row.wompi_transaction_id,
        paymentDocumentId: row.payment_document_id,
        deliveryStatus: row.delivery_status,
        deliveryAttempts: Number(row.delivery_attempts || 0),
        manualResendCount: Number(row.manual_resend_count || 0),
        lastHttpStatus: row.last_http_status,
        lastErrorCode: row.last_error_code,
        receivedAt: row.received_at,
        lastAttemptAt: row.last_attempt_at,
        deliveredAt: row.delivered_at,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      })),
      nextCursor: hasMore && last ? { afterCreatedAt: last.created_at, afterDocumentId: last.document_id } : null,
    };
  },

  async listReviews(ctx) {
    const requestedPageSize = Number(ctx.query.pageSize || 50);
    const pageSize = Number.isInteger(requestedPageSize) ? Math.max(1, Math.min(requestedPageSize, 100)) : 50;
    const status = typeof ctx.query.status === 'string' ? ctx.query.status : '';
    const search = typeof ctx.query.q === 'string' ? ctx.query.q.trim().slice(0, 160) : '';
    const afterOpenedAt = typeof ctx.query.afterOpenedAt === 'string' ? ctx.query.afterOpenedAt : '';
    const afterDocumentId = typeof ctx.query.afterDocumentId === 'string' ? ctx.query.afterDocumentId : '';
    if (status && !['waiting_reference', 'open', 'resolved'].includes(status)) {
      return ctx.badRequest('El estado del caso no es válido.');
    }

    const query = strapi.db.connection('pago_revisiones as review')
      .select(
        'review.document_id', 'review.event_id', 'review.event_document_id', 'review.payment_document_id', 'review.reference_id',
        'review.wompi_transaction_id', 'review.environment', 'review.reason_code', 'review.reason_details', 'review.status',
        'review.opened_at', 'review.resolved_at', 'review.resolved_by', 'review.resolution', 'review.evidence_reference',
        'event.delivery_status as event_delivery_status', 'event.delivery_attempts as event_delivery_attempts',
        'event.last_error_code as event_last_error_code', 'event.last_attempt_at as event_last_attempt_at',
      )
      .leftJoin('pago_eventos as event', 'event.document_id', 'review.event_document_id')
      .orderBy('review.opened_at', 'desc')
      .orderBy('review.document_id', 'desc')
      .limit(pageSize + 1);
    if (status) query.andWhere('review.status', status);
    if (search) {
      const pattern = `%${search.replace(/[\\%_]/g, '\\$&')}%`;
      query.andWhere((builder: any) => builder
        .whereILike('review.reference_id', pattern)
        .orWhereILike('review.wompi_transaction_id', pattern));
    }
    if (afterOpenedAt && afterDocumentId) {
      query.andWhere((builder: any) => builder
        .where('review.opened_at', '<', afterOpenedAt)
        .orWhere((sameTimestamp: any) => sameTimestamp
          .where('review.opened_at', '=', afterOpenedAt)
          .andWhere('review.document_id', '<', afterDocumentId)));
    }

    const rows = await query;
    const hasMore = rows.length > pageSize;
    const selected = rows.slice(0, pageSize);
    const last = selected[selected.length - 1];
    ctx.body = {
      data: selected.map((row: Record<string, any>) => ({
        documentId: row.document_id,
        eventId: row.event_id,
        eventDocumentId: row.event_document_id,
        paymentDocumentId: row.payment_document_id,
        reference: row.reference_id,
        wompiTransactionId: row.wompi_transaction_id,
        environment: row.environment,
        reasonCode: row.reason_code,
        reasonDetails: typeof row.reason_details === 'string' ? JSON.parse(row.reason_details) : row.reason_details,
        status: row.status,
        deliveryStatus: row.event_delivery_status || null,
        deliveryAttempts: Number(row.event_delivery_attempts || 0),
        lastDeliveryError: row.event_last_error_code || null,
        lastAttemptAt: row.event_last_attempt_at || null,
        openedAt: row.opened_at,
        resolvedAt: row.resolved_at,
        resolvedBy: row.resolved_by,
        resolution: row.resolution,
        evidenceReference: row.evidence_reference,
      })),
      nextCursor: hasMore && last ? { afterOpenedAt: last.opened_at, afterDocumentId: last.document_id } : null,
    };
  },

  async enqueueFormacionEvent(ctx) {
    const input = (ctx.request.body || {}) as Record<string, any>;
    const eventId = typeof input.eventId === 'string' ? input.eventId.trim() : '';
    const reference = typeof input.reference === 'string' ? input.reference.trim() : '';
    const eventType = typeof input.eventType === 'string' ? input.eventType.trim() : '';
    const eventPayload = isRecord(input.eventPayload) ? input.eventPayload : null;
    if (!eventId || !reference || !eventType || !eventPayload) {
      return ctx.badRequest('eventId, reference, eventType y eventPayload son obligatorios.');
    }

    const now = new Date();
    const nowIso = now.toISOString();
    const claimImmediate = input.claimImmediate === true;
    const claimToken = claimImmediate ? `inline:${randomUUID()}` : null;

    const outcome = await strapi.db.transaction(async ({ trx }) => {
      const existing = await trx('pago_eventos').where({ event_id: eventId }).forUpdate().first();
      if (existing) {
        let claimedNowToken: string | null = null;
        if (claimImmediate && existing.delivery_status === 'pending' && (!existing.claim_until || existing.claim_until <= nowIso)) {
          claimedNowToken = `inline:${randomUUID()}`;
          await trx('pago_eventos').where({ document_id: existing.document_id }).update({
            claim_token: claimedNowToken,
            claim_until: addMilliseconds(now, CLAIM_TTL_MS).toISOString(),
            updated_at: nowIso,
          });
        }
        return {
          duplicate: true,
          eventDocumentId: existing.document_id,
          eventId: existing.event_id,
          deliveryStatus: existing.delivery_status,
          claimToken: claimedNowToken,
        };
      }

      const created = await strapi.documents(EVENT_UID).create({
        data: {
          target_app: 'formacion',
          event_id: eventId,
          reference_id: reference,
          wompi_transaction_id: typeof input.transactionId === 'string' && input.transactionId.trim()
            ? input.transactionId.trim()
            : eventId,
          environment: input.environment === 'prod' ? 'prod' : 'test',
          provider_status: eventType.slice(0, 40),
          amount_in_cents: String(Math.max(0, Math.round(Number(input.amountInCents || 0)))),
          currency: typeof input.currency === 'string' && /^[A-Z]{3}$/.test(input.currency.trim())
            ? input.currency.trim()
            : 'COP',
          event_payload: eventPayload,
          payment_document_id: typeof input.paymentDocumentId === 'string' ? input.paymentDocumentId.trim() : null,
          delivery_status: 'pending',
          delivery_attempts: 0,
          manual_resend_count: 0,
          next_retry_at: nowIso,
          received_at: nowIso,
          ...(claimToken ? { claim_token: claimToken, claim_until: addMilliseconds(now, CLAIM_TTL_MS).toISOString() } : {}),
        },
      });

      return {
        duplicate: false,
        eventDocumentId: created.documentId,
        eventId,
        deliveryStatus: 'pending',
        claimToken,
      };
    });

    ctx.body = { ok: true, ...outcome };
  },

  async listFormacionOutbox(ctx) {
    const statusFilter = typeof ctx.query.deliveryStatus === 'string' ? ctx.query.deliveryStatus.trim() : '';
    const limit = Math.max(1, Math.min(Number(ctx.query.limit || 50) || 50, 200));
    const query = strapi.db.connection('pago_eventos')
      .select(
        'document_id', 'target_app', 'event_id', 'reference_id', 'wompi_transaction_id', 'provider_status',
        'delivery_status', 'delivery_attempts', 'manual_resend_count', 'next_retry_at', 'last_attempt_at',
        'last_http_status', 'last_error_code', 'received_at', 'delivered_at', 'last_manual_resend_by',
        'last_manual_resend_at', 'last_manual_resend_reason',
      )
      .where('target_app', 'formacion')
      .orderBy('created_at', 'desc')
      .limit(limit);
    if (statusFilter && ['pending', 'delivered', 'review', 'exhausted'].includes(statusFilter)) {
      query.andWhere('delivery_status', statusFilter);
    }
    const rows = await query;
    ctx.body = {
      ok: true,
      count: rows.length,
      items: rows.map((r: Record<string, any>) => ({
        eventDocumentId: r.document_id,
        eventId: r.event_id,
        reference: r.reference_id,
        transactionId: r.wompi_transaction_id,
        eventType: r.provider_status,
        deliveryStatus: r.delivery_status,
        deliveryAttempts: Number(r.delivery_attempts || 0),
        manualResendCount: Number(r.manual_resend_count || 0),
        nextRetryAt: r.next_retry_at || null,
        lastAttemptAt: r.last_attempt_at || null,
        lastHttpStatus: r.last_http_status ?? null,
        lastErrorCode: r.last_error_code || null,
        receivedAt: r.received_at,
        deliveredAt: r.delivered_at || null,
        lastManualResendBy: r.last_manual_resend_by || null,
        lastManualResendAt: r.last_manual_resend_at || null,
        lastManualResendReason: r.last_manual_resend_reason || null,
      })),
    };
  },
}));

async function createReviewCase(
  strapi: any,
  input: {
    event: IwaResult;
    eventDocumentId: string;
    paymentDocumentId: string | null;
    reasonCode: string;
    reasonDetails: Record<string, unknown>;
    status: 'waiting_reference' | 'open';
    openedAt: string;
    createOnlyWhenReview?: boolean;
  },
) {
  if (input.createOnlyWhenReview === false) return;
  const caseKey = `${input.event.eventId}:${input.reasonCode}`;
  const existing = await strapi.documents(REVIEW_UID).findFirst({ filters: { case_key: caseKey } });
  if (existing) return existing;
  return strapi.documents(REVIEW_UID).create({
    data: {
      case_key: caseKey,
      event_id: input.event.eventId,
      event_document_id: input.eventDocumentId,
      payment_document_id: input.paymentDocumentId,
      reference_id: input.event.reference,
      wompi_transaction_id: input.event.providerTransactionId,
      environment: input.event.environment,
      reason_code: input.reasonCode,
      reason_details: sanitizeDetails(input.reasonDetails),
      status: input.status,
      opened_at: input.openedAt,
    },
  });
}
