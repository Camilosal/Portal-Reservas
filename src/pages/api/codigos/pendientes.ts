/**
 * GET /api/codigos/pendientes — Cola de H (admin).
 * Filtros: ?estado=activo|redimido|entregado|anulado|todos (default: activo,redimido)
 *          ?experimento=<slug>
 *          ?formato=csv (descarga; MVP semanal si el admin tarda)
 */
import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../lib/strapi';
import { esAdmin } from '../../../lib/codigos';

const HDRS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

const ESTADOS = ['activo', 'redimido', 'entregado', 'anulado'];

function fila(c: any) {
  return {
    documentId: c.documentId || null,
    tipo: c.tipo_reconocimiento || null,
    experimento_slug: c.experimento_slug,
    cola: c.cola || null,
    monto: Number(c.monto) || 0,
    moneda: c.moneda || 'COP',
    email_aportante: c.email_aportante,
    nombre_aportante: c.nombre_aportante || null,
    tramo: c.tramo ?? 0,
    reconocimiento: c.reconocimiento || null,
    estado: c.estado,
    orden_codigo: c.orden_codigo || null,
    emitida_en: c.emitida_en || null,
    redimida_en: c.redimida_en || null,
    entregada_en: c.entregada_en || null,
    canal_entrega: c.canal_entrega || null,
    evidencia: c.evidencia || null,
    motivo_anulacion: c.motivo_anulacion || null,
  };
}

function aCsv(rows: Array<ReturnType<typeof fila>>): string {
  const cols = ['experimento_slug', 'cola', 'monto', 'moneda', 'email_aportante', 'nombre_aportante', 'tramo', 'tipo', 'reconocimiento', 'estado', 'orden_codigo', 'emitida_en', 'redimida_en', 'entregada_en', 'canal_entrega'];
  const esc = (v: unknown) => {
    const s = v == null ? '' : String(v);
    return /[",\n;]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  return [cols.join(';'), ...rows.map((r) => cols.map((k) => esc((r as any)[k])).join(';'))].join('\n');
}

export const GET: APIRoute = async ({ request, url }) => {
  if (!(await esAdmin(request))) {
    return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401, headers: HDRS });
  }

  const estadoParam = (url.searchParams.get('estado') || '').trim();
  const experimento = (url.searchParams.get('experimento') || '').trim().slice(0, 120);
  const tipo = (url.searchParams.get('tipo') || '').trim();
  const formato = (url.searchParams.get('formato') || '').trim();
  if (tipo && !['digital', 'fisico', 'todos'].includes(tipo)) {
    return new Response(JSON.stringify({ error: 'tipo debe ser digital, fisico o todos.' }), { status: 400, headers: HDRS });
  }
  const estados = estadoParam === 'todos'
    ? ESTADOS
    : estadoParam
      ? estadoParam.split(',').map((s) => s.trim()).filter((s) => ESTADOS.includes(s))
      : ['activo', 'redimido'];
  if (estados.length === 0) {
    return new Response(JSON.stringify({ error: 'estado inválido.' }), { status: 400, headers: HDRS });
  }

  try {
    const filters: Record<string, unknown> = { estado: { $in: estados } };
    if (experimento) filters.experimento_slug = { $eq: experimento };
    if (tipo && tipo !== 'todos') filters.tipo_reconocimiento = { $eq: tipo };
    const res = await strapiFetch<Record<string, unknown>>('codigos', {
      filters,
      sort: ['emitida_en:asc'],
      pagination: { pageSize: 500 },
    });
    const rows = ((res as any).data || []).map(fila);

    if (formato === 'csv') {
      return new Response(aCsv(rows), {
        status: 200,
        headers: { 'Content-Type': 'text/csv; charset=utf-8', 'Content-Disposition': 'attachment; filename="cola-codigos.csv"', 'Cache-Control': 'no-store' },
      });
    }
    return new Response(JSON.stringify({ data: rows, total: rows.length }), { status: 200, headers: HDRS });
  } catch {
    return new Response(JSON.stringify({ error: 'No se pudo cargar la cola.' }), { status: 500, headers: HDRS });
  }
};
