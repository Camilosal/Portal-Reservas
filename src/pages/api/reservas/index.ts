import type { APIRoute } from 'astro';
import { nanoid } from 'nanoid';
import { strapiCreate, strapiFetch, strapiUpdate } from '../../../lib/strapi';
import { InventarioProductoError, reservarInventarioProducto } from '../../../lib/inventario-productos';
import { ocuparSlot, ocuparSiguienteSlot, liberarSlot, ocuparRango, liberarRango, nochesEntre } from '../../../lib/disponibilidad';
import { createWompiCheckout, isWompiOnlineEnabled } from '../../../lib/wompi';
import { notificarN8n } from '../../../lib/notificar';
import { obtenerFichaOperativaAlojamiento, cotizarPaqueteAlojamiento, validarReglasAlojamiento, RestriccionAlojamientoError } from '../../../lib/alojamientos';
import { resolverTipoReserva } from '../../../lib/alojamientos-paquetes.mjs';
import { resolverTarifaAnfitrion, TarifaAnfitrionError } from '../../../lib/tarifas-anfitrion';
import {
  assertFormacionResourceEligibleForCheckout,
  dispatchFormacionEnrollment,
  extractFormacionTarget,
} from '../../../lib/formacion-enrollment-outbox';

export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await request.json();
    const {
      recurso_slug,
      disponibilidad_id,
      cliente,
      cantidad_personas = 1,
      anfitrion_slug,
      notas,
      origen_url,
      fecha_checkin,
      fecha_checkout,
      metodo_pago,
      intencion_declarada_slug,
      paquete_slug,
      mascotas,
      menores,
      eventos,
    } = body;

    if (!recurso_slug || !cliente?.nombre) {
      return new Response(JSON.stringify({ error: 'recurso_slug and cliente.nombre required' }), { status: 400 });
    }
    const intencionesValidas = new Set(['desaparecer', 'pareja', 'naturaleza', 'experiencia', 'celebrar', 'trabajar', 'explorar', 'probar_finca']);
    if (intencion_declarada_slug && (process.env.FF_INTENCIONES !== 'true' || !intencionesValidas.has(intencion_declarada_slug))) {
      return new Response(JSON.stringify({ error: 'La selección de intención no está disponible o no es válida.' }), { status: 400 });
    }
    if (paquete_slug !== undefined && paquete_slug !== null && (typeof paquete_slug !== 'string' || paquete_slug.length > 100)) {
      return new Response(JSON.stringify({ error: 'paquete_slug inválido' }), { status: 400 });
    }
    for (const [field, value] of Object.entries({ mascotas, menores, eventos })) {
      if (value !== undefined && typeof value !== 'boolean') return new Response(JSON.stringify({ error: `${field} debe ser booleano.` }), { status: 400 });
    }

    // Canal de pago: 'online' (Wompi) o 'en_sitio' (tarjeta, QR, BreB,
    // efectivo o transferencia al llegar). Default: online.
    if (metodo_pago !== undefined && !['online', 'en_sitio'].includes(metodo_pago)) {
      return new Response(JSON.stringify({ error: "metodo_pago debe ser 'online' o 'en_sitio'" }), { status: 400 });
    }
    const metodoPago: 'online' | 'en_sitio' = metodo_pago === 'en_sitio' ? 'en_sitio' : 'online';
    if (metodoPago === 'online' && !isWompiOnlineEnabled()) {
      return new Response(JSON.stringify({ error: 'El pago en línea no está disponible por ahora. Elige pago en sitio o coordina con el equipo.' }), { status: 503 });
    }

    // 1. Fetch recurso
    const recursoRes = await strapiFetch<Record<string, unknown>>('recursos-reservables', {
      filters: { slug: { $eq: recurso_slug } },
    });
    if (!recursoRes.data.length) {
      return new Response(JSON.stringify({ error: 'Recurso not found' }), { status: 404 });
    }
    const recurso: any = recursoRes.data[0];
    if ((intencion_declarada_slug || paquete_slug) && recurso.tipo !== 'propiedad_estancia') {
      return new Response(JSON.stringify({ error: 'La intención solo se puede asociar a una reserva de alojamiento.' }), { status: 400 });
    }
    if (paquete_slug && process.env.FF_INTENCIONES !== 'true') {
      return new Response(JSON.stringify({ error: 'La selección de paquetes no está disponible.' }), { status: 400 });
    }
    if (paquete_slug && !intencion_declarada_slug) {
      return new Response(JSON.stringify({ error: 'Selecciona una intención antes de agregar un paquete.' }), { status: 400 });
    }

    let fichaAlojamiento: any = null;
    if (recurso.tipo === 'propiedad_estancia' && (process.env.FF_REGLAS_PROPIETARIO === 'true' || paquete_slug)) {
      if (!fecha_checkin || !fecha_checkout) return new Response(JSON.stringify({ error: 'Selecciona las fechas de llegada y salida.' }), { status: 400 });
      fichaAlojamiento = await obtenerFichaOperativaAlojamiento(recurso.slug || recurso_slug);
      if (process.env.FF_REGLAS_PROPIETARIO === 'true') validarReglasAlojamiento(fichaAlojamiento, {
        checkin: fecha_checkin,
        checkout: fecha_checkout,
        personas: Number(cantidad_personas) || 1,
        preferencias: { mascotas: mascotas === true, menores: menores === true, eventos: eventos === true },
      });
    }

    // Solo recursos publicados aceptan reservas (ciclo de publicación Fase 2)
    if (recurso.activo === false || (recurso.estado_publicacion && recurso.estado_publicacion !== 'publicado')) {
      return new Response(
        JSON.stringify({ error: 'Este recurso no está disponible para reservas en este momento.' }),
        { status: 409 }
      );
    }
    const formacionEligibility = assertFormacionResourceEligibleForCheckout(recurso);
    if (!formacionEligibility.eligible) {
      return new Response(
        JSON.stringify({ error: formacionEligibility.error, code: formacionEligibility.code }),
        { status: formacionEligibility.status, headers: { 'Content-Type': 'application/json' } },
      );
    }

    // 1.5 Idempotency: reject duplicate active reservations for same resource+slot+phone
    if (cliente?.telefono) {
      const dupRes = await strapiFetch<Record<string, unknown>>('reservas', {
        filters: {
          recurso: { slug: { $eq: recurso_slug } },
          estado: { $in: ['pendiente_pago', 'confirmada'] },
          cliente: { telefono: { $eq: cliente.telefono } },
        },
        pagination: { pageSize: 1 },
      });
      if (dupRes.data.length) {
        return new Response(JSON.stringify({
          error: 'Ya tienes una reserva activa para este recurso.',
          codigo_existente: (dupRes.data[0] as any).codigo,
        }), { status: 409 });
      }
    }

    // 3. Determine reservation type
    const codigo = `RSV-${nanoid(8).toUpperCase()}`;

    // 3.5 Date-range resources (estancias): precio por noche, no por persona
    const esRango = ['rango_fechas', 'fecha_completa'].includes(recurso.tipo_disponibilidad as string);
    const esEstancia = recurso.tipo === 'propiedad_estancia';
    let noches = 0;

    if (esRango && (!fecha_checkin || !fecha_checkout)) {
      return new Response(
        JSON.stringify({ error: 'Selecciona las fechas de llegada y salida.' }),
        { status: 400 }
      );
    }

    if (esRango && fecha_checkin && fecha_checkout) {
      noches = nochesEntre(fecha_checkin, fecha_checkout);
      if (noches < 1) {
        return new Response(
          JSON.stringify({ error: 'La fecha de salida debe ser posterior a la de llegada' }),
          { status: 400 }
        );
      }
    }

    const paqueteCotizacion = paquete_slug
      ? cotizarPaqueteAlojamiento(fichaAlojamiento, {
        slug: paquete_slug,
        intencionSlug: intencion_declarada_slug,
        personas: Number(cantidad_personas) || 1,
        noches,
      })
      : null;

    let tarifaAnfitrion = null;
    if (anfitrion_slug) {
      try {
        tarifaAnfitrion = await resolverTarifaAnfitrion(recurso, anfitrion_slug);
      } catch (err: any) {
        return new Response(JSON.stringify({ error: err?.message || 'Anfitrión inválido.' }), {
          status: err instanceof TarifaAnfitrionError ? err.status : 400,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    const precioUnitarioExperiencia = tarifaAnfitrion ? tarifaAnfitrion.precioUnitario : Number(recurso.precio_base || 0);
    const precioAlojamiento = recurso.precio_base || tarifaAnfitrion
      ? (esRango && esEstancia && noches > 0
        ? Number(recurso.precio_base) * noches
        : precioUnitarioExperiencia * cantidad_personas)
      : 0;
    const precioTotal = precioAlojamiento + (paqueteCotizacion?.precio_total || 0);
    const tipoReserva = resolverTipoReserva(recurso, paqueteCotizacion);

    // 4. Occupy capacity: rango de fechas (estancias) o slot único
    let disponibilidadIds: string[] = [];
    let disponibilidadAsignada = disponibilidad_id;
    let franjaCafe: any = null;

    if (esRango && fecha_checkin && fecha_checkout) {
      disponibilidadIds = await ocuparRango(
        recurso.documentId,
        recurso_slug,
        fecha_checkin,
        fecha_checkout
      );
      if (disponibilidadIds.length === 0) {
        return new Response(
          JSON.stringify({ error: 'No hay disponibilidad para esas fechas' }),
          { status: 409 }
        );
      }
    } else if (recurso.tipo === 'pedido_cafe' && recurso.origen === 'iwage_cafe') {
      if (recurso.tipo_disponibilidad !== 'slot_horario' || !recurso.config_disponibilidad) {
        return new Response(JSON.stringify({ error: 'La disponibilidad de este producto de Café no está configurada.' }), { status: 503 });
      }
      if (!Number.isInteger(cantidad_personas) || cantidad_personas < 1) {
        return new Response(JSON.stringify({ error: 'La cantidad del producto debe ser un entero mayor que cero.' }), { status: 400 });
      }
      try {
        // Café asigna la primera franja futura disponible; el cliente no elige hora.
        franjaCafe = await ocuparSiguienteSlot(recurso_slug, cantidad_personas);
      } catch {
        return new Response(JSON.stringify({ error: 'No se pudo validar la disponibilidad de Café. Intenta de nuevo.' }), { status: 503 });
      }
      if (!franjaCafe) {
        return new Response(JSON.stringify({ error: 'No hay una franja disponible para este producto de Café.' }), { status: 409 });
      }
      disponibilidadAsignada = franjaCafe.documentId;
    } else if (recurso.tipo_disponibilidad === 'slot_horario' || disponibilidadAsignada) {
      if (!Number.isInteger(cantidad_personas) || cantidad_personas < 1) {
        return new Response(JSON.stringify({ error: 'La cantidad de personas debe ser un entero mayor que cero.' }), { status: 400 });
      }
      const slotId = typeof disponibilidadAsignada === 'string' ? disponibilidadAsignada.trim() : '';
      if (!slotId) {
        return new Response(JSON.stringify({ error: 'Selecciona una franja disponible para este recurso.' }), { status: 409 });
      }
      disponibilidadAsignada = slotId;

      let occupied = false;
      try {
        occupied = await ocuparSlot(slotId, cantidad_personas, false, recurso.slug || recurso_slug);
      } catch {
        return new Response(JSON.stringify({ error: 'No se pudo validar la disponibilidad. Intenta de nuevo.' }), { status: 503 });
      }
      if (!occupied) {
        return new Response(JSON.stringify({ error: 'No hay cupo disponible para este slot' }), { status: 409 });
      }
    }

    // Crear/buscar cliente después de validar el cupo (ancla principal por email y fallback por teléfono).
    const ORIGENES_CLIENTE = ['iwage', 'marca_personal', 'directo', 'espacios_plus'];
    const origenCliente = ORIGENES_CLIENTE.includes(cliente.origen || '') ? cliente.origen : 'iwage';
    const cleanEmail = typeof cliente.email === 'string' ? cliente.email.trim().toLowerCase() : '';
    let clienteDoc: any;
    try {
      let matchedCliente: any = null;
      if (cleanEmail) {
        const porEmail = await strapiFetch<Record<string, unknown>>('clientes', {
          filters: { email: { $eqi: cleanEmail } },
          pagination: { pageSize: 1 },
        });
        matchedCliente = porEmail.data?.[0] || null;
      }
      if (!matchedCliente && cliente.telefono) {
        const porTel = await strapiFetch<Record<string, unknown>>('clientes', {
          filters: { telefono: { $eq: cliente.telefono } },
          pagination: { pageSize: 1 },
        });
        matchedCliente = porTel.data?.[0] || null;
        if (matchedCliente && cleanEmail && !matchedCliente.email) {
          await strapiUpdate('clientes', matchedCliente.documentId, { email: cleanEmail }).catch(() => {});
          matchedCliente.email = cleanEmail;
        }
      }
      if (matchedCliente) {
        clienteDoc = matchedCliente;
      } else {
        const created = await strapiCreate<Record<string, unknown>>('clientes', {
          nombre: cliente.nombre,
          email: cleanEmail || null,
          telefono: cliente.telefono || null,
          documento_tipo: cliente.documento_tipo || null,
          documento_numero: cliente.documento_numero || null,
          origen: origenCliente,
        });
        clienteDoc = created.data;
      }
    } catch (err) {
      if (disponibilidadIds.length) {
        await liberarRango(disponibilidadIds).catch(() => { });
      } else if (disponibilidadAsignada) {
        await liberarSlot(disponibilidadAsignada, cantidad_personas).catch(() => { });
      }
      throw err;
    }

    // 5. Create reserva
    // Con pago en el sitio la reserva queda efectiva de inmediato: no hay
    // pasarela ni expiración; el cobro se registra luego desde el admin.
    const pagaEnSitio = tipoReserva === 'pagada' && precioTotal > 0 && metodoPago === 'en_sitio';
    const reservaData: Record<string, unknown> = {
      codigo,
      recurso: recurso.documentId,
      cliente: clienteDoc.documentId,
      tipo_reserva: tipoReserva,
      cantidad_personas,
      precio_total: precioTotal,
      moneda: recurso.moneda || 'COP',
      notas_cliente: notas || null,
      origen_url: origen_url || null,
      expira_en: tipoReserva === 'pagada' && !pagaEnSitio
        ? new Date(Date.now() + 30 * 60 * 1000).toISOString()
        : null,
    };
    if (intencion_declarada_slug) reservaData.intencion_declarada_slug = intencion_declarada_slug;
    if (paquete_slug) reservaData.paquete_slug = paquete_slug;

    if (disponibilidadIds.length > 0) {
      // Estancia: fechas + ids de registros por noche para liberar en cancelación
      reservaData.fecha_reserva = fecha_checkin;
      reservaData.metadata = {
        fecha_checkout,
        noches,
        disponibilidad_ids: disponibilidadIds,
        ...(paqueteCotizacion ? { paquete: paqueteCotizacion } : {}),
        ...(recurso.tipo === 'propiedad_estancia' ? { preferencias_estadia: { mascotas: mascotas === true, menores: menores === true, eventos: eventos === true } } : {}),
      };
    } else if (disponibilidadAsignada) {
      reservaData.disponibilidad = disponibilidadAsignada;
      if (tarifaAnfitrion) {
        reservaData.metadata = {
          anfitrion_slug: tarifaAnfitrion.anfitrionSlug,
          anfitrion_nombre: tarifaAnfitrion.anfitrionNombre,
          precio_unitario_anfitrion: tarifaAnfitrion.precioUnitario,
        };
      }
    } else if (tarifaAnfitrion) {
      reservaData.metadata = {
        anfitrion_slug: tarifaAnfitrion.anfitrionSlug,
        anfitrion_nombre: tarifaAnfitrion.anfitrionNombre,
        precio_unitario_anfitrion: tarifaAnfitrion.precioUnitario,
      };
    }

    if (tipoReserva === 'gratuita' || pagaEnSitio) {
      reservaData.estado = 'confirmada';
      reservaData.confirmada_en = new Date().toISOString();
    } else {
      reservaData.estado = 'pendiente_pago';
    }

    let reservaCreated: { data: Record<string, unknown> };
    try {
      const crearReserva = () => strapiCreate<Record<string, unknown>>('reservas', reservaData);
      reservaCreated = recurso.tipo === 'producto'
        ? await reservarInventarioProducto(recurso, cantidad_personas, crearReserva)
        : await crearReserva();
    } catch (err: any) {
      if (disponibilidadIds.length) {
        await liberarRango(disponibilidadIds).catch(() => { });
      } else if (disponibilidadAsignada) {
        await liberarSlot(disponibilidadAsignada, cantidad_personas).catch(() => { });
      }
      if (err instanceof InventarioProductoError) {
        return new Response(JSON.stringify({ error: err.message }), {
          status: err.status,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      throw err;
    }
    const reserva: any = reservaCreated.data;

    if (reserva.estado === 'confirmada' && extractFormacionTarget(recurso)) {
      dispatchFormacionEnrollment({
        eventType: 'enrollment.paid',
        reference: codigo,
        recurso,
        cliente: {
          email: cleanEmail || clienteDoc?.email || null,
          nombre: cliente.nombre,
          telefono: cliente.telefono || null,
          documentId: clienteDoc?.documentId || null,
        },
        origenActivacion: tipoReserva === 'gratuita' ? 'gratis' : 'pago_reservas',
      }).catch(() => {});
    }

    // 6. If paid, generate Wompi checkout URL (resiliente: la reserva
    // queda registrada aunque la pasarela no responda o falten llaves). Con pago en el sitio
    // solo se crea el pago pendiente, sin pasarela.
    let checkoutUrl: string | null = null;
    let pagoError: string | null = null;
    if (tipoReserva === 'pagada' && precioTotal > 0) {
      const monedaReserva = String(recurso.moneda || 'COP').toUpperCase();
      const pagoCreated = await strapiCreate<Record<string, unknown>>('pagos', {
        reserva: reserva.documentId,
        reference_id: codigo,
        pasarela: pagaEnSitio ? 'en_sitio' : 'wompi',
        estado: pagaEnSitio ? 'pendiente' : 'creado',
        monto: precioTotal,
        moneda: monedaReserva,
        ...(pagaEnSitio ? { metodo_pago: 'en_sitio' } : {}),
      });

      const callbackUrl = `${(process.env.APP_URL || 'https://reservas.iwage.co').replace(/\/+$/, '')}/api/pagos/callback`;

      if (!pagaEnSitio) {
        try {
          const wompiCheckout = createWompiCheckout({
            reference: codigo,
            amountCop: Math.round(precioTotal),
            currency: monedaReserva,
            redirectUrl: callbackUrl,
            expirationTime: (reservaData.expira_en as string | null) || undefined,
            customer: {
              email: cliente.email,
              fullName: cliente.nombre,
              phoneNumber: cliente.telefono,
            },
          });

          checkoutUrl = wompiCheckout.checkout_url;

          await strapiUpdate('pagos', (pagoCreated.data as any).documentId, {
            estado: 'pendiente',
            pasarela: 'wompi',
            datos_transaccion: wompiCheckout,
          });
        } catch (wompiErr: any) {
          pagoError = 'La pasarela de pago no está disponible temporalmente. Tu reserva quedó registrada; coordinaremos el pago por WhatsApp.';
          await strapiUpdate('pagos', (pagoCreated.data as any).documentId, {
            estado: 'error',
            pasarela: 'wompi',
            datos_transaccion: { error: wompiErr?.message || 'Wompi unavailable' },
          }).catch(() => { });
        }
      }
    }

    // Fire notification (non-blocking)
    notificarN8n({
      evento: 'reserva_creada',
      codigo,
      estado: reserva.estado as string,
      recurso_nombre: recurso.nombre as string,
      cliente_nombre: cliente.nombre,
      cliente_telefono: cliente.telefono,
      cliente_email: cliente.email,
      cantidad_personas,
      precio_total: precioTotal,
      moneda: recurso.moneda || 'COP',
      tipo_reserva: tipoReserva,
      origen_url: origen_url,
      intencion_declarada_slug: intencion_declarada_slug || null,
      paquete_slug: paqueteCotizacion?.slug || null,
      paquete_nombre: paqueteCotizacion?.titulo || null,
      idempotency_key: reserva.documentId || codigo,
      timestamp: new Date().toISOString(),
    }).catch(() => { });

    return new Response(
      JSON.stringify({
        data: {
          codigo,
          estado: reserva.estado,
          tipo_reserva: tipoReserva,
          metodo_pago: tipoReserva === 'pagada' && precioTotal > 0 ? metodoPago : null,
          precio_total: precioTotal,
          paquete: paqueteCotizacion,
          checkout_url: checkoutUrl,
          ...(franjaCafe ? {
            fecha_recoleccion: franjaCafe.fecha,
            hora_inicio: franjaCafe.hora_inicio,
            hora_fin: franjaCafe.hora_fin,
          } : {}),
          expira_en: reservaData.expira_en,
          pago_error: pagoError,
        },
      }),
      { status: 201, headers: { 'Content-Type': 'application/json' } }
    );
  } catch (err: any) {
    const status = err instanceof InventarioProductoError
      ? err.status
      : err instanceof RestriccionAlojamientoError
        ? err.status
        : 500;
    return new Response(JSON.stringify({ error: err.message }), { status });
  }
};
