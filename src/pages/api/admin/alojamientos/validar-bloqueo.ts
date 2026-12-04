import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../../lib/strapi';

/** Endpoint interno, firmado por SYNC_TOKEN: impide bloquear días con reservas activas. */
export const POST: APIRoute = async ({ request }) => {
  try {
    const { recurso_slug, desde, hasta } = await request.json();
    if (!recurso_slug || !/^\d{4}-\d{2}-\d{2}$/.test(desde || '') || !/^\d{4}-\d{2}-\d{2}$/.test(hasta || '') || hasta < desde) {
      return new Response(JSON.stringify({ error: 'recurso_slug, desde y hasta válidos son obligatorios.' }), { status: 400 });
    }

    const conflictos: any[] = [];
    let page = 1;
    let total = 0;
    do {
      const reservas = await strapiFetch<Record<string, any>>('reservas', {
        filters: {
          recurso: { slug: { $eq: recurso_slug } },
          estado: { $in: ['confirmada', 'pendiente_pago'] },
          fecha_reserva: { $lte: hasta },
        },
        fields: ['fecha_reserva', 'metadata'],
        pagination: { page, pageSize: 500 },
      });
      total = reservas.meta?.pagination?.total || 0;
      conflictos.push(...(reservas.data || []).filter((reserva: any) => {
        const llegada = reserva.fecha_reserva;
        const salida = reserva.metadata?.fecha_checkout || llegada;
        return llegada && salida && llegada <= hasta && salida > desde;
      }));
      if (total > 5000) return new Response(JSON.stringify({ error: 'El calendario requiere revisión manual.' }), { status: 503 });
      page++;
    } while ((page - 1) * 500 < total);
    return new Response(JSON.stringify({ conflicto: conflictos.length > 0, cantidad: conflictos.length }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch {
    return new Response(JSON.stringify({ error: 'No se pudo validar el calendario de reservas.' }), { status: 503 });
  }
};
