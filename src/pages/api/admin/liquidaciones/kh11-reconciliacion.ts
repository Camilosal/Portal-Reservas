/**
 * Endpoint operativo-financiero KH-11.9 (aislado de expediente pedagógico):
 * GET  /api/admin/liquidaciones/kh11-reconciliacion — audita partidas liquidables KH-11, excluye pendientes y reconcilia totales.
 * POST /api/admin/liquidaciones/kh11-reconciliacion — evalúa en servidor atribución, devolución o excepción económica sin ejecutar cobros ni void parcial simulado.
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
import { strapiFetch } from '../../../../lib/strapi';

const PERIODO_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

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

export const GET: APIRoute = async ({ request, url }) => {
  const authErr = await ensureAdmin(request);
  if (authErr) return authErr;

  const periodo = (url.searchParams.get('periodo') || '').trim();
  if (periodo && !PERIODO_RE.test(periodo)) {
    return json({ ok: false, error: 'periodo inválido (use YYYY-MM).' }, 400);
  }

  try {
    const [reservasRes, liquidacionesRes] = await Promise.all([
      strapiFetch<any>('reservas-acompanamiento', {
        sort: ['updatedAt:desc'],
        pagination: { pageSize: 200 },
      }).catch(() => ({ data: [] })),
      strapiFetch<any>('liquidaciones-aliados', {
        ...(periodo ? { filters: { periodo: { $eq: periodo } } } : {}),
        sort: ['periodo:desc'],
        pagination: { pageSize: 200 },
      }).catch(() => ({ data: [] })),
    ]);

    const alreadySettledIds: string[] = [];
    for (const liq of liquidacionesRes.data || []) {
      const filas = Array.isArray(liq?.desglose_json) ? liq.desglose_json : [];
      for (const f of filas) {
        const sid = typeof f?.settlementItemId === 'string' ? f.settlementItemId.trim() : '';
        if (sid) alreadySettledIds.push(sid);
      }
    }

    const prestaciones = (reservasRes.data || []).map((r: Record<string, any>) => ({
      prestacionId: r.documentId || r.codigo,
      reservaCodigo: r.codigo,
      ordenId: r.orden_id || r.operacion_id || r.codigo,
      lineaId: r.linea_id || '1',
      componenteId: r.componente_id || 'comp-acompanamiento',
      periodo: String(r.prestada_at || r.inicio_at || r.createdAt || '').slice(0, 7),
      estado: r.estado === 'prestada' ? 'prestada' : r.estado || 'pendiente',
      prestadorId: r.prestador_operativo_id || null,
      aliadoId: r.aliado_reservas_id || null,
      autorId: r.autor_id || null,
      netoMinor: Number(r.neto_minor ?? r.importe_atribuido_minor ?? 0),
      plataformaMinor: Number(r.plataforma_minor ?? 0),
      autorMinor: Number(r.autor_minor ?? 0),
      aliadoMinor: Number(r.aliado_minor ?? 0),
      prestadorMinor: Number(r.prestador_minor ?? 0),
    }));

    const { items, excluded } = buildMonthlyKh11SettlementItems({
      periodo: periodo || undefined,
      prestaciones,
      alreadySettledIds,
    });

    const report = reconcileFinanceReport({ items });

    return json({
      ok: true,
      periodo: periodo || 'todos',
      settlement: {
        eligibleCount: items.length,
        excludedCount: excluded.length,
        items,
        excluded: excluded.map((e) => sanitizeSettlementLineForFinance(e).sanitized),
        report,
      },
    });
  } catch (err: any) {
    return json({ ok: false, error: err?.message || 'Error generando reconciliación KH-11.' }, 500);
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
    const res = evaluateRefundOperation({
      gateway: body.gateway ?? 'wompi',
      paidTotalMinor: body.paidTotalMinor,
      requestedMinor: body.requestedMinor,
      affectedItems: body.affectedItems,
      deliveredItems: body.deliveredItems,
      alreadySettledItemIds: body.alreadySettledItemIds,
      approvedPartialProcedure: body.approvedPartialProcedure ?? null,
    });
    const status = res.ok ? 200 : 422;
    return json(res, status);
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

  return json({ ok: false, error: `Acción no soportada: ${action}` }, 400);
};
