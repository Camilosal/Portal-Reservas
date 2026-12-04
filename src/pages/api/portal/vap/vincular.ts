import type { APIRoute } from 'astro';
import { PortalVapError, vincularFolioVapEnPortal } from '../../../../lib/portal-vap';

export const POST: APIRoute = async ({ request, locals }) => {
  const session = locals.portalSession;
  if (!session) {
    return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
  }

  try {
    const body = await request.json().catch(() => ({}));
    const folio = String(body.folio || '').trim();
    const data = await vincularFolioVapEnPortal(session, folio);
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (err: any) {
    const status = err instanceof PortalVapError ? err.status : 500;
    return new Response(JSON.stringify({ error: err?.message || 'No se pudo vincular el folio.' }), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
};
