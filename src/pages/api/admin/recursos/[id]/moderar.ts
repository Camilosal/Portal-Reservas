/**
 * POST /api/admin/recursos/[id]/moderar  — moderación simple (1 validador ≠ aliado).
 * Body: { accion: 'aprobar' | 'solicitar_ajustes' | 'rechazar', notas?, verificador? }
 */
import type { APIRoute } from 'astro';
import { strapiFetch, strapiUpdate, invalidateCache } from '../../../../../lib/strapi';
import { generarSlotsIniciales } from '../../../../../lib/disponibilidad';
import { sincronizarExperienciaIwage } from '../../../../../lib/sync-iwage';
import { notificarRecursoN8n } from '../../../../../lib/notificar';

export const POST: APIRoute = async ({ params, request }) => {
  try {
    const body = await request.json().catch(() => ({}));
    const accion = String(body?.accion || '').trim();
    if (accion !== 'aprobar' && accion !== 'solicitar_ajustes' && accion !== 'rechazar') {
      return new Response(
        JSON.stringify({ error: 'Acción inválida. Permitidas: aprobar, solicitar_ajustes, rechazar' }),
        { status: 400 },
      );
    }

    const res = await strapiFetch<Record<string, unknown>>('recursos-reservables', {
      filters: { documentId: { $eq: params.id! } },
      populate: ['aliado'],
    });
    const recurso: any = res.data[0];
    if (!recurso) {
      return new Response(JSON.stringify({ error: 'Recurso no encontrado' }), { status: 404 });
    }

    const verificador = String(body?.verificador || process.env.ADMIN_USER || 'Validador Iwagé').trim();
    if (verificador.length < 2) {
      return new Response(JSON.stringify({ error: 'Identifica al validador que realiza la moderación.' }), { status: 400 });
    }
    const aliadoIdentidades = [
      recurso.aliado?.documentId,
      recurso.aliado?.email,
      recurso.aliado?.nombre,
    ].filter((x): x is string => typeof x === 'string' && x.trim().length > 0).map((x) => x.trim().toLowerCase());
    if (aliadoIdentidades.includes(verificador.toLowerCase())) {
      return new Response(
        JSON.stringify({ error: 'Moderación simple: el validador no puede ser el mismo aliado oferente.' }),
        { status: 403 },
      );
    }

    if (recurso.estado_publicacion !== 'pendiente_aprobacion' && accion === 'aprobar') {
      return new Response(
        JSON.stringify({ error: `Solo se pueden aprobar recursos pendientes de aprobación (estado actual: "${recurso.estado_publicacion}").` }),
        { status: 409 },
      );
    }

    if (accion === 'aprobar') {
      const actualizado = await strapiUpdate<Record<string, unknown>>('recursos-reservables', recurso.documentId, {
        estado_publicacion: 'publicado',
        notas_moderacion: body?.notas ? String(body.notas) : null,
      });

      let slotsGenerados = 0;
      try {
        slotsGenerados = await generarSlotsIniciales(recurso);
        if (slotsGenerados) console.log(`[moderar] ${slotsGenerados} slots generados para ${recurso.nombre}`);
      } catch (slotErr: any) {
        console.warn(`[moderar] Error generando slots para ${recurso.nombre}: ${slotErr.message}`);
      }

      await invalidateCache('recurso');
      await sincronizarExperienciaIwage(recurso, true, { estado_revision: 'aprobado', verificada_por: verificador });
      await notificarRecursoN8n({
        evento: 'recurso_publicado',
        recurso_nombre: recurso.nombre,
        recurso_slug: recurso.slug,
        aliado_nombre: recurso.aliado?.nombre,
        aliado_email: recurso.aliado?.email,
        timestamp: new Date().toISOString(),
      });

      return new Response(JSON.stringify({ data: actualizado.data, slots_generados: slotsGenerados }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const notas = body?.notas ? String(body.notas).trim() : '';
    if (!notas) {
      return new Response(JSON.stringify({ error: 'Indica las observaciones o ajustes solicitados en las notas.' }), { status: 400 });
    }

    const nuevoEstado = accion === 'solicitar_ajustes' ? 'ajustes_solicitados' : 'rechazado';
    const actualizado = await strapiUpdate<Record<string, unknown>>('recursos-reservables', recurso.documentId, {
      estado_publicacion: nuevoEstado,
      notas_moderacion: notas,
    });

    await invalidateCache('recurso');
    await sincronizarExperienciaIwage(recurso, false, { estado_revision: nuevoEstado, verificada_por: verificador });
    await notificarRecursoN8n({
      evento: accion === 'solicitar_ajustes' ? 'recurso_ajustes_solicitados' : 'recurso_rechazado',
      recurso_nombre: recurso.nombre,
      recurso_slug: recurso.slug,
      aliado_nombre: recurso.aliado?.nombre,
      aliado_email: recurso.aliado?.email,
      notas,
      timestamp: new Date().toISOString(),
    });

    return new Response(JSON.stringify({ data: actualizado.data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
