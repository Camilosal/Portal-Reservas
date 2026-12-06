import type { APIRoute } from 'astro';
import { strapiAction, strapiFetch, strapiUpdate } from '../../../lib/strapi';
import { liberarRango, liberarSlot } from '../../../lib/disponibilidad';
import { getWompiConfig, getWompiTransaction, parseWompiTransactionEvent, verifyWompiEventSignature, wompiEventEnvironmentMatches } from '../../../lib/wompi';
import { createIwaGranjaPaymentResult, deliverIwaGranjaPaymentResult, type IwaGranjaPaymentResult } from '../../../lib/iwagranja-payment-results';
import { notificarN8n } from '../../../lib/notificar';
import { emitirCodigosParaOrden } from '../../../lib/codigos';
import { dispatchFormacionEnrollment, dispatchFormacionSnapshotEvents } from '../../../lib/formacion-enrollment-outbox';
import { dispatchStoreNodeSyncEvents } from '../../../lib/kh12-store-webhook';
import { isKh11FlagEnabled } from '../../../lib/kh11-commerce-core.mjs';

async function liberarCapacidadReserva(reserva: any) {
  if (!reserva) return;
  const rangoIds: string[] = Array.isArray(reserva?.metadata?.disponibilidad_ids)
    ? reserva.metadata.disponibilidad_ids.filter((id: unknown) => typeof id === 'string' && id)
    : [];
  if (rangoIds.length > 0) {
    await liberarRango(rangoIds).catch(() => {});
    return;
  }
  if (reserva?.disponibilidad?.documentId) {
    await liberarSlot(reserva.disponibilidad.documentId, reserva.cantidad_personas || 1).catch(() => {});
  }
}

async function liberarYExpirarAsociados(
  orden: any,
  ordenReservas: any[],
  reservaSingle: any,
) {
  if (orden) {
    for (const r of ordenReservas) {
      await liberarCapacidadReserva(r);
      if (r?.documentId) {
        await strapiUpdate('reservas', r.documentId, { estado: 'expirada' });
      }
    }
    await strapiUpdate('ordenes', orden.documentId, { estado: 'expirada' });
  } else if (reservaSingle?.documentId) {
    await liberarCapacidadReserva(reservaSingle);
    await strapiUpdate('reservas', reservaSingle.documentId, { estado: 'expirada' });
  }
}

