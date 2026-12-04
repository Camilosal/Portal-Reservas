/**
 * POST /api/portal/media/upload — subida real de imágenes/soportes desde Mi Cuenta hacia iwage_strapi.
 * Valida sesión de portal, MIME permitido y tamaño (máx. 10 MB, hasta 12 archivos por solicitud).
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
const MAX_FILES_PER_UPLOAD = 12;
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

function normalizarMediaSubida(raw: any) {
  const rel = typeof raw?.url === 'string' ? raw.url.trim() : '';
  const absoluteUrl = rel.startsWith('/') ? `${IWAGE_PUBLIC_URL}${rel}` : rel;
  return {
    id: raw?.id ?? null,
    documentId: raw?.documentId ?? null,
    url: absoluteUrl,
    relativeUrl: rel,
    name: raw?.name || 'archivo',
    mime: raw?.mime || '',
    size: typeof raw?.size === 'number' ? raw.size : null,
  };
}

export const POST: APIRoute = async ({ locals, request }) => {
  const session = locals.portalSession;
  const verifier = locals.hospedaVerifier;
  const adminActor = locals.adminActor;
  if (!session && !verifier && !adminActor) return json({ error: 'No autorizado' }, 401);

  if (!IWAGE_STRAPI_URL || !IWAGE_UPLOAD_TOKEN) {
    return json({ error: 'La carga de archivos hacia el CMS no está configurada.' }, 503);
  }

  let formData: FormData;
  try {
    formData = await request.formData();
  } catch {
    return json({ error: 'Formato multipart/form-data inválido.' }, 400);
  }

  const rawFiles = [
    ...formData.getAll('files'),
    ...formData.getAll('file'),
  ].filter((entry): entry is File => typeof File !== 'undefined' ? entry instanceof File : Boolean(entry && typeof (entry as any).arrayBuffer === 'function'));

  if (!rawFiles.length) {
    return json({ error: 'Adjunta al menos una imagen o PDF.' }, 400);
  }
  if (rawFiles.length > MAX_FILES_PER_UPLOAD) {
    return json({ error: `Máximo ${MAX_FILES_PER_UPLOAD} archivos por carga.` }, 400);
  }

  const upstreamForm = new FormData();
  for (const file of rawFiles) {
    if (!ALLOWED_MIME_TYPES.has(file.type)) {
      return json({
        error: `Formato no permitido (${file.type || 'desconocido'}). Usa JPG, PNG, WebP o PDF.`,
      }, 400);
    }
    if (file.size <= 0 || file.size > MAX_FILE_BYTES) {
      return json({
        error: `El archivo "${file.name}" supera el límite de 10 MB o está vacío.`,
      }, 400);
    }
    const cleanName = (file.name || 'archivo').replace(/[^\w.\-]+/g, '_').slice(0, 120);
    upstreamForm.append('files', file, cleanName);
  }

  try {
    const res = await fetch(`${IWAGE_STRAPI_URL}/api/upload`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${IWAGE_UPLOAD_TOKEN}`,
      },
      body: upstreamForm,
      signal: AbortSignal.timeout(25_000),
    });

    if (!res.ok) {
      const detail = await res.text().catch(() => '');
      return json({
        error: `No se pudo almacenar el archivo en Strapi (${res.status}). ${detail.slice(0, 180)}`.trim(),
      }, res.status === 401 || res.status === 403 ? 503 : 502);
    }

    const uploaded = await res.json();
    const list = Array.isArray(uploaded) ? uploaded : [uploaded];
    return json({ data: list.map(normalizarMediaSubida) }, 201);
  } catch (err: any) {
    return json({ error: err?.message || 'Error al subir archivo al servidor de medios.' }, 502);
  }
};
