import type { APIRoute } from 'astro';
import { strapiCreate, strapiFetch, strapiUpdate, invalidateCache } from '../../../../lib/strapi';
import { generateSlotsForResource, generarSlotsIniciales, parseConfig, reconciliarSlotsRecurso } from '../../../../lib/disponibilidad';
import { validateEcosystemClassificationInvariant } from '../../../../lib/kh12-ecosistema-classifier.mjs';

export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await request.json();
    const { nombre, slug, tipo, origen, origen_id, origen_slug, requiere_pago, precio_base, moneda, comision_override_pct, capacidad_maxima, duracion_minutos, tipo_disponibilidad, config_disponibilidad, url_publica, metadata, accion, aliado_reservas_document_id, activo, estado_publicacion, clasificacion_ecosistema } = body;

    if (!origen || !(origen_slug || slug)) {
      return new Response(JSON.stringify({ error: 'origen y origen_slug required' }), { status: 400 });
    }

    // Check if exists by origen + origen_slug
    const existing = await strapiFetch<Record<string, unknown>>('recursos-reservables', {
      filters: { origen: { $eq: origen }, origen_slug: { $eq: origen_slug || slug } },
    });

    // Retiro: el origen eliminó o despublicó el recurso. Se pausa (fuera del
    // catálogo) pero se conserva el historial de órdenes y reservas.
    if ((accion || '').trim().toLowerCase() === 'retirar') {
      if (!existing.data.length) {
        return new Response(JSON.stringify({ data: null, action: 'no_encontrado' }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      const retirado = await strapiUpdate('recursos-reservables', (existing.data[0] as any).documentId, {
        activo: false,
        estado_publicacion: 'pausado',
      });
      const retiredSlug = String((existing.data[0] as any).slug || origen_slug || slug || '').trim();
      await invalidateCache('recursos');
      if (retiredSlug) {
        await invalidateCache(`disp:${retiredSlug}:`);
      }
      return new Response(JSON.stringify({ data: retirado.data, action: 'retirado' }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    if (!nombre || !tipo) {
      return new Response(JSON.stringify({ error: 'nombre, tipo, origen required' }), { status: 400 });
    }

    // La vinculación del oferente llega solo desde la sincronización firmada.
    // Resolverla en Reservas mantiene la identidad en un solo CMS y el portal
    // puede filtrar recursos usando su relación nativa `recurso.aliado`.
    let relationOferente: { connect: string[] } | undefined;
    if (typeof aliado_reservas_document_id === 'string' && aliado_reservas_document_id.trim()) {
      const candidatos = await strapiFetch<Record<string, unknown>>('aliados', {
        filters: {
          documentId: { $eq: aliado_reservas_document_id.trim() },
          activo: { $eq: true },
        },
        pagination: { pageSize: 1 },
      });
      const oferente = candidatos.data[0] as any;
      if (!oferente?.documentId) {
        return new Response(JSON.stringify({ error: 'El oferente indicado no existe o está inactivo en Reservas' }), {
          status: 422,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      relationOferente = { connect: [oferente.documentId] };
    }

    const produccionBajoPedido = tipo === 'producto'
      && ['iwage_granja', 'iwage_meliponas'].includes(origen)
      && metadata?.modelo_abastecimiento === 'produccion_bajo_pedido';

    const comisionOverride =
      comision_override_pct !== undefined && comision_override_pct !== null && String(comision_override_pct).trim() !== ''
        ? Number(comision_override_pct)
        : null;

    const clsCheck = validateEcosystemClassificationInvariant({
      slug: slug || origen_slug,
      origen_slug: origen_slug || slug,
      tipo,
      origen,
      url_publica,
      metadata,
      clasificacion_ecosistema,
    });
    if (!clsCheck.ok || !clsCheck.clasificacion_ecosistema) {
      return new Response(JSON.stringify({ error: clsCheck.error || 'clasificacion_ecosistema inválida', code: clsCheck.code }), {
        status: 422,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const data: Record<string, unknown> = {
      nombre,
      slug: slug || origen_slug,
      tipo,
      origen,
      origen_id: origen_id || null,
      origen_slug: origen_slug || slug,
      clasificacion_ecosistema: clsCheck.clasificacion_ecosistema,
      requiere_pago: requiere_pago ?? true,
      precio_base: precio_base || null,
      moneda: moneda || 'COP',
      ...(comisionOverride !== null && Number.isFinite(comisionOverride) && comisionOverride >= 0 && comisionOverride <= 100
        ? { comision_override_pct: comisionOverride }
        : {}),
      capacidad_maxima: produccionBajoPedido
        ? null
        : Number.isInteger(capacidad_maxima) && capacidad_maxima >= 0 ? capacidad_maxima : 1,
      duracion_minutos: duracion_minutos || null,
      tipo_disponibilidad: tipo_disponibilidad || 'slot_horario',
      config_disponibilidad: config_disponibilidad || null,
      url_publica: url_publica || null,
      metadata: metadata || null,
      activo: typeof activo === 'boolean' ? activo : true,
      // Los recursos sincronizados desde los CMS de marca nacen publicados salvo control explícito de release_readiness
      estado_publicacion:
        typeof estado_publicacion === 'string' &&
        ['borrador', 'pendiente_aprobacion', 'ajustes_solicitados', 'publicado', 'rechazado', 'pausado'].includes(estado_publicacion)
          ? estado_publicacion
          : 'publicado',
      ...(relationOferente ? { aliado: relationOferente } : {}),
    };

    if (existing.data.length) {
      const existingDoc = existing.data[0] as any;
      const updated = await strapiUpdate('recursos-reservables', existingDoc.documentId, data);

      let slotsCerrados = 0;
      if ((data.tipo_disponibilidad || 'slot_horario') === 'slot_horario' && config_disponibilidad) {
        try {
          slotsCerrados = await reconciliarSlotsRecurso(
            existingDoc.documentId,
            String(data.slug || ''),
            parseConfig(config_disponibilidad),
          );
          if (slotsCerrados) console.log(`[sync] ${slotsCerrados} slots fuera de ventana cerrados para ${nombre}`);
        } catch (recErr: any) {
          console.warn(`[sync] Error reconciliando slots para ${nombre}: ${recErr.message}`);
        }
      }

      // Relleno de slots para recursos slot_horario existentes que ya no
      // tengan ventanas futuras (la generación original solo corre al crear
      // y los slots expiran con los días).
      let slotsGenerados = 0;
      try {
        slotsGenerados = await generarSlotsIniciales(updated.data);
        if (slotsGenerados) console.log(`[sync] ${slotsGenerados} slots rellenados para ${nombre}`);
      } catch (slotErr: any) {
        console.warn(`[sync] Error rellenando slots para ${nombre}: ${slotErr.message}`);
      }

      await invalidateCache('recursos');
      if (data.slug) {
        await invalidateCache(`disp:${String(data.slug)}:`);
      }
      return new Response(JSON.stringify({ data: updated.data, action: 'updated', slots_generados: slotsGenerados, slots_cerrados: slotsCerrados }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }

    const created = await strapiCreate<Record<string, unknown>>('recursos-reservables', data);
    const newDoc = created.data as any;

    // Auto-generar slots de disponibilidad para recursos nuevos con config
    // (se omite para bajo_consulta y rango_fechas — estos usan modelo abierto-salvo-bloqueo)
    let slotsGenerados = 0;
    if (config_disponibilidad && !['bajo_consulta', 'rango_fechas'].includes(tipo_disponibilidad) && newDoc?.documentId) {
      try {
        const config = parseConfig(config_disponibilidad);
        slotsGenerados = await generateSlotsForResource(newDoc.documentId, config, 30);
        console.log(`[sync] ${slotsGenerados} slots generados para ${nombre}`);
      } catch (slotErr: any) {
        console.warn(`[sync] Error generando slots para ${nombre}: ${slotErr.message}`);
      }
    }

    await invalidateCache('recursos');
    return new Response(JSON.stringify({ data: newDoc, action: 'created', slots_generados: slotsGenerados }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
