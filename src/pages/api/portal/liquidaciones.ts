/**
 * GET /api/portal/liquidaciones?desde=YYYY-MM&hasta=YYYY-MM
 * Reporte informativo de liquidación del aliado (default: últimos 3 meses).
 */
import type { APIRoute } from 'astro';
import { liquidacionAliado } from '../../../lib/portal-data';

const MES_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

function mesActualMenos(offset: number): string {
  const d = new Date();
  d.setUTCDate(1);
  d.setUTCMonth(d.getUTCMonth() - offset);
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

export const GET: APIRoute = async ({ locals, url }) => {
  const session = locals.portalSession;
  if (!session) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
  if (session.rol !== 'aliado') {
    return new Response(JSON.stringify({ error: 'Solo disponible para aliados' }), { status: 403 });
  }

  const desde = url.searchParams.get('desde') || mesActualMenos(2);
  const hasta = url.searchParams.get('hasta') || mesActualMenos(0);
  const recursoSlug = url.searchParams.get('recurso') || undefined;

  if (!MES_RE.test(desde) || !MES_RE.test(hasta)) {
    return new Response(JSON.stringify({ error: 'Formato de mes inválido (YYYY-MM)' }), { status: 400 });
  }
  if (recursoSlug && !/^[a-z0-9][a-z0-9-]{0,119}$/.test(recursoSlug)) {
    return new Response(JSON.stringify({ error: 'El alojamiento del reporte no es válido.' }), { status: 400 });
  }
  if (desde > hasta) {
    return new Response(JSON.stringify({ error: '"desde" no puede ser posterior a "hasta"' }), { status: 400 });
  }

  try {
    const data = await liquidacionAliado(session, desde, hasta, recursoSlug);
    if (!data) {
      return new Response(JSON.stringify({ error: 'Aliado no encontrado' }), { status: 404 });
    }
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
