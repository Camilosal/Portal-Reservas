import type { APIRoute } from 'astro';
import { getSlotsDisponibles } from '../../../lib/disponibilidad';

export const GET: APIRoute = async ({ url }) => {
  const recurso = url.searchParams.get('recurso');
  const desde = url.searchParams.get('desde');
  const hasta = url.searchParams.get('hasta');

  if (!recurso || !desde || !hasta) {
    return new Response(
      JSON.stringify({ error: 'Params required: recurso, desde (YYYY-MM-DD), hasta (YYYY-MM-DD)' }),
      { status: 400 }
    );
  }

  try {
    const slots = await getSlotsDisponibles(recurso, desde, hasta);
    return new Response(JSON.stringify({ data: slots, total: slots.length }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
