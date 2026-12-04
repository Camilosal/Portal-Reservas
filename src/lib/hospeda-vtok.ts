import { createHmac, timingSafeEqual } from 'node:crypto';

export interface VerificadorHospedaToken {
  propertyDocumentId: string;
  actor: string;
  origen: 'cuenta_verificador';
  exp: number;
}

function getSigningKey(secret?: string): string {
  return (secret ?? process.env.IWAGE_VAP_API_TOKEN ?? '').trim();
}

export function crearTokenVerificadorHospeda(params: {
  propertyDocumentId: string;
  actor: string;
  ttlSeconds?: number;
  ahoraMs?: number;
  secret?: string;
}): string | null {
  const propertyDocumentId = String(params.propertyDocumentId || '').trim();
  const actor = String(params.actor || '').trim().slice(0, 120);
  const key = getSigningKey(params.secret);
  if (!propertyDocumentId || actor.length < 2 || !key) return null;

  const ahoraMs = params.ahoraMs ?? Date.now();
  const ttlMs = Math.max(300, Math.min(86400 * 7, Number(params.ttlSeconds || 43200))) * 1000;
  const payload: VerificadorHospedaToken = {
    propertyDocumentId,
    actor,
    origen: 'cuenta_verificador',
    exp: ahoraMs + ttlMs,
  };
  const payloadB64 = Buffer.from(JSON.stringify(payload), 'utf8').toString('base64url');
  const sigHex = createHmac('sha256', key)
    .update(`iwage-hospeda-assist:${payloadB64}`)
    .digest('hex');
  return `${payloadB64}.${sigHex}`;
}

export function verificarTokenVerificadorHospeda(
  token: string | null | undefined,
  expectedPropertyDocumentId?: string | null,
  params: { secret?: string; ahoraMs?: number } = {},
): VerificadorHospedaToken | null {
  const raw = typeof token === 'string' ? token.trim() : '';
  const key = getSigningKey(params.secret);
  if (!raw || !key || !raw.includes('.')) return null;

  const [payloadB64, sigHex] = raw.split('.', 2);
  if (!payloadB64 || !sigHex || !/^[0-9a-f]{64}$/i.test(sigHex)) return null;

  const expectedSig = createHmac('sha256', key)
    .update(`iwage-hospeda-assist:${payloadB64}`)
    .digest('hex');
  const a = Buffer.from(sigHex.toLowerCase(), 'utf8');
  const b = Buffer.from(expectedSig.toLowerCase(), 'utf8');
  if (a.length !== b.length || !timingSafeEqual(a, b)) return null;

  try {
    const parsed = JSON.parse(Buffer.from(payloadB64, 'base64url').toString('utf8')) as VerificadorHospedaToken;
    if (
      !parsed ||
      parsed.origen !== 'cuenta_verificador' ||
      typeof parsed.actor !== 'string' ||
      parsed.actor.trim().length < 2 ||
      typeof parsed.propertyDocumentId !== 'string' ||
      !parsed.propertyDocumentId.trim() ||
      typeof parsed.exp !== 'number'
    ) {
      return null;
    }
    const ahoraMs = params.ahoraMs ?? Date.now();
    if (parsed.exp < ahoraMs) return null;
    if (expectedPropertyDocumentId && parsed.propertyDocumentId !== expectedPropertyDocumentId.trim()) {
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

const LOOPBACK_ORIGIN_RE = /^https?:\/\/(localhost|127\.0\.0\.1|0\.0\.0\.0|\[::1\])(:\d+)?$/i;

export function resolverPublicOriginHospeda(params?: {
  originUrl?: string;
  headers?: Headers;
}): string {
  const rawForwardedHost = (
    params?.headers?.get('x-forwarded-host')
    || params?.headers?.get('host')
    || ''
  ).split(',')[0].trim();
  const rawForwardedProto = (params?.headers?.get('x-forwarded-proto') || 'https').split(',')[0].trim();
  if (
    rawForwardedHost
    && /^[a-z0-9.-]+(:\d+)?$/i.test(rawForwardedHost)
    && !LOOPBACK_ORIGIN_RE.test(`http://${rawForwardedHost}`)
  ) {
    const proto = rawForwardedProto === 'http' || rawForwardedProto === 'https' ? rawForwardedProto : 'https';
    return `${proto}://${rawForwardedHost}`.replace(/\/+$/, '');
  }

  const candidate = String(params?.originUrl || '').trim().replace(/\/+$/, '');
  if (candidate && !LOOPBACK_ORIGIN_RE.test(candidate)) {
    return candidate;
  }

  const envUrl = String(process.env.APP_URL || '').trim().replace(/\/+$/, '');
  if (envUrl && !LOOPBACK_ORIGIN_RE.test(envUrl)) {
    return envUrl;
  }

  return 'https://reservas.iwage.co';
}

export function crearEnlaceFichaVerificadorHospeda(params: {
  originUrl?: string;
  headers?: Headers;
  propertyDocumentId: string;
  actor: string;
  secret?: string;
}): string {
  const base = resolverPublicOriginHospeda({ originUrl: params.originUrl, headers: params.headers });
  const token = crearTokenVerificadorHospeda({
    propertyDocumentId: params.propertyDocumentId,
    actor: params.actor,
    secret: params.secret,
  });
  const qs = new URLSearchParams({ activo: params.propertyDocumentId });
  if (token) qs.set('vtok', token);
  return `${base}/mi-cuenta/alojamientos/ficha?${qs.toString()}`;
}
