import { createHmac } from 'node:crypto';

const ENDPOINT_PATH = '/api/v1/integrations/billing/reconciliation';
const MAX_RESPONSE_BYTES = 1_000_000;
const REQUEST_TIMEOUT_MS = 8_000;

export interface IwaGranjaPaymentRecord {
  reference: string;
  environment: 'test' | 'prod' | null;
  amountInCents: number;
  currency: string;
  financialStatus: string;
  providerTransactionId: string | null;
  createdAt: string | null;
  paidAt: string | null;
}

export interface IwaGranjaSubscriptionEventRecord {
  reference: string | null;
  environment: 'test' | 'prod' | null;
  providerTransactionId: string | null;
  paymentStatus: string | null;
  amountInCents: number | null;
  eventType: string;
  source: string;
  resultStatus: string;
  occurredAt: string | null;
}

export interface IwaGranjaReconciliationPage {
  scope: 'iwagranja/subscription';
  generatedAt: string;
  data: {
    payments: IwaGranjaPaymentRecord[];
    subscriptionEvents: IwaGranjaSubscriptionEventRecord[];
  };
  nextCursor: {
    payments: { afterCreatedAt: string; afterId: string } | null;
    subscriptionEvents: { afterOccurredAt: string; afterId: string } | null;
  };
  complete: { payments: boolean; subscriptionEvents: boolean };
}

export type IwaGranjaReconciliationResult =
  | { status: 'connected'; report: IwaGranjaReconciliationPage }
  | { status: 'not_configured' | 'invalid_configuration' | 'unavailable' | 'invalid_response' };

export interface IwaGranjaReconciliationFilters {
  pageSize?: string;
  environment?: string;
  q?: string;
  paymentsAfterCreatedAt?: string;
  paymentsAfterId?: string;
  eventsAfterOccurredAt?: string;
  eventsAfterId?: string;
}

export interface ReconciliationComparisonRow {
  reference: string;
  presence: 'both_current_pages' | 'reservas_current_page' | 'iwagranja_current_page';
  reservasEvents: Array<{
    environment: string | null;
    amountInCents: number | null;
    currency: string | null;
    paymentStatus: string | null;
    financialStatus: string | null;
    providerTransactionId: string | null;
    deliveryStatus: string | null;
    reviewStatus: string | null;
  }>;
  iwagranjaPayments: IwaGranjaPaymentRecord[];
  iwagranjaSubscriptionEvents: IwaGranjaSubscriptionEventRecord[];
  findings: string[];
}

function canonicalTarget(url: URL): string {
  const params = new URLSearchParams(url.searchParams);
  params.sort();
  const query = params.toString();
  return `${url.pathname}${query ? `?${query}` : ''}`;
}

