import type { APIRoute } from 'astro';
import { strapiFetch, strapiUpdate } from '../../../../lib/strapi';
import { liberarSlot, liberarRango } from '../../../../lib/disponibilidad';

export const POST: APIRoute = async ({ params, request }) => {
  const { codigo } = params;
  if (!codigo) return new Response(JSON.stringify({ error: 'codigo required' }), { status: 400 });

  try {
    const body = await request.json().catch(() => ({}));
    const motivo = body.motivo || 'Cancelada por el cliente';

    const response = await strapiFetch<Record<string, unknown>>('reservas', {
      filters: { codigo: { $eq: codigo } },
      populate: ['disponibilidad', 'pago'],
    });

    if (!response.data.length) {
      return new Response(JSON.stringify({ error: 'Reserva not found' }), { status: 404 });
    }

    const reserva: any = response.data[0];

    if (['cancelada', 'reembolsada', 'completada'].includes(reserva.estado)) {
      return new Response(
        JSON.stringify({ error: `No se puede cancelar una reserva en estado: ${reserva.estado}` }),
        { status: 409 }
      );
    }

    // Release capacity: rango de fechas (estancias) o slot único
    const disponibilidadIds: string[] = Array.isArray(reserva.metadata?.disponibilidad_ids)
      ? reserva.metadata.disponibilidad_ids
      : [];

    if (disponibilidadIds.length > 0) {
      await liberarRango(disponibilidadIds);
    } else if (reserva.disponibilidad?.documentId) {
      await liberarSlot(reserva.disponibilidad.documentId, reserva.cantidad_personas || 1);
    }

    // Update reserva state
    await strapiUpdate('reservas', reserva.documentId, {
      estado: 'cancelada',
      cancelada_en: new Date().toISOString(),
      motivo_cancelacion: motivo,
    });

    // TODO: If pago exists and was approved, trigger void/refund via Wompi
    // const pago = reserva.pago;
    // if (pago?.estado === 'aprobado' && pago?.wompi_transaction_id) { await voidWompiTransaction(pago.wompi_transaction_id); }

    return new Response(
      JSON.stringify({ data: { codigo, estado: 'cancelada', mensaje: 'Reserva cancelada exitosamente' } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
