import type { APIRoute } from 'astro';
import { timingSafeEqual } from 'node:crypto';
import { strapiFetch, strapiUpdate } from '../../../../lib/strapi';
import { enviarCorreoCliente, correoConfigurado } from '../../../../lib/correo';
import { obtenerFichaOperativaAlojamiento } from '../../../../lib/alojamientos';
import { crearMensajeLlegada } from '../../../../lib/alojamientos-mensaje-llegada.mjs';

const SYNC_TOKEN = process.env.RESERVAS_SYNC_TOKEN || process.env.SYNC_TOKEN || '';
let llegadaJobEnCurso = false;

function autorizado(request: Request): boolean {
  const provided = request.headers.get('X-Sync-Token') || '';
  if (!SYNC_TOKEN || !provided) return false;
  const expectedBuffer = Buffer.from(SYNC_TOKEN);
  const providedBuffer = Buffer.from(provided);
  return expectedBuffer.length === providedBuffer.length && timingSafeEqual(expectedBuffer, providedBuffer);
}

function hoyBogota(offsetDays = 0): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota', year: 'numeric', month: '2-digit', day: '2-digit',
  }).formatToParts(new Date(Date.now() + offsetDays * 86_400_000));
  const values = Object.fromEntries(parts.map((part) => [part.type, part.value]));
  return `${values.year}-${values.month}-${values.day}`;
}

