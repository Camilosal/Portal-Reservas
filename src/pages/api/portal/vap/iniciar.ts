import type { APIRoute } from 'astro';
import { iniciarPredioVapDesdePortal, PortalVapError } from '../../../../lib/portal-vap';

export const POST: APIRoute = async ({ request, locals }) => {
  const session = locals.portalSession;
  if (!session) {
    return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const data = await iniciarPredioVapDesdePortal(session, body);
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (err: any) {
    const status = err instanceof PortalVapError ? err.status : 500;
    return new Response(JSON.stringify({ error: err?.message || 'No se pudo iniciar el expediente.' }), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
};
