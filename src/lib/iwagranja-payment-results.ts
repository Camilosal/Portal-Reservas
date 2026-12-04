import { createHash, createHmac } from 'node:crypto';
import type { WompiParsedTransactionEvent } from './wompi';

export interface IwaGranjaPaymentResult {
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
}

export type IwaGranjaDeliveryClassification =
  | 'accepted'
  | 'review_required'
  | 'reference_unknown'
  | 'invalid_event'
  | 'retryable'
  | 'integration_error';

export interface IwaGranjaDeliveryResult {
  ok: boolean;
  status: number;
  error: string | null;
  classification: IwaGranjaDeliveryClassification;
  paymentStatus: string | null;
  reviewRequired: boolean;
  retryAfterMs: number | null;
}

const ACCEPTED_PAYMENT_STATUSES = new Set([
  'approved',
  'pending',
  'declined',
  'error',
  'voided',
  'refunded',
  'review',
]);
const MAX_RETRY_AFTER_MS = 24 * 60 * 60 * 1000;

function parseRetryAfter(value: string | null, nowMs = Date.now()): number | null {
  if (!value) return null;
  const trimmed = value.trim();
  if (!trimmed) return null;

  const seconds = Number(trimmed);
  const delay = Number.isFinite(seconds) && seconds >= 0
    ? seconds * 1000
    : Date.parse(trimmed) - nowMs;
  if (!Number.isFinite(delay) || delay < 0 || delay > MAX_RETRY_AFTER_MS) return null;
  return Math.floor(delay);
}

function isJsonContentType(value: string | null): boolean {
  return Boolean(value && /^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/i.test(value.trim()));
}

export async function classifyIwaGranjaResponse(
  response: Response,
  nowMs = Date.now(),
): Promise<IwaGranjaDeliveryResult> {
  const retryAfterMs = parseRetryAfter(response.headers.get('retry-after'), nowMs);
  const status = response.status;
  if (status === 429 || status >= 500 || status === 408) {
    return {
      ok: false,
      status,
      error: 'receiver_temporarily_unavailable',
      classification: 'retryable',
      paymentStatus: null,
      reviewRequired: false,
      retryAfterMs,
    };
  }
  const jsonResponse = isJsonContentType(response.headers.get('content-type'));
  const rawBody = await response.text().catch(() => '');
  if (rawBody.length > 12_000 || !jsonResponse) {
    return {
      ok: false,
      status,
      error: 'receiver_response_unexpected',
      classification: 'integration_error',
      paymentStatus: null,
      reviewRequired: false,
      retryAfterMs,
    };
  }

  let body: Record<string, unknown> | null = null;
  try {
    const parsed: unknown = JSON.parse(rawBody);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      body = parsed as Record<string, unknown>;
    }
  } catch {
    body = null;
  }

  if (!body) {
    return {
      ok: false,
      status,
      error: 'receiver_response_unexpected',
      classification: 'integration_error',
      paymentStatus: null,
      reviewRequired: false,
      retryAfterMs,
    };
  }

  if (status >= 200 && status < 300 && body.ok === true) {
    const paymentStatus = typeof body.paymentStatus === 'string'
      ? body.paymentStatus.trim().toLowerCase()
      : '';
    if (
      !ACCEPTED_PAYMENT_STATUSES.has(paymentStatus) ||
      (body.reviewRequired !== undefined && typeof body.reviewRequired !== 'boolean')
    ) {
      return {
        ok: false,
        status,
        error: 'receiver_response_unexpected',
        classification: 'integration_error',
        paymentStatus: null,
        reviewRequired: false,
        retryAfterMs,
      };
    }

    const reviewRequired = body.reviewRequired === true || paymentStatus === 'review';
    return {
      ok: true,
      status,
      error: null,
      classification: reviewRequired ? 'review_required' : 'accepted',
      paymentStatus,
      reviewRequired,
      retryAfterMs: null,
    };
  }

  const receiverError = typeof body.error === 'string' ? body.error.trim() : '';
  if (status === 404 && receiverError === 'Pago no encontrado para la referencia enviada.') {
    return {
      ok: false,
      status,
      error: 'receiver_reference_unknown',
      classification: 'reference_unknown',
      paymentStatus: null,
      reviewRequired: true,
      retryAfterMs,
    };
  }

  if (
    status === 400 &&
    [
      'El resultado no corresponde a una suscripción de IwaGranja.',
      'El evento de pago no es válido.',
      'JSON inválido.',
    ].includes(receiverError)
  ) {
    return {
      ok: false,
      status,
      error: 'receiver_rejected_event',
      classification: 'invalid_event',
      paymentStatus: null,
      reviewRequired: true,
      retryAfterMs: null,
    };
  }

  return {
    ok: false,
    status,
    error: status === 401 || status === 403
      ? 'receiver_signature_or_authorization_rejected'
      : 'receiver_response_unexpected',
    classification: 'integration_error',
    paymentStatus: null,
    reviewRequired: false,
    retryAfterMs,
  };
}

