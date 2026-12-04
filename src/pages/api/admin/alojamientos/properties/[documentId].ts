import type { APIRoute } from 'astro';
import {
  guardarIntencionAdmin,
  guardarSenalAdmin,
  moderarAlojamientoAdmin,
  obtenerDetalleAlojamientoAdmin,
} from '../../../../../lib/admin-hospeda';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const GET: APIRoute = async ({ params }) => {
  const documentId = String(params.documentId || '').trim();
  if (!documentId) return json({ error: 'Identificador requerido.' }, 400);
  try {
    const data = await obtenerDetalleAlojamientoAdmin(documentId);
    return json({ data });
  } catch (err: any) {
    return json({ error: err?.message || 'No se pudo cargar la ficha.' }, err?.status || 404);
  }
};

export const POST: APIRoute = async ({ params, request }) => {
  const documentId = String(params.documentId || '').trim();
  if (!documentId) return json({ error: 'Identificador requerido.' }, 400);

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'Body JSON requerido.' }, 400);

  const verificador = String(body.verificador || process.env.ADMIN_USER || 'Validador Iwagé').trim();
  const accion = String(body.accion || '').trim();

  try {
    if (accion === 'guardar_intencion') {
      const data = await guardarIntencionAdmin(documentId, { ...body, verificador });
      return json({ data });
    }
    if (accion === 'guardar_senal') {
      const data = await guardarSenalAdmin(documentId, { ...body, verificador });
      return json({ data });
    }
    if (['aprobar_publicacion', 'solicitar_ajustes', 'rechazar', 'pausar', 'guardar_datos'].includes(accion)) {
      const data = await moderarAlojamientoAdmin(documentId, { ...body, verificador });
      return json({ data });
    }
    return json({ error: 'Acción no reconocida.' }, 400);
  } catch (err: any) {
    return json({ error: err?.message || 'Error procesando la acción administrativa.' }, err?.status || 400);
  }
};
