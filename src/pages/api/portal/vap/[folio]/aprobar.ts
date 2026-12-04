import type { APIRoute } from 'astro';
import { aprobarFichaDesdePortal, PortalVapError } from '../../../../../lib/portal-vap';

export const POST: APIRoute = async ({ params, request, locals }) => {
  const session = locals.portalSession;
  if (!session) {
    return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
  }
  const folio = String(params.folio || '').trim();
  if (!folio) {
    return new Response(JSON.stringify({ error: 'Folio requerido.' }), { status: 400 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const data = await aprobarFichaDesdePortal(session, folio, body);
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (err: any) {
    const status = err instanceof PortalVapError ? err.status : 500;
    return new Response(JSON.stringify({ error: err?.message || 'No se pudo registrar la aprobación.' }), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
};
