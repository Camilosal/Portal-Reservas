import type { APIRoute } from 'astro';
import { nanoid } from 'nanoid';
import { strapiCreate, strapiFetch, strapiUpdate } from '../../../lib/strapi';
import { InventarioProductoError, reservarInventarioProducto } from '../../../lib/inventario-productos';
import { ocuparSlot, ocuparSiguienteSlot, liberarSlot, ocuparRango, liberarRango, nochesEntre } from '../../../lib/disponibilidad';
import { createWompiCheckout, isWompiOnlineEnabled } from '../../../lib/wompi';
import { notificarN8n } from '../../../lib/notificar';
import { crearAccesoOrden } from '../../../lib/acceso-orden';
import { enviarConfirmacionPedido } from '../../../lib/correo';
import { obtenerFichaOperativaAlojamiento, cotizarPaqueteAlojamiento, validarReglasAlojamiento, RestriccionAlojamientoError } from '../../../lib/alojamientos';
import { resolverTarifaAnfitrion, TarifaAnfitrionError } from '../../../lib/tarifas-anfitrion';
import {
  assertFormacionResourceEligibleForCheckout,
  dispatchFormacionEnrollment,
  dispatchFormacionSnapshotEvents,
  extractFormacionTarget,
} from '../../../lib/formacion-enrollment-outbox';
import {
  isKh11FlagEnabled,
  verifyAcquisitionSnapshot,
} from '../../../lib/kh11-commerce-core.mjs';
import { extractRutaContextFromSource } from '../../../lib/kh12-store-sync-core.mjs';
import { dispatchStoreNodeSyncEvents } from '../../../lib/kh12-store-webhook';

/** Email válido (formato básico). Obligatorio: es el ancla de seguimiento sin cuenta. */
function emailValido(email: unknown): email is string {
  return typeof email === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim());
}

/** Enlace mágico de seguimiento. Best-effort: si Redis falla, la orden igual queda. */
async function accesoUrlPara(codigo: string, email: string): Promise<string | undefined> {
  try {
    const token = await crearAccesoOrden(codigo, email.trim());
    const base = process.env.APP_URL || 'https://reservas.iwage.co';
    return `${base}/rastrear/t/${token}`;
  } catch {
    return undefined;
  }
}

interface OrdenItem {
  recurso_slug: string;
  cantidad_personas?: number;
  disponibilidad_id?: string;
  fecha_checkin?: string;
  fecha_checkout?: string;
  intencion_declarada_slug?: string;
  paquete_slug?: string;
  anfitrion_slug?: string;
  mascotas?: boolean;
  menores?: boolean;
  eventos?: boolean;
  notas?: string;
  /** Solo líneas de aporte (`aporte-<slug>`): precio elegido por el donante. */
  precio?: number;
  /** Solo líneas de aporte: nombre visible en el carro. */
  nombre?: string;
}

/** Ítem de pedido de catálogo (tienda iwage): no reserva cupo ni recurso. */
interface PedidoItem {
  nombre: string;
  precio: number;
  cantidad: number;
}

// El enum de origen en el schema de clientes solo admite estos valores;
// normalizamos orígenes de frontend (ej. iwage_gestion) a 'iwage'.
const ORIGENES_CLIENTE = ['iwage', 'marca_personal', 'directo', 'espacios_plus'];

const APORTE_RE = /^aporte-([a-z0-9][a-z0-9-]*)$/;
const APORTE_MIN = 1000;
const APORTE_MAX = 1000000000;
const INTENCIONES_VALIDAS = new Set(['desaparecer', 'pareja', 'naturaleza', 'experiencia', 'celebrar', 'trabajar', 'explorar', 'probar_finca']);

/** Busca el cliente por email (ancla de identidad del portal) o teléfono; si no existe lo crea. */
async function findOrCreateCliente(cliente: any): Promise<any> {
  const origenCliente = ORIGENES_CLIENTE.includes(cliente.origen || '') ? cliente.origen : 'iwage';
  const cleanEmail = typeof cliente.email === 'string' ? cliente.email.trim().toLowerCase() : '';
  if (cleanEmail) {
    const porEmail = await strapiFetch<Record<string, unknown>>('clientes', {
      filters: { email: { $eqi: cleanEmail } },
    });
    if (porEmail.data.length) return porEmail.data[0];
  }
  if (cliente.telefono) {
    const porTelefono = await strapiFetch<Record<string, unknown>>('clientes', {
      filters: { telefono: { $eq: cliente.telefono } },
    });
    if (porTelefono.data.length) {
      const existing: any = porTelefono.data[0];
      if (cleanEmail && !existing.email && existing.documentId) {
        await strapiUpdate('clientes', existing.documentId, { email: cleanEmail }).catch(() => {});
        existing.email = cleanEmail;
      }
      return existing;
    }
  }
  const created = await strapiCreate<Record<string, unknown>>('clientes', {
    nombre: cliente.nombre,
    email: cleanEmail || null,
    telefono: cliente.telefono || null,
    origen: origenCliente,
  });
  return created.data;
}

