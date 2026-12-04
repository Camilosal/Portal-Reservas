const LOCAL_CORS_ORIGINS = new Set([
  'http://localhost:4321',
  'http://localhost:4322',
  'http://localhost:4325',
  'http://localhost:4326',
]);

/**
 * Valida si un encabezado Origin pertenece a los dominios autorizados del ecosistema Iwagé.
 * Cubre iwage.co, todos los subdominios de marca (*.iwage.co) y espaciosplus.com.
 */
export function isAllowedCorsOrigin(origin: string | null | undefined): origin is string {
  if (!origin || typeof origin !== 'string') return false;
  if (LOCAL_CORS_ORIGINS.has(origin)) return true;

  try {
    const parsed = new URL(origin);
    if (parsed.origin !== origin) return false;
    if (parsed.protocol !== 'https:' || parsed.username || parsed.password || parsed.port) {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'iwage.co' ||
      host.endsWith('.iwage.co') ||
      host === 'espaciosplus.com' ||
      host.endsWith('.espaciosplus.com')
    );
  } catch {
    return false;
  }
}

export function buildCorsHeaders(origin: string | null | undefined): Record<string, string> {
  if (!isAllowedCorsOrigin(origin)) {
    return {};
  }
  return {
    'Access-Control-Allow-Origin': origin,
    Vary: 'Origin',
    'Access-Control-Allow-Headers': 'Content-Type, X-Sync-Token',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Max-Age': '3600',
  };
}
