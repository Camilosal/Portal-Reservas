/**
 * POST /api/portal/reservas/[codigo]/cancelar
 * Cancela una reserva propia del cliente (misma lógica de liberación de cupo
 * que el endpoint público, pero con verificación de propiedad por sesión).
 */
import type { APIRoute } from 'astro';
import { strapiUpdate } from '../../../../../lib/strapi';
import { liberarSlot, liberarRango } from '../../../../../lib/disponibilidad';
import { getReservaComoCliente } from '../../../../../lib/portal-data';
import { notificarN8n } from '../../../../../lib/notificar';

export const POST: APIRoute = async ({ params, request, locals }) => {
  const session = locals.portalSession;
  if (!session) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
  if (!session.clienteId) {
    return new Response(JSON.stringify({ error: 'La cuenta no tiene un perfil de cliente vinculado.' }), { status: 403 });
  }

  const { codigo } = params;
  if (!codigo) return new Response(JSON.stringify({ error: 'codigo required' }), { status: 400 });

  try {
    const body = await request.json().catch(() => ({}));
    const motivo = body.motivo || 'Cancelada por el cliente desde el portal';

    const reserva: any = await getReservaComoCliente(session, codigo);
    if (!reserva) {
      return new Response(JSON.stringify({ error: 'Reserva no encontrada' }), { status: 404 });
    }

    if (['cancelada', 'reembolsada', 'completada'].includes(reserva.estado)) {
      return new Response(
        JSON.stringify({ error: `No se puede cancelar una reserva en estado: ${reserva.estado}` }),
        { status: 409 }
      );
    }

    // Liberar cupo: rango de fechas (estancias) o slot único
    const disponibilidadIds: string[] = Array.isArray(reserva.metadata?.disponibilidad_ids)
      ? reserva.metadata.disponibilidad_ids
      : [];

    if (disponibilidadIds.length > 0) {
      await liberarRango(disponibilidadIds);
    } else if (reserva.disponibilidad?.documentId) {
      await liberarSlot(reserva.disponibilidad.documentId, reserva.cantidad_personas || 1);
    }

    await strapiUpdate('reservas', reserva.documentId, {
      estado: 'cancelada',
      cancelada_en: new Date().toISOString(),
      motivo_cancelacion: motivo,
    });

    notificarN8n({
      evento: 'reserva_cancelada',
      codigo,
      estado: 'cancelada',
      recurso_nombre: reserva.recurso?.nombre || '',
      cliente_nombre: session.nombre,
      cliente_email: session.email,
      cantidad_personas: reserva.cantidad_personas || 1,
      precio_total: Number(reserva.precio_total) || 0,
      moneda: reserva.moneda || 'COP',
      tipo_reserva: reserva.tipo_reserva || '',
      timestamp: new Date().toISOString(),
    }).catch(() => {});

    return new Response(
      JSON.stringify({ data: { codigo, estado: 'cancelada', mensaje: 'Reserva cancelada exitosamente' } }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
