import type { APIRoute } from 'astro';
import { strapiFetch, strapiUpdate, invalidateCache } from '../../../../../lib/strapi';
import { dispatchFormacionEnrollment } from '../../../../../lib/formacion-enrollment-outbox';
import { dispatchStoreNodeSyncEvents } from '../../../../../lib/kh12-store-webhook';

const VALID_STATES = ['pendiente_pago', 'confirmada', 'completada', 'cancelada', 'reembolsada', 'no_show', 'expirada'];

async function updateEstado(id: string, estado: string, notas_internas?: string) {
  const updateData: Record<string, unknown> = { estado };
  if (notas_internas) updateData.notas_internas = notas_internas;
  if (estado === 'confirmada') updateData.confirmada_en = new Date().toISOString();
  if (estado === 'cancelada') updateData.cancelada_en = new Date().toISOString();

  const updated = await strapiUpdate('reservas', id, updateData);
  await invalidateCache('reservas');

  if (['cancelada', 'reembolsada', 'confirmada', 'completada'].includes(estado)) {
    const res = await strapiFetch<Record<string, any>>('reservas', {
      filters: { documentId: { $eq: id } },
      populate: ['recurso', 'cliente', 'orden'],
      pagination: { pageSize: 1 },
    }).catch(() => null);
    const reserva = res?.data?.[0];
    if (reserva?.recurso && reserva?.cliente?.email) {
      if (estado === 'cancelada' || estado === 'reembolsada') {
        await dispatchFormacionEnrollment({
          eventType: estado === 'reembolsada' ? 'enrollment.refunded' : 'enrollment.cancelled',
          reference: reserva.codigo || id,
          recurso: reserva.recurso,
          cliente: reserva.cliente,
        }).catch(() => {});
      } else {
        await dispatchStoreNodeSyncEvents({
          orden: reserva.orden || null,
          reservaSingle: reserva,
          eventKind: estado === 'completada' ? 'reservation.completed' : 'reservation.confirmed',
          cliente: reserva.cliente,
          origenUrl: reserva.origen_url || reserva.orden?.origen_url || null,
        }).catch(() => {});
      }
    }
  }

  return updated;
}

export const PUT: APIRoute = async ({ params, request }) => {
  const { id } = params;
  if (!id) return new Response(JSON.stringify({ error: 'id required' }), { status: 400 });

  try {
    const body = await request.json();
    const { estado, notas_internas } = body;

    if (!estado || !VALID_STATES.includes(estado)) {
      return new Response(JSON.stringify({ error: `estado must be one of: ${VALID_STATES.join(', ')}` }), { status: 400 });
    }

    const updated = await updateEstado(id, estado, notas_internas);

    return new Response(JSON.stringify({ data: updated.data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};

export const POST: APIRoute = async ({ params, request }) => {
  const { id } = params;
  if (!id) return new Response(null, { status: 302, headers: { Location: '/reservas' } });

  try {
    const formData = await request.formData();
    const estado = (formData.get('estado') as string) || '';
    const notas_internas = (formData.get('notas_internas') as string) || undefined;

    if (!estado || !VALID_STATES.includes(estado)) {
      return new Response(null, { status: 302, headers: { Location: `/reservas/${id}?error=estado` } });
    }

    await updateEstado(id, estado, notas_internas);
    return new Response(null, { status: 302, headers: { Location: `/reservas/${id}?ok=1` } });
  } catch {
    return new Response(null, { status: 302, headers: { Location: `/reservas/${id}?error=1` } });
  }
};
