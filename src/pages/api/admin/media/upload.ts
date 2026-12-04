/**
 * POST /api/admin/media/upload — carga de evidencias y medios desde el panel admin hacia iwage_strapi.
 * Protegido por sesión admin vía middleware.
 */
import type { APIRoute } from 'astro';

const IWAGE_STRAPI_URL = (process.env.IWAGE_STRAPI_URL || '').replace(/\/+$/, '');
const IWAGE_UPLOAD_TOKEN = (
  process.env.IWAGE_UPLOAD_API_TOKEN ||
  process.env.IWAGE_STRAPI_TOKEN ||
  ''
).trim();
const IWAGE_PUBLIC_URL = (process.env.IWAGE_PUBLIC_URL || 'https://iwage.co').replace(/\/+$/, '');

const MAX_FILE_BYTES = 10 * 1024 * 1024;
const ALLOWED_MIME_TYPES = new Set([
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
]);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const POST: APIRoute = async ({ request }) => {
  if (!IWAGE_STRAPI_URL || !IWAGE_UPLOAD_TOKEN) {
    return json({ error: 'Token de carga hacia Strapi no configurado.' }, 503);
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return json({ error: 'Formato multipart/form-data inválido.' }, 400);
  }

  const rawFiles = [...formData.getAll('files'), ...formData.getAll('file')].filter(
    (entry): entry is File => typeof File !== 'undefined' ? entry instanceof File : Boolean(entry && typeof (entry as any).arrayBuffer === 'function'),
  );
  if (!rawFiles.length) return json({ error: 'Adjunta al menos un archivo.' }, 400);

  const upstream = new FormData();
  for (const file of rawFiles.slice(0, 6)) {
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      return json({ error: `Tipo no permitido (${file.type}). Usa JPG, PNG, WebP o PDF.` }, 400);
    }
    if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
      return json({ error: `Archivo "${file.name}" supera 10 MB o está vacío.` }, 400);
    }
    upstream.append('files', file, (file.name || 'evidencia').replace(/[^\w.\-]+/g, '_').slice(0, 120));
  }

  const res = await fetch(`${IWAGE_STRAPI_URL}/api/upload`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${IWAGE_UPLOAD_TOKEN}` },
    body: upstream,
    signal: AbortSignal.timeout(25_000),
  });
  if (!res.ok) {
    return json({ error: `Error Strapi upload (${res.status}).` }, 502);
  }
  const uploaded = await res.json();
  const list = (Array.isArray(uploaded) ? uploaded : [uploaded]).map((raw: any) => ({
    id: raw?.id ?? null,
    documentId: raw?.documentId ?? null,
    url: typeof raw?.url === 'string' && raw.url.startsWith('/') ? `${IWAGE_PUBLIC_URL}${raw.url}` : raw?.url || '',
    name: raw?.name || 'evidencia',
  }));
  return json({ data: list }, 201);
};
