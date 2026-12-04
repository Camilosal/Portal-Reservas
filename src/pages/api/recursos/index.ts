import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../lib/strapi';
import { getSessionToken, validateSession } from '../../../lib/auth';

export const GET: APIRoute = async ({ url, request }) => {
  const origen = url.searchParams.get('origen') || undefined;
  const tipo = url.searchParams.get('tipo') || undefined;
  const activo = url.searchParams.get('activo') || 'true';
  const todos = url.searchParams.get('todos') === 'true';

  // Solo el panel admin (sesión válida) puede ver recursos sin publicar
  let incluirNoPublicados = false;
  if (todos) {
    const token = getSessionToken(request.headers.get('cookie'));
    incluirNoPublicados = await validateSession(token);
  }

  const filters: Record<string, unknown> = {};
  if (origen) filters.origen = { $eq: origen };
  if (tipo) filters.tipo = { $eq: tipo };
  if (activo === 'true') filters.activo = { $eq: true };
  if (!incluirNoPublicados) filters.estado_publicacion = { $eq: 'publicado' };

  try {
    const response = await strapiFetch<Record<string, unknown>>(
      'recursos-reservables',
      {
        filters,
        sort: ['nombre:asc'],
        pagination: { pageSize: 100 },
        // El panel admin necesita el aliado para la moderación
        ...(incluirNoPublicados ? { populate: ['aliado'] } : {}),
      },
      incluirNoPublicados ? undefined : `recursos:${origen || 'all'}:${tipo || 'all'}`,
      300
    );

    return new Response(JSON.stringify({ data: response.data, meta: response.meta }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
