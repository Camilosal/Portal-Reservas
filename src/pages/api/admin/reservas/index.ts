import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../../lib/strapi';

export const GET: APIRoute = async ({ url }) => {
  const estado = url.searchParams.get('estado') || undefined;
  const origen = url.searchParams.get('origen') || undefined;
  const desde = url.searchParams.get('desde') || undefined;
  const hasta = url.searchParams.get('hasta') || undefined;
  const page = parseInt(url.searchParams.get('page') || '1');

  const filters: Record<string, unknown> = {};
  if (estado) filters.estado = { $eq: estado };
  if (desde && hasta) filters.fecha_reserva = { $gte: desde, $lte: hasta };

  try {
    const response = await strapiFetch<Record<string, unknown>>(
      'reservas',
      {
        filters,
        populate: ['recurso', 'cliente', 'pago'],
        sort: ['createdAt:desc'],
        pagination: { page, pageSize: 25 },
      }
    );

    return new Response(JSON.stringify({ data: response.data, meta: response.meta }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
