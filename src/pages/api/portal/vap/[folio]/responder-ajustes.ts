import type { APIRoute } from 'astro';
import { PortalVapError, responderAjustesDesdePortal } from '../../../../../lib/portal-vap';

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
    const rawResp = Array.isArray(body.respuestas) ? body.respuestas : [];
    const respuestas = rawResp
      .filter((r: any) => r && typeof r.id === 'string' && typeof r.respuesta_propietario === 'string')
      .map((r: any) => ({
        id: r.id.trim(),
        respuesta_propietario: r.respuesta_propietario.trim(),
      }))
      .filter((r: any) => r.id && r.respuesta_propietario);

    if (respuestas.length === 0) {
      return new Response(JSON.stringify({ error: 'Escribe la respuesta para al menos un ajuste pendiente.' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const data = await responderAjustesDesdePortal(session, folio, respuestas);
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (err: any) {
    const status = err instanceof PortalVapError ? err.status : 500;
    return new Response(JSON.stringify({ error: err?.message || 'No se pudieron guardar las respuestas.' }), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
};
