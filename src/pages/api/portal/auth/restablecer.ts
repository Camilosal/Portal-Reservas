/**
 * POST /api/portal/auth/restablecer
 * Consume el token de recuperación y fija la nueva contraseña
 * vía el token de servicio de Strapi.
 */
import type { APIRoute } from 'astro';
import { consumeResetToken, updateUser } from '../../../../lib/portal-auth';

export const POST: APIRoute = async ({ request }) => {
  const json = (data: unknown, status: number) =>
    new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

  try {
    const body = await request.json();
    const token = body.token || '';
    const password = body.password || '';

    if (!token) return json({ error: 'Token requerido.' }, 400);
    if (password.length < 8) return json({ error: 'La contraseña debe tener al menos 8 caracteres.' }, 400);

    const reset = await consumeResetToken(token);
    if (!reset) return json({ error: 'El enlace expiró o ya fue usado. Solicita uno nuevo.' }, 400);

    await updateUser(reset.userId, { password });

    return json({ data: { mensaje: 'Contraseña actualizada. Ya puedes iniciar sesión.' } }, 200);
  } catch (err: any) {
    return json({ error: err.message || 'No se pudo restablecer la contraseña.' }, 500);
  }
};
