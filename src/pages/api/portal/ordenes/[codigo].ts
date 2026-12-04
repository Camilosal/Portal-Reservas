/**
 * GET /api/portal/ordenes/[codigo]
 * Detalle de una orden propia (404 si no pertenece al cliente de la sesión).
 */
import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../../lib/strapi';
import { getOrdenPropia } from '../../../../lib/portal-data';

export const GET: APIRoute = async ({ params, locals }) => {
  const session = locals.portalSession;
  if (!session) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });

  const { codigo } = params;
  if (!codigo) return new Response(JSON.stringify({ error: 'codigo required' }), { status: 400 });

  try {
    const orden = await getOrdenPropia(session, codigo);
    if (!orden) {
      return new Response(JSON.stringify({ error: 'Orden no encontrada' }), { status: 404 });
    }
    // Códigos Amigo de la orden (confirmación del aportante). Best-effort.
    let codigos: unknown[] = [];
    try {
      const rc = await strapiFetch<Record<string, unknown>>('codigos', {
        filters: { orden_codigo: { $eq: (orden as any).codigo } },
        pagination: { pageSize: 50 },
      });
      codigos = (((rc as any).data || []) as any[]).map((c: any) => ({
        experimento_slug: c.experimento_slug,
        cola: c.cola || null,
        monto: Number(c.monto) || 0,
        tramo: c.tramo ?? 0,
        reconocimiento: c.reconocimiento || null,
        estado: c.estado,
        emitida_en: c.emitida_en || null,
      }));
    } catch {
      codigos = [];
    }
    return new Response(JSON.stringify({ data: { ...orden, codigos } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
