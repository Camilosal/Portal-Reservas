import type { APIRoute } from 'astro';
import { strapiFetch, strapiUpdate, invalidateCache } from '../../../../../lib/strapi';
import { getWompiConfig, voidWompiTransaction } from '../../../../../lib/wompi';
import { notificarN8n } from '../../../../../lib/notificar';
import { dispatchFormacionEnrollment } from '../../../../../lib/formacion-enrollment-outbox';

export const POST: APIRoute = async ({ params }) => {
  const { id } = params;
  if (!id) return new Response(JSON.stringify({ error: 'id required' }), { status: 400 });

  try {
    const STRAPI_URL = process.env.STRAPI_URL || 'http://localhost:1337';
    const STRAPI_TOKEN = process.env.STRAPI_TOKEN || '';
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (STRAPI_TOKEN) headers['Authorization'] = `Bearer ${STRAPI_TOKEN}`;

    const res = await fetch(`${STRAPI_URL}/api/reservas/${id}?populate[pago][populate]=*&populate[recurso][fields][]=nombre&populate[recurso][fields][]=metadata&populate[cliente][fields][]=nombre&populate[cliente][fields][]=telefono&populate[cliente][fields][]=email`, { headers });
    if (!res.ok) {
      return new Response(JSON.stringify({ error: 'Reserva no encontrada' }), { status: 404 });
    }

    const json = await res.json();
    const reserva = json.data;

    if (!reserva.pago) {
      return new Response(JSON.stringify({ error: 'Esta reserva no tiene pago asociado' }), { status: 400 });
    }

    if (reserva.pago.estado !== 'aprobado') {
      return new Response(JSON.stringify({ error: `El pago no está aprobado (estado: ${reserva.pago.estado})` }), { status: 400 });
    }

    const wompiTxId = reserva.pago.wompi_transaction_id;
    if (!wompiTxId) {
      const errorMsg = reserva.pago.bold_payment_id
        ? 'Este pago fue procesado con Bold; gestiona el reembolso directamente en el panel de Bold.'
        : 'No hay wompi_transaction_id registrado';
      return new Response(JSON.stringify({ error: errorMsg }), { status: 400 });
    }

    const refundResult = await voidWompiTransaction(wompiTxId);

    await strapiUpdate('pagos', reserva.pago.documentId, {
      estado: 'reembolsado',
      datos_transaccion: { ...(reserva.pago.datos_transaccion || {}), void: refundResult },
    });

    await strapiUpdate('reservas', id, {
      estado: 'reembolsada',
      cancelada_en: new Date().toISOString(),
    });

    await invalidateCache('reservas');
    await invalidateCache('pagos');

    await dispatchFormacionEnrollment({
      eventType: 'enrollment.refunded',
      reference: reserva.pago?.reference_id || reserva.codigo,
      transactionId: wompiTxId,
      recurso: reserva.recurso,
      cliente: reserva.cliente || {},
      amountInCents: Math.round(Number(reserva.pago?.monto || reserva.precio_total || 0) * 100),
      currency: reserva.pago?.moneda || reserva.moneda || 'COP',
      paymentDocumentId: reserva.pago?.documentId || null,
      environment: getWompiConfig().sandbox ? 'test' : 'prod',
    }).catch(() => {});

    await notificarN8n({
      evento: 'reserva_cancelada',
      codigo: reserva.codigo,
      estado: 'reembolsada',
      recurso_nombre: reserva.recurso?.nombre || '',
      cliente_nombre: reserva.cliente?.nombre || '',
      cliente_telefono: reserva.cliente?.telefono,
      cliente_email: reserva.cliente?.email,
      cantidad_personas: reserva.cantidad_personas || 1,
      precio_total: Number(reserva.precio_total) || 0,
      moneda: 'COP',
      tipo_reserva: reserva.tipo_reserva || 'pagada',
      timestamp: new Date().toISOString(),
    });

    return new Response(JSON.stringify({ success: true, refund: refundResult }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