/**
 * Orden de pedido de catálogo (sin recursos ni disponibilidad).
 * Los ítems quedan en metadata.items; el pago se coordina por WhatsApp,
 * por eso la orden nace pendiente_pago sin pasarela ni expiración.
 */
async function crearOrdenPedido(body: any): Promise<Response> {
  const { cliente, pedido_items, origen_url, notas } = body;

  if (!cliente?.nombre || !emailValido(cliente?.email)) {
    return new Response(
      JSON.stringify({ error: 'cliente.nombre y cliente.email (válido) requeridos' }),
      { status: 400 }
    );
  }

  const items: PedidoItem[] = (pedido_items as any[])
    .filter((it) => it && it.nombre)
    .map((it) => ({
      nombre: String(it.nombre),
      precio: Number(it.precio) || 0,
      cantidad: Math.max(1, Number(it.cantidad) || 1),
    }));
  if (items.length === 0) {
    return new Response(JSON.stringify({ error: 'pedido_items sin ítems válidos' }), { status: 400 });
  }

  const clienteDoc = await findOrCreateCliente(cliente);
  const total = items.reduce((sum, it) => sum + it.precio * it.cantidad, 0);
  const ordenCodigo = `ORD-${nanoid(8).toUpperCase()}`;

  await strapiCreate<Record<string, unknown>>('ordenes', {
    codigo: ordenCodigo,
    cliente: clienteDoc.documentId,
    estado: 'pendiente_pago',
    precio_total: total,
    moneda: 'COP',
    notas_cliente: notas || null,
    origen_url: origen_url || null,
    metadata: { tipo: 'pedido', items },
  });

  const accesoUrl = await accesoUrlPara(ordenCodigo, cliente.email);

  // Confirmación directa al cliente (best-effort, no bloquea la respuesta)
  enviarConfirmacionPedido({
    para: cliente.email.trim(),
    codigo: ordenCodigo,
    estado: 'pendiente_pago',
    nombreCliente: cliente.nombre,
    lineas: items.map((it) => ({ nombre: `${it.nombre} ×${it.cantidad}`, monto: it.precio * it.cantidad })),
    reservas: [],
    total,
    moneda: 'COP',
    accesoUrl,
  }).catch(() => { });

  notificarN8n({
    evento: 'orden_creada',
    codigo: ordenCodigo,
    estado: 'pendiente_pago',
    acceso_url: accesoUrl,
    recurso_nombre: items.map((it) => `${it.nombre} x${it.cantidad}`).join(', '),
    cliente_nombre: cliente.nombre,
    cliente_telefono: cliente.telefono,
    cliente_email: cliente.email,
    cantidad_personas: 0,
    precio_total: total,
    moneda: 'COP',
    tipo_reserva: 'pedido',
    origen_url: origen_url,
    timestamp: new Date().toISOString(),
  }).catch(() => { });

  return new Response(
    JSON.stringify({
      data: { codigo: ordenCodigo, estado: 'pendiente_pago', precio_total: total, moneda: 'COP' },
    }),
    { status: 201, headers: { 'Content-Type': 'application/json' } }
  );
}

