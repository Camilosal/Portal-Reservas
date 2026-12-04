/**
 * POST /api/codigos/redimir
 * Valida (existe, activo, del email de la sesión) y registra la redención.
 * El código va atado al email: no transferible.
 */
import type { APIRoute } from 'astro';
import { strapiUpdate } from '../../../lib/strapi';
import { buscarCodigo, sesionPortal } from '../../../lib/codigos';

const NO_STORE = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

export const POST: APIRoute = async ({ request }) => {
  const session = await sesionPortal(request);
  if (!session) {
    return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401, headers: NO_STORE });
  }
  const email = (session.email || '').trim().toLowerCase();

  let codigo = '';
  try {
    const body = await request.json();
    codigo = ((body as any)?.codigo || '').trim().toUpperCase();
  } catch {
    return new Response(JSON.stringify({ error: 'codigo requerido.' }), { status: 400, headers: NO_STORE });
  }
  if (!codigo) {
    return new Response(JSON.stringify({ error: 'codigo requerido.' }), { status: 400, headers: NO_STORE });
  }

  try {
    const row: any = await buscarCodigo(codigo);
    if (!row) {
      return new Response(JSON.stringify({ error: 'Código no encontrado.' }), { status: 404, headers: NO_STORE });
    }
    if (!row.email_aportante || String(row.email_aportante).toLowerCase() !== email) {
      return new Response(JSON.stringify({ error: 'Este código pertenece a otro aportante.' }), { status: 403, headers: NO_STORE });
    }
    if (row.estado === 'anulado') {
      return new Response(JSON.stringify({ error: 'Código anulado.' }), { status: 409, headers: NO_STORE });
    }
    if (row.estado === 'redimido' || row.estado === 'entregado') {
      return new Response(JSON.stringify({ error: 'Código ya redimido.' }), { status: 409, headers: NO_STORE });
    }
    if (row.estado !== 'activo') {
      return new Response(JSON.stringify({ error: `Código en estado ${row.estado}.` }), { status: 409, headers: NO_STORE });
    }

    const ahora = new Date().toISOString();
    const updated = await strapiUpdate<Record<string, unknown>>('codigos', row.documentId, {
      estado: 'redimido',
      redimida_en: ahora,
      verificada_en: ahora,
    });

    const c: any = (updated as any).data;
    return new Response(
      JSON.stringify({
        data: {
          experimento_slug: c.experimento_slug,
          tramo: c.tramo ?? 0,
          reconocimiento: c.reconocimiento || null,
          estado: c.estado,
          redimida_en: c.redimida_en || ahora,
        },
      }),
      { status: 200, headers: NO_STORE }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: 'No se pudo redimir el código.' }), { status: 500, headers: NO_STORE });
  }
};
