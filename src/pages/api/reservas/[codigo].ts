import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../lib/strapi';

export const GET: APIRoute = async ({ params }) => {
  const { codigo } = params;
  if (!codigo) return new Response(JSON.stringify({ error: 'codigo required' }), { status: 400 });

  try {
    const response = await strapiFetch<Record<string, unknown>>(
      'reservas',
      {
        filters: { codigo: { $eq: codigo } },
        populate: ['recurso', 'cliente', 'pago', 'disponibilidad'],
      }
    );

    if (!response.data.length) {
      return new Response(JSON.stringify({ error: 'Reserva not found' }), { status: 404 });
    }

    return new Response(JSON.stringify({ data: response.data[0] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
