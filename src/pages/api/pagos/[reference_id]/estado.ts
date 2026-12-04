import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../../lib/strapi';

export const GET: APIRoute = async ({ params }) => {
  const { reference_id } = params;
  if (!reference_id) {
    return new Response(JSON.stringify({ error: 'reference_id required' }), { status: 400 });
  }

  try {
    const response = await strapiFetch<Record<string, unknown>>('pagos', {
      filters: { reference_id: { $eq: reference_id } },
      populate: ['reserva', 'orden'],
    });

    if (!response.data.length) {
      return new Response(JSON.stringify({ error: 'Pago not found' }), { status: 404 });
    }

    const pago: any = response.data[0];
    return new Response(
      JSON.stringify({
        data: {
          reference_id: pago.reference_id,
          estado: pago.estado,
          pasarela: pago.pasarela || (pago.bold_payment_id ? 'bold' : 'wompi'),
          metodo_pago: pago.metodo_pago,
          wompi_transaction_id: pago.wompi_transaction_id || null,
          monto: pago.monto ?? null,
          moneda: pago.moneda || 'COP',
          reserva_estado: pago.reserva?.estado || null,
          orden_estado: pago.orden?.estado || null,
          pagado_en: pago.pagado_en,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
