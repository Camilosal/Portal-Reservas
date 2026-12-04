import type { APIRoute } from 'astro';
import { strapiFetch } from '../../../lib/strapi';
import { rangoDisponible, getSlotsDisponibles } from '../../../lib/disponibilidad';

/**
 * GET /api/recursos/disponibles?origen=iwage_gestion&desde=YYYY-MM-DD&hasta=YYYY-MM-DD
 *     [&tipo=propiedad_estancia][&capacidad_min=4]
 *
 * Lista los recursos reservables de un origen que están disponibles en un
 * rango de fechas. Para recursos de rango (estancias) aplica el modelo
 * "abierto salvo bloqueo"; para slot_horario requiere al menos un slot abierto.
 */
export const GET: APIRoute = async ({ url }) => {
  const origen = url.searchParams.get('origen');
  const desde = url.searchParams.get('desde');
  const hasta = url.searchParams.get('hasta');
  const tipo = url.searchParams.get('tipo');
  const capacidadMin = Number(url.searchParams.get('capacidad_min') || 0);

  if (!origen || !desde || !hasta) {
    return new Response(
      JSON.stringify({ error: 'Params required: origen, desde (YYYY-MM-DD), hasta (YYYY-MM-DD)' }),
      { status: 400, headers: { 'Content-Type': 'application/json' } }
    );
  }

  try {
    const filters: Record<string, unknown> = {
      origen: { $eq: origen },
      activo: { $eq: true },
      estado_publicacion: { $eq: 'publicado' },
    };
    if (tipo) filters.tipo = { $eq: tipo };
    if (capacidadMin > 0) filters.capacidad_maxima = { $gte: capacidadMin };

    const res = await strapiFetch<Record<string, unknown>>('recursos-reservables', {
      filters,
      pagination: { pageSize: 100 },
    });

    const disponibles: Array<Record<string, unknown>> = [];

    for (const rec of res.data as any[]) {
      let ok = false;

      if (rec.tipo_disponibilidad === 'slot_horario') {
        // Modelo de slots pre-generados: al menos un slot abierto en el rango
        try {
          const slots = await getSlotsDisponibles(rec.slug, desde, hasta);
          ok = slots.length > 0;
        } catch {
          ok = false;
        }
      } else if (rec.tipo_disponibilidad === 'rango_fechas' || rec.tipo_disponibilidad === 'fecha_completa') {
        // Abierto salvo bloqueo
        const rango = await rangoDisponible(rec.slug, desde, hasta);
        ok = rango.disponible;
      } else {
        // inmediato / bajo_consulta: sin calendario, siempre visibles
        ok = true;
      }

      if (ok) {
        disponibles.push({
          slug: rec.slug,
          nombre: rec.nombre,
          tipo: rec.tipo,
          tipo_disponibilidad: rec.tipo_disponibilidad,
          capacidad_maxima: rec.capacidad_maxima,
          precio_base: rec.precio_base ? Number(rec.precio_base) : null,
        });
      }
    }

    return new Response(
      JSON.stringify({ data: disponibles, total: disponibles.length }),
      { status: 200, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), {
      status: 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
