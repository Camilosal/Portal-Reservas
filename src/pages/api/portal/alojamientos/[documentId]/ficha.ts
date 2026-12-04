import type { APIRoute } from 'astro';
import { getFichaAlojamiento, guardarFichaAlojamiento } from '../../../../../lib/portal-alojamientos';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function resolveIdentity(locals: App.Locals, documentId: string) {
  if (locals.hospedaVerifier && locals.hospedaVerifier.propertyDocumentId === documentId) {
    return { verificadorActor: locals.hospedaVerifier.actor };
  }
  if (locals.adminActor) {
    return { verificadorActor: locals.adminActor };
  }
  if (locals.portalSession) {
    return { session: locals.portalSession };
  }
  return null;
}

export const GET: APIRoute = async ({ locals, params }) => {
  const documentId = String(params.documentId || '').trim();
  const identity = resolveIdentity(locals, documentId);
  if (!identity) return json({ error: 'No autorizado' }, 401);

  try {
    const data = await getFichaAlojamiento(documentId, identity);
    return json({ data });
  } catch (error: any) {
    return json({ error: error?.message || 'No se pudo cargar la ficha.' }, error?.status || 403);
  }
};

export const POST: APIRoute = async ({ locals, params, request }) => {
  const documentId = String(params.documentId || '').trim();
  const identity = resolveIdentity(locals, documentId);
  if (!identity) return json({ error: 'No autorizado' }, 401);

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return json({ error: 'El formulario no tiene un formato válido.' }, 400);
  }

  try {
    const fields = body.fields && typeof body.fields === 'object' ? body.fields : body;
    const data = await guardarFichaAlojamiento(documentId, identity, {
      fields,
      enviarRevision: body.enviarRevision === true,
    });
    return json({ data });
  } catch (error: any) {
    return json({ error: error?.message || 'No se pudo guardar la ficha.' }, error?.status || 400);
  }
};
