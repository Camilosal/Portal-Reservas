/**
 * POST /api/codigos/emitir-bono-vap
 * Puente interno autenticado por X-Vap-Token (desde app_iwage al finalizar la ficha VAP).
 * Registra un Código Amigo IVG-VAP-XXXXXX idempotente en `codigos` de reservas_strapi
 * para que el propietario pueda visualizarlo y redimirlo en /mi-cuenta/apoyo.
 */
import type { APIRoute } from 'astro';
import { timingSafeEqual } from 'node:crypto';
import { esFormatoCodigo, sincronizarBonoVapEnStrapiReservas } from '../../../lib/codigos';

const NO_STORE = { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' };

function autorizarPuenteVap(request: Request): boolean {
  const expected = (process.env.IWAGE_VAP_API_TOKEN || '').trim();
  const provided = (
    request.headers.get('x-vap-token') ||
    request.headers.get('X-Vap-Token') ||
    ''
  ).trim();
  if (!expected || !provided) return false;
  const a = Buffer.from(expected);
  const b = Buffer.from(provided);
  return a.length === b.length && timingSafeEqual(a, b);
}

export const POST: APIRoute = async ({ request }) => {
  if (!autorizarPuenteVap(request)) {
    return new Response(JSON.stringify({ error: 'No autorizado' }), { status: 401, headers: NO_STORE });
  }

  let body: Record<string, any>;
  try {
    body = await request.json();
  } catch {
    return new Response(JSON.stringify({ error: 'JSON inválido' }), { status: 400, headers: NO_STORE });
  }

  const codigo = String(body.codigo || '').trim().toUpperCase();
  const email = String(body.email_aportante || '').trim().toLowerCase();
  const nombre = String(body.nombre_aportante || '').trim().slice(0, 120);
  const codigoVap = String(body.codigo_vap || '').trim().slice(0, 64);
  const beneficio = String(
    body.beneficio ||
      'Cortesía en Café o Meliponario Iwagé ($50.000) + prioridad en validación VAP.',
  )
    .trim()
    .slice(0, 240);
  const valorCop =
    Number.isFinite(Number(body.valor_cop)) && Number(body.valor_cop) > 0
      ? Math.floor(Number(body.valor_cop))
      : 50000;

  if (!esFormatoCodigo(codigo)) {
    return new Response(JSON.stringify({ error: 'Formato de Código Amigo inválido.' }), {
      status: 400,
      headers: NO_STORE,
    });
  }
  if (!email || !email.includes('@')) {
    return new Response(JSON.stringify({ error: 'Correo de propietario inválido.' }), {
      status: 400,
      headers: NO_STORE,
    });
  }

  try {
    const resSync = await sincronizarBonoVapEnStrapiReservas({
      codigo,
      email_aportante: email,
      nombre_aportante: nombre,
      codigo_vap: codigoVap,
      beneficio,
      valor_cop: valorCop,
    });
    return new Response(
      JSON.stringify({
        data: {
          cola: resSync.cola,
          ...(resSync.existente ? { existente: true } : { emitido: true }),
        },
      }),
      { status: 200, headers: NO_STORE },
    );
  } catch (err: any) {
    return new Response(
      JSON.stringify({ error: err?.message || 'No se pudo emitir el Bono Amigo en Reservas.' }),
      { status: 500, headers: NO_STORE },
    );
  }
};
