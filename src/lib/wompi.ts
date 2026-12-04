import { createHash, timingSafeEqual } from 'node:crypto';

export interface WompiConfig {
  publicKey: string;
  privateKey: string;
  integritySecret: string;
  eventsSecret: string;
  checkoutUrl: string;
  sandbox: boolean;
  apiBaseUrl: string;
}

export interface WompiConfigOverrides {
  publicKey?: string;
  privateKey?: string;
  integritySecret?: string;
  eventsSecret?: string;
  checkoutUrl?: string;
}

export interface WompiCheckoutCustomer {
  email?: string | null;
  fullName?: string | null;
  phoneNumber?: string | null;
}

export interface WompiCheckoutRequest {
  reference: string;
  amountCop: number;
  currency?: string;
  redirectUrl?: string;
  expirationTime?: string | null;
  customer?: WompiCheckoutCustomer;
}

export interface WompiCheckoutResult {
  checkout_url: string;
  reference: string;
  amount_in_cents: number;
  currency: string;
  signature_integrity: string;
  expiration_time: string | null;
  sandbox: boolean;
  pasarela: 'wompi';
}

export interface WompiParsedTransactionEvent {
  eventType: string;
  transactionId: string | null;
  reference: string | null;
  status: string;
  amountInCents: number | null;
  currency: string | null;
  paymentMethodType: string | null;
  paymentMethod: Record<string, unknown> | null;
  customerEmail: string | null;
  finalizedAt: string | null;
}

export function getWompiConfig(overrides: WompiConfigOverrides = {}): WompiConfig {
  const publicKey = (overrides.publicKey ?? process.env.WOMPI_PUBLIC_KEY ?? '').trim();
  const privateKey = (overrides.privateKey ?? process.env.WOMPI_PRIVATE_KEY ?? '').trim();
  const integritySecret = (overrides.integritySecret ?? process.env.WOMPI_INTEGRITY_SECRET ?? '').trim();
  const eventsSecret = (overrides.eventsSecret ?? process.env.WOMPI_EVENTS_SECRET ?? '').trim();
  const checkoutUrl = (
    overrides.checkoutUrl ??
    process.env.WOMPI_CHECKOUT_URL ??
    'https://checkout.wompi.co/p/'
  ).trim();

  const sandbox =
    publicKey.startsWith('pub_test_') ||
    privateKey.startsWith('prv_test_') ||
    (!publicKey.startsWith('pub_prod_') && !privateKey.startsWith('prv_prod_'));

  const apiBaseUrl = sandbox ? 'https://sandbox.wompi.co/v1' : 'https://production.wompi.co/v1';

  return {
    publicKey,
    privateKey,
    integritySecret,
    eventsSecret,
    checkoutUrl,
    sandbox,
    apiBaseUrl,
  };
}

/**
 * Checkout online permanece configurable para pruebas en Sandbox, pero el
 * despliegue público debe habilitarlo explícitamente al usar credenciales reales.
 */
export function isWompiOnlineEnabled(): boolean {
  return process.env.WOMPI_ONLINE_ENABLED !== 'false';
}

export function isWompiConfigured(cfg: WompiConfig = getWompiConfig()): boolean {
  return Boolean(cfg.publicKey && cfg.privateKey && cfg.integritySecret && cfg.eventsSecret);
}

export function wompiEventEnvironmentMatches(environment: unknown, sandbox: boolean): boolean {
  return environment === (sandbox ? 'test' : 'prod');
}

export function computeWompiIntegritySignature(params: {
  reference: string;
  amountInCents: number;
  currency?: string;
  expirationTime?: string | null;
  integritySecret?: string;
}): string {
  const currency = (params.currency || 'COP').trim().toUpperCase();
  const secret = (params.integritySecret ?? getWompiConfig().integritySecret).trim();
  const expiration = params.expirationTime ? params.expirationTime.trim() : '';
  const raw = `${params.reference}${params.amountInCents}${currency}${expiration}${secret}`;
  return createHash('sha256').update(raw).digest('hex');
}

