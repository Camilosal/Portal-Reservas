/**
 * GET  /api/portal/recursos  — recursos del aliado de la sesión.
 * POST /api/portal/recursos  — crea un recurso en estado borrador.
 * Regla de oro: el aliado sale SIEMPRE de la sesión, jamás del request.
 */
import type { APIRoute } from 'astro';
import { listarRecursosAliado, getAliadoPropio } from '../../../lib/portal-data';
import { validarCamposRecurso, generarSlugBase } from '../../../lib/portal-recursos';
import { strapiCreate, strapiFetch } from '../../../lib/strapi';

export const GET: APIRoute = async ({ locals }) => {
  const session = locals.portalSession;
  if (!session) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
  if (session.rol !== 'aliado') {
    return new Response(JSON.stringify({ error: 'Solo disponible para aliados' }), { status: 403 });
  }

  try {
    const data = await listarRecursosAliado(session);
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};

export const POST: APIRoute = async ({ locals, request }) => {
  const session = locals.portalSession;
  if (!session) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
  if (session.rol !== 'aliado' || !session.aliadoId) {
    return new Response(JSON.stringify({ error: 'Solo disponible para aliados' }), { status: 403 });
  }

  try {
    const body = await request.json().catch(() => null);
    if (!body || typeof body !== 'object') {
      return new Response(JSON.stringify({ error: 'Body JSON requerido' }), { status: 400 });
    }

    const aliado = await getAliadoPropio(session);
    if (!aliado) {
      return new Response(JSON.stringify({ error: 'Aliado no encontrado' }), { status: 403 });
    }
    const origenes: string[] | null = Array.isArray(aliado.origenes) ? aliado.origenes : null;

    const { data, error } = validarCamposRecurso(body, origenes, { requireClasificacion: true });
    if (error) return new Response(JSON.stringify({ error }), { status: 400 });

    // Slug generado por el sistema (Strapi no autogenera el uid vía API);
    // el sync inverso a iwage hace upsert por slug.
    const base = generarSlugBase(String(data!.nombre));
    const existentes = await strapiFetch<Array<{ slug: string | null }>>('recursos-reservables', {
      filters: { slug: { $startsWith: base } },
      fields: ['slug'],
      pagination: { pageSize: 100 },
    });
    const ocupados = new Set((existentes.data || []).map((r) => r.slug));
    let slug = base;
    for (let i = 2; ocupados.has(slug); i++) slug = `${base}-${i}`;

    // Campos que controla el sistema: nunca vienen del request
    const creado = await strapiCreate<Record<string, unknown>>('recursos-reservables', {
      ...data,
      slug,
      estado_publicacion: 'borrador',
      activo: true,
      aliado: session.aliadoId,
    });

    return new Response(JSON.stringify({ data: creado.data }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
