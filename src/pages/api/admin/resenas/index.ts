import type { APIRoute } from 'astro';

const IWAGE_STRAPI_URL = (process.env.IWAGE_STRAPI_URL || '').replace(/\/+$/, '');
const SYNC_TOKEN = (process.env.RESERVAS_SYNC_TOKEN || process.env.SYNC_TOKEN || '').trim();

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const GET: APIRoute = async ({ url }) => {
  if (!IWAGE_STRAPI_URL || !SYNC_TOKEN) return json({ error: 'Conexión CMS no configurada.' }, 503);
  const estado = url.searchParams.get('estado') || '';
  const qs = estado ? `?estado=${encodeURIComponent(estado)}` : '';
  const res = await fetch(`${IWAGE_STRAPI_URL}/api/alojamientos-operacion/owner/admin/reviews${qs}`, {
    headers: { 'X-Sync-Token': SYNC_TOKEN },
    signal: AbortSignal.timeout(8000),
  });
  const parsed = await res.json().catch(() => ({}));
  return json(parsed, res.status);
};

export const POST: APIRoute = async ({ request }) => {
  if (!IWAGE_STRAPI_URL || !SYNC_TOKEN) return json({ error: 'Conexión CMS no configurada.' }, 503);
  const body = await request.json().catch(() => null);
  const documentId = typeof body?.documentId === 'string' ? body.documentId.trim() : '';
  const estado_revision = typeof body?.estado_revision === 'string' ? body.estado_revision.trim() : '';
  if (!documentId || !['revisada', 'archivada', 'pendiente'].includes(estado_revision)) {
    return json({ error: 'documentId y estado_revision válido requeridos.' }, 400);
  }
  const res = await fetch(
    `${IWAGE_STRAPI_URL}/api/alojamientos-operacion/owner/admin/reviews/${encodeURIComponent(documentId)}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sync-Token': SYNC_TOKEN },
      body: JSON.stringify({ estado_revision }),
      signal: AbortSignal.timeout(8000),
    },
  );
  const parsed = await res.json().catch(() => ({}));
  return json(parsed, res.status);
};
