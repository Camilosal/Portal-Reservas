import { createHmac, randomBytes } from 'node:crypto';
import { isKh11FlagEnabled } from './kh11-commerce-core.mjs';
import {
  assertFormacionResourceEligibleForCheckout,
  buildOutboxEventForFormacion,
  buildOutboxEventsFromSnapshot as buildV2EventsFromSnapshot,
  deliverFormacionOutboxPayload,
  extractFormacionTarget,
  signFormacionCanonical,
  type FormacionDeliveryOutcome,
  type FormacionOutboxEventPayload,
  type FormacionTarget,
} from './formacion-outbox-core.mjs';
import { strapiAction } from './strapi';

export {
  assertFormacionResourceEligibleForCheckout,
  buildOutboxEventForFormacion,
  deliverFormacionOutboxPayload,
  extractFormacionTarget,
  signFormacionCanonical,
  type FormacionDeliveryOutcome,
  type FormacionOutboxEventPayload,
  type FormacionTarget,
};

export function buildFormacionSsoUrl(input: {
  email: string;
  nombre: string;
  reservasUserId?: string | null;
  reservasClienteId?: string | null;
  rol?: string | null;
  aliadoId?: string | null;
  redirectTo?: string;
}): string {
  const publicUrl = (process.env.FORMACION_PUBLIC_URL || 'https://formacion.iwage.co').replace(/\/+$/, '');
  const secret = (process.env.FORMACION_RESERVAS_SSO_SECRET || '').trim();
  const redirectTo = input.redirectTo || '/mi-aprendizaje';
  if (!secret || !input.email) {
    return `${publicUrl}${redirectTo}`;
  }

  const payloadObj = {
    email: input.email.trim().toLowerCase(),
    nombre: (input.nombre || '').trim() || input.email.split('@')[0],
    nonce: randomBytes(12).toString('hex'),
    source: 'reservas',
    reservasUserId: input.reservasUserId || null,
    reservasClienteId: input.reservasClienteId || null,
    ...(input.rol ? { rol: input.rol } : {}),
    ...(input.aliadoId ? { aliadoId: input.aliadoId } : {}),
    redirectTo,
    exp: Math.floor(Date.now() / 1000) + 60,
  };
  const encoded = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64url');
  const sig = createHmac('sha256', secret).update(encoded).digest('base64url');
  return `${publicUrl}/auth/sso?source=reservas&payload=${encodeURIComponent(encoded)}&sig=${encodeURIComponent(sig)}`;
}

async function enqueueAndDeliverOutboxPayload(input: {
  payload: Record<string, any>;
  transactionId?: string | null;
  amountInCents?: number | null;
  currency?: string | null;
  environment?: 'test' | 'prod';
  paymentDocumentId?: string | null;
}): Promise<{ dispatched: boolean; persistedOutbox?: boolean; status?: number; reason?: string }> {
  const { payload } = input;
  let outboxDocId: string | null = null;
  let claimToken: string | null = null;
  try {
    const enq = await strapiAction<{
      ok: boolean;
      eventDocumentId: string;
      deliveryStatus: string;
      claimToken: string | null;
    }>('pago-eventos/enqueue-formacion', 'POST', {
      eventId: payload.eventId,
      reference: payload.reference,
      eventType: payload.eventType,
      transactionId: input.transactionId || null,
      amountInCents: input.amountInCents ?? payload.amountInCents ?? 0,
      currency: input.currency || payload.currency || 'COP',
      environment: input.environment || 'test',
      paymentDocumentId: input.paymentDocumentId || null,
      eventPayload: payload,
      claimImmediate: true,
    });
    outboxDocId = enq?.eventDocumentId || null;
    claimToken = enq?.claimToken || null;
    if (enq?.deliveryStatus === 'delivered') {
      return { dispatched: true, persistedOutbox: true, status: 200 };
    }
  } catch (err: any) {
    console.warn('[formacion-outbox] No se pudo encolar en pago_eventos; intentando envío directo:', err?.message || err);
  }

  const delivery = await deliverFormacionOutboxPayload(payload);

  if (outboxDocId && claimToken) {
    await strapiAction('pago-eventos/complete-delivery', 'POST', {
      eventDocumentId: outboxDocId,
      claimToken,
      delivery: {
        classification: delivery.classification,
        status: delivery.status,
        error: delivery.error,
        retryAfterMs: delivery.retryAfterMs,
        paymentStatus: delivery.paymentStatus,
      },
    }).catch((err: any) => {
      console.warn('[formacion-outbox] Falló complete-delivery; el lease liberará para reintento:', err?.message || err);
    });
  }

  return {
    dispatched: delivery.ok,
    persistedOutbox: Boolean(outboxDocId),
    status: delivery.status || undefined,
    reason: delivery.error || undefined,
  };
}

