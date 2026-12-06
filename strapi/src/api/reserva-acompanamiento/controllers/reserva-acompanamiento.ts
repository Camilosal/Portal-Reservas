import { createHash, randomBytes } from 'node:crypto';
import { factories } from '@strapi/strapi';

const RESERVA_ACOMP_UID: any = 'api::reserva-acompanamiento.reserva-acompanamiento';
const ACTIVE_STATES = ['confirmada', 'reprogramada'];
const CANCEL_STATES = new Set(['cancelada_beneficiario', 'cancelada_especialista', 'no_show']);
const VIRTUAL_MEETING_MODALITIES = new Set(['virtual', 'hibrido', 'hibrida']);
const JITSI_DEFAULT_BASE_URL = 'https://meet.jit.si';
const JITSI_SAFE_HASH =
  'config.startWithAudioMuted=true&config.startWithVideoMuted=true&config.disableDeepLinking=true&config.fileRecordingsEnabled=false&config.liveStreamingEnabled=false';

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
    const bufferAntesMin = Math.max(0, Math.round(Number(body.bufferAntesMin ?? body.buffer_antes_min ?? 0)));
    const bufferDespuesMin = Math.max(0, Math.round(Number(body.bufferDespuesMin ?? body.buffer_despues_min ?? 0)));
    const valorAtribuidoMinor = Math.max(0, Math.round(Number(body.valorEconomicoAtribuidoMinor ?? body.valor_economico_atribuido_minor ?? 0)));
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

      // Exclusión transversal por prestador entre todos los servicios, SKUs y marcas
      const providerActive = await strapi.documents(RESERVA_ACOMP_UID).findMany({
        filters: {
          prestador_operativo_id: { $eq: prestadorOperativoId },
          estado: { $in: ACTIVE_STATES },
        },
        limit: 500,
      });

      const conflict = providerActive.find((ex: any) => {
        const exStart = Date.parse(cleanStr(ex.inicio_iso));
        const exEnd = Date.parse(cleanStr(ex.fin_iso));
        if (!Number.isFinite(exStart) || !Number.isFinite(exEnd)) return false;
        return overlapsWithBuffers(
          startMs,
          endMs,
          bufferAntesMin,
          bufferDespuesMin,
          exStart,
          exEnd,
          Number(ex.buffer_antes_min || 0),
          Number(ex.buffer_despues_min || 0),
        );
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

      const created = await strapi.documents(RESERVA_ACOMP_UID).create({
        data: {
          codigo: cleanStr(body.codigo) || generateCodigo(),
          operacion_id: operacionId,
          derecho_id: derechoId,
          beneficiario_subject_key: beneficiarioSubjectKey,
          prestador_operativo_id: prestadorOperativoId,
          recurso_slug: recursoSlug,
          sku_id: cleanStr(body.skuId || body.sku_id) || null,
          marca: cleanStr(body.marca) || null,
          inicio_iso: new Date(startMs).toISOString(),
          fin_iso: new Date(endMs).toISOString(),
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
          metadata_json: body.metadataJson || null,
        } as any,
      });

      return {
        ok: true,
        status: 200,
        idempotentReplay: false,
        reservation: created,
      };
    });

    ctx.status = outcome.status || 200;
    ctx.body = outcome;
  },

  async consultarOperacion(ctx) {
    const body = (ctx.request.body || {}) as Record<string, any>;
    const operacionId = cleanStr(body.operacionId || body.operacion_id);
    const cerrarSiAusente = body.cerrarSiAusente === true;

    if (!operacionId) {
      ctx.status = 400;
      ctx.body = { ok: false, error: 'operacionId requerido' };
      return;
    }

    const outcome = await strapi.db.transaction(async ({ trx }) => {
      await trx.raw('SELECT pg_advisory_xact_lock(hashtext(?))', [`booking_op:${operacionId}`]);

      const found = await strapi.documents(RESERVA_ACOMP_UID).findMany({
        filters: { operacion_id: { $eq: operacionId } },
        limit: 1,
      });

      if (found.length > 0) {
        const rec: any = found[0];
        const status =
          rec.estado === 'cerrada_ausente'
            ? 'closed_absent'
            : ACTIVE_STATES.includes(rec.estado)
              ? 'confirmed'
              : rec.estado;
        return { ok: true, status, reservation: rec };
      }

      if (!cerrarSiAusente) {
        return { ok: true, status: 'not_found', reservation: null };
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

      return { ok: true, status: 'closed_absent', tombstoneCreated: true, reservation: tombstone };
    });

    ctx.status = 200;
    ctx.body = outcome;
  },

  async reprogramar(ctx) {
    const body = (ctx.request.body || {}) as Record<string, any>;
    const codigo = cleanStr(body.codigo);
    const documentId = cleanStr(body.documentId);
    const nuevoInicioIso = cleanStr(body.nuevoInicioIso || body.inicioIso || body.inicio_iso);
    const nuevoFinIso = cleanStr(body.nuevoFinIso || body.finIso || body.fin_iso);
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
      if (!current || !ACTIVE_STATES.includes(current.estado)) {
        return { ok: false, status: 409, code: 'reservation_not_reschedulable', error: 'La reserva no está en estado reprogramable.' };
      }

      const providerActive = await strapi.documents(RESERVA_ACOMP_UID).findMany({
        filters: {
          prestador_operativo_id: { $eq: current.prestador_operativo_id },
          estado: { $in: ACTIVE_STATES },
        },
        limit: 500,
      });

      const conflict = providerActive.find((ex: any) => {
        if (ex.documentId === current.documentId) return false;
        const exStart = Date.parse(cleanStr(ex.inicio_iso));
        const exEnd = Date.parse(cleanStr(ex.fin_iso));
        if (!Number.isFinite(exStart) || !Number.isFinite(exEnd)) return false;
        return overlapsWithBuffers(
          startMs,
          endMs,
          Number(current.buffer_antes_min || 0),
          Number(current.buffer_despues_min || 0),
          exStart,
          exEnd,
          Number(ex.buffer_antes_min || 0),
          Number(ex.buffer_despues_min || 0),
        );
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
      const updated = await strapi.documents(RESERVA_ACOMP_UID).update({
        documentId: current.documentId,
        data: {
          inicio_iso: new Date(startMs).toISOString(),
          fin_iso: new Date(endMs).toISOString(),
          estado: 'reprogramada',
          version_monotonica: nextVer,
          meeting_provider: rotatedMeeting.provider,
          meeting_url: rotatedMeeting.url,
        } as any,
      });

      return { ok: true, status: 200, reservation: updated };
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
      if (!current || !ACTIVE_STATES.includes(current.estado)) {
        return { ok: false, status: 409, code: 'reservation_not_cancellable', error: 'La reserva ya no está activa.' };
      }
      const nextVer = Number(current.version_monotonica || 1) + 1;
      const updated = await strapi.documents(RESERVA_ACOMP_UID).update({
        documentId: current.documentId,
        data: {
          estado: estadoDestino,
          version_monotonica: nextVer,
          motivo_cierre: motivo || estadoDestino,
          meeting_url: null,
        } as any,
      });
      return { ok: true, status: 200, reservation: updated };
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
      if (!current || !ACTIVE_STATES.includes(current.estado)) {
        return { ok: false, status: 409, code: 'reservation_not_completable', error: 'La reserva no está en estado elegible para prestación.' };
      }
      const nextVer = Number(current.version_monotonica || 1) + 1;
      const updated = await strapi.documents(RESERVA_ACOMP_UID).update({
        documentId: current.documentId,
        data: {
          estado: 'prestada',
          version_monotonica: nextVer,
        } as any,
      });
      if (!updated) {
        return { ok: false, status: 500, code: 'reservation_update_failed', error: 'No se pudo actualizar la reserva.' };
      }
      return {
        ok: true,
        status: 200,
        reservation: updated,
        event: {
          schemaVersion: 'kh11.booking.v1',
          reservationCodigo: updated.codigo,
          derechoId: updated.derecho_id,
          operacionId: updated.operacion_id,
          estado: 'prestada',
          versionMonotonica: nextVer,
          occurredAt: new Date().toISOString(),
        },
      };
    });

    ctx.status = outcome.status || 200;
    ctx.body = outcome;
  },
}));
