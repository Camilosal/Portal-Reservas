// src/pages/api/admin/aliados/roles.ts
import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../../lib/strapi';
import { normalizarRoles } from '../../../../lib/roles-aliado.mjs';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const GET: APIRoute = async ({ url }) => {
  const aliadoId = (url.searchParams.get('aliado') || '').trim();
  if (!aliadoId) return json({ ok: false, error: 'falta_aliado' }, 400);

  try {
    const res = await strapiFetch<any>('aliados', {
      filters: { documentId: { $eq: aliadoId } },
      fields: ['documentId', 'roles'],
      pagination: { pageSize: 1 },
    });
    const aliado = res.data?.[0];
    if (!aliado) return json({ ok: false, error: 'aliado_no_encontrado' }, 404);
    return json({ ok: true, aliado: aliado.documentId, roles: normalizarRoles(aliado.roles) });
  } catch (err: any) {
    return json({ ok: false, error: err?.message || 'No se pudo consultar el aliado.' }, 500);
  }
};
