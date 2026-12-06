import type { APIRoute } from 'astro';
import { strapiCreate, invalidateCache } from '../../../../lib/strapi';
import { validateEcosystemClassificationInvariant } from '../../../../lib/kh12-ecosistema-classifier.mjs';

export const POST: APIRoute = async ({ request }) => {
  try {
    const formData = await request.formData();
    const nombre = (formData.get('nombre') as string || '').trim();
    const slug = (formData.get('slug') as string || '').trim();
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
      return new Response(null, { status: 302, headers: { Location: '/recursos/nuevo?error=Campos requeridos: nombre, tipo, origen y clasificacion_ecosistema' } });
    }

    const clsCheck = validateEcosystemClassificationInvariant(
      { nombre, slug, tipo, origen, url_publica, clasificacion_ecosistema },
      { requireExplicit: true },
    );
    if (!clsCheck.ok || !clsCheck.clasificacion_ecosistema) {
      return new Response(null, {
        status: 302,
        headers: { Location: `/recursos/nuevo?error=${encodeURIComponent(clsCheck.error || 'Clasificación inválida')}` },
      });
    }

    const data: Record<string, unknown> = {
      nombre,
      tipo,
      origen,
      clasificacion_ecosistema: clsCheck.clasificacion_ecosistema,
      tipo_disponibilidad,
      requiere_pago,
      activo,
      moneda: 'COP',
    };

    if (slug) data.slug = slug;
    if (precio_base) data.precio_base = Number(precio_base);
    if (capacidad_maxima) data.capacidad_maxima = Number(capacidad_maxima);
    if (duracion_minutos) data.duracion_minutos = Number(duracion_minutos);
    if (url_publica) data.url_publica = url_publica;
    if (config_disponibilidad) {
      try {
        data.config_disponibilidad = JSON.parse(config_disponibilidad);
      } catch {
        return new Response(null, { status: 302, headers: { Location: '/recursos/nuevo?error=JSON invalido en config_disponibilidad' } });
      }
    }

    const created = await strapiCreate('recursos-reservables', data);
    await invalidateCache('recursos');

    const docId = (created.data as any).documentId || (created.data as any).id;
    return new Response(null, { status: 302, headers: { Location: `/recursos/${docId}?ok=1` } });
  } catch (err: any) {
    return new Response(null, { status: 302, headers: { Location: `/recursos/nuevo?error=${encodeURIComponent(err.message)}` } });
  }
};
