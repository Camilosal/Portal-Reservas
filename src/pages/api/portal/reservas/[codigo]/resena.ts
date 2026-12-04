import type { APIRoute } from 'astro';
import { getReservaComoCliente } from '../../../../../lib/portal-data';
import { strapiUpdate } from '../../../../../lib/strapi';
import { normalizarSolicitudResena } from '../../../../../lib/alojamientos-resena.mjs';

const IWAGE_URL = (process.env.IWAGE_STRAPI_URL || '').replace(/\/+$/, '');
const IWAGE_SYNC_TOKEN = process.env.RESERVAS_SYNC_TOKEN || process.env.SYNC_TOKEN || '';

function hoyBogota(): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date());
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

export const POST: APIRoute = async ({ params, request, locals }) => {
  const session = locals.portalSession;
  if (!session) return new Response(JSON.stringify({ error: 'Inicia sesión para responder sobre tu estadía.' }), { status: 401 });
  if (!session.clienteId) return new Response(JSON.stringify({ error: 'La cuenta no tiene un perfil de cliente vinculado.' }), { status: 403 });
  if (process.env.FF_ALOJAMIENTOS_RESENAS !== 'true') return new Response(JSON.stringify({ error: 'La reseña post-estadía aún no está habilitada.' }), { status: 404 });
  if (!params.codigo) return new Response(JSON.stringify({ error: 'No encontramos el código de reserva.' }), { status: 400 });
  if (!IWAGE_URL || !IWAGE_SYNC_TOKEN) return new Response(JSON.stringify({ error: 'La reseña no está disponible temporalmente.' }), { status: 503 });

  try {
    const reserva: any = await getReservaComoCliente(session, params.codigo);
    if (!reserva) return new Response(JSON.stringify({ error: 'Reserva no encontrada.' }), { status: 404 });
    const esAlojamiento = reserva.recurso?.tipo === 'propiedad_estancia' && reserva.recurso?.origen === 'iwage_gestion';
    const esExperiencia = reserva.recurso?.tipo === 'experiencia';
    if (!esAlojamiento && !esExperiencia) {
      return new Response(JSON.stringify({ error: 'Esta reserva no corresponde a un alojamiento ni experiencia de Iwagé.' }), { status: 409 });
    }
    if (reserva.resena_enviada_en) return new Response(JSON.stringify({ data: { enviada: true, repetida: true } }), { status: 200 });

    const fechaSalida = typeof reserva.metadata?.fecha_checkout === 'string'
      ? reserva.metadata.fecha_checkout
      : typeof reserva.disponibilidad?.fecha === 'string'
        ? reserva.disponibilidad.fecha
        : typeof reserva.fecha_reserva === 'string'
          ? reserva.fecha_reserva.slice(0, 10)
          : '';
    const salidaTranscurrida = /^\d{4}-\d{2}-\d{2}$/.test(fechaSalida) && fechaSalida <= hoyBogota();
    const puedeResponder = reserva.estado === 'completada' || (reserva.estado === 'confirmada' && salidaTranscurrida);
    if (!puedeResponder) return new Response(JSON.stringify({ error: 'Podrás responder cuando termine tu estadía o experiencia.' }), { status: 409 });

    const parsed = normalizarSolicitudResena(await request.json().catch(() => null));
    if ('error' in parsed) return new Response(JSON.stringify({ error: parsed.error }), { status: 400 });
    const targetSlug = String(reserva.recurso?.origen_slug || reserva.recurso?.slug || '');
    if (!/^[a-z0-9][a-z0-9-]{0,119}$/.test(targetSlug)) {
      return new Response(JSON.stringify({ error: 'No pudimos relacionar la reserva con su oferta pública.' }), { status: 409 });
    }

    const cmsResponse = await fetch(`${IWAGE_URL}/api/alojamientos-operacion/owner/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sync-Token': IWAGE_SYNC_TOKEN },
      body: JSON.stringify({
        codigoReserva: reserva.codigo,
        ...(esAlojamiento ? { propiedadSlug: targetSlug } : { experienciaSlug: targetSlug }),
        idealPara: parsed.value.idealPara,
        cumplioExpectativa: parsed.value.cumplioExpectativa,
        ...(parsed.value.comentario ? { comentario: parsed.value.comentario } : {}),
      }),
      signal: AbortSignal.timeout(8000),
    });
    if (!cmsResponse.ok) return new Response(JSON.stringify({ error: 'No pudimos guardar tu respuesta. Intenta de nuevo.' }), { status: cmsResponse.status === 400 ? 400 : 503 });

    await strapiUpdate('reservas', reserva.documentId, { resena_enviada_en: new Date().toISOString() });
    return new Response(JSON.stringify({ data: { enviada: true } }), { status: 201, headers: { 'Content-Type': 'application/json' } });
  } catch {
    return new Response(JSON.stringify({ error: 'No pudimos guardar tu respuesta. Intenta de nuevo más tarde.' }), { status: 503 });
  }
};
