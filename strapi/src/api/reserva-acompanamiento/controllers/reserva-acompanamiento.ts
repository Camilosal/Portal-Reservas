import { createHash, randomBytes } from 'node:crypto';
import { factories } from '@strapi/strapi';

const RESERVA_ACOMP_UID: any = 'api::reserva-acompanamiento.reserva-acompanamiento';
const ACTIVE_STATES = ['confirmada', 'reprogramada'];
const CANCEL_STATES = new Set(['cancelada_beneficiario', 'cancelada_especialista', 'no_show']);
const VIRTUAL_MEETING_MODALITIES = new Set(['virtual', 'hibrido', 'hibrida']);
const JITSI_DEFAULT_BASE_URL = 'https://meet.jit.si';
const JITSI_SAFE_HASH =
  'config.startWithAudioMuted=true&config.startWithVideoMuted=true&config.disableDeepLinking=true&config.fileRecordingsEnabled=false&config.liveStreamingEnabled=false';
const MAX_PROVIDER_BUFFER_MS = 240 * 60_000;
const CONFLICT_PAGE_SIZE = 200;

function resolveJitsiBaseUrl(): string {
  const raw = cleanStr(process.env.KH11_MEETING_BASE_URL || JITSI_DEFAULT_BASE_URL).replace(/\/+$/, '');
  try {
    const parsed = new URL(raw);
    if (parsed.protocol === 'https:') {
      return `${parsed.origin}${parsed.pathname}`.replace(/\/+$/, '');
    }
  } catch {
    // fallback
  }
  return JITSI_DEFAULT_BASE_URL;
}

function buildOpaqueJitsiMeetingUrl(modalidadRaw: unknown): { provider: string | null; url: string | null } {
  const mod = cleanStr(modalidadRaw || 'virtual').toLowerCase();
  if (!VIRTUAL_MEETING_MODALITIES.has(mod)) {
    return { provider: null, url: null };
  }
  const baseUrl = resolveJitsiBaseUrl();
  const roomToken = `iwage-acomp-${randomBytes(16).toString('hex')}`;
  return {
    provider: 'jitsi',
    url: `${baseUrl}/${roomToken}#${JITSI_SAFE_HASH}`,
  };
}

function cleanStr(v: unknown): string {
  return typeof v === 'string' ? v.trim() : v == null ? '' : String(v).trim();
}

function generateCodigo(): string {
  return `RAC-${new Date().getUTCFullYear()}-${randomBytes(4).toString('hex').toUpperCase()}`;
}

function verifyReservationOwnership(
  rec: Record<string, any>,
  body: Record<string, any>,
): { ok: true } | { ok: false; status: number; code: string; error: string } {
  const beneficiarioSubjectKey = cleanStr(body.beneficiarioSubjectKey || body.beneficiario_subject_key);
  const derechoId = cleanStr(body.derechoId || body.derecho_id);
  if (beneficiarioSubjectKey && cleanStr(rec.beneficiario_subject_key) !== beneficiarioSubjectKey) {
    return {
      ok: false,
      status: 403,
      code: 'reservation_ownership_mismatch',
      error: 'La reserva no pertenece al beneficiario indicado.',
    };
  }
  if (derechoId && cleanStr(rec.derecho_id) !== derechoId) {
    return {
      ok: false,
      status: 403,
      code: 'reservation_entitlement_mismatch',
      error: 'La reserva no pertenece al derecho indicado.',
    };
  }
  return { ok: true };
}

function computeBookingPayloadHash(input: {
  derechoId: string;
  beneficiarioSubjectKey: string;
  prestadorOperativoId: string;
  recursoSlug: string;
  inicioIso: string;
  finIso: string;
}): string {
  return createHash('sha256')
    .update(
      JSON.stringify([
        input.derechoId,
        input.beneficiarioSubjectKey,
        input.prestadorOperativoId,
        input.recursoSlug,
        new Date(input.inicioIso).toISOString(),
        new Date(input.finIso).toISOString(),
      ]),
      'utf8',
    )
    .digest('hex');
}

function overlapsWithBuffers(
  aStartMs: number,
  aEndMs: number,
  aBufBefore: number,
  aBufAfter: number,
  bStartMs: number,
  bEndMs: number,
  bBufBefore: number,
  bBufAfter: number,
): boolean {
  const aWinStart = aStartMs - Math.max(0, aBufBefore) * 60_000;
  const aWinEnd = aEndMs + Math.max(0, aBufAfter) * 60_000;
  const bWinStart = bStartMs - Math.max(0, bBufBefore) * 60_000;
  const bWinEnd = bEndMs + Math.max(0, bBufAfter) * 60_000;
  return aWinStart < bWinEnd && aWinEnd > bWinStart;
}

/**
 * Consulta temporal indexada paginada sin tope arbitrario de 500 registros para detectar conflictos
 * entre todos los servicios, recursos y marcas del mismo prestador operativo.
 */