export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await request.json();

    let verifiedKh11Snapshot: Record<string, any> | null = null;
    if (body?.kh11_snapshot !== undefined && body?.kh11_snapshot !== null) {
      if (!isKh11FlagEnabled('KH11_CHECKOUT_ENABLED')) {
        return new Response(
          JSON.stringify({ error: 'El checkout comercial KH-11 está deshabilitado.', code: 'kh11_checkout_disabled' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      const snapSecret = (process.env.FORMACION_RESERVAS_HMAC_SECRET || '').trim();
      const snapCheck = verifyAcquisitionSnapshot(body.kh11_snapshot, { secret: snapSecret });
      if (!snapCheck.ok || !snapCheck.snapshot) {
        return new Response(
          JSON.stringify({ error: snapCheck.error || 'Snapshot inválido', code: snapCheck.code || 'invalid_snapshot' }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
      verifiedKh11Snapshot = snapCheck.snapshot;
    }

    // Los pedidos de catálogo tienen un flujo propio, pero tampoco deben
    // aceptar una selección de pago en línea cuando Wompi está deshabilitado.
    if (body?.metodo_pago === 'online' && !isWompiOnlineEnabled()) {
      return new Response(JSON.stringify({ error: 'El pago en línea no está disponible por ahora. Elige pago en sitio o coordina con el equipo.' }), { status: 503 });
    }

    // Pedidos de catálogo (tienda iwage): rama sin recursos ni cupos
    if (Array.isArray(body.pedido_items) && body.pedido_items.length > 0) {
      return await crearOrdenPedido(body);
    }

    const { cliente, items, origen_url, notas, metodo_pago } = body;

    // 1. Validate cliente + items
    if (!cliente?.nombre || !cliente?.telefono) {
      return new Response(JSON.stringify({ error: 'cliente.nombre and cliente.telefono required' }), { status: 400 });
    }
    if (!emailValido(cliente?.email)) {
      return new Response(JSON.stringify({ error: 'cliente.email válido requerido (seguimiento del pedido)' }), { status: 400 });
    }
    if (!Array.isArray(items) || items.length === 0) {
      return new Response(JSON.stringify({ error: 'items array with at least one item required' }), { status: 400 });
    }
    for (const [index, item] of (items as OrdenItem[]).entries()) {
      if (item.intencion_declarada_slug && (process.env.FF_INTENCIONES !== 'true' || !INTENCIONES_VALIDAS.has(item.intencion_declarada_slug))) {
        return new Response(JSON.stringify({ error: 'La selección de intención no está disponible o no es válida.', item_index: index }), { status: 400 });
      }
      if (item.paquete_slug !== undefined && item.paquete_slug !== null && (typeof item.paquete_slug !== 'string' || item.paquete_slug.length > 100)) {
        return new Response(JSON.stringify({ error: 'paquete_slug inválido.', item_index: index }), { status: 400 });
      }
      if (item.paquete_slug && (process.env.FF_INTENCIONES !== 'true' || !item.intencion_declarada_slug)) {
        return new Response(JSON.stringify({ error: 'Selecciona una intención disponible para usar este paquete.', item_index: index }), { status: 400 });
      }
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

    // 2. Fetch all recursos and verify lodging rules before creating side effects.
    const recursos: any[] = [];
    const paquetesPorItem: Array<any | null> = [];
    const anfitrionesPorItem: Array<any | null> = [];
    for (const [index, item] of (items as OrdenItem[]).entries()) {
      for (const [field, value] of Object.entries({ mascotas: item.mascotas, menores: item.menores, eventos: item.eventos })) {
        if (value !== undefined && typeof value !== 'boolean') return new Response(JSON.stringify({ error: `${field} debe ser booleano.`, item_index: index }), { status: 400 });
      }
      const m = typeof item.recurso_slug === 'string' && item.recurso_slug.match(APORTE_RE);
      if (m) {
        const precio = typeof item.precio === 'number' ? Math.floor(item.precio) : NaN;
        if (!Number.isFinite(precio) || precio < APORTE_MIN || precio > APORTE_MAX) {
          return new Response(JSON.stringify({ error: `Aporte inválido: monto entre $1.000 y $1.000.000.000.` }), { status: 400 });
        }
        recursos.push({ esAporte: true, experimento_slug: m[1], precio_aporte: precio, nombre: typeof item.nombre === 'string' ? item.nombre.slice(0, 120) : `Aporte a ${m[1]}`, moneda: 'COP', tipo: 'aporte', requiere_pago: true });
        paquetesPorItem.push(null);
        anfitrionesPorItem.push(null);
        continue;
      }
      const recursoRes = await strapiFetch<Record<string, unknown>>('recursos-reservables', {
        filters: { slug: { $eq: item.recurso_slug } },
      });
      if (!recursoRes.data.length) {
        return new Response(JSON.stringify({ error: `Recurso not found: ${item.recurso_slug}` }), { status: 404 });
      }
      const recurso = recursoRes.data[0] as any;
      if (recurso.activo === false || (recurso.estado_publicacion && recurso.estado_publicacion !== 'publicado')) {
        return new Response(JSON.stringify({ error: 'Este recurso no está disponible para reservas en este momento.', item_index: index }), { status: 409 });
      }
      const formacionEligibility = assertFormacionResourceEligibleForCheckout(recurso);
      if (!formacionEligibility.eligible) {
        return new Response(
          JSON.stringify({ error: formacionEligibility.error, code: formacionEligibility.code, item_index: index }),
          { status: formacionEligibility.status, headers: { 'Content-Type': 'application/json' } },
        );
      }
      if ((item.intencion_declarada_slug || item.paquete_slug) && recurso.tipo !== 'propiedad_estancia') {
        return new Response(JSON.stringify({ error: 'La intención solo se puede asociar a una reserva de alojamiento.', item_index: recursos.length }), { status: 400 });
      }
      let fichaAlojamiento: any = null;
      let paqueteCotizacion: any = null;
      if (recurso.tipo === 'propiedad_estancia' && (process.env.FF_REGLAS_PROPIETARIO === 'true' || item.paquete_slug)) {
        if (!item.fecha_checkin || !item.fecha_checkout) return new Response(JSON.stringify({ error: 'Selecciona las fechas de llegada y salida.', item_index: index }), { status: 400 });
        fichaAlojamiento = await obtenerFichaOperativaAlojamiento(recurso.slug || item.recurso_slug);
        if (process.env.FF_REGLAS_PROPIETARIO === 'true') validarReglasAlojamiento(fichaAlojamiento, {
          checkin: item.fecha_checkin,
          checkout: item.fecha_checkout,
          personas: Number(item.cantidad_personas) || 1,
          preferencias: { mascotas: item.mascotas === true, menores: item.menores === true, eventos: item.eventos === true },
        });
      }
      if (item.paquete_slug) {
        paqueteCotizacion = cotizarPaqueteAlojamiento(fichaAlojamiento, {
          slug: item.paquete_slug,
          intencionSlug: item.intencion_declarada_slug,
          personas: Number(item.cantidad_personas) || 1,
          noches: item.fecha_checkin && item.fecha_checkout ? nochesEntre(item.fecha_checkin, item.fecha_checkout) : 0,
        });
      }
      let tarifaAnfitrion = null;
      if (item.anfitrion_slug) {
        try {
          tarifaAnfitrion = await resolverTarifaAnfitrion(recurso, item.anfitrion_slug);
        } catch (err: any) {
          return new Response(JSON.stringify({ error: err?.message || 'Anfitrión inválido.', item_index: index }), {
            status: err instanceof TarifaAnfitrionError ? err.status : 400,
            headers: { 'Content-Type': 'application/json' },
          });
        }
      }
      recursos.push(recurso);
      paquetesPorItem.push(paqueteCotizacion);
      anfitrionesPorItem.push(tarifaAnfitrion);
    }

    // 4. Occupy capacity for each item (rollback on failure -> 409)
    const occupied: Array<{ disponibilidad_id: string; cantidad: number }> = [];
    const occupiedRangosByItem: Record<number, string[]> = {};
    const itemNoches: number[] = [];
    const franjasCafePorItem = new Map<number, any>();

    const rollback = async () => {
      for (const occ of occupied) {
        try { await liberarSlot(occ.disponibilidad_id, occ.cantidad); } catch { /* ignore */ }
      }
      for (const ids of Object.values(occupiedRangosByItem)) {
        try { await liberarRango(ids); } catch { /* ignore */ }
      }
    };

    for (let i = 0; i < items.length; i++) {
      const item = items[i] as OrdenItem;
      const recurso = recursos[i];
      if ((recurso as any).esAporte) {
        itemNoches.push(0);
        continue;
      }
      const cantidad = item.cantidad_personas ?? 1;
      const esRango = ['rango_fechas', 'fecha_completa'].includes(recurso.tipo_disponibilidad as string);
      if (!Number.isInteger(cantidad) || cantidad < 1) {
        await rollback();
        return new Response(JSON.stringify({ error: 'La cantidad debe ser un entero mayor que cero.', item_index: i }), { status: 400 });
      }
      if (esRango && (!item.fecha_checkin || !item.fecha_checkout)) {
        await rollback();
        return new Response(JSON.stringify({ error: 'Selecciona las fechas de llegada y salida.', item_index: i }), { status: 400 });
      }
      let noches = 0;

      if (recurso.tipo === 'pedido_cafe' && recurso.origen === 'iwage_cafe') {
        if (recurso.tipo_disponibilidad !== 'slot_horario' || !recurso.config_disponibilidad) {
          await rollback();
          return new Response(JSON.stringify({ error: 'La disponibilidad de este producto de Café no está configurada.' }), { status: 503 });
        }
        if (!Number.isInteger(cantidad) || cantidad < 1) {
          await rollback();
          return new Response(JSON.stringify({ error: 'La cantidad del producto debe ser un entero mayor que cero.', item_index: i }), { status: 400 });
        }

        let franja: any;
        try {
          // La hora la asigna el servidor; cualquier disponibilidad_id enviado
          // por el navegador se ignora para Café.
          franja = await ocuparSiguienteSlot(item.recurso_slug, cantidad);
        } catch {
          await rollback();
          return new Response(JSON.stringify({ error: 'No se pudo validar la disponibilidad de Café. Intenta de nuevo.' }), { status: 503 });
        }
        if (!franja) {
          await rollback();
          return new Response(JSON.stringify({ error: 'No hay una franja disponible para este producto de Café.' }), { status: 409 });
        }
        item.disponibilidad_id = franja.documentId;
        franjasCafePorItem.set(i, franja);
        occupied.push({ disponibilidad_id: franja.documentId, cantidad });
        itemNoches.push(0);
        continue;
      }

      if (esRango && item.fecha_checkin && item.fecha_checkout) {
        noches = nochesEntre(item.fecha_checkin, item.fecha_checkout);
        if (noches < 1) {
          await rollback();
          return new Response(JSON.stringify({
            error: 'La fecha de salida debe ser posterior a la de llegada',
            item_index: i,
            recurso_slug: item.recurso_slug,
          }), { status: 400 });
        }

        let ids: string[] = [];
        try {
          ids = await ocuparRango(recurso.documentId, item.recurso_slug, item.fecha_checkin, item.fecha_checkout);
        } catch {
          ids = [];
        }
        if (ids.length === 0) {
          await rollback();
          return new Response(JSON.stringify({
            error: 'No hay disponibilidad para esas fechas',
            item_index: i,
            recurso_slug: item.recurso_slug,
          }), { status: 409 });
        }
        occupiedRangosByItem[i] = ids;
      } else if (recurso.tipo_disponibilidad === 'slot_horario' || item.disponibilidad_id) {
        const slotId = typeof item.disponibilidad_id === 'string' ? item.disponibilidad_id.trim() : '';
        if (!slotId) {
          await rollback();
          return new Response(JSON.stringify({
            error: 'Selecciona una franja disponible para este recurso.',
            item_index: i,
            recurso_slug: item.recurso_slug,
          }), { status: 409 });
        }
        item.disponibilidad_id = slotId;

        let ok = false;
        try {
          ok = await ocuparSlot(slotId, cantidad, false, recurso.slug || item.recurso_slug);
        } catch {
          await rollback();
          return new Response(JSON.stringify({
            error: 'No se pudo validar la disponibilidad. Intenta de nuevo.',
            item_index: i,
            recurso_slug: item.recurso_slug,
          }), { status: 503 });
        }
        if (!ok) {
          await rollback();
          return new Response(JSON.stringify({
            error: 'No hay cupo disponible para este item',
            item_index: i,
            recurso_slug: item.recurso_slug,
          }), { status: 409 });
        }
        occupied.push({ disponibilidad_id: slotId, cantidad });
      }

      itemNoches.push(noches);
    }

    // Crear/buscar cliente después de comprobar el cupo; si falla, liberar las
    // franjas que se reservaron para este intento.
    let clienteDoc: any;
    try {
      clienteDoc = await findOrCreateCliente(cliente);
    } catch (err) {
      await rollback();
      throw err;
    }

    // 5. Compute total (estancias: precio por noche; paquetes KH-12 firmados: total_minor del componente; resto: por persona)
    const moneda = (recursos[0]?.moneda as string) || 'COP';
    const isRoutePackageSnapshot = Boolean(
      verifiedKh11Snapshot &&
        (verifiedKh11Snapshot.politicas_ref?.es_paquete_ruta === true ||
          verifiedKh11Snapshot.politicas_ref?.origen === 'paquete_ruta'),
    );
    const snapshotComponents: Array<Record<string, any>> = verifiedKh11Snapshot?.lineas
      ? (verifiedKh11Snapshot.lineas as Array<Record<string, any>>).flatMap((l) =>
          Array.isArray(l?.componentes) ? l.componentes : [],
        )
      : [];
    if (isRoutePackageSnapshot && items.length !== snapshotComponents.length) {
      await rollback();
      return new Response(
        JSON.stringify({
          error: 'Los ítems de la orden no coinciden 1:1 con el snapshot de paquete verificado.',
          code: 'snapshot_items_mismatch',
        }),
        { status: 409, headers: { 'Content-Type': 'application/json' } },
      );
    }
    const claimedSnapshotIndices = new Set<number>();

    const itemPrecios: number[] = [];
    let total = 0;
    for (let i = 0; i < items.length; i++) {
      const recurso = recursos[i];
      if ((recurso as any).esAporte) {
        const precioAporte = (recurso as any).precio_aporte as number;
        itemPrecios.push(precioAporte);
        total += precioAporte;
        continue;
      }

      if (isRoutePackageSnapshot) {
        const recursoSlug = String(recurso.slug || (items[i] as OrdenItem).recurso_slug || '').trim();
        const formacionSlug = String(recurso.formacion_recurso_slug || recurso.origen_slug || '').trim();
        const matchedIdx = snapshotComponents.findIndex((comp, idx) => {
          if (claimedSnapshotIndices.has(idx)) return false;
          const compSlug = String(comp?.recurso_slug || '').trim();
          if (!compSlug) return false;
          return (
            recursoSlug === compSlug ||
            recursoSlug === `frm-${compSlug}` ||
            (formacionSlug && formacionSlug === compSlug)
          );
        });
        if (matchedIdx < 0) {
          await rollback();
          return new Response(
            JSON.stringify({
              error: `El recurso ${recursoSlug} no pertenece al snapshot de paquete verificado.`,
              code: 'snapshot_items_mismatch',
            }),
            { status: 409, headers: { 'Content-Type': 'application/json' } },
          );
        }
        claimedSnapshotIndices.add(matchedIdx);
        const comp = snapshotComponents[matchedIdx];
        const compPriceCop = Number(comp.total_minor || 0) / 100;
        itemPrecios.push(compPriceCop);
        total += compPriceCop;
        continue;
      }

      const cantidad = (items[i] as OrdenItem).cantidad_personas || 1;
      const esEstancia = recurso.tipo === 'propiedad_estancia';
      const noches = itemNoches[i] || 0;
      const tarifaAnf = anfitrionesPorItem[i];
      const unitPrice = tarifaAnf ? tarifaAnf.precioUnitario : Number(recurso.precio_base || 0);
      let precio = 0;
      if (recurso.requiere_pago && (recurso.precio_base || tarifaAnf)) {
        precio = noches > 0 && esEstancia
          ? Number(recurso.precio_base) * noches
          : unitPrice * cantidad;
      }
      precio += paquetesPorItem[i]?.precio_total || 0;
      itemPrecios.push(precio);
      total += precio;
    }

    // 6. Create orden (estado follows whether there is anything to pay).
    // Con pago en el sitio la orden queda confirmada de inmediato: no hay
    // pasarela ni expiración; el cobro se registra luego desde el admin.
    const pagaEnSitio = total > 0 && metodoPago === 'en_sitio';
    const ordenCodigo = `ORD-${nanoid(8).toUpperCase()}`;
    const ordenEstado = total > 0 && !pagaEnSitio ? 'pendiente_pago' : 'confirmada';
    const expiraEn = ordenEstado === 'pendiente_pago' ? new Date(Date.now() + 30 * 60 * 1000).toISOString() : null;
    const lineas = (items as OrdenItem[]).map((item, i) => {
      const r: any = recursos[i];
      return r?.esAporte
        ? { tipo: 'aporte', experimento_slug: r.experimento_slug, monto: r.precio_aporte, nombre: r.nombre }
        : {
          tipo: 'recurso', recurso_slug: item.recurso_slug, monto: itemPrecios[i],
          ...(item.intencion_declarada_slug ? { intencion_declarada_slug: item.intencion_declarada_slug } : {}),
          ...(paquetesPorItem[i] ? { paquete: paquetesPorItem[i] } : {}),
          ...(anfitrionesPorItem[i] ? { anfitrion: anfitrionesPorItem[i] } : {}),
        };
    });
    if (verifiedKh11Snapshot) {
      const orderCents = Math.round(total * 100);
      if (orderCents !== verifiedKh11Snapshot.total_minor || moneda !== verifiedKh11Snapshot.moneda) {
        await rollback();
        return new Response(
          JSON.stringify({
            error: 'El total o moneda de la orden no coincide con el snapshot verificado.',
            code: 'snapshot_amount_mismatch',
          }),
          { status: 409, headers: { 'Content-Type': 'application/json' } },
        );
      }
    }

    const rutaContext = extractRutaContextFromSource(origen_url, (body as any)?.metadata);
    const ordenData: Record<string, unknown> = {
      codigo: ordenCodigo,
      cliente: clienteDoc.documentId,
      estado: ordenEstado,
      precio_total: total,
      moneda,
      notas_cliente: notas || null,
      origen_url: origen_url || null,
      expira_en: expiraEn,
      metadata: {
        items: lineas,
        ...(rutaContext.rutaSlug || rutaContext.nodoCodigo ? { ruta_context: rutaContext } : {}),
        ...(verifiedKh11Snapshot ? { kh11_snapshot: verifiedKh11Snapshot } : {}),
      },
    };
    const reservasInventarioPorItem = new Map<number, any>();
    const cancelarReservasInventario = async () => {
      for (const reserva of reservasInventarioPorItem.values()) {
        if (!reserva?.documentId) continue;
        await strapiUpdate('reservas', reserva.documentId, {
          estado: 'cancelada',
          cancelada_en: new Date().toISOString(),
          motivo_cancelacion: 'No se pudo completar la creación de la orden.',
        }).catch(() => { });
      }
    };

    for (let i = 0; i < items.length; i++) {
      const item = items[i] as OrdenItem;
      const recurso = recursos[i];
      const esCafe = recurso.tipo === 'pedido_cafe' && recurso.origen === 'iwage_cafe';
      if ((recurso as any).esAporte || (recurso.tipo !== 'producto' && !esCafe)) continue;

      const tipoReserva = recurso.requiere_pago ? 'pagada' : 'gratuita';
      const rsvCodigo = `RSV-${nanoid(8).toUpperCase()}`;
      const reservaData: Record<string, unknown> = {
        codigo: rsvCodigo,
        recurso: recurso.documentId,
        cliente: clienteDoc.documentId,
        tipo_reserva: tipoReserva,
        cantidad_personas: item.cantidad_personas || 1,
        precio_total: itemPrecios[i],
        moneda: recurso.moneda || 'COP',
        notas_cliente: item.notas || null,
        origen_url: origen_url || null,
        estado: ordenEstado,
        expira_en: expiraEn,
      };
      if (esCafe && item.disponibilidad_id) reservaData.disponibilidad = item.disponibilidad_id;
      if (ordenEstado === 'confirmada') reservaData.confirmada_en = new Date().toISOString();

      try {
        const created = recurso.tipo === 'producto'
          ? await reservarInventarioProducto(
            recurso,
            item.cantidad_personas || 1,
            () => strapiCreate<Record<string, unknown>>('reservas', reservaData)
          )
          : await strapiCreate<Record<string, unknown>>('reservas', reservaData);
        reservasInventarioPorItem.set(i, created.data);
      } catch (err: any) {
        await cancelarReservasInventario();
        await rollback();
        if (err instanceof InventarioProductoError) {
          return new Response(JSON.stringify({ error: err.message }), {
            status: err.status,
            headers: { 'Content-Type': 'application/json' },
          });
        }
        throw err;
      }
    }

    if (ordenEstado === 'confirmada') {
      ordenData.confirmada_en = new Date().toISOString();
    }

    let orden: any;
    try {
      const ordenCreated = await strapiCreate<Record<string, unknown>>('ordenes', ordenData);
      orden = ordenCreated.data;
      for (const reserva of reservasInventarioPorItem.values()) {
        if (reserva?.documentId) {
          await strapiUpdate('reservas', reserva.documentId, { orden: orden.documentId });
        }
      }
    } catch (err) {
      await cancelarReservasInventario();
      if (orden?.documentId) {
        await strapiUpdate('ordenes', orden.documentId, {
          estado: 'cancelada',
          cancelada_en: new Date().toISOString(),
        }).catch(() => { });
      }
      await rollback();
      throw err;
    }

    // 7. Create each reserva linked to the orden (estado follows the orden)
    const reservasOut: Array<Record<string, unknown>> = [];
    for (let i = 0; i < items.length; i++) {
      const item = items[i] as OrdenItem;
      const recurso = recursos[i];
      if ((recurso as any).esAporte) {
        reservasOut.push({ codigo: `APO-${nanoid(8).toUpperCase()}`, nombre: (recurso as any).nombre, precio_total: (recurso as any).precio_aporte, tipo_reserva: 'aporte' });
        continue;
      }
      const reservaInventario = reservasInventarioPorItem.get(i);
      if (reservaInventario) {
        const franja = franjasCafePorItem.get(i);
        reservasOut.push({
          codigo: reservaInventario.codigo,
          nombre: recurso.nombre,
          precio_total: itemPrecios[i],
          tipo_reserva: recurso.requiere_pago ? 'pagada' : 'gratuita',
          cantidad: item.cantidad_personas || 1,
          ...(franja ? {
            fecha_recoleccion: franja.fecha,
            hora_inicio: franja.hora_inicio,
            hora_fin: franja.hora_fin,
          } : {}),
        });
        continue;
      }
      const cantidad = item.cantidad_personas || 1;
      const tipoReserva = recurso.requiere_pago ? 'pagada' : 'gratuita';
      const rsvCodigo = `RSV-${nanoid(8).toUpperCase()}`;
      const reservaData: Record<string, unknown> = {
        codigo: rsvCodigo,
        recurso: recurso.documentId,
        cliente: clienteDoc.documentId,
        orden: orden.documentId,
        tipo_reserva: tipoReserva,
        cantidad_personas: cantidad,
        precio_total: itemPrecios[i],
        moneda: recurso.moneda || 'COP',
        notas_cliente: item.notas || null,
        origen_url: origen_url || null,
        estado: ordenEstado,
        expira_en: expiraEn,
      };
      if (item.intencion_declarada_slug) reservaData.intencion_declarada_slug = item.intencion_declarada_slug;
      if (item.paquete_slug) reservaData.paquete_slug = item.paquete_slug;
      if (itemNoches[i] > 0 && item.fecha_checkin && item.fecha_checkout) {
        // Estancia: fechas + ids de registros por noche
        reservaData.fecha_reserva = item.fecha_checkin;
        reservaData.metadata = {
          fecha_checkout: item.fecha_checkout,
          noches: itemNoches[i],
          disponibilidad_ids: occupiedRangosByItem[i] || [],
          ...(paquetesPorItem[i] ? { paquete: paquetesPorItem[i] } : {}),
          ...(recurso.tipo === 'propiedad_estancia' ? { preferencias_estadia: { mascotas: item.mascotas === true, menores: item.menores === true, eventos: item.eventos === true } } : {}),
        };
      } else if (item.disponibilidad_id) {
        reservaData.disponibilidad = item.disponibilidad_id;
        if (anfitrionesPorItem[i]) {
          reservaData.metadata = {
            anfitrion_slug: anfitrionesPorItem[i].anfitrionSlug,
            anfitrion_nombre: anfitrionesPorItem[i].anfitrionNombre,
            precio_unitario_anfitrion: anfitrionesPorItem[i].precioUnitario,
          };
        }
      } else if (anfitrionesPorItem[i]) {
        reservaData.metadata = {
          anfitrion_slug: anfitrionesPorItem[i].anfitrionSlug,
          anfitrion_nombre: anfitrionesPorItem[i].anfitrionNombre,
          precio_unitario_anfitrion: anfitrionesPorItem[i].precioUnitario,
        };
      }
      if (ordenEstado === 'confirmada') {
        reservaData.confirmada_en = new Date().toISOString();
      }
      await strapiCreate<Record<string, unknown>>('reservas', reservaData);
      reservasOut.push({
        codigo: rsvCodigo,
        nombre: recurso.nombre,
        precio_total: itemPrecios[i],
        tipo_reserva: tipoReserva,
      });
    }

    // 8. If there is anything to pay, create a single pago + one Wompi checkout URL
    // (resiliente: la orden queda registrada aunque la pasarela no responda o falten llaves).
    // Con pago en el sitio solo se crea el pago pendiente, sin pasarela.
    let checkoutUrl: string | null = null;
    let pagoError: string | null = null;
    if (total > 0) {
      const pagoCreated = await strapiCreate<Record<string, unknown>>('pagos', {
        orden: orden.documentId,
        reference_id: ordenCodigo,
        pasarela: pagaEnSitio ? 'en_sitio' : 'wompi',
        estado: pagaEnSitio ? 'pendiente' : 'creado',
        monto: total,
        moneda,
        ...(pagaEnSitio ? { metodo_pago: 'en_sitio' } : {}),
      });

      const callbackUrl = `${(process.env.APP_URL || 'https://reservas.iwage.co').replace(/\/+$/, '')}/api/pagos/callback`;

      if (!pagaEnSitio) {
        try {
          const wompiCheckout = createWompiCheckout({
            reference: ordenCodigo,
            amountCop: Math.round(total),
            currency: moneda,
            redirectUrl: callbackUrl,
            expirationTime: expiraEn,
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
          pagoError = 'La pasarela de pago no está disponible temporalmente. Tu orden quedó registrada; coordinaremos el pago por WhatsApp.';
          await strapiUpdate('pagos', (pagoCreated.data as any).documentId, {
            estado: 'error',
            pasarela: 'wompi',
            datos_transaccion: { error: wompiErr?.message || 'Wompi unavailable' },
          }).catch(() => { });
        }
      }
    }

    if (ordenEstado === 'confirmada') {
      if (verifiedKh11Snapshot && isKh11FlagEnabled('KH11_OUTBOX_V2_ENABLED')) {
        dispatchFormacionSnapshotEvents({
          eventType: 'enrollment.paid',
          orden,
          reference: ordenCodigo,
          cliente: {
            email: clienteDoc?.email || cliente.email,
            nombre: cliente.nombre,
            telefono: cliente.telefono || null,
            documentId: clienteDoc?.documentId || null,
          },
          origenActivacion: isRoutePackageSnapshot ? 'paquete' : total > 0 ? 'pago_reservas' : 'gratis',
        }).catch(() => {});
      } else {
        for (const rec of recursos) {
          if ((rec as any)?.esAporte) continue;
          if (extractFormacionTarget(rec)) {
            dispatchFormacionEnrollment({
              eventType: 'enrollment.paid',
              reference: ordenCodigo,
              recurso: rec,
              cliente: {
                email: clienteDoc?.email || cliente.email,
                nombre: cliente.nombre,
                telefono: cliente.telefono || null,
                documentId: clienteDoc?.documentId || null,
              },
              origenActivacion: total > 0 ? 'pago_reservas' : 'gratis',
            }).catch(() => {});
          }
        }
      }
      dispatchStoreNodeSyncEvents({
        orden: { codigo: ordenCodigo, origen_url, metadata: ordenData.metadata },
        reservas: reservasOut.map((r: any, idx: number) => ({ codigo: r.codigo, recurso: recursos[idx] })),
        eventKind: 'order.confirmed',
        cliente: {
          email: clienteDoc?.email || cliente.email,
          nombre: cliente.nombre,
          documentId: clienteDoc?.documentId || null,
        },
        origenUrl: origen_url,
      }).catch(() => {});
    }

    // Fire notification (non-blocking)
    const accesoUrl = await accesoUrlPara(ordenCodigo, cliente.email);
    // Confirmación directa al cliente (best-effort, no bloquea la respuesta)
    enviarConfirmacionPedido({
      para: cliente.email.trim(),
      codigo: ordenCodigo,
      estado: ordenEstado,
      nombreCliente: cliente.nombre,
      lineas: lineas.map((l: any) => ({
        nombre: l.nombre || l.recurso_slug || l.experimento_slug || 'Ítem',
        detalle: l.tipo === 'recurso' ? l.recurso_slug : undefined,
        monto: typeof l.monto === 'number' ? l.monto : null,
      })),
      reservas: reservasOut.map((r: any) => ({
        codigo: r.codigo,
        nombre: r.nombre,
        estado: ordenEstado,
        ...(r.fecha_recoleccion ? {
          detalle: `Recolección ${r.fecha_recoleccion} · ${String(r.hora_inicio).slice(0, 5)}–${String(r.hora_fin).slice(0, 5)} (franja asignada automáticamente)`,
        } : {}),
      })),
      total,
      moneda,
      accesoUrl,
    }).catch(() => { });
    notificarN8n({
      evento: 'orden_creada',
      codigo: ordenCodigo,
      idempotency_key: `orden_creada:${orden.documentId || ordenCodigo}`,
      estado: ordenEstado,
      acceso_url: accesoUrl,
      recurso_nombre: recursos.map((r) => r.nombre as string).join(', '),
      cliente_nombre: cliente.nombre,
      cliente_telefono: cliente.telefono,
      cliente_email: cliente.email,
      cantidad_personas: (items as OrdenItem[]).reduce((s, it) => s + (it.cantidad_personas || 1), 0),
      precio_total: total,
      moneda,
      tipo_reserva: total > 0 ? 'pagada' : 'gratuita',
      origen_url: origen_url,
      paquete_slug: paquetesPorItem.find(Boolean)?.slug || null,
      paquete_nombre: paquetesPorItem.find(Boolean)?.titulo || null,
      intencion_declarada_slug: (items as OrdenItem[]).find((item) => item.intencion_declarada_slug)?.intencion_declarada_slug || null,
      timestamp: new Date().toISOString(),
    }).catch(() => { });

    return new Response(
      JSON.stringify({
        data: {
          codigo: ordenCodigo,
          estado: ordenEstado,
          metodo_pago: total > 0 ? metodoPago : null,
          precio_total: total,
          moneda,
          checkout_url: checkoutUrl,
          reservas: reservasOut,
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
