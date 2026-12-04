/**
 * POST /api/portal/auth/login
 * Punto de entrada único: si las credenciales son las del superadmin abre
 * sesión de panel (admin_session); si no, autentica contra users-permissions
 * y abre sesión de portal en Redis.
 */
import type { APIRoute } from 'astro';
import { verifyCredentials, createSession, sessionCookie } from '../../../../lib/auth';
import {
  strapiLogin,
  buildPortalSession,
  createPortalSession,
  portalCookie,
  vincularCliente,
} from '../../../../lib/portal-auth';

export const POST: APIRoute = async ({ request }) => {
  const json = (data: unknown, status: number) =>
    new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

  try {
    const body = await request.json();
    const email = (body.email || '').trim().toLowerCase();
    const password = body.password || '';

    if (!email || !password) return json({ error: 'Email y contraseña son requeridos.' }, 400);

    // Superadmin → sesión del panel de administración
    if (await verifyCredentials(email, password)) {
      const adminToken = await createSession();
      return new Response(JSON.stringify({ data: { nombre: 'Administración', rol: 'superadmin' } }), {
        status: 200,
        headers: { 'Content-Type': 'application/json', 'Set-Cookie': sessionCookie(adminToken) },
      });
    }

    const auth = await strapiLogin(email, password);
    if (auth.user.blocked) return json({ error: 'Esta cuenta está bloqueada.' }, 403);

    let session = await buildPortalSession(auth.user);

    // Toda cuenta del portal tiene identidad de cliente; los aliados conservan
    // además su rol y vínculo para gestionar recursos y recibir reservas.
    if (!session.clienteId) {
      try {
        await vincularCliente(auth.user.id, email, session.nombre);
        session = await buildPortalSession(auth.user);
      } catch (error: any) {
        console.warn('[portal-auth] No se pudo vincular el perfil cliente al iniciar sesión:', error?.message || error);
      }
    }

    const token = await createPortalSession(session);

    return new Response(JSON.stringify({ data: { nombre: session.nombre, rol: session.rol } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Set-Cookie': portalCookie(token) },
    });
  } catch (err: any) {
    return json({ error: err.message || 'Email o contraseña incorrectos.' }, 401);
  }
};
