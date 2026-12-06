import type { APIRoute } from 'astro';
import { dispatchFormacionEnrollment, dispatchFormacionSnapshotEvents } from '../../../../../lib/formacion-enrollment-outbox';
import { isKh11FlagEnabled } from '../../../../../lib/kh11-commerce-core.mjs';
import { strapiFetch, strapiUpdate, invalidateCache } from '../../../../../lib/strapi';
import { getWompiConfig, voidWompiTransaction } from '../../../../../lib/wompi';

export const POST: APIRoute = async ({ params }) => {
  const { id } = params;
  if (!id) return new Response(null, { status: 302, headers: { Location: '/pagos' } });

  try {
    const pagoRes = await strapiFetch<Record<string, any>>('pagos', {
      filters: { documentId: { $eq: id } },
      populate: [
        'reserva.recurso',
        'reserva.cliente',
        'orden.cliente',
        'orden.reservas.recurso',
        'orden.reservas.cliente',
      ],
      pagination: { pageSize: 1 },
    });
    const pago = pagoRes.data[0];
    if (!pago) {
      return new Response(null, { status: 302, headers: { Location: `/pagos/${id}?error=No encontrado` } });
    }

    if (pago.estado !== 'aprobado') {
      return new Response(null, { status: 302, headers: { Location: `/pagos/${id}?error=Solo pagos aprobados` } });
    }

    const wompiTxId = pago.wompi_transaction_id;
    if (!wompiTxId) {
      const msg = pago.bold_payment_id
        ? 'Pago procesado con Bold legado; gestiona el reembolso directo en Bold.'
        : 'Sin wompi_transaction_id';
      return new Response(null, {
        status: 302,
        headers: { Location: `/pagos/${id}?error=${encodeURIComponent(msg)}` },
      });
    }

    const refundResult = await voidWompiTransaction(wompiTxId);

    await strapiUpdate('pagos', id, {
      estado: 'reembolsado',
      datos_transaccion: { ...(pago.datos_transaccion || {}), void: refundResult },
    });

    const reservasAsociadas = Array.isArray(pago.orden?.reservas) && pago.orden.reservas.length > 0
      ? pago.orden.reservas
      : pago.reserva
        ? [pago.reserva]
        : [];
    const wompiEnv = getWompiConfig().sandbox ? 'test' : 'prod';
    if (pago.orden?.metadata?.kh11_snapshot && isKh11FlagEnabled('KH11_OUTBOX_V2_ENABLED')) {
      await dispatchFormacionSnapshotEvents({
        eventType: 'enrollment.refunded',
        orden: pago.orden,
        reference: pago.reference_id || pago.orden?.codigo || id,
        transactionId: wompiTxId,
        cliente: pago.orden?.cliente || {},
        paymentDocumentId: pago.documentId || id,
        environment: wompiEnv,
      }).catch(() => {});
    } else {
      for (const r of reservasAsociadas) {
        const clienteObj = pago.orden?.cliente || r?.cliente || {};
        const itemCents = reservasAsociadas.length > 1 && Number(r?.precio_total) > 0
          ? Math.round(Number(r.precio_total) * 100)
          : Math.round(Number(pago.monto || 0) * 100);
        await dispatchFormacionEnrollment({
          eventType: 'enrollment.refunded',
          reference: pago.reference_id || r?.codigo || id,
          transactionId: wompiTxId,
          recurso: r?.recurso,
          cliente: clienteObj,
          amountInCents: itemCents,
          currency: pago.moneda || 'COP',
          paymentDocumentId: pago.documentId || id,
          environment: wompiEnv,
        }).catch(() => {});
      }
    }

    await invalidateCache('pagos');
    return new Response(null, { status: 302, headers: { Location: `/pagos/${id}?ok=1` } });
  } catch (err: any) {
    return new Response(null, {
      status: 302,
      headers: { Location: `/pagos/${id}?error=${encodeURIComponent(err.message)}` },
    });
  }
};
