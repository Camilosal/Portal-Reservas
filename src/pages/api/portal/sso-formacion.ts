import type { APIRoute } from 'astro';
import { buildFormacionSsoUrl } from '../../../lib/formacion-enrollment-outbox';

export const GET: APIRoute = async ({ locals, url }) => {
  const session = locals.portalSession;
  if (!session) {
    return new Response(JSON.stringify({ error: 'No autorizado' }), {
      status: 401,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  const redirectTo = url.searchParams.get('redirect') || '/mi-aprendizaje';
  const targetUrl = buildFormacionSsoUrl({
    email: session.email,
    nombre: session.nombre,
    reservasUserId: String(session.userId),
    reservasClienteId: session.clienteId,
    rol: session.rol,
    aliadoId: session.aliadoId,
    redirectTo,
  });

  return new Response(null, {
    status: 302,
    headers: {
      Location: targetUrl,
      'Cache-Control': 'no-store',
    },
  });
};
