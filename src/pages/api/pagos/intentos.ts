import type { APIRoute } from 'astro';
import { createWompiCheckout, getWompiConfig, isWompiConfigured, isWompiOnlineEnabled } from '../../../lib/wompi';
import { strapiCreate, strapiFetch, strapiUpdate } from '../../../lib/strapi';
import { isReferenceForIdempotencyKey, paymentIntentFingerprint, resolveAllowedReturnUrl, verifyServiceRequestSignature } from '../../../lib/payment-intents';

function response(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function isRecord(value: unknown): value is Record<string, any> {
  return Boolean(value && typeof value === 'object' && !Array.isArray(value));
}

async function findByIdempotencyKey(key: string): Promise<any | null> {
  const result = await strapiFetch<Record<string, any>>('pagos', {
    filters: { idempotency_key: { $eq: key } },
    pagination: { page: 1, pageSize: 1 },
  });
  return result.data[0] ?? null;
}

function checkoutUrlFrom(payment: any): string | null {
  const stored = payment?.datos_transaccion?.checkout;
  return typeof stored?.checkout_url === 'string' ? stored.checkout_url : null;
}

export const POST: APIRoute = async ({ request }) => {
  const serviceSecret = process.env.IWAGRANJA_PAYMENT_API_SECRET?.trim();
  if (!serviceSecret) return response({ error: 'El canal de pagos de BioCorral no está habilitado.' }, 503);

  const rawBody = await request.text();
  if (rawBody.length > 12_000) return response({ error: 'La solicitud excede el tamaño permitido.' }, 413);
  const timestamp = request.headers.get('x-iwagranja-timestamp');
  const signature = request.headers.get('x-iwagranja-signature');
  if (!verifyServiceRequestSignature({ rawBody, timestamp, signature, secret: serviceSecret })) {
    return response({ error: 'La solicitud entre servicios no pudo verificarse.' }, 401);
  }

  let body: unknown;
  try { body = JSON.parse(rawBody); } catch { return response({ error: 'JSON inválido.' }, 400); }
  if (!isRecord(body) || body.sourceApp !== 'iwagranja' || body.purpose !== 'subscription') {
    return response({ error: 'El origen o propósito del pago no es válido.' }, 400);
  }

  const idempotencyInput = typeof body.idempotencyKey === 'string' ? body.idempotencyKey.trim() : '';
  const reference = typeof body.reference === 'string' ? body.reference.trim() : '';
  const amountInCents = body.amountInCents;
  const currency = typeof body.currency === 'string' ? body.currency.trim().toUpperCase() : '';
  const description = typeof body.description === 'string' ? body.description.trim().slice(0, 160) : 'Suscripción BioCorral';
  if (!/^[a-zA-Z0-9:_-]{16,128}$/.test(idempotencyInput)) {
    return response({ error: 'La clave de idempotencia no es válida.' }, 400);
  }
  if (!/^IWG-[A-Za-z0-9-]{8,100}$/.test(reference)) {
    return response({ error: 'La referencia de suscripción no es válida.' }, 400);
  }
  if (!isReferenceForIdempotencyKey(reference, idempotencyInput)) {
    return response({ error: 'La referencia debe corresponder a la clave de idempotencia.' }, 400);
  }
  if (!Number.isSafeInteger(amountInCents) || amountInCents <= 0 || amountInCents % 100 !== 0 || currency !== 'COP') {
    return response({ error: 'El valor debe ser un monto positivo en pesos colombianos.' }, 400);
  }

  const configuredOrigins = (process.env.IWAGRANJA_RETURN_ORIGINS || 'https://biocorral.iwage.co')
    .split(',').map((origin) => origin.trim()).filter(Boolean);
  const returnUrl = resolveAllowedReturnUrl(body.returnUrl, configuredOrigins);
  if (!returnUrl) return response({ error: 'La dirección de retorno no está autorizada.' }, 400);

  const resultUrl = process.env.IWAGRANJA_PAYMENT_RESULT_URL?.trim() || '';
  const resultSecret = process.env.IWAGRANJA_PAYMENT_RESULT_SECRET?.trim() || '';
  let resultUrlParsed: URL | null = null;
  try { resultUrlParsed = new URL(resultUrl); } catch { /* validated below */ }
  if (!resultUrlParsed || !resultSecret || (resultUrlParsed.protocol !== 'https:' && process.env.NODE_ENV === 'production')) {
    return response({ error: 'La confirmación segura del pago aún no está configurada.' }, 503);
  }

  const wompiConfig = getWompiConfig();
  if (!isWompiOnlineEnabled()) {
    return response({ error: 'Los pagos en línea aún no están habilitados.' }, 503);
  }
  if (!isWompiConfigured(wompiConfig)) {
    return response({ error: 'El medio de pago no tiene llaves o secreto de eventos configurados.' }, 503);
  }

  const expiresAt = body.expiresAt == null ? null : String(body.expiresAt).trim();
  if (expiresAt && (Number.isNaN(Date.parse(expiresAt)) || Date.parse(expiresAt) <= Date.now())) {
    return response({ error: 'La fecha de expiración del pago no es válida.' }, 400);
  }
  const customer = isRecord(body.customer) ? body.customer : {};
  const customerEmail = typeof customer.email === 'string' ? customer.email.trim().slice(0, 160) || null : null;
  const customerName = typeof customer.fullName === 'string' ? customer.fullName.trim().slice(0, 160) || null : null;
  const customerPhone = typeof customer.phoneNumber === 'string' ? customer.phoneNumber.trim().slice(0, 40) || null : null;
  const amountCop = amountInCents / 100;
  const idempotencyKey = `iwagranja:${idempotencyInput}`;
  const fingerprint = paymentIntentFingerprint({
    sourceApp: 'iwagranja', purpose: 'subscription', reference, amountInCents, currency,
    description, returnUrl, expiresAt, customerEmail, customerName, customerPhone,
  });

  try {
    let payment = await findByIdempotencyKey(idempotencyKey);
    let created = false;
    if (payment && payment.intention_fingerprint !== fingerprint) {
      return response({ error: 'La clave ya se usó con datos diferentes.' }, 409);
    }
    if (!payment) {
      try {
        const createdPayment = await strapiCreate<Record<string, any>>('pagos', {
          source_app: 'iwagranja',
          purpose: 'subscription',
          idempotency_key: idempotencyKey,
          intention_fingerprint: fingerprint,
          reference_id: reference,
          return_url: returnUrl,
          environment: wompiConfig.sandbox ? 'test' : 'prod',
          result_delivery_status: 'pending',
          result_delivery_attempts: 0,
          pasarela: 'wompi',
          estado: 'creado',
          monto: amountCop,
          moneda: currency,
          datos_transaccion: { description },
        });
        payment = createdPayment.data;
        created = true;
      } catch (createError) {
        payment = await findByIdempotencyKey(idempotencyKey);
        if (!payment) throw createError;
        if (payment.intention_fingerprint !== fingerprint) {
          return response({ error: 'La clave ya se usó con datos diferentes.' }, 409);
        }
      }
    }

    if (payment.estado === 'aprobado') {
      return response({ intentId: payment.documentId, reference, status: 'approved', checkoutUrl: null, alreadyPaid: true });
    }
    if (!['creado', 'pendiente'].includes(String(payment.estado))) {
      return response({ error: 'Este intento ya terminó. Inicia una nueva solicitud de pago.' }, 409);
    }

    let checkoutUrl = checkoutUrlFrom(payment);
    if (!checkoutUrl) {
      const callbackUrl = `${(process.env.APP_URL || 'https://reservas.iwage.co').replace(/\/+$/, '')}/api/pagos/callback`;
      const checkout = createWompiCheckout({
        reference,
        amountCop,
        currency,
        redirectUrl: callbackUrl,
        expirationTime: expiresAt,
        customer: { email: customerEmail, fullName: customerName, phoneNumber: customerPhone },
      });
      checkoutUrl = checkout.checkout_url;
      const update = await strapiUpdate('pagos', payment.documentId, {
        estado: 'pendiente',
        pasarela: 'wompi',
        datos_transaccion: { ...(payment.datos_transaccion || {}), description, checkout },
      });
      payment = update.data ?? payment;
    }

    return response({
      intentId: payment.documentId,
      reference,
      status: payment.estado === 'aprobado' ? 'approved' : 'pending',
      checkoutUrl,
      amountInCents,
      currency,
      reused: !created,
    }, created ? 201 : 200);
  } catch (error: any) {
    console.error('[Pago IwaGranja] No se pudo crear/recuperar el intento:', error?.message || error);
    return response({ error: 'No pudimos preparar el pago. Puedes volver a intentarlo con la misma solicitud.' }, 503);
  }
};
