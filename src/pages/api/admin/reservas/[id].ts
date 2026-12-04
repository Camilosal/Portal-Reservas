import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../../lib/strapi';

export const GET: APIRoute = async ({ params }) => {
  const { id } = params;
  if (!id) return new Response(JSON.stringify({ error: 'id required' }), { status: 400 });

  try {
    const STRAPI_URL = process.env.STRAPI_URL || 'http://localhost:1337';
    const STRAPI_TOKEN = process.env.STRAPI_TOKEN || '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (STRAPI_TOKEN) headers['Authorization'] = `Bearer ${STRAPI_TOKEN}`;

    const url = `${STRAPI_URL}/api/reservas/${id}?populate[recurso][fields][]=nombre&populate[recurso][fields][]=slug&populate[recurso][fields][]=origen&populate[cliente][populate]=*&populate[disponibilidad][fields][]=fecha&populate[disponibilidad][fields][]=hora_inicio&populate[disponibilidad][fields][]=hora_fin&populate[pago][populate]=*&populate[orden][fields][]=codigo&populate[orden][fields][]=estado`;
    const res = await fetch(url, { headers });

    if (!res.ok) {
      const body = await res.text();
      return new Response(JSON.stringify({ error: `Strapi error: ${body}` }), { status: res.status });
    }

    const json = await res.json();
    return new Response(JSON.stringify(json), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
