/**
 * Envío directo de correos desde app_reservas vía Amazon SES (SMTP global).
 * Mismo patrón probado de app_iwage/src/lib/mailer.ts:
 * SMTP_HOST / SMTP_PORT / SMTP_USER / SMTP_PASS ya inyectados al contenedor.
 *
 * Best-effort: nunca lanza hacia el caller para no bloquear la orden si SES falla.
 */
import nodemailer from 'nodemailer';
import type { Transporter } from 'nodemailer';

const SMTP_HOST = process.env.SMTP_HOST || '';
const SMTP_PORT = parseInt(process.env.SMTP_PORT || '587', 10);
const SMTP_USER = process.env.SMTP_USER || '';
const SMTP_PASS = process.env.SMTP_PASS || '';
const SMTP_FROM =
  process.env.SMTP_FROM || process.env.AWS_SES_FROM || 'info@espaciosplus.com';
const SES_REPLY_TO = process.env.AWS_SES_REPLY_TO || '';
const APP_URL = process.env.APP_URL || 'https://reservas.iwage.co';

let transporter: Transporter | null = null;

function getTransporter(): Transporter | null {
  if (!SMTP_HOST || !SMTP_USER || !SMTP_PASS) return null;
  if (!transporter) {
    transporter = nodemailer.createTransport({
      host: SMTP_HOST,
      port: SMTP_PORT,
      secure: false, // SES usa STARTTLS en el puerto 587
      requireTLS: SMTP_PORT === 587,
      auth: { user: SMTP_USER, pass: SMTP_PASS },
    });
  }
  return transporter;
}

export function correoConfigurado(): boolean {
  return !!SMTP_HOST && !!SMTP_USER && !!SMTP_PASS;
}

export interface CorreoCliente {
  para: string;
  asunto: string;
  html: string;
  texto?: string;
}

/**
 * Envía un correo al cliente. Devuelve el messageId si SES lo aceptó,
 * null si no está configurado o falló. Nunca lanza.
 */
export async function enviarCorreoCliente({ para, asunto, html, texto }: CorreoCliente): Promise<string | null> {
  const transport = getTransporter();
  if (!transport) {
    console.warn('[correo] SMTP no configurado; correo omitido:', asunto);
    return null;
  }
  try {
    const info = await transport.sendMail({
      from: `"Reservas Iwagé" <${SMTP_FROM}>`,
      to: para,
      subject: asunto,
      html,
      text: texto,
      ...(SES_REPLY_TO ? { replyTo: SES_REPLY_TO } : {}),
    });
    console.log(`[correo] Enviado "${asunto}" (${info.messageId})`);
    return info.messageId || 'enviado';
  } catch (err: any) {
    console.error('[correo] Error enviando correo:', err.message);
    return null;
  }
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

const fmtCOP = (v: any, moneda = 'COP') =>
  v != null
    ? new Intl.NumberFormat('es-CO', { style: 'currency', currency: moneda, maximumFractionDigits: 0 }).format(Number(v))
    : '—';

export interface LineaConfirmacion {
  nombre: string;
  detalle?: string;
  monto?: number | null;
}

/**
 * Confirmación de pedido al cliente con enlace mágico de seguimiento.
 * Se envía al crear la orden (best-effort, no bloquea).
 */
export async function enviarConfirmacionPedido(opts: {
  para: string;
  codigo: string;
  estado: string;
  nombreCliente: string;
  lineas: LineaConfirmacion[];
  reservas: Array<{ codigo: string; nombre: string; estado: string; detalle?: string }>;
  total: number;
  moneda: string;
  accesoUrl?: string;
}): Promise<string | null> {
  const filas = opts.lineas
    .map(
      (l) =>
        `<tr><td style="padding:8px 12px;border-bottom:1px solid #eef2f0;">${escapeHtml(l.nombre)}${l.detalle ? `<br><span style="color:#64748b;font-size:12px;">${escapeHtml(l.detalle)}</span>` : ''}</td>` +
        `<td style="padding:8px 12px;border-bottom:1px solid #eef2f0;text-align:right;white-space:nowrap;">${l.monto != null ? escapeHtml(fmtCOP(l.monto, opts.moneda)) : '—'}</td></tr>`
    )
    .join('');
  const filasReservas = opts.reservas
    .map(
      (r) =>
        `<tr><td style="padding:8px 12px;border-bottom:1px solid #eef2f0;">${escapeHtml(r.nombre)}<br><span style="color:#64748b;font-size:12px;">${escapeHtml(r.codigo)} · ${escapeHtml(r.estado.replace(/_/g, ' '))}</span>${r.detalle ? `<br><span style="color:#64748b;font-size:12px;">${escapeHtml(r.detalle)}</span>` : ''}</td><td></td></tr>`
    )
    .join('');
  const rastreoUrl = `${APP_URL}/rastrear?codigo=${encodeURIComponent(opts.codigo)}`;
  const boton = opts.accesoUrl
    ? `<p style="text-align:center;margin:24px 0;"><a href="${opts.accesoUrl}" style="display:inline-block;background:#52B788;color:#fff;font-weight:700;text-decoration:none;padding:12px 28px;border-radius:999px;">Ver mi pedido</a></p>`
    : '';

  const html = `
<div style="font-family:sans-serif;max-width:560px;margin:0 auto;color:#122640;">
  <h2 style="margin-bottom:4px;">¡Gracias por tu pedido, ${escapeHtml(opts.nombreCliente)}!</h2>
  <p style="color:#64748b;">Código: <strong>${escapeHtml(opts.codigo)}</strong> · Estado: ${escapeHtml(opts.estado.replace(/_/g, ' '))}</p>
  ${boton}
  <table style="width:100%;border-collapse:collapse;font-size:14px;">${filas}${filasReservas}</table>
  <p style="text-align:right;font-weight:700;">Total: ${escapeHtml(fmtCOP(opts.total, opts.moneda))}</p>
  <p style="color:#64748b;font-size:13px;">Guarda este correo: desde aquí puedes seguir tu pedido sin crear cuenta.${opts.accesoUrl ? '' : ` También puedes rastrearlo en <a href="${rastreoUrl}">${rastreoUrl}</a> con este email.`}</p>
  <p style="color:#64748b;font-size:13px;">¿Quieres ver todos tus pedidos en un solo lugar? Crea tu cuenta gratis en ${escapeHtml(APP_URL)}/mi-cuenta/registro con este mismo email.</p>
</div>`;

  const texto =
    `Gracias por tu pedido, ${opts.nombreCliente} (código ${opts.codigo}, estado ${opts.estado}).\n` +
    opts.lineas.map((l) => `- ${l.nombre}${l.monto != null ? `: ${fmtCOP(l.monto, opts.moneda)}` : ''}`).join('\n') +
    (opts.reservas.length ? `\n${opts.reservas.map((r) => `- ${r.nombre}${r.detalle ? `: ${r.detalle}` : ''}`).join('\n')}` : '') +
    `\nTotal: ${fmtCOP(opts.total, opts.moneda)}\n` +
    (opts.accesoUrl ? `Ver mi pedido: ${opts.accesoUrl}\n` : `Rastrear: ${rastreoUrl} con este email.\n`);

  return enviarCorreoCliente({
    para: opts.para,
    asunto: `Tu pedido ${opts.codigo} está registrado — Iwagé`,
    html,
    texto,
  });
}
