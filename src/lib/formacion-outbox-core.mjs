import { createHash, createHmac } from 'node:crypto';

export function extractFormacionTarget(recurso) {
  const meta = recurso?.metadata;
  if (!meta || typeof meta !== 'object') return null;
  const programaSlug = typeof meta.formacion_slug === 'string' ? meta.formacion_slug.trim() : '';
  const programaDocumentId = typeof meta.formacion_programa_id === 'string' ? meta.formacion_programa_id.trim() : null;
  const recursoSlug = typeof meta.formacion_recurso_slug === 'string' ? meta.formacion_recurso_slug.trim() : null;
  const recursoDocumentId = typeof meta.formacion_recurso_id === 'string' ? meta.formacion_recurso_id.trim() : null;
  if (!programaSlug && !programaDocumentId && !recursoSlug && !recursoDocumentId) return null;

  return {
    programaSlug: programaSlug || recursoSlug || '',
    programaDocumentId: programaDocumentId || null,
    recursoSlug: recursoSlug || programaSlug || null,
    recursoDocumentId: recursoDocumentId || null,
    offerCode: typeof meta.formacion_offer_code === 'string' ? meta.formacion_offer_code.trim() : null,
    edicionCodigo: typeof meta.formacion_edicion_codigo === 'string' ? meta.formacion_edicion_codigo.trim() : null,
    edicionDocumentId: typeof meta.formacion_edicion_id === 'string' ? meta.formacion_edicion_id.trim() : null,
    tipoEvento: typeof meta.formacion_tipo_evento === 'string' ? meta.formacion_tipo_evento.trim() : null,
    releaseReady: typeof meta.formacion_release_ready === 'boolean' ? meta.formacion_release_ready : null,
    disponibilidadComercial:
      typeof meta.formacion_disponibilidad_comercial === 'string'
        ? meta.formacion_disponibilidad_comercial.trim()
        : null,
  };
}

/**
 * Impide que cualquier ruta directa en app_reservas venda un recurso de Iwagé Conocimiento
 * en preventa o sin release_readiness aprobado en backend (Sección 5.3 / AJ-06).
 */
export function assertFormacionResourceEligibleForCheckout(recurso) {
  const target = extractFormacionTarget(recurso);
  if (!target) {
    return { eligible: true, status: 200 };
  }
  if (target.disponibilidadComercial === 'preventa') {
    return {
      eligible: false,
      status: 409,
      code: 'presale_disabled_v1',
      error: 'La preventa de recursos de Formación no está habilitada en esta versión.',
    };
  }
  if (
    target.releaseReady === false ||
    recurso?.activo === false ||
    (recurso?.estado_publicacion && recurso.estado_publicacion !== 'publicado')
  ) {
    return {
      eligible: false,
      status: 409,
      code: 'resource_not_ready',
      error: 'Este recurso de Iwagé Conocimiento aún no está habilitado para adquisición.',
    };
  }
  return { eligible: true, status: 200 };
}

export function signFormacionCanonical({ secret, timestamp, method, pathAndQuery, rawBody }) {
  const ts = String(timestamp ?? Math.floor(Date.now() / 1000));
  const bodyHash = createHash('sha256').update(rawBody || '', 'utf8').digest('hex');
  const message = `${ts}.${method.toUpperCase()}.${pathAndQuery}.${bodyHash}`;
  const signature = createHmac('sha256', secret).update(message).digest('hex');
  return { timestamp: ts, signature };
}

export function normalizeFormacionGrantEventType(eventType) {
  switch (eventType) {
    case 'enrollment.paid':
    case 'grant.activated':
      return 'grant.activated';
    case 'enrollment.refunded':
    case 'enrollment.cancelled':
    case 'grant.revoked':
      return 'grant.revoked';
    case 'grant.expired':
      return 'grant.expired';
    default:
      return eventType;
  }
}

