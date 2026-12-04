import type { APIRoute } from 'astro';
import { vincularFolioValoracionPropio } from '../../../../lib/portal-alojamientos';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const POST: APIRoute = async ({ locals, request }) => {
  const session = locals.portalSession;
  if (!session) return json({ error: 'Debes iniciar sesión.' }, 401);

  const body = await request.json().catch(() => null);
  const folio = typeof body?.folio === 'string' ? body.folio.trim() : '';
  if (!folio) return json({ error: 'Ingresa el folio UUID de tu valoración.' }, 400);

  try {
    const data = await vincularFolioValoracionPropio(session, folio);
    return json({ data });
  } catch (error: any) {
    return json({ error: error?.message || 'No pudimos vincular el folio.' }, error?.status || 400);
  }
};
