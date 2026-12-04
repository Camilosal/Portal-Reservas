import type { APIRoute } from 'astro';
import { strapiUpdate, strapiFetch, invalidateCache } from '../../../../lib/strapi';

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
    const res = await fetch(`${STRAPI_URL}/api/clientes/${id}?populate[reservas][populate][recurso][fields][]=nombre&populate[reservas][fields][]=codigo&populate[reservas][fields][]=estado&populate[reservas][fields][]=fecha_reserva&populate[reservas][fields][]=precio_total`, { headers: getHeaders() });
    if (!res.ok) {
      return new Response(JSON.stringify({ error: 'Cliente no encontrado' }), { status: 404 });
    }
    const json = await res.json();
    return new Response(JSON.stringify(json), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};

export const POST: APIRoute = async ({ params, request }) => {
  const { id } = params;
  if (!id) return new Response(null, { status: 302, headers: { Location: '/clientes' } });

  try {
    const formData = await request.formData();
    const nombre = (formData.get('nombre') as string || '').trim();
    const email = (formData.get('email') as string || '').trim();
    const telefono = (formData.get('telefono') as string || '').trim();
    const documento_tipo = (formData.get('documento_tipo') as string || '').trim();
    const documento_numero = (formData.get('documento_numero') as string || '').trim();

    if (!nombre) {
      return new Response(null, { status: 302, headers: { Location: `/clientes/${id}?error=Nombre requerido` } });
    }

    const data: Record<string, unknown> = { nombre };
    if (email) data.email = email;
    if (telefono) data.telefono = telefono;
    if (documento_tipo) data.documento_tipo = documento_tipo;
    if (documento_numero) data.documento_numero = documento_numero;

    await strapiUpdate('clientes', id, data);
    await invalidateCache('clientes');
    return new Response(null, { status: 302, headers: { Location: `/clientes/${id}?ok=1` } });
  } catch (err: any) {
    return new Response(null, { status: 302, headers: { Location: `/clientes/${id}?error=${encodeURIComponent(err.message)}` } });
  }
};
