/**
 * GET /api/codigos/reporte — Reporte mensual para el contador (admin).
 * ?mes=YYYY-MM (default: mes actual). Agrega reconocimientos ENTREGADOS
 * en el mes por tipo: conteo y montos aportados asociados.
 * No inventa costos: el costo del detalle de cortesía lo confirma el contador.
 * ?formato=csv para descargar.
 * Concepto contador: el aporte es patrocinio (no donación certificada, sin
 * deducción); el detalle se registra como gasto de atención, sin factura de
 * venta. Código Valor no activado.
 */
import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../lib/strapi';
import { esAdmin } from '../../../lib/codigos';

const HDRS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };
const MES_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

export const GET: APIRoute = async ({ request, url }) => {
  if (!(await esAdmin(request))) {
    return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401, headers: HDRS });
  }

  const ahora = new Date();
  const mesParam = (url.searchParams.get('mes') || '').trim();
  const mes = mesParam || `${ahora.getUTCFullYear()}-${String(ahora.getUTCMonth() + 1).padStart(2, '0')}`;
  if (!MES_RE.test(mes)) {
    return new Response(JSON.stringify({ error: 'mes debe ser YYYY-MM.' }), { status: 400, headers: HDRS });
  }
  const formato = (url.searchParams.get('formato') || '').trim();
  const [y, m] = mes.split('-').map(Number);
  const desde = new Date(Date.UTC(y, m - 1, 1)).toISOString();
  const hasta = new Date(Date.UTC(y, m, 1)).toISOString();

  try {
    const res = await strapiFetch<Record<string, unknown>>('codigos', {
      filters: {
        estado: { $eq: 'entregado' },
        entregada_en: { $gte: desde, $lt: hasta },
      },
      pagination: { pageSize: 1000 },
    });
    const porTipo: Record<string, { reconocimiento: string; entregados: number; monto_aportado: number }> = {};
    let totalEntregados = 0;
    let totalMonto = 0;
    for (const c of ((res as any).data || []) as any[]) {
      const key = c.reconocimiento || `Tramo ${c.tramo ?? 0}`;
      const monto = Number(c.monto) || 0;
      if (!porTipo[key]) porTipo[key] = { reconocimiento: key, entregados: 0, monto_aportado: 0 };
      porTipo[key].entregados += 1;
      porTipo[key].monto_aportado += monto;
      totalEntregados += 1;
      totalMonto += monto;
    }
    const filas = Object.values(porTipo);
    const payload = { mes, total_entregados: totalEntregados, total_monto_aportado: totalMonto, moneda: 'COP', por_tipo: filas };

    if (formato === 'csv') {
      const esc = (v: unknown) => {
        const s = v == null ? '' : String(v);
        return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
      };
      const csv = [
        'mes;reconocimiento;entregados;monto_aportado;moneda',
        ...filas.map((f) => [mes, f.reconocimiento, f.entregados, f.monto_aportado, 'COP'].map(esc).join(';')),
      ].join('\n');
      return new Response(csv, {
        status: 200,
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': `attachment; filename="reporte-codigos-${mes}.csv"`, 'Cache-Control': 'no-store' },
      });
    }
    return new Response(JSON.stringify({ data: payload }), { status: 200, headers: HDRS });
  } catch {
    return new Response(JSON.stringify({ error: 'No se pudo generar el reporte.' }), { status: 500, headers: HDRS });
  }
};