function escapeHtml(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export const POST: APIRoute = async ({ request }) => {
  if (!autorizado(request)) return new Response(JSON.stringify({ error: 'No autorizado.' }), { status: 401 });
  if (process.env.FF_ALOJAMIENTOS_MENSAJE_LLEGADA !== 'true') {
    return new Response(JSON.stringify({ data: { procesadas: 0, deshabilitado: true } }), { status: 200, headers: { 'Content-Type': 'application/json' } });
  }
  if (!correoConfigurado()) return new Response(JSON.stringify({ error: 'Correo de llegada sin configurar.' }), { status: 503 });
  if (llegadaJobEnCurso) {
    return new Response(JSON.stringify({ data: { procesadas: 0, omitida: true, motivo: 'job_en_curso' } }), { status: 202, headers: { 'Content-Type': 'application/json' } });
  }

  llegadaJobEnCurso = true;
  try {
  const today = hoyBogota(0);
  const tomorrow = hoyBogota(1);
  const response = await strapiFetch<any>('reservas', {
    ttl: 0,
    filters: {
      estado: { $eq: 'confirmada' },
      fecha_reserva: { $eq: today },
      recurso: { tipo: { $eq: 'propiedad_estancia' }, origen: { $eq: 'iwage_gestion' } },
    },
    populate: ['cliente', 'recurso'],
    pagination: { page: 1, pageSize: 100 },
  });

  const lodgingTargets = (response.data || []).filter((r: any) => {
    const st = r?.metadata?.mensaje_llegada_estado;
    return !st || st === 'pendiente';
  });

  let enviados = 0;
  let fallidos = 0;
  for (const reserva of lodgingTargets) {
    const baseMeta = reserva?.metadata && typeof reserva.metadata === 'object' ? reserva.metadata : {};
    const email = String(reserva.cliente?.email || '').trim();
    if (!email) {
      await strapiUpdate('reservas', reserva.documentId, {
        metadata: { ...baseMeta, mensaje_llegada_estado: 'fallido', mensaje_llegada_error: 'sin_correo' },
      });
      fallidos += 1;
      continue;
    }

    await strapiUpdate('reservas', reserva.documentId, {
      metadata: {
        ...baseMeta,
        mensaje_llegada_estado: 'en_proceso',
        mensaje_llegada_intento_en: new Date().toISOString(),
        mensaje_llegada_error: null,
      },
    });

    let correoAceptado = false;
    try {
      let propiedad: any = null;
      try { propiedad = await obtenerFichaOperativaAlojamiento(String(reserva.recurso?.origen_slug || '')); } catch { /* Se envía el texto genérico si falla el CMS. */ }
      const mensaje = crearMensajeLlegada({ nombre: reserva.cliente?.nombre || 'Hola', intencion: reserva.intencion_declarada_slug, propiedad });
      const html = `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#1a1e18"><h2>${escapeHtml(mensaje.asunto)}</h2><p>${escapeHtml(mensaje.texto)}</p><p>Iwagé Alojamientos · Tolima</p></div>`;
      const messageId = await enviarCorreoCliente({ para: email, asunto: mensaje.asunto, html, texto: mensaje.texto });
      if (!messageId) throw new Error('correo_no_aceptado');
      correoAceptado = true;
      await strapiUpdate('reservas', reserva.documentId, {
        metadata: {
          ...baseMeta,
          mensaje_llegada_estado: 'enviado',
          mensaje_llegada_enviado_en: new Date().toISOString(),
          mensaje_llegada_error: null,
        },
      });
      enviados += 1;
    } catch {
      if (!correoAceptado) {
        await strapiUpdate('reservas', reserva.documentId, {
          metadata: { ...baseMeta, mensaje_llegada_estado: 'fallido', mensaje_llegada_error: 'envio_fallido' },
        });
      }
      fallidos += 1;
    }
  }

  // Recordatorio día previo para experiencias confirmadas de mañana
  const expResponse = await strapiFetch<any>('reservas', {
    ttl: 0,
    filters: {
      estado: { $eq: 'confirmada' },
      recurso: { tipo: { $eq: 'experiencia' } },
    },
    populate: ['cliente', 'recurso', 'disponibilidad'],
    pagination: { page: 1, pageSize: 200 },
  });
  const expTargets = (expResponse.data || []).filter((r: any) => {
    if (r?.metadata?.recordatorio_enviado_en) return false;
    const fechaSlot = String(r?.disponibilidad?.fecha || r?.fecha_reserva || '').slice(0, 10);
    return fechaSlot === tomorrow;
  });

  let experienciasEnviadas = 0;
  let experienciasFallidas = 0;
  for (const r of expTargets) {
    const email = String(r.cliente?.email || '').trim();
    if (!email) {
      experienciasFallidas += 1;
      continue;
    }
    const nombreExp = r.recurso?.nombre || 'tu experiencia en Iwagé';
    const horaTxt = r.disponibilidad?.hora_inicio ? ` a las ${String(r.disponibilidad.hora_inicio).slice(0, 5)}` : '';
    const asunto = `Recordatorio de mañana · ${nombreExp}`;
    const texto = `Hola ${r.cliente?.nombre || 'explorador/a'}, te esperamos mañana (${tomorrow}${horaTxt}) para ${nombreExp}. Por favor llega 15 minutos antes con ropa cómoda, hidratación y tus documentos. Código de reserva: ${r.codigo}.`;
    const html = `<div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#1a1e18"><h2>${escapeHtml(asunto)}</h2><p>${escapeHtml(texto)}</p><p>Iwagé Naturaleza · Tolima</p></div>`;
    try {
      const msgId = await enviarCorreoCliente({ para: email, asunto, html, texto });
      if (!msgId) throw new Error('sin_aceptacion');
      await strapiUpdate('reservas', r.documentId, {
        metadata: {
          ...(r.metadata && typeof r.metadata === 'object' ? r.metadata : {}),
          recordatorio_enviado_en: new Date().toISOString(),
        },
      });
      experienciasEnviadas += 1;
    } catch {
      experienciasFallidas += 1;
    }
  }

  return new Response(JSON.stringify({
    data: {
      fecha: today,
      manana: tomorrow,
      encontradas: lodgingTargets.length,
      enviados,
      fallidos,
      experiencias_encontradas: expTargets.length,
      experiencias_enviadas: experienciasEnviadas,
      experiencias_fallidas: experienciasFallidas,
    },
  }), {
    status: 200,
    headers: { 'Content-Type': 'application/json' },
  });
  } finally {
    llegadaJobEnCurso = false;
  }
};