function normalizarTelefonoColombiano(raw?: string | null): string | null {
  if (!raw) return null;
  const digits = String(raw).replace(/\D/g, '');
  if (!digits) return null;
  if (digits.length === 12 && digits.startsWith('57')) {
    return digits.slice(2);
  }
  return digits.slice(0, 15);
}

export function createWompiCheckout(
  input: WompiCheckoutRequest,
  overrides: WompiConfigOverrides = {},
): WompiCheckoutResult {
  const cfg = getWompiConfig(overrides);
  if (!isWompiConfigured(cfg)) {
    throw new Error('Wompi no está configurado (faltan llaves pública/privada o secretos de integridad/eventos).');
  }

  const reference = String(input.reference || '').trim();
  if (!reference) {
    throw new Error('Se requiere reference para generar el checkout de Wompi.');
  }

  const amountInCents = Math.round(Number(input.amountCop) * 100);
  if (!Number.isFinite(amountInCents) || amountInCents <= 0) {
    throw new Error('El monto del checkout Wompi debe ser mayor a cero.');
  }

  const currency = (input.currency || 'COP').trim().toUpperCase();

  let expirationIso: string | undefined;
  if (input.expirationTime) {
    const dt = new Date(input.expirationTime);
    if (!Number.isNaN(dt.getTime())) {
      expirationIso = dt.toISOString();
    }
  }

  const signature = computeWompiIntegritySignature({
    reference,
    amountInCents,
    currency,
    expirationTime: expirationIso,
    integritySecret: cfg.integritySecret,
  });

  const params = new URLSearchParams({
    'public-key': cfg.publicKey,
    currency,
    'amount-in-cents': String(amountInCents),
    reference,
    'signature:integrity': signature,
  });

  if (input.redirectUrl?.trim()) {
    params.set('redirect-url', input.redirectUrl.trim());
  }
  if (expirationIso) {
    params.set('expiration-time', expirationIso);
  }
  if (input.customer?.email?.trim()) {
    params.set('customer-data:email', input.customer.email.trim());
  }
  if (input.customer?.fullName?.trim()) {
    params.set('customer-data:full-name', input.customer.fullName.trim());
  }
  const phoneDigits = normalizarTelefonoColombiano(input.customer?.phoneNumber);
  if (phoneDigits) {
    params.set('customer-data:phone-number', phoneDigits);
    params.set('customer-data:phone-number-prefix', '+57');
  }

  const base = cfg.checkoutUrl || 'https://checkout.wompi.co/p/';
  const sep = base.includes('?') ? '&' : '?';

  return {
    checkout_url: `${base}${sep}${params.toString()}`,
    reference,
    amount_in_cents: amountInCents,
    currency,
    signature_integrity: signature,
    expiration_time: expirationIso ?? null,
    sandbox: cfg.sandbox,
    pasarela: 'wompi',
  };
}

export async function getWompiTransaction(
  transactionId: string,
  overrides: WompiConfigOverrides = {},
  fetcher: typeof fetch = fetch,
): Promise<Record<string, any>> {
  const cleanId = String(transactionId || '').trim();
  if (!cleanId) {
    throw new Error('Se requiere el ID de transacción de Wompi.');
  }

  const cfg = getWompiConfig(overrides);
  const headers: Record<string, string> = { Accept: 'application/json' };
  if (cfg.privateKey) {
    headers.Authorization = `Bearer ${cfg.privateKey}`;
  }

  const res = await fetcher(`${cfg.apiBaseUrl}/transactions/${encodeURIComponent(cleanId)}`, {
    method: 'GET',
    headers,
  });

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    throw new Error(`Error consultando transacción Wompi ${res.status}: ${body || res.statusText}`);
  }

  const json: any = await res.json();
  return json?.data && typeof json.data === 'object' ? json.data : json;
}

