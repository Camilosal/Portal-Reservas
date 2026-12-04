import type { APIRoute } from 'astro';
import { getSessionToken, destroySession, clearCookie } from '../../../lib/auth';

export const POST: APIRoute = async ({ request }) => {
  const token = getSessionToken(request.headers.get('cookie'));
  await destroySession(token);

  return new Response(null, {
    status: 302,
    headers: {
      Location: '/mi-cuenta/login',
      'Set-Cookie': clearCookie(),
    },
  });
};
