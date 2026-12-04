import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../lib/strapi';
import { formHandlerJson } from '../../../lib/form-handler';
import { calculateCacMetrics, isExperienceResource } from '../../../lib/cac-metrics.mjs';

type AnyRecord = Record<string, any>;
type LeadResult = { leads: AnyRecord[] };
type CostResult = { costs: AnyRecord[] };

function dateOnly(value: unknown): string | null {
  const text = typeof value === 'string' ? value.slice(0, 10) : '';
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function defaultRange(url: URL): { from: string; to: string } {
  const now = new Date();
  const today = now.toISOString().slice(0, 10);
  const start = today.slice(0, 8) + '01';
  const from = dateOnly(url.searchParams.get('desde')) || start;
  const to = dateOnly(url.searchParams.get('hasta')) || today;
  return from <= to ? { from, to } : { from: start, to: today };
}

async function approvedExperienceBookings(): Promise<AnyRecord[]> {
  const output: AnyRecord[] = [];
  const pageSize = 100;
  for (let page = 1; page <= 50; page += 1) {
    const response = await strapiFetch<AnyRecord>('pagos', {
      filters: { estado: { $eq: 'aprobado' } },
      populate: [
        'reserva', 'reserva.cliente', 'reserva.recurso',
        'orden', 'orden.reservas', 'orden.reservas.cliente', 'orden.reservas.recurso',
      ],
      sort: ['pagado_en:asc'],
      pagination: { page, pageSize },
    });
    for (const payment of response.data || []) {
      if (payment.estado !== 'aprobado') continue;
      const paymentDate = payment.pagado_en || payment.updatedAt || payment.createdAt;
      const reservations = payment.reserva ? [payment.reserva] : (payment.orden?.reservas || []);
      for (const reservation of reservations) {
        const resource = reservation.recurso;
        if (!isExperienceResource(resource)) continue;
        const revenue = Number(reservation.precio_total || 0);
        if (revenue <= 0) continue;
        output.push({
          email: reservation.cliente?.email || payment.orden?.cliente?.email || '',
          phone: reservation.cliente?.telefono || payment.orden?.cliente?.telefono || '',
          paid_at: dateOnly(payment.pagado_en || payment.updatedAt || reservation.createdAt || payment.createdAt),
          resource_slug: String(resource.slug || ''),
          resource_type: String(resource.tipo || ''),
          revenue,
          quantity: Number(reservation.cantidad_personas || 1),
          nights: Number(reservation.metadata?.noches || 1),
          currency: String(reservation.moneda || payment.moneda || 'COP'),
        });
      }
    }
    const pagination = response.meta.pagination as { page?: number; pageSize?: number; total?: number; pageCount?: number } | undefined;
    if ((pagination?.pageCount && page >= pagination.pageCount) || response.data.length < pageSize) break;
  }
  return output.filter((booking) => booking.paid_at && booking.currency === 'COP');
}

export const GET: APIRoute = async ({ url }) => {
  try {
    const { from, to } = defaultRange(url);
    const [leadResult, costResult, experienceBookings] = await Promise.all([
      formHandlerJson<LeadResult>('/api/cac/leads'),
      formHandlerJson<CostResult>('/api/cac/costs'),
      approvedExperienceBookings(),
    ]);
    const report = calculateCacMetrics({
      from,
      to,
      leads: leadResult.leads || [],
      costs: costResult.costs || [],
      experienceBookings,
    });
    return Response.json(report);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'No fue posible calcular el CAC.' }, { status: 502 });
  }
};

export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await request.json();
    const result = await formHandlerJson('/api/cac/costs', { method: 'POST', body: JSON.stringify(body) });
    return Response.json(result, { status: 201 });
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'No se pudo guardar el registro.' }, { status: 400 });
  }
};

export const PUT: APIRoute = async ({ request }) => {
  try {
    const body = await request.json();
    const id = Number(body.id);
    if (!Number.isInteger(id) || id < 1) return Response.json({ error: 'Registro de costo no válido.' }, { status: 400 });
    delete body.id;
    const result = await formHandlerJson('/api/cac/costs/' + id, { method: 'PUT', body: JSON.stringify(body) });
    return Response.json(result);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'No se pudo actualizar el registro.' }, { status: 400 });
  }
};

export const PATCH: APIRoute = async ({ request }) => {
  try {
    const body = await request.json();
    const id = Number(body.id);
    if (!Number.isInteger(id) || id < 1) return Response.json({ error: 'Contacto no válido.' }, { status: 400 });
    const result = await formHandlerJson('/api/cac/leads/' + id, { method: 'PATCH', body: JSON.stringify(body) });
    return Response.json(result);
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'No se pudo actualizar el contacto.' }, { status: 400 });
  }
};