async function findOverlappingActiveReservation(
  strapi: any,
  input: {
    prestadorOperativoId: string;
    startMs: number;
    endMs: number;
    bufferAntesMin: number;
    bufferDespuesMin: number;
    excludeDocumentId?: string | null;
  },
): Promise<Record<string, any> | null> {
  const windowLowerIso = new Date(
    input.startMs - Math.max(0, input.bufferAntesMin) * 60_000 - MAX_PROVIDER_BUFFER_MS,
  ).toISOString();
  const windowUpperIso = new Date(
    input.endMs + Math.max(0, input.bufferDespuesMin) * 60_000 + MAX_PROVIDER_BUFFER_MS,
  ).toISOString();

  let start = 0;
  while (true) {
    const page = (await strapi.documents(RESERVA_ACOMP_UID).findMany({
      filters: {
        prestador_operativo_id: { $eq: input.prestadorOperativoId },
        estado: { $in: ACTIVE_STATES },
        inicio_iso: { $lt: windowUpperIso },
        fin_iso: { $gt: windowLowerIso },
      },
      sort: ['inicio_iso:asc'],
      start,
      limit: CONFLICT_PAGE_SIZE,
    })) as Array<Record<string, any>>;

    const conflict = page.find((ex) => {
      if (input.excludeDocumentId && ex.documentId === input.excludeDocumentId) return false;
      const exStart = Date.parse(cleanStr(ex.inicio_iso));
      const exEnd = Date.parse(cleanStr(ex.fin_iso));
      if (!Number.isFinite(exStart) || !Number.isFinite(exEnd)) return false;
      return overlapsWithBuffers(
        input.startMs,
        input.endMs,
        input.bufferAntesMin,
        input.bufferDespuesMin,
        exStart,
        exEnd,
        Number(ex.buffer_antes_min || 0),
        Number(ex.buffer_despues_min || 0),
      );
    });

    if (conflict) return conflict;
    if (page.length < CONFLICT_PAGE_SIZE) break;
    start += page.length;
  }

  return null;
}

function buildDurableBookingEvent(input: {
  eventType: string;
  codigo: string;
  documentId?: string | null;
  derechoId: string;
  beneficiarioSubjectKey: string;
  operacionId: string;
  prestadorOperativoId: string;
  prestadorSustitutoId?: string | null;
  recursoSlug: string;
  estado: string;
  versionMonotonica: number;
  inicioIso: string;
  finIso: string;
  meetingUrl?: string | null;
  motivo?: string | null;
  nowIso: string;
}) {
  const eventId = `bev_${createHash('sha256')
    .update(`${input.codigo}|${input.eventType}|${input.versionMonotonica}`, 'utf8')
    .digest('hex')
    .slice(0, 24)}`;

  return {
    eventId,
    schemaVersion: 'kh11.booking-event.v1',
    eventType: input.eventType,
    reservationCodigo: input.codigo,
    prestacionId: cleanStr(input.documentId) || input.codigo,
    derechoId: input.derechoId,
    beneficiarioSubjectKey: input.beneficiarioSubjectKey,
    operacionId: input.operacionId,
    prestadorOperativoId: input.prestadorOperativoId,
    ...(input.prestadorSustitutoId ? { prestadorSustitutoId: input.prestadorSustitutoId } : {}),
    recursoSlug: input.recursoSlug,
    estado: input.estado,
    versionMonotonica: input.versionMonotonica,
    inicioIso: input.inicioIso,
    finIso: input.finIso,
    meetingUrl: input.meetingUrl || null,
    ...(input.motivo ? { motivo: input.motivo } : {}),
    occurredAt: input.nowIso,
    deliveryStatus: 'pending',
    attempts: 0,
    lastError: null,
    deliveredAt: null,
  };
}

function appendOutboxEvent(
  existingRaw: unknown,
  nextEvent: Record<string, any>,
): Array<Record<string, any>> {
  const prev = Array.isArray(existingRaw) ? [...existingRaw] : [];
  if (prev.some((e) => cleanStr(e?.eventId) === cleanStr(nextEvent.eventId))) {
    return prev;
  }
  prev.push(nextEvent);
  return prev;
}

