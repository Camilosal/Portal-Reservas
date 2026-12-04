/**
 * GET /api/codigos/:codigo — Estado público del código.
 * Responde sin datos personales (sin email, nombre ni hash).
 * Las rutas estáticas hermanas (mios, redimir, pendientes, reporte)
 * tienen prioridad sobre esta dinámica en Astro.
 */
import type { APIRoute } from 'astro';
import { buscarCodigo, esFormatoCodigo } from '../../../lib/codigos';

const HDRS = { 'Content-Type': 'application/json' };

function estadoPublico(c: any, codigo: string) {
  return {
    codigo,
    experimento_slug: c.experimento_slug,
    tramo: c.tramo ?? 0,
    reconocimiento: c.reconocimiento || null,
    estado: c.estado,
    emitida_en: c.emitida_en || null,
    redimida_en: c.redimida_en || null,
    entregada_en: c.entregada_en || null,
  };
}

export const GET: APIRoute = async ({ params }) => {
  const codigo = ((params as any).codigo || '').trim().toUpperCase();
  if (!codigo || !esFormatoCodigo(codigo)) {
    return new Response(JSON.stringify({ error: 'Código inválido.' }), { status: 400, headers: HDRS });
  }
  try {
    const row = await buscarCodigo(codigo);
    if (!row) {
      return new Response(JSON.stringify({ error: 'Código no encontrado.' }), { status: 404, headers: HDRS });
    }
    return new Response(JSON.stringify({ data: estadoPublico(row, codigo) }), { status: 200, headers: HDRS });
  } catch {
    return new Response(JSON.stringify({ error: 'No se pudo consultar el código.' }), { status: 500, headers: HDRS });
  }
};
