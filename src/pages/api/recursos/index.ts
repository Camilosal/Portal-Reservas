import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../lib/strapi';
import { getSessionToken, validateSession } from '../../../lib/auth';
import {
  ECOSYSTEM_CLASSIFICATIONS,
  ROUTE_ELIGIBLE_CLASSIFICATIONS,
  isEligibleForKnowledgeRoutes,
} from '../../../lib/kh12-ecosistema-classifier.mjs';

export const GET: APIRoute = async ({ url, request }) => {
  const origen = url.searchParams.get('origen') || undefined;
  const tipo = url.searchParams.get('tipo') || undefined;
  const clasificacionParam = (url.searchParams.get('clasificacion_ecosistema') || '').trim();
  const soloElegiblesRutas = url.searchParams.get('solo_elegibles_rutas') === 'true';
  const activo = url.searchParams.get('activo') || 'true';
  const todos = url.searchParams.get('todos') === 'true';

  // Solo el panel admin (sesión válida) puede ver recursos sin publicar
  let incluirNoPublicados = false;
  if (todos && !soloElegiblesRutas) {
    const token = getSessionToken(request.headers.get('cookie'));
    incluirNoPublicados = await validateSession(token);
  }

  const filters: Record<string, unknown> = {};
  if (origen) filters.origen = { $eq: origen };
  if (tipo) filters.tipo = { $eq: tipo };
  if (activo === 'true' || soloElegiblesRutas) filters.activo = { $eq: true };
  if (!incluirNoPublicados || soloElegiblesRutas) filters.estado_publicacion = { $eq: 'publicado' };

  const clasificacionesSolicitadas = clasificacionParam
    ? clasificacionParam.split(',').map((s) => s.trim()).filter((s) => ECOSYSTEM_CLASSIFICATIONS.includes(s))
    : [];
  if (soloElegiblesRutas) {
    const elegibles = clasificacionesSolicitadas.length
      ? clasificacionesSolicitadas.filter((c) => ROUTE_ELIGIBLE_CLASSIFICATIONS.includes(c))
      : [...ROUTE_ELIGIBLE_CLASSIFICATIONS];
    filters.clasificacion_ecosistema = elegibles.length === 1 ? { $eq: elegibles[0] } : { $in: elegibles };
  } else if (clasificacionesSolicitadas.length === 1) {
    filters.clasificacion_ecosistema = { $eq: clasificacionesSolicitadas[0] };
  } else if (clasificacionesSolicitadas.length > 1) {
    filters.clasificacion_ecosistema = { $in: clasificacionesSolicitadas };
  }

  try {
    const cacheKey = incluirNoPublicados
      ? undefined
      : `recursos:${origen || 'all'}:${tipo || 'all'}:${soloElegiblesRutas ? 'rutas' : clasificacionesSolicitadas.join('|') || 'all'}`;
    const baseQuery = {
      filters,
      sort: ['nombre:asc'],
      pagination: { page: 1, pageSize: 100 },
      // El panel admin necesita el aliado para la moderación
      ...(incluirNoPublicados ? { populate: ['aliado'] } : {}),
    };
    const response = await strapiFetch<Record<string, unknown>>(
      'recursos-reservables',
      baseQuery,
      cacheKey,
      300,
    );

    let allItems = Array.isArray(response.data) ? [...response.data] : [];
    const totalPages = Number((response.meta as any)?.pagination?.pageCount || 1);
    if (soloElegiblesRutas && totalPages > 1) {
      const extraPages = await Promise.all(
        Array.from({ length: totalPages - 1 }, (_, i) => {
          const p = i + 2;
          return strapiFetch<Record<string, unknown>>(
            'recursos-reservables',
            { ...baseQuery, pagination: { page: p, pageSize: 100 } },
            cacheKey ? `${cacheKey}:p${p}` : undefined,
            300,
          );
        }),
      );
      for (const pg of extraPages) {
        if (Array.isArray(pg?.data)) allItems.push(...pg.data);
      }
    }

    const rows = soloElegiblesRutas
      ? allItems.filter((item) => isEligibleForKnowledgeRoutes(item))
      : allItems;

    return new Response(JSON.stringify({ data: rows, meta: response.meta }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
