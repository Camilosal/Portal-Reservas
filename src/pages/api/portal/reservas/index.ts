/**
 * GET /api/portal/reservas
 * Reservas de la sesión: cliente → sus reservas; aliado → reservas de sus recursos.
 */
import type { APIRoute } from 'astro';
import { listarReservas, type ReservaPortalVista } from '../../../../lib/portal-data';

export const GET: APIRoute = async ({ url, locals }) => {
  const session = locals.portalSession;
  if (!session) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });

  const estado = url.searchParams.get('estado') || undefined;
  const page = parseInt(url.searchParams.get('page') || '1');
  const vistaRaw = url.searchParams.get('vista');
  const vista: ReservaPortalVista = vistaRaw === 'como_huesped' || vistaRaw === 'de_mis_recursos'
    ? vistaRaw
    : 'todas';

  try {
    const { data, pagination } = await listarReservas(session, { estado, page, vista });
    return new Response(JSON.stringify({ data, meta: { pagination } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
