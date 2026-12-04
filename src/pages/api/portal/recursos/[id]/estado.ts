/**
 * POST /api/portal/recursos/[id]/estado  — transiciones de estado del aliado.
 * Body: { accion: 'enviar' | 'pausar' | 'reactivar' }
 *   - enviar:    borrador | rechazado → pendiente_aprobacion (valida campos mínimos, notifica n8n)
 *   - pausar:    publicado → pausado (despublica la experiencia espejo en iwage)
 *   - reactivar: pausado → publicado (sin re-aprobación, re-sync a iwage)
 * Cualquier otra transición → 409. Propiedad garantizada por getRecursoAliado.
 */
import type { APIRoute } from 'astro';
import { getRecursoAliado } from '../../../../../lib/portal-data';
import { validarParaEnvio } from '../../../../../lib/portal-recursos';
import { strapiUpdate, invalidateCache } from '../../../../../lib/strapi';
import { sincronizarExperienciaIwage } from '../../../../../lib/sync-iwage';
import { notificarRecursoN8n } from '../../../../../lib/notificar';

export const POST: APIRoute = async ({ locals, params, request }) => {
  const session = locals.portalSession;
  if (!session) return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401 });
  if (session.rol !== 'aliado') {
    return new Response(JSON.stringify({ error: 'Solo disponible para aliados' }), { status: 403 });
  }

  try {
    const recurso = await getRecursoAliado(session, params.id!);
    if (!recurso) {
      return new Response(JSON.stringify({ error: 'Recurso no encontrado' }), { status: 404 });
    }

    const body = await request.json().catch(() => ({}));
    const accion = body?.accion;
    const estado = recurso.estado_publicacion || 'publicado';

    if (accion === 'enviar') {
      if (estado !== 'borrador' && estado !== 'rechazado' && estado !== 'ajustes_solicitados') {
        return new Response(
          JSON.stringify({ error: `No se puede enviar a aprobación desde el estado "${estado}".` }),
          { status: 409 }
        );
      }
      const faltante = validarParaEnvio(recurso);
      if (faltante) return new Response(JSON.stringify({ error: faltante }), { status: 400 });

      const actualizado = await strapiUpdate<Record<string, unknown>>('recursos-reservables', recurso.documentId, {
        estado_publicacion: 'pendiente_aprobacion',
        notas_moderacion: null,
      });

      await notificarRecursoN8n({
        evento: 'recurso_pendiente_aprobacion',
        recurso_nombre: recurso.nombre,
        recurso_slug: recurso.slug,
        aliado_nombre: recurso.aliado?.nombre || session.nombre,
        aliado_email: recurso.aliado?.email || session.email,
        timestamp: new Date().toISOString(),
      });

      return new Response(JSON.stringify({ data: actualizado.data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (accion === 'pausar') {
      if (estado !== 'publicado') {
        return new Response(
          JSON.stringify({ error: `Solo se puede pausar un recurso publicado (estado actual: "${estado}").` }),
          { status: 409 }
        );
      }
      const actualizado = await strapiUpdate<Record<string, unknown>>('recursos-reservables', recurso.documentId, {
        estado_publicacion: 'pausado',
      });
      await invalidateCache('recurso');
      await sincronizarExperienciaIwage(recurso, false);

      return new Response(JSON.stringify({ data: actualizado.data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (accion === 'reactivar') {
      if (estado !== 'pausado') {
        return new Response(
          JSON.stringify({ error: `Solo se puede reactivar un recurso pausado (estado actual: "${estado}").` }),
          { status: 409 }
        );
      }
      const actualizado = await strapiUpdate<Record<string, unknown>>('recursos-reservables', recurso.documentId, {
        estado_publicacion: 'publicado',
      });
      await invalidateCache('recurso');
      await sincronizarExperienciaIwage(recurso, true);

      return new Response(JSON.stringify({ data: actualizado.data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    return new Response(
      JSON.stringify({ error: 'Acción inválida. Permitidas: enviar, pausar, reactivar' }),
      { status: 400 }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
