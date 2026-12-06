import type { APIRoute } from 'astro';
import { strapiUpdate, invalidateCache } from '../../../../lib/strapi';
import { validarCamposRecurso, validarParaEnvio } from '../../../../lib/portal-recursos';
import { validateEcosystemClassificationInvariant } from '../../../../lib/kh12-ecosistema-classifier.mjs';
import { sincronizarExperienciaIwage } from '../../../../lib/sync-iwage';
import { hidratarRecursoDesdeCms } from '../../../../lib/experiencia-cms';
import { ORIGENES_PERMITIDOS } from '../aliados/index';

const STRAPI_URL = process.env.STRAPI_URL || 'http://localhost:1337';
const STRAPI_TOKEN = process.env.STRAPI_TOKEN || '';

function getHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (STRAPI_TOKEN) headers['Authorization'] = `Bearer ${STRAPI_TOKEN}`;
  return headers;
}

export const GET: APIRoute = async ({ params }) => {
  const { id } = params;
  if (!id) return new Response(JSON.stringify({ error: 'id required' }), { status: 400 });

  try {
    const res = await fetch(`${STRAPI_URL}/api/recursos-reservables/${id}?populate=*`, { headers: getHeaders() });
    if (!res.ok) {
      return new Response(JSON.stringify({ error: 'Recurso no encontrado' }), { status: 404 });
    }
    const json = await res.json();
    const hydrated = json?.data ? await hidratarRecursoDesdeCms(json.data) : json?.data;
    return new Response(JSON.stringify({ ...json, data: hydrated }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};

export const PUT: APIRoute = async ({ params, request }) => {
  const { id } = params;
  if (!id) return new Response(JSON.stringify({ error: 'id required' }), { status: 400 });

  try {
    const body = await request.json();
    if (body && typeof body === 'object' && body.wizard === true) {
      const existingRes = await fetch(`${STRAPI_URL}/api/recursos-reservables/${encodeURIComponent(id)}?populate=*`, {
        headers: getHeaders(),
      });
      if (!existingRes.ok) {
        return new Response(JSON.stringify({ error: 'Recurso no encontrado' }), { status: 404 });
      }
      const existingJson = await existingRes.json();
      const recurso = existingJson?.data;
      if (!recurso) {
        return new Response(JSON.stringify({ error: 'Recurso no encontrado' }), { status: 404 });
      }

      const { data, error } = validarCamposRecurso(body, [...ORIGENES_PERMITIDOS], {
        parcial: true,
        allowAllTypes: true,
      });
      if (error || !data) {
        return new Response(JSON.stringify({ error: error || 'Datos inválidos' }), { status: 400 });
      }

      const prevMeta = recurso.metadata && typeof recurso.metadata === 'object' ? recurso.metadata : {};
      const nextMeta = data.metadata && typeof data.metadata === 'object' ? (data.metadata as Record<string, unknown>) : {};
      const actor = String(process.env.ADMIN_USER || 'Validador Iwagé').trim() || 'Validador Iwagé';
      const mergedMeta: Record<string, unknown> = {
        ...prevMeta,
        ...nextMeta,
        trazabilidad_campos: {
          ...(prevMeta.trazabilidad_campos && typeof prevMeta.trazabilidad_campos === 'object' ? prevMeta.trazabilidad_campos : {}),
          actualizado_desde: 'cuenta_verificador',
          actor,
          actualizado_en: new Date().toISOString(),
        },
      };
      data.metadata = mergedMeta;
      if (Array.isArray(mergedMeta.imagenes) && typeof mergedMeta.imagenes[0] === 'string') {
        data.imagen_url = mergedMeta.imagenes[0];
      }

      const mergedRecurso = { ...recurso, ...data, metadata: mergedMeta };
      const clsCheck = validateEcosystemClassificationInvariant(mergedRecurso);
      if (!clsCheck.ok) {
        return new Response(JSON.stringify({ error: clsCheck.error }), { status: 422 });
      }
      if (!data.clasificacion_ecosistema && clsCheck.clasificacion_ecosistema) {
        data.clasificacion_ecosistema = clsCheck.clasificacion_ecosistema;
      }

      if (body.enviarRevision === true) {
        const errEnvio = validarParaEnvio(mergedRecurso);
        if (errEnvio) {
          return new Response(JSON.stringify({ error: errEnvio }), { status: 400 });
        }
        data.estado_publicacion = 'pendiente_aprobacion';
        data.notas_moderacion = null;
      }

      const updated = await strapiUpdate('recursos-reservables', id, data);
      await invalidateCache('recursos');

      const esExperiencia = (data.tipo || recurso.tipo) === 'experiencia';
      const publicadoActual = (data.estado_publicacion || recurso.estado_publicacion) === 'publicado';
      if (esExperiencia) {
        await sincronizarExperienciaIwage(mergedRecurso, publicadoActual).catch(() => {});
      }

      return new Response(JSON.stringify({ data: updated.data }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const clsRawCheck = validateEcosystemClassificationInvariant(body);
    if (!clsRawCheck.ok) {
      return new Response(JSON.stringify({ error: clsRawCheck.error }), { status: 422, headers: { 'Content-Type': 'application/json' } });
    }

    const updated = await strapiUpdate('recursos-reservables', id, body);
    await invalidateCache('recursos');
    return new Response(JSON.stringify({ data: updated.data }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};

export const POST: APIRoute = async ({ params, request }) => {
  const { id } = params;
  if (!id) return new Response(null, { status: 302, headers: { Location: '/recursos' } });

  try {
    const formData = await request.formData();
    const nombre = (formData.get('nombre') as string || '').trim();
    const tipo = (formData.get('tipo') as string || '').trim();
    const origen = (formData.get('origen') as string || '').trim();
    const clasificacion_ecosistema = (formData.get('clasificacion_ecosistema') as string || '').trim();
    const precio_base = formData.get('precio_base') as string;
    const capacidad_maxima = formData.get('capacidad_maxima') as string;
    const tipo_disponibilidad = (formData.get('tipo_disponibilidad') as string || 'slot_horario').trim();
    const requiere_pago = formData.get('requiere_pago') === 'on';
    const activo = formData.get('activo') === 'on';
    const duracion_minutos = formData.get('duracion_minutos') as string;
    const url_publica = (formData.get('url_publica') as string || '').trim();
    const config_disponibilidad = (formData.get('config_disponibilidad') as string || '').trim();

    if (!nombre || !tipo || !origen || !clasificacion_ecosistema) {
      return new Response(null, { status: 302, headers: { Location: `/recursos/${id}?error=Campos requeridos (incluye clasificacion_ecosistema)` } });
    }

    const clsFormCheck = validateEcosystemClassificationInvariant(
      { nombre, tipo, origen, url_publica, clasificacion_ecosistema },
      { requireExplicit: true },
    );
    if (!clsFormCheck.ok || !clsFormCheck.clasificacion_ecosistema) {
      return new Response(null, {
        status: 302,
        headers: { Location: `/recursos/${id}?error=${encodeURIComponent(clsFormCheck.error || 'Clasificación inválida')}` },
      });
    }

    const data: Record<string, unknown> = {
      nombre, tipo, origen, clasificacion_ecosistema: clsFormCheck.clasificacion_ecosistema, tipo_disponibilidad, requiere_pago, activo,
    };

    if (precio_base) data.precio_base = Number(precio_base);
    if (capacidad_maxima) data.capacidad_maxima = Number(capacidad_maxima);
    if (duracion_minutos) data.duracion_minutos = Number(duracion_minutos);
    if (url_publica) data.url_publica = url_publica;
    if (config_disponibilidad) {
      try {
        data.config_disponibilidad = JSON.parse(config_disponibilidad);
      } catch {
        return new Response(null, { status: 302, headers: { Location: `/recursos/${id}?error=JSON invalido` } });
      }
    }

    await strapiUpdate('recursos-reservables', id, data);
    await invalidateCache('recursos');
    return new Response(null, { status: 302, headers: { Location: `/recursos/${id}?ok=1` } });
  } catch (err: any) {
    return new Response(null, { status: 302, headers: { Location: `/recursos/${id}?error=${encodeURIComponent(err.message)}` } });
  }
};
