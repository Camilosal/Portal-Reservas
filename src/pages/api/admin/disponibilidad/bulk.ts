import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../../lib/strapi';
import { generateSlotsForResource, parseConfig } from '../../../../lib/disponibilidad';

export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await request.json();
    const { recurso_slug, dias_adelante = 30 } = body;

    if (!recurso_slug) {
      return new Response(JSON.stringify({ error: 'recurso_slug required' }), { status: 400 });
    }

    const recursoRes = await strapiFetch<Record<string, unknown>>('recursos-reservables', {
      filters: { slug: { $eq: recurso_slug } },
    });

    if (!recursoRes.data.length) {
      return new Response(JSON.stringify({ error: 'Recurso not found' }), { status: 404 });
    }

    const recurso: any = recursoRes.data[0];
    const config = parseConfig(recurso.config_disponibilidad);
    const creados = await generateSlotsForResource(recurso.documentId, config, dias_adelante);

    return new Response(
      JSON.stringify({ data: { recurso: recurso_slug, slots_creados: creados, dias_adelante } }),
      { status: 201, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