export function buildOutboxEventForFormacion(input) {
  const target = extractFormacionTarget(input.recurso);
  const email = (input.cliente?.email || '').trim().toLowerCase();
  if (!target || !email) return null;

  const normalizedType = normalizeFormacionGrantEventType(input.eventType);
  const targetSlug = target.recursoSlug || target.programaSlug || target.recursoDocumentId || target.programaDocumentId || '';
  // La identidad v2 solo se utiliza cuando el nuevo contrato proporciona todas sus dimensiones.
  // Los eventos legacy conservan exactamente su identidad anterior para no duplicar reintentos.
  if (input.identityVersion === 'v2') {
    const dimensions = [input.reference, input.lineId, input.componentId, input.beneficiaryId, normalizedType, targetSlug];
    if (dimensions.some((value) => typeof value !== 'string' || !value.trim())) return null;
    const digestV2 = createHash('sha256')
      .update(JSON.stringify(['formacion-event-v2', ...dimensions.map((value) => value.trim())]))
      .digest('hex');
    return {
      ...buildOutboxEventForFormacion({ ...input, identityVersion: undefined }),
      eventId: `res_v2_${digestV2}`,
    };
  }
  if (input.identityVersion && input.identityVersion !== 'legacy') return null;
  const digest = createHash('sha256')
    .update([input.reference, input.transactionId || '', normalizedType, targetSlug].join(':'))
    .digest('hex');

  return {
    eventId: `res_${digest}`,
    eventType: normalizedType,
    occurredAt: input.occurredAt || new Date().toISOString(),
    origenActivacion: input.origenActivacion || 'pago_reservas',
    reference: input.reference,
    ...(target.offerCode ? { offerCode: target.offerCode } : {}),
    ...(Number.isFinite(Number(input.amountInCents)) && Number(input.amountInCents) > 0
      ? { amountInCents: Math.round(Number(input.amountInCents)) }
      : {}),
    ...(input.currency ? { currency: String(input.currency).trim().toUpperCase() } : {}),
    recursos: [
      {
        ...(target.recursoSlug ? { recursoSlug: target.recursoSlug } : {}),
        ...(target.recursoDocumentId ? { recursoDocumentId: target.recursoDocumentId } : {}),
        ...(target.programaSlug ? { programaSlug: target.programaSlug } : {}),
        ...(target.programaDocumentId ? { programaDocumentId: target.programaDocumentId } : {}),
        ...(target.edicionCodigo ? { edicionCodigo: target.edicionCodigo } : {}),
        ...(target.edicionDocumentId ? { edicionDocumentId: target.edicionDocumentId } : {}),
        ...(target.offerCode ? { offerCode: target.offerCode } : {}),
        ...(input.reservaSlot ? { slot: input.reservaSlot } : {}),
      },
    ],
    cliente: {
      email,
      nombre: input.cliente?.nombre || email.split('@')[0],
      telefono: input.cliente?.telefono || null,
      reservasUserId: input.cliente?.reservasUserId || null,
      reservasClienteId: input.cliente?.documentId || null,
    },
  };
}

export async function deliverFormacionOutboxPayload(payload, options = {}) {
  const baseUrl = (options.baseUrl ?? process.env.FORMACION_API_URL ?? '').trim().replace(/\/+$/, '');
  const secret = (options.secret ?? process.env.FORMACION_RESERVAS_HMAC_SECRET ?? '').trim();
  const fetchFn = options.fetchImpl || fetch;

  if (!baseUrl || !secret) {
    return {
      ok: false,
      classification: 'retryable',
      status: 0,
      error: 'missing_formacion_config',
      retryAfterMs: null,
      paymentStatus: null,
    };
  }

  const pathAndQuery = '/api/integrations/reservas/access-grant';
  const rawBody = JSON.stringify(payload);
  const { timestamp, signature } = signFormacionCanonical({
    secret,
    method: 'POST',
    pathAndQuery,
    rawBody,
  });

  try {
    const res = await fetchFn(`${baseUrl}${pathAndQuery}`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-formacion-timestamp': timestamp,
        'x-formacion-signature': signature,
      },
      body: rawBody,
      signal: AbortSignal.timeout(8000),
    });
    const body = await res.json().catch(() => null);
    if (res.ok && body?.reviewRequired) {
      return {
        ok: true,
        classification: 'review_required',
        status: res.status,
        error: String(body.reason || 'review_required').slice(0, 100),
        retryAfterMs: null,
        paymentStatus: payload.eventType,
      };
    }
    if (res.ok) {
      return {
        ok: true,
        classification: 'accepted',
        status: res.status,
        error: null,
        retryAfterMs: null,
        paymentStatus: payload.eventType,
      };
    }
    if (res.status === 429 || res.status >= 500) {
      return {
        ok: false,
        classification: 'retryable',
        status: res.status,
        error: `http_${res.status}`,
        retryAfterMs: null,
        paymentStatus: payload.eventType,
      };
    }
    if ([400, 404, 409, 422].includes(res.status)) {
      return {
        ok: false,
        classification: 'review_required',
        status: res.status,
        error: String(body?.error || body?.code || `http_${res.status}`).slice(0, 100),
        retryAfterMs: null,
        paymentStatus: payload.eventType,
      };
    }
    return {
      ok: false,
      classification: 'integration_error',
      status: res.status,
      error: `http_${res.status}`,
      retryAfterMs: null,
      paymentStatus: payload.eventType,
    };
  } catch (err) {
    return {
      ok: false,
      classification: 'retryable',
      status: 0,
      error: String(err?.message || 'network_error').slice(0, 100),
      retryAfterMs: null,
      paymentStatus: payload.eventType,
    };
  }
}

