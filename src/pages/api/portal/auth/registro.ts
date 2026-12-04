/**
 * POST /api/portal/auth/registro
 * Crea la cuenta en users-permissions, vincula/crea el Cliente por email
 * (fusiona historial existente) y abre sesión de portal.
 */
import type { APIRoute } from 'astro';
import {
  strapiRegister,
  assignPortalRole,
  vincularCliente,
  buildPortalSession,
  createPortalSession,
  portalCookie,
} from '../../../../lib/portal-auth';
import { notificarAuthN8n } from '../../../../lib/notificar';

export const POST: APIRoute = async ({ request }) => {
  const json = (data: unknown, status: number) =>
    new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

  try {
    const body = await request.json();
    const nombre = (body.nombre || '').trim();
    const email = (body.email || '').trim().toLowerCase();
    const password = body.password || '';
    const telefono = (body.telefono || '').trim();

    if (nombre.length < 2) return json({ error: 'El nombre es requerido.' }, 400);
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return json({ error: 'Email inválido.' }, 400);
    if (password.length < 8) return json({ error: 'La contraseña debe tener al menos 8 caracteres.' }, 400);

    const auth = await strapiRegister(nombre, email, password);

    // Rol de portal (best-effort) + vínculo con Cliente (fusiona historial por email)
    await assignPortalRole(auth.user.id, 'cliente');
    await vincularCliente(auth.user.id, email, nombre, telefono || undefined);

    const session = await buildPortalSession(auth.user, nombre);
    const token = await createPortalSession(session);

    notificarAuthN8n({
      evento: 'portal_registro',
      email,
      nombre,
      timestamp: new Date().toISOString(),
    }).catch(() => {});

    return new Response(JSON.stringify({ data: { nombre: session.nombre, rol: session.rol } }), {
      status: 201,
      headers: { 'Content-Type': 'application/json', 'Set-Cookie': portalCookie(token) },
    });
  } catch (err: any) {
    return json({ error: err.message || 'No se pudo crear la cuenta.' }, 400);
  }
};
