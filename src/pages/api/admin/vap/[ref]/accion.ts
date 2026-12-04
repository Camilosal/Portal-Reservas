import type { APIRoute } from 'astro';
import { getSessionToken, validateSession } from '../../../../../lib/auth';
import { AdminVapError, ejecutarAccionEquipoVap } from '../../../../../lib/admin-vap';

export const POST: APIRoute = async ({ params, request }) => {
  const token = getSessionToken(request.headers.get('cookie'));
  if (!(await validateSession(token))) {
    return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
  }

  const ref = String(params.ref || '').trim();
  try {
    const body = await request.json().catch(() => ({}));
    const accion = String(body.accion || '').trim();
    if (!accion) {
      return new Response(JSON.stringify({ error: 'Indica la acción operativa a ejecutar.' }), { status: 400 });
    }
    const data = await ejecutarAccionEquipoVap(ref, accion, body);
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (err: any) {
    const status = err instanceof AdminVapError ? err.status : 500;
    return new Response(JSON.stringify({ error: err?.message || 'No se pudo completar la acción.' }), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
};