/**
 * Construye eventos v2 deterministas por línea/componente/beneficiario a partir de un snapshot persistido.
 * No envía ni persiste en outbox directamente; el despacho v2 sigue gobernado por el guard de entrega.
 */
export function buildOutboxEventsFromSnapshot({
  snapshot,
  ordenCodigo,
  eventType = 'grant.activated',
  cliente = {},
  origenActivacion = 'pago_reservas',
  occurredAt,
}) {
  if (!snapshot || !Array.isArray(snapshot.lineas) || !ordenCodigo) return [];
  const email = String(cliente?.email || '').trim().toLowerCase();
  if (!email) return [];

  const normalizedType = normalizeFormacionGrantEventType(eventType);
  const currency = String(snapshot.moneda || 'COP').trim().toUpperCase();
  const politicasRef =
    snapshot?.politicas_ref && typeof snapshot.politicas_ref === 'object' ? snapshot.politicas_ref : {};
  const isRoutePackage =
    politicasRef.es_paquete_ruta === true || politicasRef.origen === 'paquete_ruta';
  const effectiveOrigin =
    isRoutePackage && (!origenActivacion || origenActivacion === 'pago_reservas')
      ? 'paquete'
      : origenActivacion || 'pago_reservas';
  const events = [];

  for (const linea of snapshot.lineas) {
    const lineaId = String(linea?.linea_id || '').trim();
    const offerCode = typeof linea?.oferta_codigo === 'string' ? linea.oferta_codigo.trim() : null;
    for (const comp of Array.isArray(linea?.componentes) ? linea.componentes : []) {
      const componenteId = String(comp?.componente_id || '').trim();
      const beneficiaryId = String(comp?.beneficiario_subject_key || '').trim();
      const targetSlug = String(comp?.recurso_slug || comp?.recurso_id || '').trim();
      if (!lineaId || !componenteId || !beneficiaryId || !targetSlug) continue;

      const dimensions = [ordenCodigo, lineaId, componenteId, beneficiaryId, normalizedType, targetSlug];
      const digestV2 = createHash('sha256')
        .update(JSON.stringify(['formacion-event-v2', ...dimensions.map((v) => String(v).trim())]))
        .digest('hex');

      const amountInCents = Number.isInteger(comp.total_minor) ? comp.total_minor : 0;
      const precioUnitarioMinor = Number.isInteger(comp.precio_unitario_minor)
        ? comp.precio_unitario_minor
        : amountInCents;
      const descuentoMinor = Number.isInteger(comp.descuento_minor) ? comp.descuento_minor : 0;

      events.push({
        schemaVersion: 'kh11.event.v2',
        identityVersion: 'v2',
        eventId: `res_v2_${digestV2}`,
        eventType: normalizedType,
        occurredAt: occurredAt || new Date().toISOString(),
        origenActivacion: effectiveOrigin,
        ...(isRoutePackage ? { isRoutePackage: true } : {}),
        ...(politicasRef.paquete_ruta_slug
          ? { paqueteRutaSlug: String(politicasRef.paquete_ruta_slug).trim() }
          : {}),
        ...(politicasRef.paquete_codigo ? { paqueteCodigo: String(politicasRef.paquete_codigo).trim() } : {}),
        reference: String(ordenCodigo).trim(),
        snapshotId: snapshot.snapshot_id || null,
        snapshotTotalMinor: snapshot.total_minor ?? null,
        lineaId,
        componenteId,
        tipoComponente: comp.tipo_componente || 'contenido',
        beneficiarioSubjectKey: beneficiaryId,
        skuId: comp.sku_id || null,
        skuRevision: comp.sku_revision ?? 1,
        cantidadComercial: comp.cantidad_comercial ?? 1,
        participantes: comp.participantes ?? 1,
        unidadesPrestacion: comp.unidades_prestacion ?? 0,
        autorizadoMontoCero: comp.autorizado_monto_cero === true,
        precioUnitarioMinor,
        descuentoMinor,
        amountInCents,
        currency,
        ...(offerCode ? { offerCode } : {}),
        recursos: [
          {
            ...(comp.recurso_slug ? { recursoSlug: comp.recurso_slug } : {}),
            ...(comp.recurso_id ? { recursoDocumentId: comp.recurso_id } : {}),
            ...(offerCode ? { offerCode } : {}),
            lineaId,
            componenteId,
            beneficiarioSubjectKey: beneficiaryId,
            precioUnitarioMinor,
            descuentoMinor,
            amountInCents,
            autorizadoMontoCero: comp.autorizado_monto_cero === true,
          },
        ],
        cliente: {
          email,
          nombre: cliente?.nombre || email.split('@')[0],
          telefono: cliente?.telefono || null,
          reservasUserId: cliente?.reservasUserId || null,
          reservasClienteId: cliente?.documentId || null,
        },
      });
    }
  }

  return events;
}
