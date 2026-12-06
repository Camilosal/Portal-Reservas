/**
 * Endpoint operativo-financiero KH-11.9 / R1-14 (aislado de expediente pedagógico):
 * GET  /api/admin/liquidaciones/kh11-reconciliacion — audita partidas liquidables KH-11, excluye pendientes y reconcilia totales (falla explícito con 502 si Strapi falla).
 * POST /api/admin/liquidaciones/kh11-reconciliacion — atribución, fases de devolución, excepciones, reconciliación y liquidación idempotente persistente.
 */
import type { APIRoute } from 'astro';
import { getSessionToken, validateSession } from '../../../../lib/auth';
import {
  buildMonthlyKh11SettlementItems,
  computeFrozenEconomicAttribution,
  evaluateEconomicException,
  evaluateRefundOperation,
  reconcileFinanceReport,
  sanitizeSettlementLineForFinance,
} from '../../../../lib/kh11-settlement-core.mjs';
import { strapiCreate, strapiFetch } from '../../../../lib/strapi';

const PERIODO_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const REFUND_STAGES = new Set(['simulacion', 'autorizacion', 'ejecucion', 'conciliacion']);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function ensureAdmin(request: Request): Promise<Response | null> {
  const token = getSessionToken(request.headers.get('cookie'));
  const ok = await validateSession(token);
  if (!ok) {
    return json({ ok: false, error: 'No autorizado' }, 401);
  }
  return null;
}

function mapReservaToPrestacion(r: Record<string, any>) {
  const meta = r.metadata_json && typeof r.metadata_json === 'object' ? r.metadata_json : {};
  const attr = r.atribucion_economica_json && typeof r.atribucion_economica_json === 'object' ? r.atribucion_economica_json : {};
  const fechaCompra = r.fecha_compra_iso || meta.fechaCompraIso || null;
  const fechaReserva = r.inicio_iso || null;
  const fechaPrestacion = r.prestada_at || null;
  const periodo = r.periodo_liquidable || (fechaPrestacion ? String(fechaPrestacion).slice(0, 7) : '');

  return {
    prestacionId: r.documentId || r.codigo,
    reservaCodigo: r.codigo,
    ordenId: r.orden_id || meta.ordenId || r.operacion_id || r.codigo,
    lineaId: r.linea_id || meta.lineaId || '1',
    componenteId: r.componente_id || meta.componenteId || 'comp-acompanamiento',
    derechoId: r.derecho_id || null,
    unidadConsumida: r.unidad_consumida ?? meta.unidadConsumida ?? 1,
    fechaCompra,
    fechaReserva,
    fechaPrestacion,
    periodo,
    estado: r.estado === 'prestada' ? 'prestada' : r.estado || 'pendiente',
    prestadorId: r.prestador_operativo_id || null,
    aliadoId: r.aliado_reservas_id || attr.aliadoId || null,
    autorId: r.autor_id || attr.autorId || null,
    politicaCongelada: r.politica_economica_json || null,
    netoMinor: Number(attr.netoMinor ?? r.valor_economico_atribuido_minor ?? 0),
    plataformaMinor: Number(attr.plataformaMinor ?? 0),
    autorMinor: Number(attr.autorMinor ?? 0),
    aliadoMinor: Number(attr.aliadoMinor ?? 0),
    prestadorMinor: Number(attr.prestadorMinor ?? 0),
  };
}

async function fetchFinanceSources(periodo: string) {
  const [reservasRes, liquidacionesRes] = await Promise.all([
    strapiFetch<any>('reservas-acompanamiento', {
      sort: ['updatedAt:desc'],
      pagination: { pageSize: 200 },
    }),
    strapiFetch<any>('liquidaciones-aliados', {
      ...(periodo ? { filters: { periodo: { $eq: periodo } } } : {}),
      populate: ['aliado'],
      sort: ['periodo:desc'],
      pagination: { pageSize: 200 },
    }),
  ]);

  const alreadySettledIds: string[] = [];
  const paidSettlementsCount = (liquidacionesRes.data || []).filter((l: any) => l?.estado === 'pagada').length;
  for (const liq of liquidacionesRes.data || []) {
    const filas = Array.isArray(liq?.desglose_json) ? liq.desglose_json : [];
    for (const f of filas) {
      const sid = typeof f?.settlementItemId === 'string' ? f.settlementItemId.trim() : '';
      if (sid) alreadySettledIds.push(sid);
    }
  }

  return {
    reservas: reservasRes.data || [],
    liquidaciones: liquidacionesRes.data || [],
    alreadySettledIds,
    paidSettlementsCount,
  };
}

