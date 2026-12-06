/**
 * GET /api/portal/recursos/[id]  — detalle de un recurso propio del aliado.
 * PUT /api/portal/recursos/[id]  — edita los campos permitidos.
 *   - publicado | rechazado → la edición devuelve el recurso a borrador (re-aprobación).
 *   - pendiente_aprobacion → no se permite editar (409).
 * Propiedad garantizada por getRecursoAliado (404 si no es suyo).
 */
import type { APIRoute } from 'astro';
import { getRecursoAliado, getAliadoPropio } from '../../../../lib/portal-data';
import { validarCamposRecurso } from '../../../../lib/portal-recursos';
import { validateEcosystemClassificationInvariant } from '../../../../lib/kh12-ecosistema-classifier.mjs';
import { strapiUpdate, invalidateCache } from '../../../../lib/strapi';
import { sincronizarExperienciaIwage } from '../../../../lib/sync-iwage';

export const GET: APIRoute = async ({ locals, params }) => {
  const session = locals.portalSession;
  if (!session) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
  if (session.rol !== 'aliado') {
    return new Response(JSON.stringify({ error: 'Solo disponible para aliados' }), { status: 403 });
  }

  try {
    const recurso = await getRecursoAliado(session, params.id!);
    if (!recurso) {
      return new Response(JSON.stringify({ error: 'Recurso no encontrado' }), { status: 404 });
    }
    return new Response(JSON.stringify({ data: recurso }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};

export const PUT: APIRoute = async ({ locals, params, request }) => {
  const session = locals.portalSession;
  if (!session) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
  if (session.rol !== 'aliado') {
    return new Response(JSON.stringify({ error: 'Solo disponible para aliados' }), { status: 403 });
  }

  try {
    const recurso = await getRecursoAliado(session, params.id!);
    if (!recurso) {
      return new Response(JSON.stringify({ error: 'Recurso no encontrado' }), { status: 404 });
    }

    if (recurso.estado_publicacion === 'pendiente_aprobacion') {
      return new Response(
        JSON.stringify({ error: 'El recurso está pendiente de aprobación; no se puede editar hasta que se resuelva.' }),
        { status: 409 }
      );
    }

    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return new Response(JSON.stringify({ error: 'Body JSON requerido' }), { status: 400 });
    }

    const aliado = await getAliadoPropio(session);
    const origenes: string[] | null = aliado && Array.isArray(aliado.origenes) ? aliado.origenes : null;

    const { data, error } = validarCamposRecurso(body, origenes, { parcial: true });
    if (error) return new Response(JSON.stringify({ error }), { status: 400 });
    if (!data || Object.keys(data).length === 0) {
      return new Response(JSON.stringify({ error: 'Nada que actualizar' }), { status: 400 });
    }

    const clsCheck = validateEcosystemClassificationInvariant({ ...recurso, ...data });
    if (!clsCheck.ok) {
      return new Response(JSON.stringify({ error: clsCheck.error }), { status: 422 });
    }
    if (!recurso.clasificacion_ecosistema && clsCheck.clasificacion_ecosistema) {
      data.clasificacion_ecosistema = clsCheck.clasificacion_ecosistema;
    }

    // Editar un recurso publicado o rechazado lo devuelve a borrador (requiere re-aprobación)
    const eraPublicado = recurso.estado_publicacion === 'publicado';
    if (eraPublicado || recurso.estado_publicacion === 'rechazado') {
      data.estado_publicacion = 'borrador';
      data.notas_moderacion = null;
    }

    const actualizado = await strapiUpdate<Record<string, unknown>>(
      'recursos-reservables',
      recurso.documentId,
      data
    );

    if (eraPublicado) {
      // Sale del catálogo público: limpiar caché y despublicar la experiencia espejo
      await invalidateCache('recurso');
      await sincronizarExperienciaIwage({ ...recurso, ...data }, false);
    }

    return new Response(JSON.stringify({ data: actualizado.data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