export async function voidWompiTransaction(
  transactionId: string,
  overrides: WompiConfigOverrides = {},
  fetcher: typeof fetch = fetch,
): Promise<Record<string, any>> {
  const cleanId = String(transactionId || '').trim();
  if (!cleanId) {
    throw new Error('Se requiere el ID de transacción de Wompi para anular.');
  }

  const cfg = getWompiConfig(overrides);
  if (!cfg.privateKey) {
    throw new Error('Falta WOMPI_PRIVATE_KEY para anular transacciones en Wompi.');
  }

  const res = await fetcher(`${cfg.apiBaseUrl}/transactions/${encodeURIComponent(cleanId)}/void`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Authorization: `Bearer ${cfg.privateKey}`,
    },
  });

  if (!res.ok) {
    const raw = await res.text().catch(() => '');
    let detalle = raw || res.statusText;
    try {
      const parsed = JSON.parse(raw);
      detalle =
        parsed?.error?.reason ||
        (parsed?.error?.messages ? JSON.stringify(parsed.error.messages) : detalle);
    } catch {
      /* keep raw text */
    }
    if (res.status === 422) {
      throw new Error(
        `Wompi no permitió anular automáticamente la transacción (${detalle}). Para medios como PSE/Nequi o fuera de ventana, gestiona el reembolso desde el panel de Wompi.`,
      );
    }
    throw new Error(`Error anulando transacción Wompi (${res.status}): ${detalle}`);
  }

  const json: any = await res.json().catch(() => ({}));
  return json?.data && typeof json.data === 'object' ? json.data : json;
}

function resolveDotPath(obj: unknown, dotPath: string): string {
  const parts = String(dotPath || '').split('.');
  let current: unknown = obj;
  for (const part of parts) {
    if (!current || typeof current !== 'object') return '';
    current = (current as Record<string, unknown>)[part];
  }
  return current === null || current === undefined ? '' : String(current);
}

/**
 * Verificación fail-closed del checksum SHA-256 de webhooks de eventos Wompi.
 */
export function verifyWompiEventSignature(
  payload: Record<string, unknown> | null | undefined,
  headerChecksum?: string | null,
  eventsSecretOverride?: string,
): boolean {
  const secret = (eventsSecretOverride ?? getWompiConfig().eventsSecret).trim();
  if (!secret || !payload || typeof payload !== 'object') {
    return false;
  }

  const sigObj = payload.signature as { checksum?: unknown; properties?: unknown } | undefined;
  const provided = String(headerChecksum || sigObj?.checksum || '')
    .trim()
    .toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(provided)) {
    return false;
  }

  if (!Array.isArray(sigObj?.properties) || sigObj.properties.length === 0) {
    return false;
  }

  const dataNode =
    payload.data && typeof payload.data === 'object'
      ? (payload.data as Record<string, unknown>)
      : null;
  if (!dataNode) {
    return false;
  }

  const concatenatedProps = sigObj.properties.map((prop) => resolveDotPath(dataNode, String(prop))).join('');
  const timestamp = payload.timestamp === null || payload.timestamp === undefined ? '' : String(payload.timestamp);
  const expected = createHash('sha256')
    .update(`${concatenatedProps}${timestamp}${secret}`)
    .digest('hex')
    .toLowerCase();

  try {
    return timingSafeEqual(Buffer.from(expected, 'hex'), Buffer.from(provided, 'hex'));
  } catch {
    return false;
  }
}

export function parseWompiTransactionEvent(payload: Record<string, any> | null | undefined): WompiParsedTransactionEvent {
  const eventType = String(payload?.event || '').trim();
  const dataNode = payload?.data && typeof payload.data === 'object' ? payload.data : {};
  const tx =
    dataNode?.transaction && typeof dataNode.transaction === 'object'
      ? dataNode.transaction
      : dataNode;

  const amountRaw = Number(tx?.amount_in_cents);
  return {
    eventType,
    transactionId: tx?.id ? String(tx.id).trim() : null,
    reference: tx?.reference ? String(tx.reference).trim() : null,
    status: String(tx?.status || '').trim().toUpperCase(),
    amountInCents: Number.isFinite(amountRaw) ? Math.round(amountRaw) : null,
    currency: tx?.currency ? String(tx.currency).trim().toUpperCase() : null,
    paymentMethodType: tx?.payment_method_type ? String(tx.payment_method_type).trim() : null,
    paymentMethod: tx?.payment_method && typeof tx.payment_method === 'object' ? tx.payment_method : null,
    customerEmail: tx?.customer_email ? String(tx.customer_email).trim() : null,
    finalizedAt: tx?.finalized_at ? String(tx.finalized_at).trim() : null,
  };
}
