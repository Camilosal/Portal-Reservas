import type { APIRoute } from 'astro';
import { createHash, createHmac, timingSafeEqual } from 'node:crypto';
import { isKh11FlagEnabled } from '../../../../lib/kh11-commerce-core.mjs';

const STRAPI_URL = (process.env.STRAPI_URL || 'http://localhost:1337').replace(/\/+$/, '');
const STRAPI_TOKEN = (process.env.STRAPI_TOKEN || process.env.STRAPI_API_TOKEN || '').trim();
const MAX_SKEW_SECONDS = 300;

function verifyFormacionRequest({
  secret,
  timestampHeader,
  signatureHeader,
  method,
  pathAndQuery,
  rawBody,
}: {
  secret: string;
  timestampHeader: string | null;
  signatureHeader: string | null;
  method: string;
  pathAndQuery: string;
  rawBody: string;
}) {
  if (!secret || !timestampHeader || !signatureHeader) {
    return { ok: false, reason: 'missing_credentials' };
  }
  const tsNum = Number(String(timestampHeader).trim());
  if (!Number.isFinite(tsNum) || tsNum <= 0) {
    return { ok: false, reason: 'invalid_timestamp' };
  }
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - tsNum) > MAX_SKEW_SECONDS) {
    return { ok: false, reason: 'timestamp_expired' };
  }

  const bodyHash = createHash('sha256').update(rawBody || '', 'utf8').digest('hex');
  const message = `${String(timestampHeader).trim()}.${method.toUpperCase()}.${pathAndQuery}.${bodyHash}`;
  const expected = createHmac('sha256', secret).update(message).digest('hex');
  const provided = String(signatureHeader).trim().replace(/^sha256=/i, '');
  if (provided.length !== expected.length) {
    return { ok: false, reason: 'signature_mismatch' };
  }
  const match = timingSafeEqual(Buffer.from(provided, 'utf8'), Buffer.from(expected, 'utf8'));
  return match ? { ok: true } : { ok: false, reason: 'signature_mismatch' };
}

const ACTION_PATHS: Record<string, string> = {
  reservar: 'reservas-acompanamiento/prepagada',
  consultar: 'reservas-acompanamiento/consultar-operacion',
  listar: 'reservas-acompanamiento/listar',
  reprogramar: 'reservas-acompanamiento/reprogramar',
  cancelar: 'reservas-acompanamiento/cancelar',
  prestacion: 'reservas-acompanamiento/prestacion',
  sustituir: 'reservas-acompanamiento/sustituir',
  marcar_evento: 'reservas-acompanamiento/marcar-evento',
};

export const POST: APIRoute = async ({ request }) => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });

  const rawBody = await request.text();
  const url = new URL(request.url);
  const pathAndQuery = `${url.pathname}${url.search}`;
  const secret = (process.env.FORMACION_RESERVAS_HMAC_SECRET || '').trim();

  const authCheck = verifyFormacionRequest({
    secret,
    timestampHeader: request.headers.get('x-formacion-timestamp') || request.headers.get('x-timestamp'),
    signatureHeader: request.headers.get('x-formacion-signature') || request.headers.get('x-signature'),
    method: request.method,
    pathAndQuery,
    rawBody,
  });

  if (!authCheck.ok) {
    return json({ ok: false, error: authCheck.reason || 'unauthorized' }, 401);
  }

  if (!isKh11FlagEnabled('KH11_BOOKING_ENABLED')) {
    return json(
      {
        ok: false,
        code: 'kh11_booking_disabled',
        error: 'La agenda prepagada KH-11 permanece deshabilitada.',
      },
      409,
    );
  }

  let body: Record<string, any>;
  try {
    body = JSON.parse(rawBody);
  } catch {
    return json({ ok: false, error: 'invalid_json' }, 400);
  }

  const action = String(body.action || 'reservar').trim().toLowerCase();
  const strapiRoute = ACTION_PATHS[action];
  if (!strapiRoute) {
    return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
  }

  if ((action === 'reprogramar' || action === 'cancelar' || action === 'sustituir') && !String(body.codigo || body.documentId || '').trim()) {
    return json({ ok: false, code: 'missing_reservation_ref', error: 'codigo o documentId es obligatorio.' }, 400);
  }
  if (action === 'consultar' && !String(body.operacionId || body.operacion_id || body.codigo || '').trim()) {
    return json({ ok: false, code: 'missing_query_ref', error: 'operacionId o codigo es obligatorio para consultar.' }, 400);
  }
  if (action === 'listar' && !String(body.beneficiarioSubjectKey || body.beneficiario_subject_key || body.prestadorOperativoId || body.prestador_operativo_id || '').trim()) {
    return json({ ok: false, code: 'missing_filter_scope', error: 'beneficiarioSubjectKey o prestadorOperativoId requerido para listar.' }, 400);
  }

  try {
    const res = await fetch(`${STRAPI_URL}/api/${strapiRoute}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(STRAPI_TOKEN ? { Authorization: `Bearer ${STRAPI_TOKEN}` } : {}),
      },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
    const text = await res.text().catch(() => '');
    let parsed: unknown = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      parsed = { ok: false, error: 'invalid_upstream_response' };
    }
    return json(parsed, res.status);
  } catch (err: any) {
    return json({ ok: false, error: err?.message || 'upstream_error' }, 502);
  }
};