function buildEndpoint(filters: IwaGranjaReconciliationFilters): URL | null {
  const configuredUrl = process.env.IWAGRANJA_RECONCILIATION_URL?.trim();
  if (!configuredUrl) return null;

  try {
    const endpoint = new URL(configuredUrl);
    if (
      endpoint.pathname !== ENDPOINT_PATH ||
      endpoint.search ||
      endpoint.hash ||
      endpoint.username ||
      endpoint.password ||
      (endpoint.protocol !== 'https:' && !(process.env.NODE_ENV !== 'production' && endpoint.protocol === 'http:' && ['localhost', '127.0.0.1', '::1'].includes(endpoint.hostname)))
    ) return null;

    const queryKeys: Array<keyof IwaGranjaReconciliationFilters> = [
      'pageSize',
      'environment',
      'q',
      'paymentsAfterCreatedAt',
      'paymentsAfterId',
      'eventsAfterOccurredAt',
      'eventsAfterId',
    ];
    for (const key of queryKeys) {
      const value = filters[key]?.trim();
      if (value) endpoint.searchParams.set(key, value.slice(0, key === 'q' ? 120 : 200));
    }
    return endpoint;
  } catch {
    return null;
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function optionalString(value: unknown, maxLength = 240): string | null {
  return typeof value === 'string' && value.length <= maxLength ? value : null;
}

function normalizedEnvironment(value: unknown): 'test' | 'prod' | null {
  return value === 'test' || value === 'prod' ? value : null;
}

function normalizeReport(value: unknown): IwaGranjaReconciliationPage | null {
  if (!isRecord(value) || value.scope !== 'iwagranja/subscription' || !isRecord(value.data)) return null;
  if (!Array.isArray(value.data.payments) || !Array.isArray(value.data.subscriptionEvents)) return null;
  if (!isRecord(value.nextCursor) || !isRecord(value.complete)) return null;
  if (typeof value.complete.payments !== 'boolean' || typeof value.complete.subscriptionEvents !== 'boolean') return null;

  const payments: IwaGranjaPaymentRecord[] = [];
  for (const item of value.data.payments) {
    if (
      !isRecord(item) ||
      typeof item.reference !== 'string' ||
      typeof item.amountInCents !== 'number' || !Number.isSafeInteger(item.amountInCents) ||
      typeof item.currency !== 'string' || !/^[A-Z]{3}$/.test(item.currency) ||
      typeof item.financialStatus !== 'string'
    ) return null;
    payments.push({
      reference: item.reference.slice(0, 120),
      environment: normalizedEnvironment(item.environment),
      amountInCents: item.amountInCents,
      currency: item.currency,
      financialStatus: item.financialStatus.slice(0, 40),
      providerTransactionId: optionalString(item.providerTransactionId, 120),
      createdAt: optionalString(item.createdAt),
      paidAt: optionalString(item.paidAt),
    });
  }

  const subscriptionEvents: IwaGranjaSubscriptionEventRecord[] = [];
  for (const item of value.data.subscriptionEvents) {
    if (
      !isRecord(item) ||
      (item.reference !== null && typeof item.reference !== 'string') ||
      typeof item.eventType !== 'string' ||
      typeof item.source !== 'string' ||
      typeof item.resultStatus !== 'string' ||
      (item.amountInCents !== null && (typeof item.amountInCents !== 'number' || !Number.isSafeInteger(item.amountInCents)))
    ) return null;
    subscriptionEvents.push({
      reference: optionalString(item.reference, 120),
      environment: normalizedEnvironment(item.environment),
      providerTransactionId: optionalString(item.providerTransactionId, 120),
      paymentStatus: optionalString(item.paymentStatus, 40),
      amountInCents: typeof item.amountInCents === 'number' ? item.amountInCents : null,
      eventType: item.eventType.slice(0, 48),
      source: item.source.slice(0, 48),
      resultStatus: item.resultStatus.slice(0, 30),
      occurredAt: optionalString(item.occurredAt),
    });
  }

  const paymentCursor = value.nextCursor.payments;
  const eventCursor = value.nextCursor.subscriptionEvents;
  const validCursor = (cursor: unknown): cursor is { afterCreatedAt: string; afterId: string } =>
    isRecord(cursor) && typeof cursor.afterCreatedAt === 'string' && typeof cursor.afterId === 'string';
  if (
    paymentCursor !== null && !validCursor(paymentCursor) ||
    eventCursor !== null && !isRecord(eventCursor)
  ) return null;

  const normalizedEventCursor = eventCursor === null
    ? null
    : isRecord(eventCursor) && typeof eventCursor.afterOccurredAt === 'string' && typeof eventCursor.afterId === 'string'
      ? { afterOccurredAt: eventCursor.afterOccurredAt, afterId: eventCursor.afterId }
      : undefined;
  if (normalizedEventCursor === undefined) return null;

  return {
    scope: 'iwagranja/subscription',
    generatedAt: optionalString(value.generatedAt) || new Date().toISOString(),
    data: { payments, subscriptionEvents },
    nextCursor: {
      payments: paymentCursor === null ? null : {
        afterCreatedAt: paymentCursor.afterCreatedAt,
        afterId: paymentCursor.afterId,
      },
      subscriptionEvents: normalizedEventCursor,
    },
    complete: {
      payments: value.complete.payments,
      subscriptionEvents: value.complete.subscriptionEvents,
    },
  };
}

export async function fetchIwaGranjaReconciliation(
  filters: IwaGranjaReconciliationFilters,
  fetcher: typeof fetch = fetch,
): Promise<IwaGranjaReconciliationResult> {
  const secret = process.env.IWAGRANJA_RECONCILIATION_HMAC_SECRET?.trim() || '';
  if (!secret || Buffer.byteLength(secret, 'utf8') < 32) {
    return { status: process.env.IWAGRANJA_RECONCILIATION_URL ? 'invalid_configuration' : 'not_configured' };
  }

  const endpoint = buildEndpoint(filters);
  if (!endpoint) return { status: process.env.IWAGRANJA_RECONCILIATION_URL ? 'invalid_configuration' : 'not_configured' };

  const timestamp = String(Math.floor(Date.now() / 1000));
  const signature = createHmac('sha256', secret)
    .update(`${timestamp}.GET.${canonicalTarget(endpoint)}`)
    .digest('hex');

  let response: Response;
  try {
    response = await fetcher(endpoint, {
      method: 'GET',
      headers: {
        'x-reservas-reconciliation-timestamp': timestamp,
        'x-reservas-reconciliation-signature': signature,
        Accept: 'application/json',
      },
      cache: 'no-store',
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
  } catch {
    return { status: 'unavailable' };
  }

  if (!response.ok || !/^application\/(?:[a-z0-9.+-]+\+)?json(?:\s*;|$)/i.test(response.headers.get('content-type') || '')) {
    return { status: 'unavailable' };
  }
  const contentLength = Number(response.headers.get('content-length') || 0);
  if (Number.isFinite(contentLength) && contentLength > MAX_RESPONSE_BYTES) return { status: 'invalid_response' };

  let raw: string;
  try {
    raw = await response.text();
  } catch {
    return { status: 'invalid_response' };
  }
  if (Buffer.byteLength(raw, 'utf8') > MAX_RESPONSE_BYTES) return { status: 'invalid_response' };

  try {
    const report = normalizeReport(JSON.parse(raw));
    return report ? { status: 'connected', report } : { status: 'invalid_response' };
  } catch {
    return { status: 'invalid_response' };
  }
}

export function compareIwaGranjaWithReservasPage(
  reservasEvents: Array<Record<string, unknown>>,
  report: IwaGranjaReconciliationPage,
  filters: Pick<IwaGranjaReconciliationFilters, 'eventsAfterOccurredAt' | 'eventsAfterId'> = {},
): ReconciliationComparisonRow[] {
  const localByReference = new Map<string, Array<Record<string, unknown>>>();
  for (const event of reservasEvents) {
    const reference = typeof event.reference === 'string' ? event.reference : '';
    if (!/^IWG-/i.test(reference)) continue;
    const group = localByReference.get(reference) || [];
    group.push(event);
    localByReference.set(reference, group);
  }

  const paymentsByReference = new Map<string, IwaGranjaPaymentRecord[]>();
  for (const payment of report.data.payments) {
    const group = paymentsByReference.get(payment.reference) || [];
    group.push(payment);
    paymentsByReference.set(payment.reference, group);
  }

  const eventsByReference = new Map<string, IwaGranjaSubscriptionEventRecord[]>();
  for (const event of report.data.subscriptionEvents) {
    if (!event.reference) continue;
    const group = eventsByReference.get(event.reference) || [];
    group.push(event);
    eventsByReference.set(event.reference, group);
  }

  const references = new Set([
    ...localByReference.keys(),
    ...paymentsByReference.keys(),
    ...eventsByReference.keys(),
  ]);
  const isFirstEventPage = !filters.eventsAfterOccurredAt && !filters.eventsAfterId;

  return [...references].sort().map((reference) => {
    const localRows = localByReference.get(reference) || [];
    const payments = paymentsByReference.get(reference) || [];
    const subscriptionEvents = eventsByReference.get(reference) || [];
    const findings = new Set<string>();

    if (subscriptionEvents.some((event) => event.eventType === 'payment_review_required')) {
      findings.add('payment_review_required');
    }

    for (const local of localRows) {
      for (const payment of payments) {
        const localAmount = Number(local.amountInCents);
        if (Number.isFinite(localAmount) && localAmount !== payment.amountInCents) findings.add('amount_mismatch');
        if (
          typeof local.environment === 'string' && payment.environment &&
          local.environment !== payment.environment
        ) findings.add('environment_mismatch');
        if (
          typeof local.currency === 'string' && local.currency !== payment.currency
        ) findings.add('currency_mismatch');
        if (
          typeof local.wompiTransactionId === 'string' && local.wompiTransactionId &&
          payment.providerTransactionId && local.wompiTransactionId !== payment.providerTransactionId
        ) findings.add('transaction_id_mismatch');
      }
    }

    const hasAppliedLifecycleEvent = subscriptionEvents.some((event) =>
      ['subscription_activated', 'subscription_renewed', 'subscription_reactivated'].includes(event.eventType) &&
      event.resultStatus === 'applied'
    );
    if (!hasAppliedLifecycleEvent && isFirstEventPage && report.complete.subscriptionEvents) {
      if (payments.some((payment) => payment.financialStatus === 'approved')) {
        findings.add('approved_without_lifecycle_event');
      } else if (localRows.some((event) => event.deliveryStatus === 'delivered' && event.paymentStatus === 'APPROVED')) {
        findings.add('delivered_event_missing_in_iwagranja');
      }
    }

    const presence = localRows.length && (payments.length || subscriptionEvents.length)
      ? 'both_current_pages'
      : localRows.length
        ? 'reservas_current_page'
        : 'iwagranja_current_page';

    return {
      reference,
      presence,
      reservasEvents: localRows.map((event) => ({
        environment: optionalString(event.environment, 10),
        amountInCents: Number.isSafeInteger(Number(event.amountInCents)) ? Number(event.amountInCents) : null,
        currency: optionalString(event.currency, 3),
        paymentStatus: optionalString(event.paymentStatus, 40),
        financialStatus: optionalString(event.financialStatus, 40),
        providerTransactionId: optionalString(event.wompiTransactionId, 120),
        deliveryStatus: optionalString(event.deliveryStatus, 30),
        reviewStatus: optionalString(event.reviewStatus, 30),
      })),
      iwagranjaPayments: payments,
      iwagranjaSubscriptionEvents: subscriptionEvents,
      findings: [...findings],
    };
  });
}