export const GET: APIRoute = async ({ request, url }) => {
  const authErr = await ensureAdmin(request);
  if (authErr) return authErr;

  const periodo = (url.searchParams.get('periodo') || '').trim();
  if (periodo && !PERIODO_RE.test(periodo)) {
    return json({ ok: false, error: 'periodo inválido (use YYYY-MM).' }, 400);
  }

  try {
    const sources = await fetchFinanceSources(periodo);
    const prestaciones = sources.reservas.map(mapReservaToPrestacion);

    const { items, excluded } = buildMonthlyKh11SettlementItems({
      periodo: periodo || undefined,
      prestaciones,
      alreadySettledIds: sources.alreadySettledIds,
    });

    const report = reconcileFinanceReport({ items });

    return json({
      ok: true,
      periodo: periodo || 'todos',
      paidSettlementsPreserved: sources.paidSettlementsCount,
      settlement: {
        eligibleCount: items.length,
        excludedCount: excluded.length,
        items,
        excluded: excluded.map((e) => sanitizeSettlementLineForFinance(e).sanitized),
        report,
      },
    });
  } catch (err: any) {
    return json(
      {
        ok: false,
        code: 'finance_upstream_query_failed',
        error: err?.message || 'Error consultando fuentes financieras para reconciliación KH-11.',
      },
      502,
    );
  }
};

