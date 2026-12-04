import type { APIRoute } from 'astro';
import { getWompiConfig } from '../../../lib/wompi';

const STRAPI_URL = process.env.STRAPI_URL || 'http://localhost:1337';
const STRAPI_TOKEN = process.env.STRAPI_TOKEN || '';

function getHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (STRAPI_TOKEN) headers['Authorization'] = `Bearer ${STRAPI_TOKEN}`;
  return headers;
}

function buildWompiEnvSummary() {
  const cfg = getWompiConfig();
  const appUrl = (process.env.APP_URL || 'https://reservas.iwage.co').replace(/\/+$/, '');
  return {
    public_key: Boolean(cfg.publicKey),
    private_key: Boolean(cfg.privateKey),
    integrity_secret: Boolean(cfg.integritySecret),
    events_secret: Boolean(cfg.eventsSecret),
    sandbox: cfg.sandbox,
    webhook_url: `${appUrl}/api/pagos/webhook`,
  };
}

export const GET: APIRoute = async () => {
  const env_wompi = buildWompiEnvSummary();
  try {
    const res = await fetch(`${STRAPI_URL}/api/configuracion?populate=*`, { headers: getHeaders() });
    if (!res.ok) {
      return new Response(JSON.stringify({ data: null, env_wompi }), {
        status: 200,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const json = await res.json();
    return new Response(JSON.stringify({ ...json, env_wompi }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message, env_wompi }), { status: 500 });
  }
};

export const POST: APIRoute = async ({ request }) => {
  try {
    const formData = await request.formData();
    const tiempo_expiracion_minutos = formData.get('tiempo_expiracion_minutos') as string;
    const politica_cancelacion_horas = formData.get('politica_cancelacion_horas') as string;
    const whatsapp_notificaciones = formData.get('whatsapp_notificaciones') === 'on';
    const email_notificaciones = formData.get('email_notificaciones') === 'on';

    const wompi_public_key = ((formData.get('wompi_public_key') as string) || '').trim();
    const wompi_private_key = ((formData.get('wompi_private_key') as string) || '').trim();
    const wompi_integrity_secret = ((formData.get('wompi_integrity_secret') as string) || '').trim();
    const wompi_events_secret = ((formData.get('wompi_events_secret') as string) || '').trim();

    const data: Record<string, unknown> = {
      whatsapp_notificaciones,
      email_notificaciones,
    };

    if (tiempo_expiracion_minutos) data.tiempo_expiracion_minutos = Number(tiempo_expiracion_minutos);
    if (politica_cancelacion_horas) data.politica_cancelacion_horas = Number(politica_cancelacion_horas);
    if (wompi_public_key) data.wompi_public_key = wompi_public_key;
    if (wompi_private_key) data.wompi_private_key = wompi_private_key;
    if (wompi_integrity_secret) data.wompi_integrity_secret = wompi_integrity_secret;
    if (wompi_events_secret) data.wompi_events_secret = wompi_events_secret;

    // Single-type update: PUT to /api/configuracion (no documentId needed)
    const res = await fetch(`${STRAPI_URL}/api/configuracion`, {
      method: 'PUT',
      headers: getHeaders(),
      body: JSON.stringify({ data }),
    });

    if (!res.ok) {
      const body = await res.text();
      return new Response(null, {
        status: 302,
        headers: { Location: `/configuracion?error=${encodeURIComponent(body)}` },
      });
    }

    return new Response(null, { status: 302, headers: { Location: '/configuracion?ok=1' } });
  } catch (err: any) {
    return new Response(null, {
      status: 302,
      headers: { Location: `/configuracion?error=${encodeURIComponent(err.message)}` },
    });
  }
};
