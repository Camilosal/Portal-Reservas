import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../../lib/strapi';

export const GET: APIRoute = async ({ url }) => {
  try {
    const q = url.searchParams.get('q') || '';
    const page = Number(url.searchParams.get('page') || '1');

    const filters: Record<string, unknown> = {};
    if (q) {
      filters.nombre = { $containsi: q };
    }

    const result = await strapiFetch('clientes', {
      filters,
      sort: 'createdAt:desc',
      pagination: { page, pageSize: 20 },
    });

    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