export const POST: APIRoute = async ({ request }) => {
  const authErr = await ensureAdmin(request);
  if (authErr) return authErr;

  let body: Record<string, any>;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'JSON inválido' }, 400);
  }

  const action = String(body.action || '').trim().toLowerCase();

  if (action === 'atribuir') {
    const res = computeFrozenEconomicAttribution({
      components: body.components,
      descuentoTotalMinor: body.descuentoTotalMinor ?? 0,
      rules: body.rules,
    });
    return json({ ok: res.ok, ...res }, res.ok ? 200 : 422);
  }

  if (action === 'reembolso') {
    const fase = String(body.fase || 'simulacion').trim().toLowerCase();
    if (!REFUND_STAGES.has(fase)) {
      return json({ ok: false, code: 'invalid_refund_stage', error: `Fase de devolución no válida: ${fase}` }, 400);
    }

    const res = evaluateRefundOperation({
      gateway: body.gateway ?? 'wompi',
      paidTotalMinor: body.paidTotalMinor,
      requestedMinor: body.requestedMinor,
      affectedItems: body.affectedItems,
      deliveredItems: body.deliveredItems,
      alreadySettledItemIds: body.alreadySettledItemIds,
      approvedPartialProcedure: body.approvedPartialProcedure ?? null,
    });

    if (fase === 'simulacion') {
      return json(
        {
          ok: true,
          refundStage: 'simulacion',
          simulatedOnly: true,
          authorized: res.ok,
          executed: false,
          conciliated: false,
          requiresManualAuthorization: !res.ok && res.code === 'wompi_partial_void_unsupported',
          eligibility: res,
        },
        res.ok || res.code === 'wompi_partial_void_unsupported' ? 200 : 422,
      );
    }

    if (!res.ok) {
      return json({ ...res, refundStage: fase }, 422);
    }

    if (fase === 'ejecucion' && !res.gatewayCallAllowed && !body.approvedPartialProcedure?.aprobadoPor) {
      return json(
        {
          ok: false,
          refundStage: fase,
          code: 'refund_authorization_required',
          error: 'La ejecución de una devolución parcial manual requiere aprobación previa.',
        },
        422,
      );
    }

    const stageExecuted = fase === 'ejecucion' || fase === 'conciliacion';
    const stageConciliated = fase === 'conciliacion';
    return json(
      {
        ...res,
        refundStage: fase,
        simulatedOnly: false,
        authorized: res.ok,
        executed: stageExecuted && res.ok,
        conciliated: stageConciliated && res.ok,
      },
      200,
    );
  }

  if (action === 'excepcion') {
    const res = evaluateEconomicException({
      tipoExcepcion: body.tipoExcepcion,
      politicaCongelada: body.politicaCongelada,
      unitAttribution: body.unitAttribution,
      prestadorOriginalId: body.prestadorOriginalId,
      prestadorSustitutoId: body.prestadorSustitutoId,
      alreadySettled: Boolean(body.alreadySettled),
    });
    return json(res, res.ok ? 200 : 422);
  }

  if (action === 'reconciliar') {
    const built = buildMonthlyKh11SettlementItems({
      periodo: body.periodo,
      prestaciones: body.prestaciones,
      comprasAcompanamiento: body.comprasAcompanamiento,
      alreadySettledIds: body.alreadySettledIds,
    });
    const report = reconcileFinanceReport({
      items: built.items,
      refunds: body.refunds,
      adjustments: body.adjustments,
    });
    return json({
      ok: report.reconciled,
      items: built.items,
      excluded: built.excluded.map((e) => sanitizeSettlementLineForFinance(e).sanitized),
      report,
    });
  }

  if (action === 'liquidar') {
    const periodo = String(body.periodo || '').trim();
    if (!PERIODO_RE.test(periodo)) {
      return json({ ok: false, error: 'periodo válido (YYYY-MM) requerido para liquidar.' }, 400);
    }

    try {
      const sources = await fetchFinanceSources(periodo);
      const prestaciones = sources.reservas.map(mapReservaToPrestacion);
      const built = buildMonthlyKh11SettlementItems({
        periodo,
        prestaciones,
        alreadySettledIds: sources.alreadySettledIds,
      });
      const adjustments = Array.isArray(body.adjustments) ? body.adjustments : [];
      const report = reconcileFinanceReport({
        items: built.items,
        adjustments,
      });

      if (built.items.length === 0 && adjustments.length === 0) {
        return json({
          ok: true,
          idempotentReplay: true,
          settledCount: 0,
          paidSettlementsPreserved: sources.paidSettlementsCount,
          items: [],
          excluded: built.excluded.map((e) => sanitizeSettlementLineForFinance(e).sanitized),
          report,
        });
      }

      if (body.dryRun === true) {
        return json({
          ok: report.reconciled,
          dryRun: true,
          settledCount: built.items.length,
          paidSettlementsPreserved: sources.paidSettlementsCount,
          items: built.items,
          excluded: built.excluded.map((e) => sanitizeSettlementLineForFinance(e).sanitized),
          report,
        });
      }

      const defaultAliadoDocId = String(body.aliadoDocumentId || '').trim();
      const byAlly = new Map<string, Array<Record<string, any>>>();
      for (const item of built.items) {
        const key = String(item.aliadoId || defaultAliadoDocId || 'default').trim();
        if (!byAlly.has(key)) byAlly.set(key, []);
        byAlly.get(key)!.push(item);
      }

      const createdSettlements: Array<Record<string, any>> = [];
      for (const [aliadoKey, groupItems] of byAlly.entries()) {
        const totalNetoMinor = groupItems.reduce((acc, it) => acc + Number(it.netoMinor || 0), 0);
        const totalPlatMinor = groupItems.reduce((acc, it) => acc + Number(it.plataformaMinor || 0), 0);
        const totalAliadoMinor = groupItems.reduce((acc, it) => acc + Number(it.aliadoMinor || 0) + Number(it.prestadorMinor || 0), 0);

        const created = await strapiCreate('liquidaciones-aliados', {
          periodo,
          ...(defaultAliadoDocId || (aliadoKey && aliadoKey !== 'default') ? { aliado: defaultAliadoDocId || aliadoKey } : {}),
          total_bruto: totalNetoMinor / 100,
          comision: totalPlatMinor / 100,
          neto: totalAliadoMinor / 100,
          total_reservas: groupItems.length,
          total_ordenes: 0,
          bruto_reservas: totalNetoMinor / 100,
          bruto_ordenes: 0,
          estado: 'borrador',
          desglose_json: groupItems,
          notas: 'Liquidación incremental KH-11 por prestaciones realizadas (sin mutar cierres pagados).',
        });
        createdSettlements.push(created?.data || created);
      }

      return json({
        ok: true,
        idempotentReplay: false,
        settledCount: built.items.length,
        paidSettlementsPreserved: sources.paidSettlementsCount,
        settlements: createdSettlements,
        items: built.items,
        excluded: built.excluded.map((e) => sanitizeSettlementLineForFinance(e).sanitized),
        report,
      });
    } catch (err: any) {
      return json(
        {
          ok: false,
          code: 'finance_upstream_query_failed',
          error: err?.message || 'Error ejecutando liquidación persistente KH-11.',
        },
        502,
      );
    }
  }

  return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
};
