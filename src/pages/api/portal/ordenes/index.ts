/**
 * GET /api/portal/ordenes
 * Órdenes (pedidos) del cliente de la sesión.
 */
import type { APIRoute } from 'astro';
import { listarOrdenes } from '../../../../lib/portal-data';

export const GET: APIRoute = async ({ url, locals }) => {
  const session = locals.portalSession;
  if (!session) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });

  const page = parseInt(url.searchParams.get('page') || '1');

  try {
    const { data, pagination } = await listarOrdenes(session, { page });
    return new Response(JSON.stringify({ data, meta: { pagination } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
