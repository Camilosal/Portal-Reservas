/**
 * POST /api/portal/auth/logout
 * Destruye la sesión de portal y limpia la cookie.
 */
import type { APIRoute } from 'astro';
import { getPortalToken, destroyPortalSession, clearPortalCookie } from '../../../../lib/portal-auth';

export const POST: APIRoute = async ({ request }) => {
  const token = getPortalToken(request.headers.get('cookie'));
  await destroyPortalSession(token);

  return new Response(null, {
    status: 302,
    headers: { Location: '/mi-cuenta/login', 'Set-Cookie': clearPortalCookie() },
  });
};
