import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../lib/strapi';

export const GET: APIRoute = async ({ url }) => {
  try {
    const hoy = new Date().toISOString().split('T')[0];

    // Fetch reservations with pagination to count by state
    const [todas, confirmadasHoy, pendientes, recursos] = await Promise.all([
      strapiFetch<Record<string, unknown>>('reservas', {
        pagination: { pageSize: 1 },
      }),
      strapiFetch<Record<string, unknown>>('reservas', {
        filters: { estado: { $eq: 'confirmada' }, confirmada_en: { $gte: `${hoy}T00:00:00` } },
        pagination: { pageSize: 1 },
      }),
      strapiFetch<Record<string, unknown>>('reservas', {
        filters: { estado: { $eq: 'pendiente_pago' } },
        pagination: { pageSize: 1 },
      }),
      strapiFetch<Record<string, unknown>>('recursos-reservables', {
        filters: { activo: { $eq: true } },
        pagination: { pageSize: 1 },
      }),
    ]);

    // Get recent reservations for the dashboard
    const recientes = await strapiFetch<Record<string, unknown>>('reservas', {
      populate: ['recurso', 'cliente'],
      sort: ['createdAt:desc'],
      pagination: { pageSize: 10 },
    });

    // Count by origin
    const origenes = ['iwage_naturaleza', 'iwage_gestion', 'iwage_tierras', 'iwage_cafe', 'iwage_meliponas', 'marca_personal', 'espacios_plus'];
    const porOrigen: Record<string, number> = {};
    for (const origen of origenes) {
      const res = await strapiFetch<Record<string, unknown>>('recursos-reservables', {
        filters: { origen: { $eq: origen }, activo: { $eq: true } },
        pagination: { pageSize: 1 },
      });
      porOrigen[origen] = res.meta.pagination?.total || 0;
    }

    return new Response(JSON.stringify({
      data: {
        total_reservas: todas.meta.pagination?.total || 0,
        confirmadas_hoy: confirmadasHoy.meta.pagination?.total || 0,
        pendientes_pago: pendientes.meta.pagination?.total || 0,
        recursos_activos: recursos.meta.pagination?.total || 0,
        recursos_por_origen: porOrigen,
        recientes: recientes.data,
      },
    }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
