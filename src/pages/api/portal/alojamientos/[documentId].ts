import type { APIRoute } from 'astro';
import {
  actualizarOportunidadPropia,
  crearBloqueoPropio,
  getAlojamientoPropio,
  guardarReglaPropia,
  proponerCambiosPublicados,
} from '../../../../lib/portal-alojamientos';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' } });
}

function ownerSession(locals: App.Locals) {
  const session = locals.portalSession;
  return session?.rol === 'aliado' && session.aliadoId ? session : null;
}

export const GET: APIRoute = async ({ locals, params }) => {
  const session = locals.portalSession;
  if (!session) return json({ error: 'No autorizado' }, 401);
  try {
    const data = await getAlojamientoPropio(session, String(params.documentId || ''));
    return json({ data });
  } catch (error: any) {
    return json({ error: error.message || 'No se pudo cargar el alojamiento.' }, error.status || 403);
  }
};

export const POST: APIRoute = async ({ locals, params, request }) => {
  const session = ownerSession(locals);
  if (!session) return json({ error: 'Solo disponible para propietarios' }, locals.portalSession ? 403 : 401);
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object' || Array.isArray(body)) return json({ error: 'El formulario no tiene un formato válido.' }, 400);
  const documentId = String(params.documentId || '');
  try {
    if (body.accion === 'crear_bloqueo') {
      const data = await crearBloqueoPropio(session, documentId, { desde: body.desde, hasta: body.hasta, motivo_interno: body.motivo_interno });
      return json({ data });
    }
    if (body.accion === 'guardar_regla') {
      if (body.permitido !== 'true' && body.permitido !== 'false' && typeof body.permitido !== 'boolean') {
        return json({ error: 'Selecciona si esta regla está permitida.' }, 400);
      }
      const data = await guardarReglaPropia(session, documentId, {
        tipo: body.tipo,
        permitido: body.permitido === true || body.permitido === 'true',
        valor: body.valor,
        detalle_publico: body.detalle_publico,
      });
      return json({ data });
    }
    if (body.accion === 'proponer_cambios') {
      const data = await proponerCambiosPublicados(session, documentId, {
        precio_noche: body.precio_noche,
        descripcion: body.descripcion,
        nota: body.nota,
      });
      return json({ data });
    }
    if (body.accion === 'oportunidad') {
      const data = await actualizarOportunidadPropia(session, String(body.oportunidadDocumentId || ''), String(body.estado || ''));
      return json({ data });
    }
    return json({ error: 'Acción no reconocida.' }, 400);
  } catch (error: any) {
    return json({ error: error.message || 'No se pudo guardar el cambio.' }, error.status || 503);
  }
};
