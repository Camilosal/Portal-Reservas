/**
 * GET /api/codigos/mios
 * Códigos + tramos del email autenticado (portal). Sin valores en claro:
 * solo se guarda el hash, así que se muestra la cola (…XXXX) de cada código.
 */
import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../lib/strapi';
import { acumuladoAportante, sesionPortal, tramoParaAcumulado, TRAMOS } from '../../../lib/codigos';

const NO_STORE = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

export const GET: APIRoute = async ({ request }) => {
  const session = await sesionPortal(request);
  if (!session) {
    return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401, headers: NO_STORE });
  }
  const email = (session.email || '').trim().toLowerCase();
  if (!email) {
    return new Response(JSON.stringify({ error: 'La sesión no tiene email' }), { status: 400, headers: NO_STORE });
  }

  try {
    const res = await strapiFetch<Record<string, unknown>>('codigos', {
      filters: { email_aportante: { $eqi: email } },
      sort: ['emitida_en:desc'],
      pagination: { pageSize: 200 },
    });
    const rows = ((res as any).data || []).map((c: any) => ({
      experimento_slug: c.experimento_slug,
      cola: c.cola || null,
      monto: Number(c.monto) || 0,
      moneda: c.moneda || 'COP',
      tramo: c.tramo ?? 0,
      reconocimiento: c.reconocimiento || null,
      estado: c.estado,
      orden_codigo: c.orden_codigo || null,
      emitida_en: c.emitida_en || null,
      redimida_en: c.redimida_en || null,
      entregada_en: c.entregada_en || null,
      canal_entrega: c.canal_entrega || null,
    }));

    const porExperimento: Record<string, { acumulado: number; tramo: number; reconocimiento: string | null }> = {};
    for (const r of rows) {
      if (!porExperimento[r.experimento_slug]) {
        const acumulado = await acumuladoAportante(email, r.experimento_slug).catch(() => 0);
        const { tramo, reconocimiento } = tramoParaAcumulado(acumulado);
        porExperimento[r.experimento_slug] = { acumulado, tramo, reconocimiento };
      }
    }

    return new Response(
      JSON.stringify({ data: { codigos: rows, por_experimento: porExperimento, tramos: TRAMOS } }),
      { status: 200, headers: NO_STORE }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: 'No se pudieron cargar los códigos.' }), { status: 500, headers: NO_STORE });
  }
};
