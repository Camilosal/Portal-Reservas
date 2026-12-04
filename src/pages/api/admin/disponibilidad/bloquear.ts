import type { APIRoute } from 'astro';
import { strapiFetch, strapiUpdate, strapiCreate, invalidateCache } from '../../../../lib/strapi';

export const POST: APIRoute = async ({ request }) => {
  try {
    const formData = await request.formData();
    const recursoSlug = (formData.get('recurso') as string || '').trim();
    const fecha = (formData.get('fecha') as string || '').trim();
    const mes = (formData.get('mes') as string || '').trim();

    if (!recursoSlug || !fecha) {
      return new Response(null, { status: 302, headers: { Location: `/calendario?recurso=${recursoSlug}&mes=${mes}` } });
    }

    const result = await strapiFetch('disponibilidades', {
      filters: { fecha, 'recurso': { slug: { $eq: recursoSlug } } } as any,
      pagination: { pageSize: 100 },
    });

    const slots = result.data || [];
    if (slots.length === 0) {
      // Recursos de rango (estancias) no tienen slots pre-generados:
      // crear el registro de bloqueo directamente.
      const recursoRes = await strapiFetch('recursos-reservables', {
        filters: { slug: { $eq: recursoSlug } },
      });
      if (recursoRes.data.length) {
        await strapiCreate('disponibilidades', {
          recurso: (recursoRes.data[0] as any).documentId,
          fecha,
          capacidad_total: 1,
          capacidad_ocupada: 0,
          estado: 'bloqueado',
          notas: 'Bloqueado manualmente desde el calendario',
        });
      }
    } else {
      for (const slot of slots) {
        const docId = (slot as any).documentId || (slot as any).id;
        await strapiUpdate('disponibilidades', docId, { estado: 'bloqueado' });
      }
    }

    await invalidateCache('disponibilidad');
    return new Response(null, { status: 302, headers: { Location: `/calendario?recurso=${recursoSlug}&mes=${mes}` } });
  } catch {
    return new Response(null, { status: 302, headers: { Location: '/calendario' } });
  }
};