export default factories.createCoreController(RESERVA_ACOMP_UID, ({ strapi }) => ({
  async reservarPrepagada(ctx) {
    const body = (ctx.request.body || {}) as Record<string, any>;
    const operacionId = cleanStr(body.operacionId || body.operacion_id);
    const derechoId = cleanStr(body.derechoId || body.derecho_id);
    const beneficiarioSubjectKey = cleanStr(body.beneficiarioSubjectKey || body.beneficiario_subject_key);
    const prestadorOperativoId = cleanStr(body.prestadorOperativoId || body.prestador_operativo_id);
    const recursoSlug = cleanStr(body.recursoSlug || body.recurso_slug);
    const inicioIso = cleanStr(body.inicioIso || body.inicio_iso);
    const finIso = cleanStr(body.finIso || body.fin_iso);
    const expectedDurationMin = Number(body.expectedDurationMin ?? body.expected_duration_min ?? 0);
    const bufferAntesMin = Math.max(0, Math.round(Number(body.bufferAntesMin ?? body.buffer_antes_min ?? 0)));
    const bufferDespuesMin = Math.max(0, Math.round(Number(body.bufferDespuesMin ?? body.buffer_despues_min ?? 0)));
    const valorAtribuidoMinor = Math.max(
      0,
      Math.round(Number(body.valorEconomicoAtribuidoMinor ?? body.valor_economico_atribuido_minor ?? 0)),
    );
    const modalidad = cleanStr(body.modalidad || 'virtual').toLowerCase() || 'virtual';
    const meeting = buildOpaqueJitsiMeetingUrl(modalidad);

    const startMs = Date.parse(inicioIso);
    const endMs = Date.parse(finIso);
    if (
      !operacionId ||
      !derechoId ||
      !beneficiarioSubjectKey ||
      !prestadorOperativoId ||
      !recursoSlug ||
      !Number.isFinite(startMs) ||
      !Number.isFinite(endMs) ||
      endMs <= startMs
    ) {
      ctx.status = 400;
      ctx.body = {
        ok: false,
        code: 'invalid_prepaid_booking_payload',
        error: 'operacionId, derechoId, beneficiarioSubjectKey, prestadorOperativoId, recursoSlug e intervalo válido son obligatorios.',
      };
      return;
    }

    if (startMs <= Date.now()) {
      ctx.status = 422;
      ctx.body = {
        ok: false,
        code: 'booking_in_past',
        error: 'La franja solicitada debe estar en el futuro.',
      };
      return;
    }

    if (expectedDurationMin > 0 && Math.round((endMs - startMs) / 60_000) !== Math.round(expectedDurationMin)) {
      ctx.status = 422;
      ctx.body = {
        ok: false,
        code: 'invalid_booking_duration',
        error: 'La duración solicitada no coincide con la duración contratada.',
      };
      return;
    }

    const reqHash = computeBookingPayloadHash({
      derechoId,
      beneficiarioSubjectKey,
      prestadorOperativoId,
      recursoSlug,
      inicioIso,
      finIso,
    });

    const outcome = await strapi.db.transaction(async ({ trx }) => {
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`provider_agenda:${prestadorOperativoId}`]);
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`booking_op:${operacionId}`]);

      const existingOp = await strapi.documents(RESERVA_ACOMP_UID).findMany({
        filters: { operacion_id: { $eq: operacionId } },
        limit: 1,
      });
      if (existingOp.length > 0) {
        const rec: any = existingOp[0];
        if (rec.estado === 'cerrada_ausente') {
          return {
            ok: false,
            status: 409,
            code: 'operation_closed_absent',
            error: 'La operación fue cerrada definitivamente en reconciliación y no admite reserva tardía.',
          };
        }
        const existingHash = computeBookingPayloadHash({
          derechoId: cleanStr(rec.derecho_id),
          beneficiarioSubjectKey: cleanStr(rec.beneficiario_subject_key),
          prestadorOperativoId: cleanStr(rec.prestador_operativo_id),
          recursoSlug: cleanStr(rec.recurso_slug),
          inicioIso: cleanStr(rec.inicio_iso),
          finIso: cleanStr(rec.fin_iso),
        });
        if (existingHash !== reqHash) {
          return {
            ok: false,
            status: 409,
            code: 'operation_payload_conflict',
            error: 'La misma operacionId fue registrada previamente con datos distintos.',
          };
        }
        return {
          ok: true,
          status: 200,
          idempotentReplay: true,
          reservation: rec,
        };
      }

      const conflict = await findOverlappingActiveReservation(strapi, {
        prestadorOperativoId,
        startMs,
        endMs,
        bufferAntesMin,
        bufferDespuesMin,
      });

      if (conflict) {
        return {
          ok: false,
          status: 409,
          code: 'provider_slot_conflict',
          error: 'El prestador ya tiene una reserva activa en esa franja (incluso en otro servicio o marca).',
          conflictCodigo: (conflict as any).codigo,
        };
      }

      const codigo = cleanStr(body.codigo) || generateCodigo();
      const nowIso = new Date().toISOString();
      const normStart = new Date(startMs).toISOString();
      const normEnd = new Date(endMs).toISOString();
      const durableEvent = buildDurableBookingEvent({
        eventType: 'reserva.confirmada',
        codigo,
        derechoId,
        beneficiarioSubjectKey,
        operacionId,
        prestadorOperativoId,
        recursoSlug,
        estado: 'confirmada',
        versionMonotonica: 1,
        inicioIso: normStart,
        finIso: normEnd,
        meetingUrl: meeting.url,
        nowIso,
      });

      const created = await strapi.documents(RESERVA_ACOMP_UID).create({
        data: {
          codigo,
          operacion_id: operacionId,
          derecho_id: derechoId,
          beneficiario_subject_key: beneficiarioSubjectKey,
          prestador_operativo_id: prestadorOperativoId,
          recurso_slug: recursoSlug,
          sku_id: cleanStr(body.skuId || body.sku_id) || null,
          marca: cleanStr(body.marca) || null,
          orden_id: cleanStr(body.ordenId || body.orden_id) || null,
          linea_id: cleanStr(body.lineaId || body.linea_id) || null,
          componente_id: cleanStr(body.componenteId || body.componente_id) || null,
          aliado_reservas_id: cleanStr(body.aliadoReservasId || body.aliado_reservas_id) || null,
          autor_id: cleanStr(body.autorId || body.autor_id) || null,
          ...(Number.isInteger(Number(body.unidadConsumida ?? body.unidad_consumida)) &&
          Number(body.unidadConsumida ?? body.unidad_consumida) >= 1
            ? { unidad_consumida: Number(body.unidadConsumida ?? body.unidad_consumida) }
            : {}),
          fecha_compra_iso: cleanStr(body.fechaCompraIso || body.fecha_compra_iso) || null,
          politica_economica_json: body.politicaEconomicaJson || body.politica_economica_json || null,
          atribucion_economica_json: body.atribucionEconomicaJson || body.atribucion_economica_json || null,
          inicio_iso: normStart,
          fin_iso: normEnd,
          buffer_antes_min: bufferAntesMin,
          buffer_despues_min: bufferDespuesMin,
          zona_horaria: cleanStr(body.zonaHoraria || body.zona_horaria || 'America/Bogota'),
          modalidad,
          meeting_provider: meeting.provider,
          meeting_url: meeting.url,
          cobertura: 'derecho_preadquirido',
          importe_cobrar_minor: 0,
          valor_economico_atribuido_minor: valorAtribuidoMinor,
          moneda: 'COP',
          estado: 'confirmada',
          version_monotonica: 1,
          eventos_outbox_json: [durableEvent],
          metadata_json: body.metadataJson || null,
        } as any,
      });

      return {
        ok: true,
        status: 200,
        idempotentReplay: false,
        reservation: created,
        durableEvent,
      };
    });

    ctx.status = outcome.status || 200;
    ctx.body = outcome;
  },

  async consultarOperacion(ctx) {
    const body = (ctx.request.body || {}) as Record<string, any>;
    const operacionId = cleanStr(body.operacionId || body.operacion_id);
    const codigo = cleanStr(body.codigo);
    const cerrarSiAusente = Boolean(operacionId) && body.cerrarSiAusente === true;

    if (!operacionId && !codigo) {
      ctx.status = 400;
      ctx.body = { ok: false, error: 'operacionId o codigo requerido' };
      return;
    }

    const outcome = await strapi.db.transaction(async ({ trx }) => {
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`booking_op:${operacionId || codigo}`]);

      const found = await strapi.documents(RESERVA_ACOMP_UID).findMany({
        filters: operacionId ? { operacion_id: { $eq: operacionId } } : { codigo: { $eq: codigo } },
        limit: 1,
      });

      if (found.length > 0) {
        const rec: any = found[0];
        const ownerCheck = verifyReservationOwnership(rec, body);
        if (!ownerCheck.ok) {
          return { ...ownerCheck };
        }
        const status =
          rec.estado === 'cerrada_ausente'
            ? 'closed_absent'
            : ACTIVE_STATES.includes(rec.estado)
              ? 'confirmed'
              : rec.estado;
        return { ok: true, status: 200, queryStatus: status, reservation: rec };
      }

      if (!cerrarSiAusente) {
        return { ok: true, status: 200, queryStatus: 'not_found', reservation: null };
      }

      const nowIso = new Date().toISOString();
      const tombstone = await strapi.documents(RESERVA_ACOMP_UID).create({
        data: {
          codigo: generateCodigo(),
          operacion_id: operacionId,
          derecho_id: cleanStr(body.derechoId || 'reconciliacion'),
          beneficiario_subject_key: cleanStr(body.beneficiarioSubjectKey || 'reconciliacion'),
          prestador_operativo_id: cleanStr(body.prestadorOperativoId || 'reconciliacion'),
          recurso_slug: cleanStr(body.recursoSlug || 'reconciliacion'),
          inicio_iso: nowIso,
          fin_iso: nowIso,
          cobertura: 'derecho_preadquirido',
          importe_cobrar_minor: 0,
          estado: 'cerrada_ausente',
          version_monotonica: 1,
          motivo_cierre: cleanStr(body.motivo || 'Cierre definitivo por ausencia en reconciliación'),
        } as any,
      });

      return { ok: true, status: 200, queryStatus: 'closed_absent', tombstoneCreated: true, reservation: tombstone };
    });

    if (!outcome.ok) {
      ctx.status = outcome.status || 403;
      ctx.body = outcome;
      return;
    }

    const { status: httpStatus, queryStatus, ...rest } = outcome as Record<string, any>;
    ctx.status = httpStatus || 200;
    ctx.body = { ...rest, status: queryStatus };
  },

  async listar(ctx) {
    const body = (ctx.request.body || {}) as Record<string, any>;
    const beneficiarioSubjectKey = cleanStr(body.beneficiarioSubjectKey || body.beneficiario_subject_key);
    const prestadorOperativoId = cleanStr(body.prestadorOperativoId || body.prestador_operativo_id);
    const derechoId = cleanStr(body.derechoId || body.derecho_id);

    if (!beneficiarioSubjectKey && !prestadorOperativoId) {
      ctx.status = 400;
      ctx.body = {
        ok: false,
        code: 'missing_filter_scope',
        error: 'Se requiere beneficiarioSubjectKey o prestadorOperativoId para listar reservas.',
      };
      return;
    }

    const filters: Record<string, any> = {
      estado: { $ne: 'cerrada_ausente' },
    };
    if (beneficiarioSubjectKey) filters.beneficiario_subject_key = { $eq: beneficiarioSubjectKey };
    if (prestadorOperativoId) filters.prestador_operativo_id = { $eq: prestadorOperativoId };
    if (derechoId) filters.derecho_id = { $eq: derechoId };

    const reservations: Array<Record<string, any>> = [];
    let start = 0;
    while (true) {
      const page = (await strapi.documents(RESERVA_ACOMP_UID).findMany({
        filters,
        sort: ['inicio_iso:desc'],
        start,
        limit: CONFLICT_PAGE_SIZE,
      })) as Array<Record<string, any>>;
      reservations.push(...page);
      if (page.length < CONFLICT_PAGE_SIZE) break;
      start += page.length;
    }

    ctx.status = 200;
    ctx.body = { ok: true, reservations };
  },

  async reprogramar(ctx) {
    const body = (ctx.request.body || {}) as Record<string, any>;
    const codigo = cleanStr(body.codigo);
    const documentId = cleanStr(body.documentId);
    const nuevoInicioIso = cleanStr(body.nuevoInicioIso || body.inicioIso || body.inicio_iso);
    const nuevoFinIso = cleanStr(body.nuevoFinIso || body.finIso || body.fin_iso);
    const expectedDurationMin = Number(body.expectedDurationMin ?? body.expected_duration_min ?? 0);
    const startMs = Date.parse(nuevoInicioIso);
    const endMs = Date.parse(nuevoFinIso);

    if ((!codigo && !documentId) || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
      ctx.status = 400;
      ctx.body = { ok: false, error: 'codigo (o documentId) y nuevo intervalo válido son requeridos.' };
      return;
    }

    const foundPre = await strapi.documents(RESERVA_ACOMP_UID).findMany({
      filters: documentId ? { documentId: { $eq: documentId } } : { codigo: { $eq: codigo } },
      limit: 1,
    });
    const pre: any = foundPre[0];
    if (!pre) {
      ctx.status = 404;
      ctx.body = { ok: false, error: 'Reserva no encontrada.' };
      return;
    }

    const outcome = await strapi.db.transaction(async ({ trx }) => {
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`provider_agenda:${pre.prestador_operativo_id}`]);

      const current = await strapi.documents(RESERVA_ACOMP_UID).findOne({ documentId: pre.documentId });
      if (!current) {
        return { ok: false, status: 404, code: 'reservation_not_found', error: 'Reserva no encontrada.' };
      }

      const ownerCheck = verifyReservationOwnership(current, body);
      if (!ownerCheck.ok) {
        return ownerCheck;
      }

      if (!ACTIVE_STATES.includes(current.estado)) {
        return { ok: false, status: 409, code: 'reservation_not_reschedulable', error: 'La reserva no está en estado reprogramable.' };
      }

      if (startMs <= Date.now()) {
        return { ok: false, status: 422, code: 'booking_in_past', error: 'La nueva franja debe estar en el futuro.' };
      }

      const origStartMs = Date.parse(cleanStr(current.inicio_iso));
      const origEndMs = Date.parse(cleanStr(current.fin_iso));
      const origDurMin =
        Number.isFinite(origStartMs) && Number.isFinite(origEndMs) && origEndMs > origStartMs
          ? Math.round((origEndMs - origStartMs) / 60_000)
          : 0;
      const targetDurMin = expectedDurationMin > 0 ? Math.round(expectedDurationMin) : origDurMin;
      const requestedDurMin = Math.round((endMs - startMs) / 60_000);
      if (targetDurMin > 0 && requestedDurMin !== targetDurMin) {
        return {
          ok: false,
          status: 422,
          code: 'invalid_booking_duration',
          error: 'La duración reprogramada no coincide con la duración contratada.',
        };
      }

      const conflict = await findOverlappingActiveReservation(strapi, {
        prestadorOperativoId: current.prestador_operativo_id,
        startMs,
        endMs,
        bufferAntesMin: Number(current.buffer_antes_min || 0),
        bufferDespuesMin: Number(current.buffer_despues_min || 0),
        excludeDocumentId: current.documentId,
      });

      if (conflict) {
        return {
          ok: false,
          status: 409,
          code: 'provider_slot_conflict',
          error: 'La nueva franja solapa con otra reserva activa del prestador.',
        };
      }

      const nextVer = Number(current.version_monotonica || 1) + 1;
      const rotatedMeeting = buildOpaqueJitsiMeetingUrl((current as any).modalidad || body.modalidad || 'virtual');
      const normStart = new Date(startMs).toISOString();
      const normEnd = new Date(endMs).toISOString();
      const nowIso = new Date().toISOString();
      const durableEvent = buildDurableBookingEvent({
        eventType: 'reserva.reprogramada',
        codigo: current.codigo,
        documentId: current.documentId,
        derechoId: current.derecho_id,
        beneficiarioSubjectKey: current.beneficiario_subject_key,
        operacionId: current.operacion_id,
        prestadorOperativoId: current.prestador_operativo_id,
        recursoSlug: current.recurso_slug,
        estado: 'reprogramada',
        versionMonotonica: nextVer,
        inicioIso: normStart,
        finIso: normEnd,
        meetingUrl: rotatedMeeting.url,
        nowIso,
      });

      const updated = await strapi.documents(RESERVA_ACOMP_UID).update({
        documentId: current.documentId,
        data: {
          inicio_iso: normStart,
          fin_iso: normEnd,
          estado: 'reprogramada',
          version_monotonica: nextVer,
          meeting_provider: rotatedMeeting.provider,
          meeting_url: rotatedMeeting.url,
          eventos_outbox_json: appendOutboxEvent(current.eventos_outbox_json, durableEvent),
        } as any,
      });

      return { ok: true, status: 200, reservation: updated, durableEvent };
    });

    ctx.status = outcome.status || 200;
    ctx.body = outcome;
  },

  async cancelar(ctx) {
    const body = (ctx.request.body || {}) as Record<string, any>;
    const codigo = cleanStr(body.codigo);
    const documentId = cleanStr(body.documentId);
    const estadoDestino = cleanStr(body.estadoDestino || 'cancelada_beneficiario');
    const motivo = cleanStr(body.motivo);

    if ((!codigo && !documentId) || !CANCEL_STATES.has(estadoDestino)) {
      ctx.status = 400;
      ctx.body = { ok: false, error: 'codigo (o documentId) y estadoDestino válido requeridos.' };
      return;
    }

    const foundPre = await strapi.documents(RESERVA_ACOMP_UID).findMany({
      filters: documentId ? { documentId: { $eq: documentId } } : { codigo: { $eq: codigo } },
      limit: 1,
    });
    const pre: any = foundPre[0];
    if (!pre) {
      ctx.status = 404;
      ctx.body = { ok: false, error: 'Reserva no encontrada.' };
      return;
    }

    const outcome = await strapi.db.transaction(async ({ trx }) => {
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`provider_agenda:${pre.prestador_operativo_id}`]);
      const current = await strapi.documents(RESERVA_ACOMP_UID).findOne({ documentId: pre.documentId });
      if (!current) {
        return { ok: false, status: 404, code: 'reservation_not_found', error: 'Reserva no encontrada.' };
      }
      const ownerCheck = verifyReservationOwnership(current, body);
      if (!ownerCheck.ok) {
        return ownerCheck;
      }
      if (current.estado === estadoDestino) {
        return { ok: true, status: 200, idempotentReplay: true, reservation: current };
      }
      if (!ACTIVE_STATES.includes(current.estado)) {
        return { ok: false, status: 409, code: 'reservation_not_cancellable', error: 'La reserva ya no está activa.' };
      }
      const nextVer = Number(current.version_monotonica || 1) + 1;
      const nowIso = new Date().toISOString();
      const durableEvent = buildDurableBookingEvent({
        eventType: `reserva.${estadoDestino}`,
        codigo: current.codigo,
        documentId: current.documentId,
        derechoId: current.derecho_id,
        beneficiarioSubjectKey: current.beneficiario_subject_key,
        operacionId: current.operacion_id,
        prestadorOperativoId: current.prestador_operativo_id,
        recursoSlug: current.recurso_slug,
        estado: estadoDestino,
        versionMonotonica: nextVer,
        inicioIso: current.inicio_iso,
        finIso: current.fin_iso,
        meetingUrl: null,
        motivo: motivo || estadoDestino,
        nowIso,
      });
      const updated = await strapi.documents(RESERVA_ACOMP_UID).update({
        documentId: current.documentId,
        data: {
          estado: estadoDestino,
          version_monotonica: nextVer,
          motivo_cierre: motivo || estadoDestino,
          meeting_url: null,
          eventos_outbox_json: appendOutboxEvent(current.eventos_outbox_json, durableEvent),
        } as any,
      });
      return { ok: true, status: 200, reservation: updated, durableEvent };
    });

    ctx.status = outcome.status || 200;
    ctx.body = outcome;
  },

  async registrarPrestacion(ctx) {
    const body = (ctx.request.body || {}) as Record<string, any>;
    const codigo = cleanStr(body.codigo);
    const documentId = cleanStr(body.documentId);
    if (!codigo && !documentId) {
      ctx.status = 400;
      ctx.body = { ok: false, error: 'codigo o documentId requerido.' };
      return;
    }

    const foundPre = await strapi.documents(RESERVA_ACOMP_UID).findMany({
      filters: documentId ? { documentId: { $eq: documentId } } : { codigo: { $eq: codigo } },
      limit: 1,
    });
    const pre: any = foundPre[0];
    if (!pre) {
      ctx.status = 404;
      ctx.body = { ok: false, error: 'Reserva no encontrada.' };
      return;
    }

    const outcome = await strapi.db.transaction(async ({ trx }) => {
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`provider_agenda:${pre.prestador_operativo_id}`]);
      const current = await strapi.documents(RESERVA_ACOMP_UID).findOne({ documentId: pre.documentId });
      if (!current) {
        return { ok: false, status: 404, code: 'reservation_not_found', error: 'Reserva no encontrada.' };
      }
      const ownerCheck = verifyReservationOwnership(current, body);
      if (!ownerCheck.ok) {
        return ownerCheck;
      }
      if (current.estado === 'prestada') {
        return { ok: true, status: 200, idempotentReplay: true, reservation: current };
      }
      if (!ACTIVE_STATES.includes(current.estado)) {
        return { ok: false, status: 409, code: 'reservation_not_completable', error: 'La reserva no está en estado elegible para prestación.' };
      }
      const nextVer = Number(current.version_monotonica || 1) + 1;
      const nowIso = cleanStr(body.prestadaAt || body.prestada_at) || new Date().toISOString();
      const periodoLiquidable = nowIso.slice(0, 7);
      const durableEvent = buildDurableBookingEvent({
        eventType: 'reserva.prestada',
        codigo: current.codigo,
        documentId: current.documentId,
        derechoId: current.derecho_id,
        beneficiarioSubjectKey: current.beneficiario_subject_key,
        operacionId: current.operacion_id,
        prestadorOperativoId: current.prestador_operativo_id,
        recursoSlug: current.recurso_slug,
        estado: 'prestada',
        versionMonotonica: nextVer,
        inicioIso: current.inicio_iso,
        finIso: current.fin_iso,
        meetingUrl: current.meeting_url || null,
        nowIso,
      });

      const updated = await strapi.documents(RESERVA_ACOMP_UID).update({
        documentId: current.documentId,
        data: {
          estado: 'prestada',
          prestada_at: nowIso,
          periodo_liquidable: periodoLiquidable,
          version_monotonica: nextVer,
          eventos_outbox_json: appendOutboxEvent(current.eventos_outbox_json, durableEvent),
        } as any,
      });
      if (!updated) {
        return { ok: false, status: 500, code: 'reservation_update_failed', error: 'No se pudo actualizar la reserva.' };
      }
      return {
        ok: true,
        status: 200,
        reservation: updated,
        durableEvent,
        event: {
          schemaVersion: 'kh11.booking.v1',
          reservationCodigo: updated.codigo,
          derechoId: updated.derecho_id,
          operacionId: updated.operacion_id,
          estado: 'prestada',
          versionMonotonica: nextVer,
          occurredAt: nowIso,
        },
      };
    });

    ctx.status = outcome.status || 200;
    ctx.body = outcome;
  },

  async sustituir(ctx) {
    const body = (ctx.request.body || {}) as Record<string, any>;
    const codigo = cleanStr(body.codigo);
    const documentId = cleanStr(body.documentId);
    const prestadorSustitutoId = cleanStr(body.prestadorSustitutoId || body.prestador_sustituto_id);
    const motivo = cleanStr(body.motivo || 'Sustitución autorizada de especialista');

    if ((!codigo && !documentId) || !prestadorSustitutoId) {
      ctx.status = 400;
      ctx.body = { ok: false, error: 'codigo (o documentId) y prestadorSustitutoId son obligatorios.' };
      return;
    }

    const foundPre = await strapi.documents(RESERVA_ACOMP_UID).findMany({
      filters: documentId ? { documentId: { $eq: documentId } } : { codigo: { $eq: codigo } },
      limit: 1,
    });
    const pre: any = foundPre[0];
    if (!pre) {
      ctx.status = 404;
      ctx.body = { ok: false, error: 'Reserva no encontrada.' };
      return;
    }

    const lockKeys = [cleanStr(pre.prestador_operativo_id), prestadorSustitutoId].sort();
    const outcome = await strapi.db.transaction(async ({ trx }) => {
      for (const k of lockKeys) {
        await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`provider_agenda:${k}`]);
      }

      const current = await strapi.documents(RESERVA_ACOMP_UID).findOne({ documentId: pre.documentId });
      if (!current || !ACTIVE_STATES.includes(current.estado)) {
        return { ok: false, status: 409, code: 'reservation_not_substitutable', error: 'La reserva no está en estado activo para sustitución.' };
      }

      const startMs = Date.parse(cleanStr(current.inicio_iso));
      const endMs = Date.parse(cleanStr(current.fin_iso));
      const conflict = await findOverlappingActiveReservation(strapi, {
        prestadorOperativoId: prestadorSustitutoId,
        startMs,
        endMs,
        bufferAntesMin: Number(current.buffer_antes_min || 0),
        bufferDespuesMin: Number(current.buffer_despues_min || 0),
        excludeDocumentId: current.documentId,
      });

      if (conflict) {
        return {
          ok: false,
          status: 409,
          code: 'substitute_slot_conflict',
          error: 'El prestador sustituto ya tiene un compromiso en esa franja.',
        };
      }

      const nextVer = Number(current.version_monotonica || 1) + 1;
      const rotatedMeeting = buildOpaqueJitsiMeetingUrl((current as any).modalidad || 'virtual');
      const nowIso = new Date().toISOString();
      const prevMeta = current.metadata_json && typeof current.metadata_json === 'object' ? current.metadata_json : {};
      const durableEvent = buildDurableBookingEvent({
        eventType: 'reserva.sustituida',
        codigo: current.codigo,
        documentId: current.documentId,
        derechoId: current.derecho_id,
        beneficiarioSubjectKey: current.beneficiario_subject_key,
        operacionId: current.operacion_id,
        prestadorOperativoId: prestadorSustitutoId,
        prestadorSustitutoId,
        recursoSlug: current.recurso_slug,
        estado: current.estado,
        versionMonotonica: nextVer,
        inicioIso: current.inicio_iso,
        finIso: current.fin_iso,
        meetingUrl: rotatedMeeting.url,
        motivo,
        nowIso,
      });

      const updated = await strapi.documents(RESERVA_ACOMP_UID).update({
        documentId: current.documentId,
        data: {
          prestador_operativo_id: prestadorSustitutoId,
          version_monotonica: nextVer,
          meeting_provider: rotatedMeeting.provider,
          meeting_url: rotatedMeeting.url,
          eventos_outbox_json: appendOutboxEvent(current.eventos_outbox_json, durableEvent),
          metadata_json: {
            ...prevMeta,
            prestador_original_id: current.prestador_operativo_id,
            sustitucion_motivo: motivo,
            sustitucion_at: nowIso,
          },
        } as any,
      });

      return { ok: true, status: 200, reservation: updated, durableEvent };
    });

    ctx.status = outcome.status || 200;
    ctx.body = outcome;
  },

  async marcarEvento(ctx) {
    const body = (ctx.request.body || {}) as Record<string, any>;
    const codigo = cleanStr(body.codigo || body.reservationCodigo);
    const eventId = cleanStr(body.eventId);
    const deliveryStatus = cleanStr(body.deliveryStatus || 'delivered');
    const lastError = cleanStr(body.lastError);

    if (!codigo || !eventId || !['pending', 'delivered', 'failed'].includes(deliveryStatus)) {
      ctx.status = 400;
      ctx.body = { ok: false, error: 'codigo, eventId y deliveryStatus válidos son obligatorios.' };
      return;
    }

    const foundPre = await strapi.documents(RESERVA_ACOMP_UID).findMany({
      filters: { codigo: { $eq: codigo } },
      limit: 1,
    });
    const pre: any = foundPre[0];
    if (!pre) {
      ctx.status = 404;
      ctx.body = { ok: false, error: 'Reserva no encontrada.' };
      return;
    }

    const outcome = await strapi.db.transaction(async ({ trx }) => {
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`booking_op:${pre.operacion_id}`]);
      const current = await strapi.documents(RESERVA_ACOMP_UID).findOne({ documentId: pre.documentId });
      if (!current) {
        return { ok: false, status: 404, error: 'Reserva no encontrada.' };
      }
      const list = Array.isArray(current.eventos_outbox_json) ? [...current.eventos_outbox_json] : [];
      const idx = list.findIndex((e) => cleanStr(e?.eventId) === eventId);
      if (idx === -1) {
        return { ok: false, status: 404, error: 'Evento durable no encontrado en esta reserva.' };
      }
      const prevEvt = list[idx];
      list[idx] = {
        ...prevEvt,
        deliveryStatus,
        attempts: Number(prevEvt.attempts || 0) + 1,
        lastError: deliveryStatus === 'delivered' ? null : lastError || prevEvt.lastError || 'delivery_failed',
        deliveredAt: deliveryStatus === 'delivered' ? new Date().toISOString() : prevEvt.deliveredAt || null,
      };

      const updated = await strapi.documents(RESERVA_ACOMP_UID).update({
        documentId: current.documentId,
        data: { eventos_outbox_json: list } as any,
      });

      return { ok: true, status: 200, reservation: updated, event: list[idx] };
    });

    ctx.status = outcome.status || 200;
    ctx.body = outcome;
  },
}));
