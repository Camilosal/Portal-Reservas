/**
 * GET  /api/admin/aliados — lista aliados + usuarios disponibles para promover.
 * POST /api/admin/aliados — crea o promueve un usuario a Aliado y vincula sus alojamientos en Iwagé.
 */
import type { APIRoute } from 'astro';
import { assignPortalRole } from '../../../../lib/portal-auth';
import { vincularAliadoAPropiedadesIwage } from '../../../../lib/portal-alojamientos';
import { invalidateCache, strapiCreate, strapiFetch } from '../../../../lib/strapi';
import { normalizarRoles } from '../../../../lib/roles-aliado.mjs';

const STRAPI_URL = process.env.STRAPI_URL || 'http://localhost:1337';
const STRAPI_TOKEN = process.env.STRAPI_TOKEN || '';

export const TIPOS_ALIADO_ADMIN = new Set(['operador', 'aliado', 'anfitrion', 'proveedor']);
export const ORIGENES_PERMITIDOS = new Set([
  'iwage_naturaleza',
  'iwage_gestion',
  'iwage_hospeda',
  'iwage_tierras',
  'iwage_cafe',
  'iwage_meliponas',
  'iwage_granja',
]);

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function normalizarOrigenes(raw: unknown): string[] {
  const arr = Array.isArray(raw) ? raw : typeof raw === 'string' ? raw.split(',') : [];
  const filtered = [...new Set(arr.map((x) => String(x || '').trim()).filter((x) => ORIGENES_PERMITIDOS.has(x)))];
  return filtered.length > 0 ? filtered : ['iwage_naturaleza'];
}

export const GET: APIRoute = async () => {
  try {
    const aliadosRes = await strapiFetch<any>('aliados', {
      populate: ['usuario'],
      sort: 'createdAt:desc',
      pagination: { pageSize: 200 },
    });
    const aliados = aliadosRes.data || [];
    const linkedUserIds = new Set(
      aliados.map((a: any) => a?.usuario?.id).filter((id: unknown) => typeof id === 'number'),
    );

    const headers: Record<string, string> = {};
    if (STRAPI_TOKEN) headers.Authorization = `Bearer ${STRAPI_TOKEN}`;
    const usersRes = await fetch(`${STRAPI_URL}/api/users?pagination[pageSize]=200`, {
      headers,
      signal: AbortSignal.timeout(8000),
    }).catch(() => null);
    let usersDisponibles: Array<{ id: number; email: string; username: string }> = [];
    if (usersRes?.ok) {
      const parsed = await usersRes.json().catch(() => []);
      const rows = Array.isArray(parsed) ? parsed : parsed?.data || [];
      usersDisponibles = rows
        .filter((u: any) => u?.id && !linkedUserIds.has(u.id))
        .map((u: any) => ({ id: u.id, email: u.email || '', username: u.username || '' }));
    }

    return json({ data: aliados, usersDisponibles });
  } catch (err: any) {
    return json({ error: err?.message || 'No se pudieron consultar los aliados.' }, 500);
  }
};

export const POST: APIRoute = async ({ request }) => {
  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') {
    return json({ error: 'Body JSON requerido.' }, 400);
  }

  const tipo = String(body.tipo || 'aliado').trim();
  if (!TIPOS_ALIADO_ADMIN.has(tipo)) {
    return json({ error: 'Tipo de aliado inválido.' }, 400);
  }

  const userId = body.userId ? Number(body.userId) : null;
  let email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
  let nombre = typeof body.nombre === 'string' ? body.nombre.trim() : '';
  const telefono = typeof body.telefono === 'string' ? body.telefono.trim() : '';
  const comision = body.comision_porcentaje !== undefined && body.comision_porcentaje !== ''
    ? Math.max(0, Math.min(100, Number(body.comision_porcentaje) || 0))
    : 0;
  const activo = body.activo !== false;
  const origenes = normalizarOrigenes(body.origenes);

  if (body.roles !== undefined && !Array.isArray(body.roles)) {
    return json({ error: 'Roles de aliado inválidos.' }, 400);
  }
  const crudos = Array.isArray(body.roles) ? body.roles : [];
  const roles = normalizarRoles(crudos);
  if (crudos.length !== roles.length) {
    return json({ error: 'Roles de aliado inválidos.' }, 400);
  }

  if (userId && (!email || !nombre)) {
    const headers: Record<string, string> = {};
    if (STRAPI_TOKEN) headers.Authorization = `Bearer ${STRAPI_TOKEN}`;
    const uRes = await fetch(`${STRAPI_URL}/api/users/${userId}`, { headers }).catch(() => null);
    if (uRes?.ok) {
      const u = await uRes.json().catch(() => null);
      if (u?.email && !email) email = String(u.email).trim().toLowerCase();
      if (!nombre) nombre = u?.username || email.split('@')[0] || `Aliado ${userId}`;
    }
  }

  if (!nombre || nombre.length < 2) {
    return json({ error: 'El nombre del aliado es obligatorio (mín. 2 caracteres).' }, 400);
  }

  try {
    if (userId) {
      const yaAliado = await strapiFetch<any>('aliados', {
        filters: { usuario: { id: { $eq: userId } } },
        pagination: { pageSize: 1 },
      });
      if ((yaAliado.data || []).length > 0) {
        return json({ error: 'Este usuario ya cuenta con un perfil de Aliado.' }, 409);
      }
    }

    const created = await strapiCreate<any>('aliados', {
      nombre: nombre.slice(0, 150),
      tipo,
      email: email || null,
      telefono: telefono || null,
      origenes,
      roles,
      comision_porcentaje: comision,
      activo,
      ...(userId ? { usuario: userId } : {}),
    });

    const aliadoDocId = (created.data as any)?.documentId;
    if (userId && activo) {
      await assignPortalRole(userId, 'aliado');
    }

    let vinculoIwage = null;
    if (aliadoDocId && (email || body.propertyDocumentId || body.folio)) {
      try {
        vinculoIwage = await vincularAliadoAPropiedadesIwage({
          aliadoDocumentId: aliadoDocId,
          email: email || null,
          propertyDocumentId: typeof body.propertyDocumentId === 'string' ? body.propertyDocumentId : null,
          folio: typeof body.folio === 'string' ? body.folio : null,
        });
      } catch (linkErr: any) {
        console.warn('[admin/aliados] Vinculación best-effort a Iwagé falló:', linkErr?.message);
      }
    }

    await invalidateCache('aliados');
    return json({ data: created.data, vinculoIwage }, 201);
  } catch (err: any) {
    return json({ error: err?.message || 'No se pudo crear el aliado.' }, 500);
  }
};
