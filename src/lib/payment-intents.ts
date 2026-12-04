import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

const MAX_SIGNATURE_AGE_SECONDS = 300;

export function isReferenceForIdempotencyKey(reference: unknown, idempotencyKey: unknown): boolean {
  return typeof reference === 'string' &&
    typeof idempotencyKey === 'string' &&
    reference === `IWG-${idempotencyKey}`;
}

export function signServiceRequest(rawBody: string, timestamp: string, secret: string): string {
  return createHmac('sha256', secret).update(`${timestamp}.${rawBody}`).digest('hex');
}

export function verifyServiceRequestSignature(input: {
  rawBody: string;
  timestamp: string | null;
  signature: string | null;
  secret: string;
  nowSeconds?: number;
}): boolean {
  const { rawBody, timestamp, signature, secret } = input;
  if (!secret.trim() || !timestamp || !/^\d{10}$/.test(timestamp)) return false;
  if (!signature || !/^[a-f0-9]{64}$/i.test(signature)) return false;

  const timestampSeconds = Number(timestamp);
  const nowSeconds = input.nowSeconds ?? Math.floor(Date.now() / 1000);
  if (!Number.isSafeInteger(timestampSeconds) || Math.abs(nowSeconds - timestampSeconds) > MAX_SIGNATURE_AGE_SECONDS) {
    return false;
  }

  const expected = signServiceRequest(rawBody, timestamp, secret);
  try {
    return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(signature.toLowerCase(), 'hex'));
  } catch {
    return false;
  }
}

export function resolveAllowedReturnUrl(value: unknown, allowedOrigins: readonly string[]): string | null {
  if (typeof value !== 'string' || !value.trim()) return null;
  try {
    const url = new URL(value);
    if (url.username || url.password || !['https:', 'http:'].includes(url.protocol)) return null;
    if (url.protocol !== 'https:' && !['localhost', '127.0.0.1'].includes(url.hostname)) return null;
    const normalizedOrigins = new Set(allowedOrigins.map((origin) => {
      try { return new URL(origin).origin; } catch { return ''; }
    }));
    if (!normalizedOrigins.has(url.origin)) return null;
    return url.toString();
  } catch {
    return null;
  }
}

export function buildIwaGranjaReturnUrl(
  value: unknown,
  reference: string,
  transactionId: string,
  allowedOrigins: readonly string[],
): string | null {
  const allowed = resolveAllowedReturnUrl(value, allowedOrigins);
  if (!allowed) return null;
  try {
    const url = new URL(allowed);
    if (
      url.pathname !== '/configuracion/plan' ||
      url.searchParams.get('payment') !== 'return' ||
      url.searchParams.get('reference') !== reference
    ) return null;
    url.searchParams.set('transactionId', transactionId);
    return url.toString();
  } catch {
    return null;
  }
}

export function buildIwaGranjaReturnFallback(
  reference: string,
  transactionId: string,
  allowedOrigins: readonly string[],
): string | null {
  for (const origin of allowedOrigins) {
    const safeOrigin = resolveAllowedReturnUrl(origin + '/', allowedOrigins);
    if (!safeOrigin) continue;
    try {
      const url = new URL('/configuracion/plan', safeOrigin);
      url.searchParams.set('payment', 'return');
      url.searchParams.set('reference', reference);
      url.searchParams.set('transactionId', transactionId);
      return url.toString();
    } catch {
      continue;
    }
  }
  return null;
}

export function paymentIntentFingerprint(input: {
  sourceApp: string;
  purpose: string;
  reference: string;
  amountInCents: number;
  currency: string;
  description: string;
  returnUrl: string;
  expiresAt: string | null;
  customerEmail: string | null;
  customerName: string | null;
  customerPhone: string | null;
}): string {
  const canonical = JSON.stringify({
    sourceApp: input.sourceApp,
    purpose: input.purpose,
    reference: input.reference,
    amountInCents: input.amountInCents,
    currency: input.currency,
    description: input.description,
    returnUrl: input.returnUrl,
    expiresAt: input.expiresAt,
    customerEmail: input.customerEmail,
    customerName: input.customerName,
    customerPhone: input.customerPhone,
  });
  return createHash('sha256').update(canonical).digest('hex');
}
