/**
 * POST /api/portal/auth/recuperar
 * Genera un token de restablecimiento (Redis, 30 min) y lo envía por n8n.
 * Respuesta siempre 200 para no revelar si el email existe.
 */
import type { APIRoute } from 'astro';
import { findUserByEmail, createResetToken } from '../../../../lib/portal-auth';
import { notificarAuthN8n } from '../../../../lib/notificar';

export const POST: APIRoute = async ({ request }) => {
  const ok = new Response(
    JSON.stringify({ data: { mensaje: 'Si el email existe, recibirás un enlace de recuperación.' } }),
    { status: 200, headers: { 'Content-Type': 'application/json' } }
  );

  try {
    const body = await request.json();
    const email = (body.email || '').trim().toLowerCase();
    if (!email) return ok;

    const user = await findUserByEmail(email);
    if (!user || user.blocked) return ok;

    const token = await createResetToken(user.id, email);
    const appUrl = process.env.APP_URL || 'https://reservas.iwage.co';

    notificarAuthN8n({
      evento: 'portal_recuperar_password',
      email,
      nombre: user.username,
      reset_url: `${appUrl}/mi-cuenta/restablecer?token=${token}`,
      timestamp: new Date().toISOString(),
    }).catch(() => {});

    return ok;
  } catch {
    return ok;
  }
};
