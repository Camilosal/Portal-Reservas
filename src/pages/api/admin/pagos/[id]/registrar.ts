import type { APIRoute } from 'astro';
import { strapiFetch, strapiUpdate, invalidateCache } from '../../../../../lib/strapi';
import { notificarN8n } from '../../../../../lib/notificar';
import { emitirCodigosParaOrden } from '../../../../../lib/codigos';

const STRAPI_URL = process.env.STRAPI_URL || 'http://localhost:1337';
const STRAPI_TOKEN = process.env.STRAPI_TOKEN || '';

/** Medios de pago presenciales aceptados en el sitio */
const MEDIOS_EN_SITIO = ['tarjeta', 'qr', 'breb', 'efectivo', 'transferencia'];

/** Estados de pago desde los que se puede registrar un cobro presencial */
const ESTADOS_REGISTRABLES = ['creado', 'pendiente', 'error'];

function getHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (STRAPI_TOKEN) headers['Authorization'] = `Bearer ${STRAPI_TOKEN}`;
  return headers;
}

/**
 * Registra un pago recibido presencialmente (tarjeta, QR, BreB, efectivo o
 * transferencia): marca el pago como aprobado con el medio indicado y
 * confirma la reserva/orden asociada si seguía pendiente de pago.
 */
export const POST: APIRoute = async ({ params, request }) => {
  const { id } = params;
  if (!id) return new Response(null, { status: 302, headers: { Location: '/pagos' } });

  // Página de retorno (form del detalle de reserva u orden); solo rutas internas
  let volver = `/pagos/${id}`;

  try {
    const formData = await request.formData();
    const medio = (formData.get('medio') as string) || '';
    const notas = (formData.get('notas') as string) || '';
    const volverRaw = (formData.get('volver') as string) || '';
    if (volverRaw.startsWith('/') && !volverRaw.startsWith('//')) volver = volverRaw;

    if (!MEDIOS_EN_SITIO.includes(medio)) {
      return new Response(null, {
        status: 302,
        headers: { Location: `${volver}?error=${encodeURIComponent(`medio debe ser uno de: ${MEDIOS_EN_SITIO.join(', ')}`)}` },
      });
    }

    const res = await fetch(
      `${STRAPI_URL}/api/pagos/${id}?populate[reserva][fields][]=codigo&populate[reserva][fields][]=estado&populate[orden][populate][reservas][fields][]=codigo&populate[orden][populate][reservas][fields][]=estado`,
      { headers: getHeaders() }
    );
    if (!res.ok) {
      return new Response(null, { status: 302, headers: { Location: `${volver}?error=Pago no encontrado` } });
    }
    const pago = (await res.json()).data;

    if (!ESTADOS_REGISTRABLES.includes(pago.estado)) {
      return new Response(null, {
        status: 302,
        headers: { Location: `${volver}?error=${encodeURIComponent(`Solo pagos en estado ${ESTADOS_REGISTRABLES.join('/')} (actual: ${pago.estado})`)}` },
      });
    }

    const ahora = new Date().toISOString();

    await strapiUpdate('pagos', id, {
      estado: 'aprobado',
      metodo_pago: medio,
      pagado_en: ahora,
      datos_transaccion: {
        ...(pago.datos_transaccion || {}),
        registro_manual: { canal: 'en_sitio', medio, notas: notas || null, registrado_en: ahora },
      },
    });

    // Confirmar reserva/orden si seguía pendiente (ej. pago online fallido
    // que finalmente se cobró en el sitio). Con pago en el sitio ya nacen
    // confirmadas y no se tocan.
    if (pago.orden) {
      if (pago.orden.estado === 'pendiente_pago') {
        await strapiUpdate('ordenes', pago.orden.documentId, { estado: 'confirmada', confirmada_en: ahora });
      }
      for (const r of pago.orden.reservas || []) {
        if (r.estado === 'pendiente_pago') {
          await strapiUpdate('reservas', r.documentId, { estado: 'confirmada', confirmada_en: ahora });
        }
      }
    } else if (pago.reserva && pago.reserva.estado === 'pendiente_pago') {
      await strapiUpdate('reservas', pago.reserva.documentId, { estado: 'confirmada', confirmada_en: ahora });
    }

    await invalidateCache('pagos');
    await invalidateCache('reservas');
    await invalidateCache('ordenes');

    // Códigos Amigo si la orden aprobada trae líneas de aporte (best-effort)
    if (pago.orden?.documentId) {
      try {
        const ordenRes = await strapiFetch<Record<string, unknown>>('ordenes', {
          filters: { documentId: { $eq: pago.orden.documentId } },
          populate: ['cliente'],
        });
        const ordenFull: any = (ordenRes as any).data[0];
        if (ordenFull) {
          const emitidos = await emitirCodigosParaOrden(
            ordenFull,
            ordenFull.cliente?.email || '',
            ordenFull.cliente?.nombre
          );
          if (emitidos.length > 0) {
            notificarN8n({
              evento: 'codigo_emitido',
              codigo: pago.reference_id || '',
              estado: 'confirmada',
              recurso_nombre: emitidos.map((e) => e.experimento_slug).join(', '),
              cliente_nombre: ordenFull.cliente?.nombre || '',
              cliente_email: ordenFull.cliente?.email || undefined,
              cantidad_personas: 0,
              precio_total: emitidos.reduce((s, e) => s + e.monto, 0),
              moneda: pago.moneda || 'COP',
              tipo_reserva: 'aporte',
              codigos: emitidos.map((e) => e.codigo),
              timestamp: ahora,
            }).catch(() => {});
          }
        }
      } catch (err: any) {
        console.warn(`[Codigos] Emisión manual falló para pago ${id}: ${err?.message}`);
      }
    }

    notificarN8n({
      evento: 'pago_aprobado',
      codigo: pago.reference_id || '',
      estado: 'confirmada',
      recurso_nombre: '',
      cliente_nombre: '',
      cantidad_personas: 0,
      precio_total: pago.monto || 0,
      moneda: pago.moneda || 'COP',
      tipo_reserva: 'pagada',
      timestamp: ahora,
    }).catch(() => {});

    return new Response(null, { status: 302, headers: { Location: `${volver}?ok=pago` } });
  } catch (err: any) {
    return new Response(null, { status: 302, headers: { Location: `${volver}?error=${encodeURIComponent(err.message)}` } });
  }
};
