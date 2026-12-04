/**
 * PUT /api/admin/liquidaciones/[id] — transiciones auditables: borrador → aprobada → pagada.
 */
import type { APIRoute } from 'astro';
import { invalidateCache, strapiFetch, strapiUpdate } from '../../../../lib/strapi';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const PUT: APIRoute = async ({ params, request }) => {
  const id = String(params.id || '').trim();
  if (!id) return json({ error: 'Identificador requerido.' }, 400);

  const body = await request.json().catch(() => null);
  const nuevoEstado = String(body?.estado || '').trim();
  if (!['borrador', 'aprobada', 'pagada'].includes(nuevoEstado)) {
    return json({ error: 'Estado inválido (borrador | aprobada | pagada).' }, 400);
  }

  try {
    const res = await strapiFetch<any>('liquidaciones-aliados', {
      filters: { documentId: { $eq: id } },
      pagination: { pageSize: 1 },
    });
    const actual = res.data?.[0];
    if (!actual) return json({ error: 'Liquidación no encontrada.' }, 404);

    if (actual.estado === 'pagada' && nuevoEstado !== 'pagada') {
      return json({ error: 'Una liquidación pagada es inmutable.' }, 409);
    }

    const patch: Record<string, unknown> = { estado: nuevoEstado };
    if (nuevoEstado === 'pagada') {
      const ref = typeof body?.referencia_pago === 'string' ? body.referencia_pago.trim() : '';
      if (!ref || ref.length < 3) {
        return json({ error: 'Ingresa la referencia bancaria o comprobante de pago.' }, 400);
      }
      patch.referencia_pago = ref.slice(0, 120);
      patch.pagada_en = new Date().toISOString();
    }
    if (typeof body?.notas === 'string') {
      patch.notas = body.notas.trim().slice(0, 1000) || null;
    }

    const updated = await strapiUpdate('liquidaciones-aliados', id, patch);
    await invalidateCache('liquidaciones');
    return json({ data: updated.data });
  } catch (err: any) {
    return json({ error: err?.message || 'Error actualizando liquidación.' }, 500);
  }
};
