import { defineMiddleware, type APIContext, type MiddlewareNext } from 'astro:middleware';
import { timingSafeEqual } from 'node:crypto';
import { getSessionToken, validateSession } from './lib/auth';
import { getPortalToken, getPortalSession } from './lib/portal-auth';
import { verificarTokenVerificadorHospeda } from './lib/hospeda-vtok';
import { buildCorsHeaders } from './lib/cors';

// Simple in-memory rate limiter (per IP, per minute)
const rateMap = new Map<string, { count: number; resetAt: number }>();
const RATE_LIMIT = 10; // max requests per minute for POST endpoints
const WINDOW_MS = 60_000;

// Strapi target for the /admin proxy (Docker network name in prod, localhost in dev)
const STRAPI_ADMIN_TARGET = process.env.STRAPI_URL || 'http://localhost:1339';

// ── CORS: consumo cross-origin desde los frontends Iwagé (*.iwage.co y espaciosplus.com) ──

function isRateLimited(ip: string): boolean {
  const now = Date.now();
  const entry = rateMap.get(ip);
  if (!entry || now > entry.resetAt) {
    rateMap.set(ip, { count: 1, resetAt: now + WINDOW_MS });
    return false;
  }
  entry.count++;
  if (entry.count > RATE_LIMIT) return true;
  return false;
}

// Cleanup stale entries every 5 minutes
setInterval(() => {
  const now = Date.now();
  for (const [key, val] of rateMap) {
    if (now > val.resetAt) rateMap.delete(key);
  }
}, 300_000);

/**
 * Reverse-proxy /admin requests to the Strapi admin panel.
 * Allows accessing the reservas Strapi admin at https://reservas.iwage.co/admin
 * without requiring nginx in front of the container.
 */
async function proxyAdminToStrapi(context: APIContext): Promise<Response> {
  const { pathname, search } = context.url;
  const target = `${STRAPI_ADMIN_TARGET}${pathname}${search}`;

  const headers = new Headers(context.request.headers);
  headers.delete('host');
  headers.set('x-forwarded-proto', 'https');

  const init: RequestInit & { duplex?: string } = {
    method: context.request.method,
    headers,
    redirect: 'manual',
  };

  if (context.request.method !== 'GET' && context.request.method !== 'HEAD' && context.request.body) {
    init.body = context.request.body;
    init.duplex = 'half';
  }

  const upstream = await fetch(target, init);

  const responseHeaders = new Headers(upstream.headers);
  // Rewrite absolute redirects back to relative so they stay on our domain
  const location = responseHeaders.get('location');
  if (location && location.startsWith(STRAPI_ADMIN_TARGET)) {
    responseHeaders.set('location', location.slice(STRAPI_ADMIN_TARGET.length) || '/');
  }

  return new Response(upstream.body, {
    status: upstream.status,
    statusText: upstream.statusText,
    headers: responseHeaders,
  });
}

export const onRequest = defineMiddleware(async (context, next) => {
  const { pathname } = context.url;
  const origin = context.request.headers.get('origin');
  const isApi = pathname.startsWith('/api/');

  // Preflight CORS para endpoints de la API
  if (isApi && context.request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: buildCorsHeaders(origin) });
  }

  const response = await handleRequest(context, next, pathname);

  // Adjuntar headers CORS a toda respuesta de la API (incluidos errores)
  if (isApi) {
    for (const [key, value] of Object.entries(buildCorsHeaders(origin))) {
      response.headers.set(key, value);
    }
  }

  return response;
});