function webhookResponse(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

async function processIwaGranjaPayment(
  tx: ReturnType<typeof parseWompiTransactionEvent>,
  environment: 'test' | 'prod',
): Promise<Response> {
  if (!tx.reference || !/^IWG-[A-Za-z0-9-]{8,100}$/.test(tx.reference)) {
    return webhookResponse({ error: 'Referencia de suscripción no válida.' }, 400);
  }
  const event = createIwaGranjaPaymentResult(tx, environment);
  if (!event) return webhookResponse({ error: 'No se pudo construir el resultado firmado.' }, 409);

  let persisted: { eventId: string; eventDocumentId: string; deliveryStatus: string; duplicate: boolean; reviewRequired: boolean };
  try {
    persisted = await strapiAction<typeof persisted>('pago-eventos/wompi/process', 'POST', { event });
  } catch (error: any) {
    console.error('[Wompi Webhook] No se pudo persistir el evento IwaGranja:', error?.message || error);
    return webhookResponse({ error: 'No fue posible guardar el resultado del pago. Wompi puede reintentar el evento.' }, 503);
  }

  if (persisted.deliveryStatus === 'delivered' || persisted.deliveryStatus === 'review' || persisted.deliveryStatus === 'exhausted') {
    return webhookResponse({
      received: true,
      idempotent: persisted.duplicate,
      reviewRequired: persisted.reviewRequired,
      deliveryStatus: persisted.deliveryStatus,
    });
  }

  try {
    const claim = await strapiAction<{ items: Array<{ eventDocumentId: string; eventId: string; eventPayload: IwaGranjaPaymentResult; claimToken: string }> }>(
      'pago-eventos/claim-due',
      'POST',
      { eventId: event.eventId, claimTokenPrefix: 'webhook', limit: 1 },
    );
    const item = Array.isArray(claim.items) ? claim.items[0] : null;
    if (item && item.eventId === event.eventId && item.claimToken) {
      const delivery = await deliverIwaGranjaPaymentResult(item.eventPayload);
      await strapiAction('pago-eventos/complete-delivery', 'POST', {
        eventDocumentId: item.eventDocumentId,
        claimToken: item.claimToken,
        delivery: {
          classification: delivery.classification,
          status: delivery.status,
          error: delivery.error,
          retryAfterMs: delivery.retryAfterMs,
          paymentStatus: delivery.paymentStatus,
        },
      });
      return webhookResponse({
        received: true,
        deliveryStatus: delivery.classification === 'accepted' ? 'delivered' : delivery.classification,
        reviewRequired: delivery.reviewRequired,
      });
    }
  } catch (error: any) {
    // El evento ya quedó persistido y el worker podrá reclamarlo tras vencer su lease.
    console.error('[Wompi Webhook] Resultado guardado para reintento:', error?.message || error);
  }

  return webhookResponse({ received: true, queued: true, eventId: event.eventId });
}

async function recordSharedPaymentReview(
  tx: ReturnType<typeof parseWompiTransactionEvent>,
  environment: 'test' | 'prod',
  reasonCode: 'voided_after_approved' | 'conflicting_terminal_status',
): Promise<Response> {
  try {
    await strapiAction('pago-revisiones/operaciones/record-reservas-event', 'POST', {
      reference: tx.reference,
      transactionId: tx.transactionId,
      environment,
      providerStatus: tx.status,
      amountInCents: tx.amountInCents,
      currency: tx.currency,
      reasonCode,
    });
    return webhookResponse({ received: true, reviewRequired: true, reason: reasonCode });
  } catch (error: any) {
    console.error('[Wompi Webhook] No se pudo guardar la revisión ORD/RSV:', error?.message || error);
    return webhookResponse({ error: 'No fue posible guardar la revisión del pago. Wompi puede reintentar el evento.' }, 503);
  }
}

async function updateSharedPayment(
  pago: any,
  update: Record<string, unknown>,
  tx: ReturnType<typeof parseWompiTransactionEvent>,
  environment: 'test' | 'prod',
): Promise<Response | null> {
  try {
    await strapiUpdate('pagos', pago.documentId, update);
    return null;
  } catch (error: any) {
    if (!String(error?.message || '').includes('wompi_transaction_unique_conflict')) throw error;
    return recordSharedPaymentReview(tx, environment, 'transaction_already_linked');
  }
}

export const POST: APIRoute = async ({ request }) => {
  try {
    const payload = (await request.json().catch(() => null)) as Record<string, any> | null;
    if (!payload || typeof payload !== 'object') {
      return new Response(JSON.stringify({ error: 'Payload webhook inválido' }), { status: 400 });
    }

    const wompiConfig = getWompiConfig();
    if (!wompiConfig.eventsSecret) {
      return new Response(JSON.stringify({ error: 'El secreto de eventos Wompi no está configurado' }), { status: 503 });
    }

    const headerChecksum = request.headers.get('x-event-checksum');
    if (!verifyWompiEventSignature(payload, headerChecksum, wompiConfig.eventsSecret)) {
      return new Response(JSON.stringify({ error: 'Firma de webhook Wompi inválida' }), { status: 401 });
    }
    if (!wompiEventEnvironmentMatches(payload.environment, wompiConfig.sandbox)) {
      return new Response(JSON.stringify({ error: 'El evento pertenece a otro ambiente de Wompi' }), { status: 409 });
    }

    let tx = parseWompiTransactionEvent(payload);
    if (tx.eventType && tx.eventType !== 'transaction.updated') {
      return new Response(JSON.stringify({ received: true, ignored: true, event: tx.eventType }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const signedProperties = payload.signature?.properties;
    if (!Array.isArray(signedProperties) || !signedProperties.includes('transaction.id')) {
      return webhookResponse({ error: 'El evento no firma el ID de transacción de Wompi.' }, 401);
    }
    if (!tx.transactionId) {
      return webhookResponse({ error: 'El evento no incluye un ID de transacción válido.' }, 400);
    }
    if (!wompiConfig.privateKey) {
      return webhookResponse({ error: 'La verificación de transacciones Wompi no está disponible.' }, 503);
    }

    let authoritativeTransaction: Record<string, any>;
    try {
      authoritativeTransaction = await getWompiTransaction(tx.transactionId, {
        privateKey: wompiConfig.privateKey,
      });
    } catch (error: any) {
      console.error('[Wompi Webhook] No se pudo consultar la transacción:', error?.message || error);
      return webhookResponse({ error: 'No fue posible verificar el pago con Wompi. El evento se reintentará.' }, 503);
    }

    const authoritativeId = String(authoritativeTransaction?.id || '').trim();
    const authoritativeAmount = Number(authoritativeTransaction?.amount_in_cents);
    if (
      authoritativeId !== tx.transactionId ||
      !Number.isSafeInteger(authoritativeAmount) ||
      (tx.amountInCents !== null && tx.amountInCents !== authoritativeAmount)
    ) {
      return webhookResponse({ error: 'Los datos firmados no coinciden con la transacción consultada en Wompi.' }, 409);
    }

    // La referencia del cuerpo del evento puede no estar cubierta por el checksum.
    // Toda decisión y actualización usa la transacción canónica consultada por ID firmado.
    const verifiedTransaction = parseWompiTransactionEvent({
      event: 'transaction.updated',
      data: { transaction: authoritativeTransaction },
    });
    if (
      !verifiedTransaction.transactionId ||
      verifiedTransaction.transactionId !== tx.transactionId ||
      !verifiedTransaction.reference ||
      !verifiedTransaction.status ||
      verifiedTransaction.amountInCents === null ||
      !verifiedTransaction.currency
    ) {
      return webhookResponse({ error: 'Wompi devolvió datos incompletos para verificar el pago.' }, 503);
    }
    tx = verifiedTransaction;

    if (/^IWG-/i.test(tx.reference)) {
      return processIwaGranjaPayment(tx, wompiConfig.sandbox ? 'test' : 'prod');
    }

    // Comercio compartido: referencias ajenas se ignoran; solo ORD-/RSV- pertenecen a Reservas.
    if (!/^(ORD|RSV)-/i.test(tx.reference)) {
      return new Response(
        JSON.stringify({ received: true, ignored: true, reason: 'external_reference' }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );
    }

    const pagoRes = await strapiFetch<Record<string, unknown>>('pagos', {
      filters: { reference_id: { $eq: tx.reference } },
      populate: ['reserva', 'reserva.disponibilidad', 'reserva.recurso', 'reserva.cliente', 'orden.reservas.disponibilidad', 'orden.reservas.recurso', 'orden.cliente'],
    });

    if (!pagoRes.data.length) {
      return new Response(JSON.stringify({ error: 'Pago not found' }), { status: 404 });
    }

    const pago: any = pagoRes.data[0];
    const environment = wompiConfig.sandbox ? 'test' : 'prod';
    if (pago.wompi_transaction_id && pago.wompi_transaction_id !== tx.transactionId) {
      return recordSharedPaymentReview(tx, environment, 'reference_has_different_transaction');
    }
    let transactionOwner: any = null;
    try {
      const ownerResult = await strapiFetch<Record<string, any>>('pagos', {
        filters: { wompi_transaction_id: { $eq: tx.transactionId } },
        pagination: { page: 1, pageSize: 1 },
        fields: ['documentId', 'reference_id'],
      });
      transactionOwner = ownerResult.data[0] || null;
    } catch (error: any) {
      console.error('[Wompi Webhook] No se pudo comprobar la asociación del ID Wompi:', error?.message || error);
      return webhookResponse({ error: 'No fue posible comprobar la asociación de la transacción. Wompi puede reintentar.' }, 503);
    }
    if (transactionOwner && transactionOwner.documentId !== pago.documentId) {
      return recordSharedPaymentReview(tx, environment, 'transaction_already_linked');
    }
    const reservaSingle = pago.reserva;
    const reservaDocId = reservaSingle?.documentId;
    const orden = pago.orden;
    const ordenReservas: any[] = Array.isArray(orden?.reservas) ? orden.reservas : [];
    const metodoPagoLabel = (tx.paymentMethodType || pago.metodo_pago || 'wompi').toLowerCase();
    const baseTxUpdate = {
      pasarela: 'wompi',
      ...(tx.transactionId ? { wompi_transaction_id: tx.transactionId } : {}),
      metodo_pago: metodoPagoLabel,
      webhook_payload: payload,
    };

    switch (tx.status) {
      case 'APPROVED': {
        const expectedCents = Math.round(Number(pago.monto || 0) * 100);
        const expectedCurrency = String(pago.moneda || 'COP').toUpperCase();
        if (
          !tx.amountInCents ||
          tx.amountInCents !== expectedCents ||
          (tx.currency && tx.currency !== expectedCurrency)
        ) {
          return new Response(
            JSON.stringify({ error: 'Monto o moneda de la transacción Wompi no coinciden con el pago.' }),
            { status: 400, headers: { 'Content-Type': 'application/json' } },
          );
        }

        const dispatchFormacionPaid = async () => {
          const fallbackCliente = {
            email: tx.customerEmail || '',
            nombre: tx.customerEmail ? String(tx.customerEmail).split('@')[0] : 'Estudiante',
          };
          if (orden?.metadata?.kh11_snapshot && isKh11FlagEnabled('KH11_OUTBOX_V2_ENABLED')) {
            await dispatchFormacionSnapshotEvents({
              eventType: 'enrollment.paid',
              orden,
              reference: tx.reference,
              transactionId: tx.transactionId,
              cliente: orden?.cliente || fallbackCliente,
              origenActivacion: 'pago_reservas',
              paymentDocumentId: pago.documentId || null,
              environment,
            }).catch(() => {});
            return;
          }
          const reservasFormacion = orden ? ordenReservas : reservaSingle ? [reservaSingle] : [];
          for (const r of reservasFormacion) {
            const clienteObj = orden?.cliente || r?.cliente || fallbackCliente;
            const rawPrecio = Number(r?.precio_total);
            const itemCents =
              reservasFormacion.length > 1 && Number.isFinite(rawPrecio) && rawPrecio > 0
                ? Math.round(rawPrecio * 100)
                : tx.amountInCents;
            await dispatchFormacionEnrollment({
              eventType: 'enrollment.paid',
              reference: tx.reference,
              transactionId: tx.transactionId,
              recurso: r?.recurso,
              cliente: clienteObj,
              origenActivacion: 'pago_reservas',
              amountInCents: itemCents,
              currency: tx.currency || pago.moneda || 'COP',
              paymentDocumentId: pago.documentId || null,
              environment,
            }).catch(() => {});
          }
        };

        if (pago.estado === 'aprobado') {
          // El primer webhook pudo guardar el pago antes de confirmar sus registros asociados.
          // Recupera solo los que siguen esperando el pago y conserva la fecha ya registrada.
          const confirmedAt = pago.pagado_en || tx.finalizedAt || new Date().toISOString();
          if (orden?.estado === 'pendiente_pago') {
            await strapiUpdate('ordenes', orden.documentId, { estado: 'confirmada', confirmada_en: confirmedAt });
          }
          const linkedReservations = orden ? ordenReservas : reservaSingle ? [reservaSingle] : [];
          for (const reservation of linkedReservations) {
            if (reservation.estado === 'pendiente_pago') {
              await strapiUpdate('reservas', reservation.documentId, { estado: 'confirmada', confirmada_en: confirmedAt });
            }
          }
          // Reintentar entrega a app_formacion (es idempotente por evento-inbox.event_id).
          await dispatchFormacionPaid();
          dispatchStoreNodeSyncEvents({
            orden,
            reservas: ordenReservas,
            reservaSingle,
            eventKind: 'payment.approved',
            cliente: orden?.cliente || reservaSingle?.cliente || { email: tx.customerEmail || '' },
          }).catch(() => {});
          return new Response(JSON.stringify({ received: true, idempotent: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        const nowIso = tx.finalizedAt || new Date().toISOString();
        const conflict = await updateSharedPayment(pago, {
          ...baseTxUpdate,
          estado: 'aprobado',
          pagado_en: nowIso,
        }, tx, environment);
        if (conflict) return conflict;

        if (orden) {
          await strapiUpdate('ordenes', orden.documentId, {
            estado: 'confirmada',
            confirmada_en: nowIso,
          });
          for (const r of ordenReservas) {
            await strapiUpdate('reservas', r.documentId, {
              estado: 'confirmada',
              confirmada_en: nowIso,
            });
          }

          const emailAportante = orden.cliente?.email || tx.customerEmail || '';
          const emitidos = await emitirCodigosParaOrden(
            orden,
            emailAportante,
            orden.cliente?.nombre,
          ).catch(() => []);
          if (emitidos.length > 0) {
            notificarN8n({
              evento: 'codigo_emitido',
              codigo: tx.reference,
              estado: 'confirmada',
              recurso_nombre: emitidos.map((e) => e.experimento_slug).join(', '),
              cliente_nombre: orden.cliente?.nombre || '',
              cliente_email: emailAportante || undefined,
              cantidad_personas: 0,
              precio_total: emitidos.reduce((s, e) => s + e.monto, 0),
              moneda: pago.moneda || 'COP',
              tipo_reserva: 'aporte',
              codigos: emitidos.map((e) => e.codigo),
              timestamp: new Date().toISOString(),
            }).catch(() => {});
          }
        } else if (reservaDocId) {
          await strapiUpdate('reservas', reservaDocId, {
            estado: 'confirmada',
            confirmada_en: nowIso,
          });
        }

        await dispatchFormacionPaid();
        dispatchStoreNodeSyncEvents({
          orden,
          reservas: ordenReservas,
          reservaSingle,
          eventKind: 'payment.approved',
          cliente: orden?.cliente || reservaSingle?.cliente || { email: tx.customerEmail || '' },
        }).catch(() => {});

        notificarN8n({
          evento: 'pago_aprobado',
          codigo: tx.reference,
          estado: 'confirmada',
          recurso_nombre: '',
          cliente_nombre: '',
          cantidad_personas: 0,
          precio_total: pago.monto || 0,
          moneda: pago.moneda || 'COP',
          tipo_reserva: 'pagada',
          timestamp: new Date().toISOString(),
        }).catch(() => {});
        break;
      }

      case 'DECLINED':
      case 'ERROR': {
        if (pago.estado === 'aprobado') {
          return recordSharedPaymentReview(tx, wompiConfig.sandbox ? 'test' : 'prod', 'conflicting_terminal_status');
        }
        if (['rechazado', 'error', 'anulado', 'reembolsado'].includes(pago.estado)) {
          return new Response(JSON.stringify({ received: true, idempotent: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        const estadoFallido = tx.status === 'ERROR' ? 'error' : 'rechazado';
        const conflict = await updateSharedPayment(pago, {
          ...baseTxUpdate,
          estado: estadoFallido,
          expirado_en: new Date().toISOString(),
        }, tx, environment);
        if (conflict) return conflict;

        await liberarYExpirarAsociados(orden, ordenReservas, reservaSingle);

        notificarN8n({
          evento: 'pago_rechazado',
          codigo: tx.reference,
          estado: 'expirada',
          recurso_nombre: '',
          cliente_nombre: '',
          cantidad_personas: 0,
          precio_total: pago.monto || 0,
          moneda: pago.moneda || 'COP',
          tipo_reserva: 'pagada',
          timestamp: new Date().toISOString(),
        }).catch(() => {});
        break;
      }

      case 'VOIDED': {
        if (pago.estado === 'aprobado') {
          return recordSharedPaymentReview(tx, wompiConfig.sandbox ? 'test' : 'prod', 'voided_after_approved');
        }
        if (['reembolsado', 'anulado'].includes(pago.estado)) {
          return new Response(JSON.stringify({ received: true, idempotent: true }), {
            status: 200,
            headers: { 'Content-Type': 'application/json' },
          });
        }

        const conflict = await updateSharedPayment(pago, {
          ...baseTxUpdate,
          estado: 'anulado',
          expirado_en: new Date().toISOString(),
        }, tx, environment);
        if (conflict) return conflict;
        await liberarYExpirarAsociados(orden, ordenReservas, reservaSingle);
        break;
      }

      case 'PENDING': {
        if (!['aprobado', 'rechazado', 'error', 'anulado', 'reembolsado'].includes(pago.estado)) {
          const conflict = await updateSharedPayment(pago, {
            ...baseTxUpdate,
            estado: 'pendiente',
          }, tx, environment);
          if (conflict) return conflict;
        }
        break;
      }

      default:
        console.warn(`[Wompi Webhook] Estado no manejado: ${tx.status}`);
    }

    return new Response(JSON.stringify({ received: true }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    console.error('[Wompi Webhook] Error:', err?.message || err);
    return new Response(JSON.stringify({ error: err?.message || 'Error interno en webhook' }), { status: 500 });
  }
};
