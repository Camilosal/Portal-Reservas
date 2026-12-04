import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../lib/strapi';

/**
 * Rastreo público de pedidos (invitados, sin cuenta).
 * GET /api/ordenes/rastrear?codigo=ORD-XXXXXXXX&email=cliente@ejemplo.com
 *
 * Anti-enumeración: exige código + email coincidente y responde 404 genérico
 * tanto si no existe como si el email no coincide. Rate limit por IP en middleware.
 * No expone PII: nunca devuelve email, teléfono ni documentos del cliente.
 */
export const GET: APIRoute = async ({ url }) => {
  try {
    const codigo = (url.searchParams.get('codigo') || '').trim().toUpperCase();
    const email = (url.searchParams.get('email') || '').trim();

    if (!codigo || codigo.length > 32 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      return new Response(JSON.stringify({ error: 'codigo y email requeridos' }), {
        status: 400,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const response = await strapiFetch<Record<string, unknown>>('ordenes', {
      filters: { codigo: { $eq: codigo } },
      populate: ['cliente', 'reservas', 'reservas.recurso', 'reservas.disponibilidad'],
    });

    const NO_ENCONTRADO = new Response(
      JSON.stringify({ error: 'Pedido no encontrado. Verifica el código y el email de la compra.' }),
      { status: 404, headers: { 'Content-Type': 'application/json' } }
    );
    if (!response.data.length) return NO_ENCONTRADO;

    const orden: any = response.data[0];
    const emailOrden = orden?.cliente?.email;
    if (typeof emailOrden !== 'string' || emailOrden.toLowerCase() !== email.toLowerCase()) {
      return NO_ENCONTRADO;
    }

    const reservas = Array.isArray(orden.reservas)
      ? orden.reservas.map((r: any) => ({
          codigo: r.codigo,
          nombre: r?.recurso?.nombre || r.codigo,
          estado: r.estado,
          fecha_reserva: r.fecha_reserva || null,
          fecha_recoleccion: r?.disponibilidad?.fecha ? String(r.disponibilidad.fecha).slice(0, 10) : null,
          hora_inicio: r?.disponibilidad?.hora_inicio || null,
          hora_fin: r?.disponibilidad?.hora_fin || null,
          cantidad_personas: r.cantidad_personas || null,
          precio_total: r.precio_total,
          moneda: r.moneda || orden.moneda || 'COP',
        }))
      : [];

    return new Response(
      JSON.stringify({
        data: {
          codigo: orden.codigo,
          estado: orden.estado,
          fecha: orden.createdAt,
          precio_total: orden.precio_total,
          moneda: orden.moneda || 'COP',
          cliente_nombre: orden?.cliente?.nombre || null,
          items: Array.isArray(orden?.metadata?.items) ? orden.metadata.items : [],
          reservas,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
