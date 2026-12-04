/**
 * GET  /api/admin/liquidaciones — lista liquidaciones auditables de aliados.
 * POST /api/admin/liquidaciones — calcula y crea/actualiza el borrador mensual de liquidación de un aliado.
 */
import type { APIRoute } from 'astro';
import { computePartnerLiquidationSummary } from '../../../../lib/liquidaciones-core.mjs';
import { invalidateCache, strapiCreate, strapiFetch, strapiUpdate } from '../../../../lib/strapi';

const PERIODO_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const GET: APIRoute = async ({ url }) => {
  try {
    const periodo = url.searchParams.get('periodo') || '';
    const filters: Record<string, unknown> = {};
    if (PERIODO_RE.test(periodo)) filters.periodo = { $eq: periodo };

    const res = await strapiFetch<any>('liquidaciones-aliados', {
      filters,
      populate: ['aliado'],
      sort: ['periodo:desc', 'createdAt:desc'],
      pagination: { pageSize: 200 },
    });
    return json({ data: res.data || [] });
  } catch (err: any) {
    return json({ error: err?.message || 'Error consultando liquidaciones.' }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const body = await request.json().catch(() => null);
  const periodo = typeof body?.periodo === 'string' ? body.periodo.trim() : '';
  const aliadoDocumentId = typeof body?.aliadoDocumentId === 'string' ? body.aliadoDocumentId.trim() : '';
  if (!PERIODO_RE.test(periodo) || !aliadoDocumentId) {
    return json({ error: 'periodo (YYYY-MM) y aliadoDocumentId son requeridos.' }, 400);
  }

  try {
    const alRes = await strapiFetch<any>('aliados', {
      filters: { documentId: { $eq: aliadoDocumentId } },
      pagination: { pageSize: 1 },
    });
    const aliado = alRes.data?.[0];
    if (!aliado) return json({ error: 'Aliado no encontrado.' }, 404);

    const [y, m] = periodo.split('-').map(Number);
    const finDia = new Date(Date.UTC(y, m, 0)).getUTCDate();
    const desde = `${periodo}-01`;
    const hasta = `${periodo}-${String(finDia).padStart(2, '0')}`;

    const rsvRes = await strapiFetch<any>('reservas', {
      filters: {
        recurso: { aliado: { documentId: { $eq: aliadoDocumentId } } },
        estado: { $in: ['confirmada', 'completada'] },
        $or: [
          { fecha_reserva: { $gte: desde, $lte: hasta } },
          {
            fecha_reserva: { $null: true },
            confirmada_en: { $gte: `${desde}T00:00:00.000Z`, $lte: `${hasta}T23:59:59.999Z` },
          },
        ],
      },
      populate: ['recurso'],
      pagination: { pageSize: 500 },
    });

    const reservas = rsvRes.data || [];
    const pct = Number(aliado.comision_porcentaje) || 0;
    const summary = computePartnerLiquidationSummary({
      reservas,
      defaultCommissionPct: pct,
      fallbackPeriodo: periodo,
    });
    const totalBruto = summary.totales.total_bruto;
    const comision = summary.totales.comision;
    const neto = summary.totales.neto;

    const existing = await strapiFetch<any>('liquidaciones-aliados', {
      filters: {
        periodo: { $eq: periodo },
        aliado: { documentId: { $eq: aliadoDocumentId } },
      },
      pagination: { pageSize: 1 },
    });
    const prev = existing.data?.[0];
    if (prev && prev.estado === 'pagada') {
      return json({ error: `La liquidación de ${periodo} ya está marcada como pagada.` }, 409);
    }

    const payload = {
      periodo,
      aliado: aliadoDocumentId,
      total_bruto: totalBruto,
      comision,
      neto,
      total_reservas: summary.totales.total_reservas,
      total_ordenes: summary.totales.total_ordenes,
      bruto_reservas: summary.totales.bruto_reservas,
      bruto_ordenes: summary.totales.bruto_ordenes,
      desglose_json: summary.filas,
      estado: prev?.estado || 'borrador',
      ...(typeof body?.notas === 'string' && body.notas.trim() ? { notas: body.notas.trim().slice(0, 1000) } : {}),
    };

    const saved = prev
      ? await strapiUpdate('liquidaciones-aliados', prev.documentId, payload)
      : await strapiCreate('liquidaciones-aliados', payload);

    await invalidateCache('liquidaciones');
    return json({ data: saved.data }, prev ? 200 : 201);
  } catch (err: any) {
    return json({ error: err?.message || 'Error calculando liquidación.' }, 500);
  }
};
