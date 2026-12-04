import type { APIRoute } from 'astro';
import { timingSafeEqual } from 'node:crypto';
import { strapiAction } from '../../../lib/strapi';

function json(body: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function authorized(request: Request): boolean {
  const expected = (
    process.env.IWAGRANJA_PAYMENT_OUTBOX_SECRET ||
    process.env.RESERVAS_SYNC_TOKEN ||
    ''
  ).trim();
  const bearer = (request.headers.get('authorization') || '').replace(/^Bearer\s+/i, '').trim();
  const syncHeader = (request.headers.get('x-sync-token') || '').trim();
  const provided = bearer || syncHeader;
  if (!expected || !provided) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const GET: APIRoute = async ({ request, url }) => {
  if (!authorized(request)) {
    return json({ ok: false, error: 'No autorizado.' }, 401);
  }

  const statusFilter = (url.searchParams.get('deliveryStatus') || '').trim();
  const limit = Math.max(1, Math.min(Number(url.searchParams.get('limit') || 50) || 50, 200));
  const qs = new URLSearchParams({ limit: String(limit) });
  if (statusFilter) qs.set('deliveryStatus', statusFilter);

  try {
    const res = await strapiAction<Record<string, any>>(`pago-eventos/formacion/outbox?${qs.toString()}`, 'GET');
    return json(res, 200);
  } catch (err: any) {
    return json({ ok: false, error: err?.message || 'Error consultando outbox de Formación.' }, 503);
  }
};