export async function dispatchFormacionEnrollment(input: {
  eventType: 'enrollment.paid' | 'enrollment.cancelled' | 'enrollment.refunded' | 'grant.activated' | 'grant.revoked' | 'grant.expired';
  reference: string;
  identityVersion?: 'legacy' | 'v2';
  lineId?: string;
  componentId?: string;
  beneficiaryId?: string;
  transactionId?: string | null;
  recurso: any;
  cliente: { email?: string | null; nombre?: string | null; telefono?: string | null; documentId?: string | null; reservasUserId?: string | null };
  origenActivacion?: 'pago_reservas' | 'codigo_bono' | 'gratis';
  amountInCents?: number | null;
  currency?: string | null;
  paymentDocumentId?: string | null;
  environment?: 'test' | 'prod';
}): Promise<{ dispatched: boolean; persistedOutbox?: boolean; skipped?: boolean; status?: number; reason?: string }> {
  if (input.identityVersion === 'v2' && !isKh11FlagEnabled('KH11_OUTBOX_V2_ENABLED')) {
    throw new Error('El flujo de Formación v2 permanece deshabilitado hasta integrar el receptor y la recuperación durable');
  }
  const payload = buildOutboxEventForFormacion(input);
  if (!payload) {
    return { dispatched: false, skipped: true, reason: 'not_formacion_resource_or_missing_email' };
  }

  return enqueueAndDeliverOutboxPayload({
    payload,
    transactionId: input.transactionId,
    amountInCents: input.amountInCents,
    currency: input.currency,
    environment: input.environment,
    paymentDocumentId: input.paymentDocumentId,
  });
}

export async function dispatchFormacionSnapshotEvents(input: {
  eventType: 'enrollment.paid' | 'enrollment.cancelled' | 'enrollment.refunded' | 'grant.activated' | 'grant.revoked' | 'grant.expired';
  orden: Record<string, any> | null | undefined;
  reference: string;
  transactionId?: string | null;
  cliente: { email?: string | null; nombre?: string | null; telefono?: string | null; documentId?: string | null; reservasUserId?: string | null };
  origenActivacion?: 'pago_reservas' | 'codigo_bono' | 'gratis' | 'paquete';
  paymentDocumentId?: string | null;
  environment?: 'test' | 'prod';
}): Promise<{ dispatchedCount: number; skipped?: boolean; reason?: string; outcomes: Array<Record<string, any>> }> {
  if (!isKh11FlagEnabled('KH11_OUTBOX_V2_ENABLED')) {
    return { dispatchedCount: 0, skipped: true, reason: 'v2_disabled', outcomes: [] };
  }
  const snapshot = input.orden?.metadata?.kh11_snapshot;
  if (!snapshot) {
    return { dispatchedCount: 0, skipped: true, reason: 'no_kh11_snapshot', outcomes: [] };
  }

  const events = buildV2EventsFromSnapshot({
    snapshot,
    ordenCodigo: input.orden?.codigo || input.reference,
    eventType: input.eventType,
    origenActivacion: input.origenActivacion || 'pago_reservas',
    cliente: input.cliente,
  });

  if (events.length === 0) {
    return { dispatchedCount: 0, skipped: true, reason: 'empty_v2_events', outcomes: [] };
  }

  const outcomes: Array<Record<string, any>> = [];
  let dispatchedCount = 0;
  for (const payload of events) {
    const res = await enqueueAndDeliverOutboxPayload({
      payload,
      transactionId: input.transactionId,
      amountInCents: payload.amountInCents,
      currency: payload.currency,
      environment: input.environment,
      paymentDocumentId: input.paymentDocumentId,
    });
    if (res.dispatched) dispatchedCount += 1;
    outcomes.push({ eventId: payload.eventId, ...res });
  }

  return { dispatchedCount, outcomes };
}

export interface CursoFormacionResumen {
  matriculaCodigo: string;
  estado: string;
  origenActivacion: string | null;
  progresoPct: number;
  qrToken: string | null;
  asistenciaConfirmadaAt: string | null;
  programa: {
    slug: string;
    titulo: string;
    subtitulo: string | null;
    modalidad: string;
    nivel: string;
    horasCertificadas: number | null;
    certificable: boolean;
    marcaNombre: string;
    portadaUrl?: string | null;
    categoria: {
      slug: string;
      nombre: string;
      nombreCorto: string;
      icono: string;
    } | null;
    firstLessonSlug: string | null;
    firstLessonTitulo: string | null;
  };
  edicion: {
    codigo: string;
    titulo: string | null;
    horarioTexto: string | null;
    ubicacion: string | null;
  } | null;
  certificado: {
    codigoVerificacion: string;
    emitidoAt: string | null;
  } | null;
}

export interface ProgramaFormacionRecomendado {
  slug: string;
  titulo: string;
  descripcionCorta: string | null;
  modalidad: string;
  requierePago: boolean;
  precioCop: number | null;
  marcaNombre: string;
  portadaUrl?: string | null;
  categoria: {
    slug: string;
    nombre: string;
    nombreCorto: string;
    icono: string;
  } | null;
}