export function createIwaGranjaPaymentResult(
  transaction: WompiParsedTransactionEvent,
  environment: 'test' | 'prod',
): IwaGranjaPaymentResult | null {
  if (!transaction.reference || !transaction.transactionId || !transaction.amountInCents || !transaction.currency) return null;
  const stableId = createHash('sha256')
    .update([transaction.reference, transaction.transactionId, transaction.status].join(':'))
    .digest('hex');
  return {
    eventId: 'wompi_' + stableId,
    sourceApp: 'iwagranja',
    purpose: 'subscription',
    reference: transaction.reference,
    provider: 'wompi',
    providerTransactionId: transaction.transactionId,
    status: transaction.status,
    amountInCents: transaction.amountInCents,
    currency: transaction.currency,
    paidAt: transaction.finalizedAt,
    environment,
  };
}

export function signIwaGranjaPaymentResult(rawBody: string, timestamp: string, secret: string): string {
  return createHmac('sha256', secret).update(timestamp + '.' + rawBody).digest('hex');
}

export function resolveIwaGranjaResultUrl(
  value: string,
  allowedOrigins: string[],
  runtimeEnvironment = process.env.NODE_ENV || 'development',
): URL | null {
  let destination: URL;
  try {
    destination = new URL(value.trim());
  } catch {
    return null;
  }

  const isLocalHttp = destination.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(destination.hostname);
  if (
    destination.username || destination.password || destination.search || destination.hash ||
    destination.pathname !== '/api/billing/reservas' ||
    (runtimeEnvironment === 'production' ? destination.protocol !== 'https:' : destination.protocol !== 'https:' && !isLocalHttp)
  ) {
    return null;
  }

  const isAllowed = allowedOrigins.some((origin) => {
    try {
      const parsedOrigin = new URL(origin.trim());
      if (parsedOrigin.username || parsedOrigin.password) return false;
      if (runtimeEnvironment === 'production' && parsedOrigin.protocol !== 'https:') return false;
      return parsedOrigin.origin === destination.origin;
    } catch {
      return false;
    }
  });
  return isAllowed ? destination : null;
}

export async function deliverIwaGranjaPaymentResult(
  event: IwaGranjaPaymentResult,
  fetcher: typeof fetch = fetch,
): Promise<IwaGranjaDeliveryResult> {
  const callbackUrl = process.env.IWAGRANJA_PAYMENT_RESULT_URL?.trim() || '';
  const secret = process.env.IWAGRANJA_PAYMENT_RESULT_SECRET?.trim() || '';
  if (!callbackUrl || !secret) {
    return {
      ok: false,
      status: 503,
      error: 'callback_not_configured',
      classification: 'integration_error',
      paymentStatus: null,
      reviewRequired: false,
      retryAfterMs: null,
    };
  }

  const allowedOrigins = (process.env.IWAGRANJA_RETURN_ORIGINS || 'https://biocorral.iwage.co')
    .split(',').map((origin) => origin.trim()).filter(Boolean);
  const destination = resolveIwaGranjaResultUrl(callbackUrl, allowedOrigins);
  if (!destination) {
    return {
      ok: false,
      status: 503,
      error: 'callback_url_invalid',
      classification: 'integration_error',
      paymentStatus: null,
      reviewRequired: false,
      retryAfterMs: null,
    };
  }

  const rawBody = JSON.stringify(event);
  const timestamp = String(Math.floor(Date.now() / 1000));
  try {
    const response = await fetcher(destination, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-reservas-timestamp': timestamp,
        'x-reservas-signature': signIwaGranjaPaymentResult(rawBody, timestamp, secret),
      },
      body: rawBody,
      cache: 'no-store',
      redirect: 'error',
      signal: AbortSignal.timeout(12000),
    });
    return classifyIwaGranjaResponse(response);
  } catch {
    return {
      ok: false,
      status: 503,
      error: 'callback_unreachable',
      classification: 'retryable',
      paymentStatus: null,
      reviewRequired: false,
      retryAfterMs: null,
    };
  }
}
