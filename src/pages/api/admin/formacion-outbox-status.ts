import type { APIRoute } from 'astro';
import { timingSafeEqual } from 'node:crypto';
import { strapiFetch } from '../../../lib/strapi';

function tokenAuthorized(request: Request): boolean {
  const expected = (process.env.RESERVAS_SYNC_TOKEN || process.env.SYNC_TOKEN || '').trim();
  const provided = (request.headers.get('x-sync-token') || '').trim();
  if (!expected || !provided) return false;
  const a = Buffer.from(expected, 'utf8');
  const b = Buffer.from(provided, 'utf8');
  return a.length === b.length && timingSafeEqual(a, b);
}

export const GET: APIRoute = async ({ request }) => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });

  if (!tokenAuthorized(request)) {
    return json({ ok: false, error: 'Unauthorized' }, 401);
  }

  try {
    const counts: Record<string, number> = {
      pending: 0,
      delivered: 0,
      review: 0,
      exhausted: 0,
    };

    for (const status of ['pending', 'delivered', 'review', 'exhausted']) {
      const res = await strapiFetch<Record<string, any>>('pago-eventos', {
        filters: {
          target_app: { $eq: 'formacion' },
          delivery_status: { $eq: status },
        },
        fields: ['documentId'],
        pagination: { pageSize: 1 },
      });
      counts[status] = res.meta?.pagination?.total ?? (res.data || []).length;
    }

    let oldestPendingAt: string | null = null;
    if (counts.pending > 0) {
      const oldest = await strapiFetch<Record<string, any>>('pago-eventos', {
        filters: {
          target_app: { $eq: 'formacion' },
          delivery_status: { $eq: 'pending' },
        },
        fields: ['received_at', 'createdAt'],
        sort: ['createdAt:asc'],
        pagination: { pageSize: 1 },
      }).catch(() => ({ data: [] }));
      const row = oldest.data?.[0];
      oldestPendingAt = row?.received_at || row?.createdAt || null;
    }

    return json({
      ok: true,
      target: 'formacion',
      counts,
      pendingWork: counts.pending + counts.review + counts.exhausted,
      oldestPendingAt,
    });
  } catch (err: any) {
    return json({ ok: false, error: err?.message || 'Error consultando estado de outbox' }, 502);
  }
};
