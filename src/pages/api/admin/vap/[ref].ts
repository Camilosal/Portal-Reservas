import type { APIRoute } from 'astro';
import { getSessionToken, validateSession } from '../../../../lib/auth';
import { AdminVapError, obtenerExpedienteAdminVap } from '../../../../lib/admin-vap';

export const GET: APIRoute = async ({ params, request }) => {
  const token = getSessionToken(request.headers.get('cookie'));
  if (!(await validateSession(token))) {
    return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
  }
  const ref = String(params.ref || '').trim();
  if (!ref) {
    return new Response(JSON.stringify({ error: 'Referencia requerida.' }), { status: 400 });
  }

  try {
    const data = await obtenerExpedienteAdminVap(ref);
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (err: any) {
    const status = err instanceof AdminVapError ? err.status : 500;
    return new Response(JSON.stringify({ error: err?.message || 'No se pudo cargar el expediente.' }), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
};