export interface BibliotecaItemFormacion {
  recursoDocumentId: string;
  recursoSlug: string;
  titulo: string;
  subtitulo: string | null;
  resumen?: string | null;
  portadaUrl?: string | null;
  categoriaSlug?: string | null;
  categoriaNombre?: string | null;
  tipoRecurso: string;
  presentacion?: string;
  modalidadEntrega: string;
  licenciaActual: string | null;
  marcaNombre: string;
  programaSlug: string | null;
  accesoVigente: boolean;
  actualizacionDisponible?: boolean;
  ultimaVersionPublicada?: string | null;
  qrToken?: string | null;
  asistenciaConfirmadaAt?: string | null;
  edicion?: {
    codigo: string;
    titulo: string;
    tipoEvento: string;
    modalidad: string;
    estado: string;
    fechaInicio: string | null;
    fechaFin: string | null;
    horarioTexto: string | null;
    ubicacion: string | null;
  } | null;
  origenes: Array<{
    grantCodigo: string;
    estado: string;
    activoVigente: boolean;
    origenActivacion: string;
    referenciaExterna: string | null;
    ofertaCodigo: string | null;
    versionInicial: string | null;
    versionScope: string;
    licenciaSnapshot: string | null;
    otorgadoAt: string;
    expiraAt: string | null;
    revocadoAt: string | null;
  }>;
  versionesAccesibles: Array<{
    semver: string;
    tituloVersion: string | null;
    estado: string;
    esVigente: boolean;
    activos: Array<{
      assetKey: string;
      titulo: string;
      formato: string;
      downloadUrl: string | null;
    }>;
  }>;
}

async function callFormacionSignedGet(pathAndQuery: string): Promise<{ ok: boolean; status: number; json: any; error?: string }> {
  const baseUrl = (process.env.FORMACION_API_URL || '').trim().replace(/\/+$/, '');
  const secret = (process.env.FORMACION_RESERVAS_HMAC_SECRET || '').trim();

  if (!baseUrl || !secret) {
    return { ok: false, status: 0, json: null, error: 'Integración de formación no configurada' };
  }

  const { timestamp, signature } = signFormacionCanonical({
    secret,
    method: 'GET',
    pathAndQuery,
    rawBody: '',
  });

  try {
    const res = await fetch(`${baseUrl}${pathAndQuery}`, {
      method: 'GET',
      headers: {
        'x-formacion-timestamp': timestamp,
        'x-formacion-signature': signature,
      },
      signal: AbortSignal.timeout(8000),
    });
    const json = await res.json().catch(() => ({}));
    if (!res.ok || !json?.ok) {
      return { ok: false, status: res.status, json, error: json?.error || `HTTP ${res.status}` };
    }
    return { ok: true, status: res.status, json };
  } catch (err: any) {
    return { ok: false, status: 0, json: null, error: err?.message || 'Error conectando con Formación Hub' };
  }
}

export async function fetchMisCursosFormacion(email: string): Promise<{
  ok: boolean;
  matriculas: CursoFormacionResumen[];
  recomendados: ProgramaFormacionRecomendado[];
  error?: string;
}> {
  const cleanEmail = (email || '').trim().toLowerCase();
  if (!cleanEmail) {
    return { ok: false, matriculas: [], recomendados: [], error: 'Email requerido' };
  }

  const res = await callFormacionSignedGet(
    `/api/integrations/reservas/mis-cursos?email=${encodeURIComponent(cleanEmail)}`,
  );
  if (!res.ok) {
    return { ok: false, matriculas: [], recomendados: [], error: res.error };
  }
  return {
    ok: true,
    matriculas: Array.isArray(res.json.matriculas) ? res.json.matriculas : [],
    recomendados: Array.isArray(res.json.recomendados) ? res.json.recomendados : [],
  };
}

export async function fetchMiBibliotecaFormacion(input: {
  email?: string | null;
  subjectKey?: string | null;
}): Promise<{
  ok: boolean;
  subjectKey: string | null;
  items: BibliotecaItemFormacion[];
  grantsCount: number;
  error?: string;
}> {
  const cleanEmail = (input.email || '').trim().toLowerCase();
  const cleanSubjectKey = (input.subjectKey || '').trim();
  const params = new URLSearchParams();
  if (cleanSubjectKey) params.set('subjectKey', cleanSubjectKey);
  if (cleanEmail) params.set('email', cleanEmail);

  if (!cleanSubjectKey && !cleanEmail) {
    return { ok: false, subjectKey: null, items: [], grantsCount: 0, error: 'Identidad requerida' };
  }

  const res = await callFormacionSignedGet(`/api/integrations/reservas/mi-biblioteca?${params.toString()}`);
  if (!res.ok) {
    return { ok: false, subjectKey: null, items: [], grantsCount: 0, error: res.error };
  }
  return {
    ok: true,
    subjectKey: res.json.subjectKey || null,
    items: Array.isArray(res.json.items) ? res.json.items : [],
    grantsCount: Number(res.json.grantsCount || 0),
  };
}
