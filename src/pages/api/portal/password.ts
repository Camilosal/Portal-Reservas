/**
 * POST /api/portal/password
 * Cambio de contraseña: verifica la actual contra users-permissions
 * y fija la nueva con el token de servicio.
 */
import type { APIRoute } from 'astro';
import { strapiLogin, updateUser } from '../../../lib/portal-auth';

export const POST: APIRoute = async ({ request, locals }) => {
  const json = (data: unknown, status: number) =>
    new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

  const session = locals.portalSession;
  if (!session) return json({ error: 'No autorizado' }, 401);

  try {
    const body = await request.json();
    const actual = body.password_actual || '';
    const nueva = body.password_nueva || '';

    if (!actual) return json({ error: 'La contraseña actual es requerida.' }, 400);
    if (nueva.length < 8) return json({ error: 'La nueva contraseña debe tener al menos 8 caracteres.' }, 400);

    // Verificar la contraseña actual
    try {
      await strapiLogin(session.email, actual);
    } catch {
      return json({ error: 'La contraseña actual es incorrecta.' }, 403);
    }

    await updateUser(session.userId, { password: nueva });

    return json({ data: { mensaje: 'Contraseña actualizada.' } }, 200);
  } catch (err: any) {
    return json({ error: err.message }, 500);
  }
};
