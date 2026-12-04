import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../lib/strapi';

export const GET: APIRoute = async ({ params }) => {
  const { slug } = params;
  if (!slug) return new Response(JSON.stringify({ error: 'slug required' }), { status: 400 });

  try {
    const response = await strapiFetch<Record<string, unknown>>(
      'recursos-reservables',
      { filters: { slug: { $eq: slug }, estado_publicacion: { $eq: 'publicado' } }, populate: '*' },
      `recurso:${slug}`,
      300
    );

    if (!response.data.length) {
      return new Response(JSON.stringify({ error: 'Recurso not found' }), { status: 404 });
    }

    return new Response(JSON.stringify({ data: response.data[0] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
