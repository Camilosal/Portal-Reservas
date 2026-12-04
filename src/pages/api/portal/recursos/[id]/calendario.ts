/**
 * GET  /api/portal/recursos/[id]/calendario — turnos próximos 60 días del recurso del aliado.
 * POST /api/portal/recursos/[id]/calendario — bloquear/desbloquear slot vacío o ajustar cupo puntual.
 */
import type { APIRoute } from 'astro';
import { getRecursoAliado } from '../../../../../lib/portal-data';
import { invalidateCache, strapiFetch, strapiUpdate } from '../../../../../lib/strapi';

function json(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
  });
}

function bogotaYmd(offsetDays = 0): string {
  const d = new Date(Date.now() + offsetDays * 86_400_000);
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(d);
  const vals = Object.fromEntries(parts.map((p) => [p.type, p.value]));
  return `${vals.year}-${vals.month}-${vals.day}`;
}

export const GET: APIRoute = async ({ locals, params }) => {
  const session = locals.portalSession;
  if (!session) return json({ error: 'No autorizado' }, 401);
  if (session.rol !== 'aliado') return json({ error: 'Solo disponible para aliados' }, 403);

  try {
    const recurso: any = await getRecursoAliado(session, String(params.id || ''));
    if (!recurso) return json({ error: 'Recurso no encontrado' }, 404);

    const desde = bogotaYmd(0);
    const hasta = bogotaYmd(60);
    const res = await strapiFetch<any>('disponibilidades', {
      filters: {
        recurso: { documentId: { $eq: recurso.documentId } },
        fecha: { $gte: desde, $lte: hasta },
      },
      sort: ['fecha:asc', 'hora_inicio:asc'],
      pagination: { pageSize: 200 },
    });

    return json({
      data: {
        recurso: { documentId: recurso.documentId, nombre: recurso.nombre, slug: recurso.slug },
        desde,
        hasta,
        slots: res.data || [],
      },
    });
  } catch (err: any) {
    return json({ error: err?.message || 'No se pudo cargar la agenda.' }, 500);
  }
};

export const POST: APIRoute = async ({ locals, params, request }) => {
  const session = locals.portalSession;
  if (!session) return json({ error: 'No autorizado' }, 401);
  if (session.rol !== 'aliado') return json({ error: 'Solo disponible para aliados' }, 403);

  const body = await request.json().catch(() => null);
  if (!body || typeof body !== 'object') return json({ error: 'Body JSON requerido.' }, 400);

  try {
    const recurso: any = await getRecursoAliado(session, String(params.id || ''));
    if (!recurso) return json({ error: 'Recurso no encontrado' }, 404);

    const slotId = String(body.slotId || '').trim();
    if (!slotId) return json({ error: 'Identificador de turno (slotId) requerido.' }, 400);

    const slotRes = await strapiFetch<any>('disponibilidades', {
      filters: {
        documentId: { $eq: slotId },
        recurso: { documentId: { $eq: recurso.documentId } },
      },
      pagination: { pageSize: 1 },
    });
    const slot = slotRes.data?.[0];
    if (!slot) return json({ error: 'El turno no existe o no pertenece a tu recurso.' }, 404);

    const ocupada = Number(slot.capacidad_ocupada || 0);
    const accion = String(body.accion || '').trim();

    if (accion === 'bloquear') {
      if (ocupada > 0) {
        return json({ error: 'No se puede bloquear este turno porque ya tiene reservas activas.' }, 409);
      }
      const updated = await strapiUpdate('disponibilidades', slot.documentId, {
        estado: 'bloqueado',
      });
      await invalidateCache('disponibilidad');
      return json({ data: updated.data });
    }

    if (accion === 'desbloquear') {
      const total = Number(slot.capacidad_total || 1);
      const updated = await strapiUpdate('disponibilidades', slot.documentId, {
        estado: ocupada >= total ? 'agotado' : 'abierto',
      });
      await invalidateCache('disponibilidad');
      return json({ data: updated.data });
    }

    if (accion === 'ajustar_cupo') {
      const cupo = Number(body.capacidad_total);
      if (!Number.isInteger(cupo) || cupo < ocupada || cupo < 1 || cupo > 500) {
        return json({ error: `El cupo debe ser un entero entre ${Math.max(1, ocupada)} y 500.` }, 400);
      }
      const nextEstado = slot.estado === 'bloqueado' ? 'bloqueado' : ocupada >= cupo ? 'agotado' : 'abierto';
      const updated = await strapiUpdate('disponibilidades', slot.documentId, {
        capacidad_total: cupo,
        estado: nextEstado,
      });
      await invalidateCache('disponibilidad');
      return json({ data: updated.data });
    }

    return json({ error: 'Acción inválida. Usa bloquear, desbloquear o ajustar_cupo.' }, 400);
  } catch (err: any) {
    return json({ error: err?.message || 'Error actualizando el turno.' }, 500);
  }
};
