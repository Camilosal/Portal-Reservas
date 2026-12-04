import type { APIRoute } from 'astro';
import { getSessionToken, validateSession } from '../../../../lib/auth';
import { AdminVapError, obtenerBandejaEquipoVap } from '../../../../lib/admin-vap';

export const GET: APIRoute = async ({ request, url }) => {
  const token = getSessionToken(request.headers.get('cookie'));
  if (!(await validateSession(token))) {
    return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
  }

  try {
    const data = await obtenerBandejaEquipoVap({
      filtro: url.searchParams.get('filtro') || undefined,
      q: url.searchParams.get('q') || undefined,
      limit: url.searchParams.get('limit') ? Number(url.searchParams.get('limit')) : undefined,
    });
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (err: any) {
    const status = err instanceof AdminVapError ? err.status : 500;
    return new Response(JSON.stringify({ error: err?.message || 'Error al cargar la bandeja.' }), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
};
