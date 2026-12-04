/**
 * PUT /api/admin/aliados/[id] — actualiza tipo, orígenes, comisión, estado activo y vínculos de un aliado.
 */
import type { APIRoute } from 'astro';
import { assignPortalRole } from '../../../../lib/portal-auth';
import { vincularAliadoAPropiedadesIwage } from '../../../../lib/portal-alojamientos';
import { invalidateCache, strapiFetch, strapiUpdate } from '../../../../lib/strapi';
import { normalizarRoles } from '../../../../lib/roles-aliado.mjs';
import { ORIGENES_PERMITIDOS, TIPOS_ALIADO_ADMIN } from './index';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

export const PUT: APIRoute = async ({ params, request }) => {
  const id = String(params.id || '').trim();
  if (!id) return json({ error: 'Identificador de aliado requerido.' }, 400);

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return json({ error: 'Body JSON requerido.' }, 400);
  }

  try {
    const existingRes = await strapiFetch<any>('aliados', {
      filters: { documentId: { $eq: id } },
      populate: ['usuario'],
      pagination: { pageSize: 1 },
    });
    const actual = existingRes.data?.[0];
    if (!actual) return json({ error: 'Aliado no encontrado.' }, 404);

    const patch: Record<string, unknown> = {};
    if (typeof body.nombre === 'string' && body.nombre.trim()) {
      patch.nombre = body.nombre.trim().slice(0, 150);
    }
    if (typeof body.telefono === 'string') {
      patch.telefono = body.telefono.trim() || null;
    }
    if (typeof body.tipo === 'string') {
      if (!TIPOS_ALIADO_ADMIN.has(body.tipo.trim())) {
        return json({ error: 'Tipo de aliado inválido.' }, 400);
      }
      patch.tipo = body.tipo.trim();
    }
    if (body.origenes !== undefined) {
      const arr = Array.isArray(body.origenes) ? body.origenes : [];
      const clean = [...new Set(arr.map((o: unknown) => String(o || '').trim()).filter((o) => ORIGENES_PERMITIDOS.has(o)))];
      if (!clean.length) return json({ error: 'Selecciona al menos un origen válido.' }, 400);
      patch.origenes = clean;
    }
    if (body.roles !== undefined) {
      if (!Array.isArray(body.roles)) {
        return json({ error: 'Roles de aliado inválidos.' }, 400);
      }
      const crudos = body.roles;
      const roles = normalizarRoles(crudos);
      if (crudos.length !== roles.length) {
        return json({ error: 'Roles de aliado inválidos.' }, 400);
      }
      patch.roles = roles;
    }
    if (body.comision_porcentaje !== undefined) {
      const com = Number(body.comision_porcentaje);
      if (!Number.isFinite(com) || com < 0 || com > 100) {
        return json({ error: 'La comisión debe estar entre 0 y 100.' }, 400);
      }
      patch.comision_porcentaje = com;
    }
    if (typeof body.activo === 'boolean') {
      patch.activo = body.activo;
    }

    const updated = await strapiUpdate<any>('aliados', id, patch);

    if (actual.usuario?.id && typeof patch.activo === 'boolean') {
      await assignPortalRole(actual.usuario.id, patch.activo ? 'aliado' : 'cliente');
    }

    let vinculoIwage = null;
    if (body.vincular || body.propertyDocumentId || body.folio) {
      vinculoIwage = await vincularAliadoAPropiedadesIwage({
        aliadoDocumentId: id,
        email: actual.email || actual.usuario?.email || null,
        propertyDocumentId: typeof body.propertyDocumentId === 'string' ? body.propertyDocumentId : null,
        folio: typeof body.folio === 'string' ? body.folio : null,
      });
    }

    await invalidateCache('aliados');
    return json({ data: updated.data, vinculoIwage });
  } catch (err: any) {
    return json({ error: err?.message || 'No se pudo actualizar el aliado.' }, 500);
  }
};
