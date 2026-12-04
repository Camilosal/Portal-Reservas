import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../lib/strapi';

const SLUG_RE = /^[a-z0-9][a-z0-9-]*$/;

/**
 * GET /api/aportes/suma?experimento=<slug>
 * Suma de líneas de aporte en órdenes con pago APROBADO.
 * Solo mueve lo verificado por Wompi o por admin.
 */
export const GET: APIRoute = async ({ url }) => {
  try {
    const slug = (url.searchParams.get('experimento') || '').slice(0, 120);
    if (!slug || !SLUG_RE.test(slug)) {
      return new Response(JSON.stringify({ error: 'experimento inválido.' }), { status: 400 });
    }
    const [ordenes, anulados] = await Promise.all([
      strapiFetch<Record<string, unknown>>('ordenes', {
        populate: ['pago'],
        pagination: { pageSize: 500 },
        sort: ['createdAt:desc'],
      }),
      strapiFetch<Record<string, unknown>>('codigos', {
        filters: { experimento_slug: { $eq: slug }, estado: { $eq: 'anulado' } },
        pagination: { pageSize: 500 },
      }),
    ]);
    let total = 0;
    let conteo = 0;
    for (const o of (ordenes as any).data || []) {
      const pago = (o as any).pago;
      if (!pago || pago.estado !== 'aprobado') continue;
      const items = (o as any).metadata?.items;
      if (!Array.isArray(items)) continue;
      for (const it of items) {
        if (it?.tipo === 'aporte' && it?.experimento_slug === slug && typeof it?.monto === 'number' && it.monto > 0) {
          total += Math.floor(it.monto);
          conteo += 1;
        }
      }
    }
    // Anulación excepcional: el aporte anulado descuenta de la suma y del conteo
    for (const c of (anulados as any).data || []) {
      const m = Number((c as any).monto);
      if (Number.isFinite(m) && m > 0) {
        total -= Math.floor(m);
        conteo -= 1;
      }
    }
    total = Math.max(0, total);
    conteo = Math.max(0, conteo);
    return new Response(JSON.stringify({ data: {
      experimento_slug: slug, total_verificado: total, moneda: 'COP', aportes: conteo,
    } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err?.message || 'Error sumando aportes.' }), { status: 500 });
  }
};
