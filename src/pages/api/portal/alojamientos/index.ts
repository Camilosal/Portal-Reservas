import type { APIRoute } from 'astro';
import { listarAlojamientosPropios } from '../../../../lib/portal-alojamientos';

export const GET: APIRoute = async ({ locals }) => {
  const session = locals.portalSession;
  if (!session) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
  if (session.rol !== 'aliado' || !session.aliadoId) {
    return new Response(JSON.stringify({ error: 'Solo disponible para propietarios' }), { status: 403 });
  }
  try {
    const data = await listarAlojamientosPropios(session);
    return new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  } catch (error: any) {
    return new Response(JSON.stringify({ error: error.message || 'No se pudieron cargar tus alojamientos.' }), { status: 503, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
  }
};