async function handleRequest(context: APIContext, next: MiddlewareNext, pathname: string): Promise<Response> {
  // Proxy Strapi admin panel. El admin vive en el mismo origen, así que el
  // navegador también llama /content-manager/* (API), /upload/* (API de
  // medios) y /uploads/* (estáticos) que solo existen en Strapi. Sin esto el
  // panel cae en el guard de admin y devuelve 302 al login: content-manager
  // eterno cargando y widgets con error. Strapi sigue exigiendo su propio
  // JWT en cada llamada (401 sin él), igual que con /admin/*.
  const STRAPI_PROXY_PREFIXES = ['/admin', '/content-manager', '/upload', '/uploads'];
  if (STRAPI_PROXY_PREFIXES.some((p) => pathname === p || pathname.startsWith(`${p}/`))) {
    try {
      return await proxyAdminToStrapi(context);
    } catch {
      return new Response(
        JSON.stringify({ error: 'Panel de administración no disponible temporalmente.' }),
        { status: 502, headers: { 'Content-Type': 'application/json' } },
      );
    }
  }

  // ── Portal de autogestión (/mi-cuenta + /api/portal) ────────────────
  const isPortalPage = pathname === '/mi-cuenta' || pathname.startsWith('/mi-cuenta/');
  const isPortalApi = pathname.startsWith('/api/portal/');
  if (isPortalPage || isPortalApi) {
    return handlePortalRequest(context, next, pathname, isPortalApi);
  }

  // Auth guard — protect admin pages and admin API
  // /login queda como alias histórico: redirige al punto de entrada único
  if (pathname === '/login' || pathname === '/login/') {
    return new Response(null, { status: 302, headers: { Location: '/mi-cuenta/login' } });
  }
  const PUBLIC_PREFIXES = [
    '/api/auth/', '/confirmacion/', '/estado/', '/rastrear',
    '/api/pagos/webhook', '/_astro', '/favicon', '/images/',
  ];
  const PUBLIC_API_PREFIXES = [
    '/api/reservas', '/api/recursos', '/api/disponibilidad',
    '/api/clientes', '/api/ordenes', '/api/pagos/', '/api/aportes',
  ];

  const isPublic = PUBLIC_PREFIXES.some(p => pathname === p || pathname.startsWith(p))
    || PUBLIC_API_PREFIXES.some(p => pathname.startsWith(p));

  // Códigos Amigo: el estado puntual (GET /api/codigos/:codigo) es público
  // y responde sin datos personales; el resto valida su propia sesión en el
  // handler (portal para mios/redimir, admin para pendientes/reporte/entrega).
  // Se dejan pasar aquí porque el aportante no tiene cookie de admin.
  // Anti-enumeración: solo la consulta pública y la redención comparten el
  // rate limit por IP; mios/pendientes/reporte exigen sesión en el handler.
  const segCodigo = pathname.match(/^\/api\/codigos\/([^/]+)$/)?.[1];
  // Rutas con sesión/token propio (el handler valida): pasan sin throttle.
  if (
    pathname === '/api/integrations/formacion/reservas-prepagadas'
    || (context.request.method === 'GET' && !!segCodigo && ['mios', 'pendientes', 'reporte'].includes(segCodigo))
    || (context.request.method === 'POST' && pathname === '/api/codigos/emitir-bono-vap')
  ) {
    return next();
  }
  // Consulta pública y redención: anti-enumeración con rate limit por IP.
  const esCodigoSensible = (context.request.method === 'GET' && !!segCodigo)
    || (context.request.method === 'POST' && pathname === '/api/codigos/redimir');
  if (esCodigoSensible) {
    const ipCodigo = context.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      || context.request.headers.get('x-real-ip')
      || 'unknown';
    if (isRateLimited(ipCodigo)) {
      return new Response(JSON.stringify({ error: 'Too many requests. Try again in a minute.' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '60' },
      });
    }
    return next();
  }

  // Rastreador público de pedidos: anti-enumeración con rate limit por IP
  // (mismo patrón que códigos). Exige código + email y no distingue
  // "no existe" de "email incorrecto" en el handler.
  if (context.request.method === 'GET' && pathname === '/api/ordenes/rastrear') {
    const ipRastreo = context.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      || context.request.headers.get('x-real-ip')
      || 'unknown';
    if (isRateLimited(ipRastreo)) {
      return new Response(JSON.stringify({ error: 'Too many requests. Try again in a minute.' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '60' },
      });
    }
    return next();
  }

  // Service token auth for internal sync endpoint
  if (
    pathname === '/api/admin/recursos/sync'
    || pathname === '/api/admin/alojamientos/validar-bloqueo'
    || pathname === '/api/admin/alojamientos/llegadas'
    || pathname === '/api/admin/formacion-outbox-status'
    || pathname === '/api/admin/aliados/roles'
  ) {
    const syncToken = process.env.RESERVAS_SYNC_TOKEN || process.env.SYNC_TOKEN || '';
    const provided = context.request.headers.get('x-sync-token') || '';
    const expectedBuffer = Buffer.from(syncToken);
    const providedBuffer = Buffer.from(provided);
    const matches = expectedBuffer.length > 0
      && expectedBuffer.length === providedBuffer.length
      && timingSafeEqual(expectedBuffer, providedBuffer);
    if (!matches) {
      return new Response(JSON.stringify({ error: 'Token de sincronización inválido' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    return next();
  }

  if (!isPublic) {
    const token = getSessionToken(context.request.headers.get('cookie'));
    const valid = await validateSession(token);
    if (!valid) {
      if (pathname.startsWith('/api/')) {
        return new Response(JSON.stringify({ error: 'No autorizado' }), {
          status: 401,
          headers: { 'Content-Type': 'application/json' },
        });
      }
      return new Response(null, { status: 302, headers: { Location: '/mi-cuenta/login' } });
    }
  }

  // Only rate-limit mutation endpoints.
  // POST /api/ordenes crea registros y ahora envía correo: sin throttle un
  // bot quemaría la reputación SES. 10/min por IP sobra para checkout humano.
  if (context.request.method === 'POST'
    && (pathname.startsWith('/api/reservas') || pathname.startsWith('/api/ordenes'))) {
    const ip = context.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      || context.request.headers.get('x-real-ip')
      || 'unknown';

    if (isRateLimited(ip)) {
      return new Response(JSON.stringify({ error: 'Too many requests. Try again in a minute.' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '60' },
      });
    }
  }

  return next();
}

/**
 * Guard del portal de autogestión:
 * - Rate limit estricto en /api/portal/auth/*
 * - Rutas públicas: login, registro, recuperar, restablecer
 * - El resto exige sesión de portal (Redis); la sesión queda en locals
 * - Todas las respuestas del portal salen con Cache-Control: no-store
 */
async function handlePortalRequest(
  context: APIContext,
  next: MiddlewareNext,
  pathname: string,
  isPortalApi: boolean,
): Promise<Response> {
  if (context.request.method === 'POST' && pathname.startsWith('/api/portal/auth/')) {
    const ip = context.request.headers.get('x-forwarded-for')?.split(',')[0]?.trim()
      || context.request.headers.get('x-real-ip')
      || 'unknown';
    if (isRateLimited(`portal:${ip}`)) {
      return new Response(JSON.stringify({ error: 'Demasiados intentos. Espera un minuto.' }), {
        status: 429,
        headers: { 'Content-Type': 'application/json', 'Retry-After': '60' },
      });
    }
  }

  const PORTAL_PUBLIC = [
    '/mi-cuenta/login', '/mi-cuenta/registro', '/mi-cuenta/recuperar',
    '/mi-cuenta/restablecer', '/api/portal/auth/',
  ];
  const isPortalPublic = PORTAL_PUBLIC.some(p => pathname === p || pathname.startsWith(p));

  const session = await getPortalSession(getPortalToken(context.request.headers.get('cookie')));
  context.locals.portalSession = session;
  context.locals.adminActor = null;

  const isHospedaVtokAllowed =
    pathname === '/mi-cuenta/alojamientos/ficha' ||
    (pathname.startsWith('/api/portal/alojamientos/') && pathname.endsWith('/ficha')) ||
    pathname === '/api/portal/media/upload';
  const vtokRaw = isHospedaVtokAllowed
    ? context.url.searchParams.get('vtok') || context.request.headers.get('x-hospeda-vtok') || ''
    : '';
  const matchFichaDoc = pathname.match(/^\/api\/portal\/alojamientos\/([^/]+)\/ficha$/);
  const expectedDoc = matchFichaDoc?.[1] || context.url.searchParams.get('activo') || undefined;
  const hospedaVerifier = vtokRaw ? verificarTokenVerificadorHospeda(vtokRaw, expectedDoc) : null;
  context.locals.hospedaVerifier = hospedaVerifier;

  if (!session && !hospedaVerifier && isHospedaVtokAllowed) {
    const adminToken = getSessionToken(context.request.headers.get('cookie'));
    if (await validateSession(adminToken)) {
      context.locals.adminActor = String(process.env.ADMIN_USER || 'Validador Hospeda').trim() || 'Validador Hospeda';
    }
  }

  if (!session && !hospedaVerifier && !context.locals.adminActor && !isPortalPublic) {
    if (isPortalApi) {
      return new Response(JSON.stringify({ error: 'No autorizado' }), {
        status: 401,
        headers: { 'Content-Type': 'application/json' },
      });
    }
    const volver = encodeURIComponent(pathname + context.url.search);
    return new Response(null, {
      status: 302,
      headers: { Location: `/mi-cuenta/login?volver=${volver}` },
    });
  }

  // Con sesión activa, login/registro redirigen al destino o dashboard
  if (session && (pathname === '/mi-cuenta/login' || pathname === '/mi-cuenta/registro')) {
    const volverRaw = (context.url.searchParams.get('volver') || '').trim();
    const isSafeVolver =
      (volverRaw.startsWith('/mi-cuenta') || volverRaw.startsWith('/api/portal/sso-formacion')) &&
      !volverRaw.startsWith('//') &&
      !volverRaw.includes('\\');
    const target = isSafeVolver ? volverRaw : '/mi-cuenta';
    return new Response(null, { status: 302, headers: { Location: target } });
  }

  const response = await next();
  response.headers.set('Cache-Control', 'no-store');
  return response;
}
