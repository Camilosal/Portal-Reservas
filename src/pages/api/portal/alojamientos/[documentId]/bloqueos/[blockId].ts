import type { APIRoute } from 'astro';
import { eliminarBloqueoPropio } from '../../../../../../lib/portal-alojamientos';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const DELETE: APIRoute = async ({ locals, params }) => {
  const session = locals.portalSession;
  if (!session || session.rol !== 'aliado' || !session.aliadoId) {
    return json({ error: 'Solo disponible para propietarios vinculados.' }, session ? 403 : 401);
  }
  const documentId = String(params.documentId || '').trim();
  const blockId = String(params.blockId || '').trim();
  if (!documentId || !blockId) return json({ error: 'Identificadores requeridos.' }, 400);

  try {
    const data = await eliminarBloqueoPropio(session, documentId, blockId);
    return json({ data });
  } catch (err: any) {
    return json({ error: err?.message || 'No se pudo cancelar el bloqueo.' }, err?.status || 400);
  }
};
