/**
 * PATCH /api/codigos/:codigo/entrega — H marca entrega o anulación (admin).
 * Body: { accion: 'entregar' | 'anular', canal?, evidencia?, motivo? }
 * - entregar: solo desde 'redimido'; exige evidencia ("sin evidencia no cierra").
 * - anular: solo excepcional (contracargo/fraude) desde 'activo'/'redimido';
 *   exige motivo; el aporte descuenta de la suma y del tramo automáticamente
 *   (GET /api/aportes/suma y el acumulado restan los anuldados).
 */
import type { APIRoute } from 'astro';
import { strapiFetch, strapiUpdate } from '../../../../lib/strapi';
import { buscarCodigo, esAdmin } from '../../../../lib/codigos';

const HDRS = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

export const PATCH: APIRoute = async ({ params, request }) => {
  if (!(await esAdmin(request))) {
    return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401, headers: HDRS });
  }

  const codigo = (((params as any).codigo || '') as string).trim().toUpperCase();
  if (!codigo) {
    return new Response(JSON.stringify({ error: 'codigo requerido.' }), { status: 400, headers: HDRS });
  }
  // H no conoce el valor en claro: se acepta el código completo o el documentId.
  async function filaPorCodigoODocumento(): Promise<any | null> {
    const porCodigo = await buscarCodigo(codigo).catch(() => null);
    if (porCodigo) return porCodigo;
    try {
      const r = await strapiFetch<Record<string, unknown>>('codigos', {
        filters: { documentId: { $eq: (params as any).codigo } },
      });
      return (r as any).data[0] || null;
    } catch {
      return null;
    }
  }

  let body: any = {};
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'Body JSON requerido.' }), { status: 400, headers: HDRS });
  }
  const accion = (body.accion || '').trim();
  if (!['entregar', 'anular'].includes(accion)) {
    return new Response(JSON.stringify({ error: "accion debe ser 'entregar' o 'anular'." }), { status: 400, headers: HDRS });
  }

  try {
    const row: any = await filaPorCodigoODocumento();
    if (!row) {
      return new Response(JSON.stringify({ error: 'Código no encontrado.' }), { status: 404, headers: HDRS });
    }
    const ahora = new Date().toISOString();

    if (accion === 'entregar') {
      if (row.estado !== 'redimido') {
        return new Response(
          JSON.stringify({ error: `Solo se puede entregar un código redimido (actual: ${row.estado}).` }),
          { status: 409, headers: HDRS }
        );
      }
      const evidencia = ((body.evidencia || '') as string).trim().slice(0, 2000);
      if (!evidencia) {
        return new Response(JSON.stringify({ error: 'La entrega exige evidencia mínima (nota o foto).' }), { status: 400, headers: HDRS });
      }
      const updated = await strapiUpdate<Record<string, unknown>>('codigos', row.documentId, {
        estado: 'entregado',
        entregada_en: ahora,
        canal_entrega: ((body.canal || '') as string).trim().slice(0, 120) || null,
        evidencia,
      });
      return new Response(JSON.stringify({ data: resumen((updated as any).data) }), { status: 200, headers: HDRS });
    }

    // anular
    if (!['activo', 'redimido'].includes(row.estado)) {
      return new Response(
        JSON.stringify({ error: `Solo se puede anular un código activo o redimido (actual: ${row.estado}).` }),
        { status: 409, headers: HDRS }
      );
    }
    const motivo = ((body.motivo || '') as string).trim().slice(0, 2000);
    if (!motivo) {
      return new Response(JSON.stringify({ error: 'La anulación es excepcional y exige motivo (contracargo/fraude).' }), { status: 400, headers: HDRS });
    }
    const updated = await strapiUpdate<Record<string, unknown>>('codigos', row.documentId, {
      estado: 'anulado',
      motivo_anulacion: motivo,
    });
    return new Response(JSON.stringify({ data: resumen((updated as any).data) }), { status: 200, headers: HDRS });
  } catch {
    return new Response(JSON.stringify({ error: 'No se pudo actualizar el código.' }), { status: 500, headers: HDRS });
  }
};

function resumen(c: any) {
  return {
    experimento_slug: c.experimento_slug,
    cola: c.cola || null,
    estado: c.estado,
    tramo: c.tramo ?? 0,
    reconocimiento: c.reconocimiento || null,
    entregada_en: c.entregada_en || null,
    canal_entrega: c.canal_entrega || null,
  };
}
