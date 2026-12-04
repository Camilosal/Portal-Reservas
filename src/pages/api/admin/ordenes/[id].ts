import type { APIRoute } from 'astro';
import { strapiUpdate, invalidateCache } from '../../../../lib/strapi';

const STRAPI_URL = process.env.STRAPI_URL || 'http://localhost:1337';
const STRAPI_TOKEN = process.env.STRAPI_TOKEN || '';

function getHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (STRAPI_TOKEN) headers['Authorization'] = `Bearer ${STRAPI_TOKEN}`;
  return headers;
}

export const GET: APIRoute = async ({ params }) => {
  const { id } = params;
  if (!id) return new Response(JSON.stringify({ error: 'id required' }), { status: 400 });

  try {
    const res = await fetch(`${STRAPI_URL}/api/ordenes/${id}?populate[cliente][populate]=*&populate[reservas][populate][recurso][fields][]=nombre&populate[reservas][populate][disponibilidad][fields][]=fecha&populate[reservas][populate][disponibilidad][fields][]=hora_inicio&populate[pago][populate]=*`, { headers: getHeaders() });
    if (!res.ok) {
      return new Response(JSON.stringify({ error: 'Orden no encontrada' }), { status: 404 });
    }
    const json = await res.json();
    return new Response(JSON.stringify(json), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};

export const POST: APIRoute = async ({ params, request }) => {
  const { id } = params;
  if (!id) return new Response(null, { status: 302, headers: { Location: '/ordenes' } });

  try {
    const formData = await request.formData();
    const estado = (formData.get('estado') as string) || '';

    const validStates = ['pendiente', 'confirmada', 'completada', 'cancelada', 'expirada', 'reembolsada'];
    if (!estado || !validStates.includes(estado)) {
      return new Response(null, { status: 302, headers: { Location: `/ordenes/${id}` } });
    }

    const updateData: Record<string, unknown> = { estado };
    if (estado === 'confirmada') updateData.confirmada_en = new Date().toISOString();

    await strapiUpdate('ordenes', id, updateData);
    await invalidateCache('ordenes');
    return new Response(null, { status: 302, headers: { Location: `/ordenes/${id}?ok=1` } });
  } catch {
    return new Response(null, { status: 302, headers: { Location: `/ordenes/${id}?error=1` } });
  }
};
