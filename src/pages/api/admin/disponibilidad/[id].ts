import type { APIRoute } from 'astro';
import { strapiUpdate, strapiDelete, invalidateCache } from '../../../../lib/strapi';

export const PUT: APIRoute = async ({ params, request }) => {
  const { id } = params;
  if (!id) return new Response(JSON.stringify({ error: 'id required' }), { status: 400 });

  try {
    const body = await request.json();
    const allowed = ['capacidad_total', 'estado', 'precio_override', 'hora_inicio', 'hora_fin'];
    const data: Record<string, unknown> = {};
    for (const key of allowed) {
      if (body[key] !== undefined) data[key] = body[key];
    }

    if (Object.keys(data).length === 0) {
      return new Response(JSON.stringify({ error: 'No valid fields to update' }), { status: 400 });
    }

    const updated = await strapiUpdate('disponibilidades', id, data);
    await invalidateCache('disponibilidad');
    return new Response(JSON.stringify({ data: updated.data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};

export const POST: APIRoute = async ({ params, request }) => {
  const { id } = params;
  if (!id) return new Response(null, { status: 302, headers: { Location: '/calendario' } });

  try {
    const formData = await request.formData();
    const action = formData.get('action') as string;

    if (action === 'delete') {
      await strapiDelete('disponibilidades', id);
      await invalidateCache('disponibilidad');
      const recurso = formData.get('recurso') as string || '';
      const mes = formData.get('mes') as string || '';
      return new Response(null, { status: 302, headers: { Location: `/calendario?recurso=${recurso}&mes=${mes}` } });
    }

    const data: Record<string, unknown> = {};
    if (formData.get('capacidad_total')) data.capacidad_total = Number(formData.get('capacidad_total'));
    if (formData.get('estado')) data.estado = formData.get('estado');
    if (formData.get('precio_override')) data.precio_override = Number(formData.get('precio_override'));

    if (Object.keys(data).length > 0) {
      await strapiUpdate('disponibilidades', id, data);
      await invalidateCache('disponibilidad');
    }

    const recurso = formData.get('recurso') as string || '';
    const mes = formData.get('mes') as string || '';
    return new Response(null, { status: 302, headers: { Location: `/calendario?recurso=${recurso}&mes=${mes}` } });
  } catch {
    return new Response(null, { status: 302, headers: { Location: '/calendario' } });
  }
};
