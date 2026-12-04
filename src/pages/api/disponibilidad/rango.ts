import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../lib/strapi';
import { rangoDisponible, nochesEntre } from '../../../lib/disponibilidad';
import { obtenerFichaOperativaAlojamiento, bloqueosEnRango } from '../../../lib/alojamientos';

/**
 * GET /api/disponibilidad/rango?recurso=slug&desde=YYYY-MM-DD&hasta=YYYY-MM-DD
 *
 * Verifica disponibilidad de un recurso de rango de fechas (estancias):
 * modelo "abierto salvo bloqueo". Devuelve noches y precio para el rango.
 */
export const GET: APIRoute = async ({ url }) => {
  const recurso = url.searchParams.get('recurso');
  const desde = url.searchParams.get('desde');
  const hasta = url.searchParams.get('hasta');

  if (!recurso || !desde || !hasta) {
    return new Response(
      JSON.stringify({ error: 'Params required: recurso, desde (YYYY-MM-DD), hasta (YYYY-MM-DD)' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }

  const noches = nochesEntre(desde, hasta);
  if (noches < 1) {
    return new Response(
      JSON.stringify({ error: 'La fecha de salida debe ser posterior a la de llegada' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }

  try {
    const recursoRes = await strapiFetch<Record<string, unknown>>('recursos-reservables', {
      filters: { slug: { $eq: recurso } },
    });

    if (!recursoRes.data.length) {
      return new Response(JSON.stringify({ error: 'Recurso not found' }), {
        status: 404,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const rec: any = recursoRes.data[0];
    const rango = await rangoDisponible(recurso, desde, hasta);
    const ficha = rec.tipo === 'propiedad_estancia' && process.env.FF_REGLAS_PROPIETARIO === 'true'
      ? await obtenerFichaOperativaAlojamiento(rec.slug || recurso)
      : null;
    const bloqueosPropietario = ficha ? bloqueosEnRango(ficha, desde, hasta) : [];
    const fechasBloqueadas = [...new Set([...(rango.fechas_bloqueadas || []), ...bloqueosPropietario])].sort();
    const precioNoche = rec.precio_base ? Number(rec.precio_base) : null;

    return new Response(
      JSON.stringify({
        data: {
          disponible: rango.disponible && bloqueosPropietario.length === 0,
          noches,
          precio_noche: precioNoche,
          precio_total: precioNoche ? precioNoche * noches : null,
          fechas_bloqueadas: fechasBloqueadas,
        },
      }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
