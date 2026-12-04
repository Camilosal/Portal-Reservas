/**
 * GET /api/portal/reservas/[codigo]
 * Detalle de una reserva propia (404 si no pertenece a la sesión).
 */
import type { APIRoute } from 'astro';
import { getReservaPropia } from '../../../../lib/portal-data';

export const GET: APIRoute = async ({ params, locals }) => {
  const session = locals.portalSession;
  if (!session) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });

  const { codigo } = params;
  if (!codigo) return new Response(JSON.stringify({ error: 'codigo required' }), { status: 400 });

  try {
    const reserva = await getReservaPropia(session, codigo);
    if (!reserva) {
      return new Response(JSON.stringify({ error: 'Reserva no encontrada' }), { status: 404 });
    }
    return new Response(JSON.stringify({ data: reserva }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
