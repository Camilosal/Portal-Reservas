import { getRedis } from './redis';

const STRAPI_URL = process.env.STRAPI_URL || 'http://localhost:1337';
const STRAPI_TOKEN = process.env.STRAPI_TOKEN || '';

interface StrapiResponse<T> {
  data: T[];
  meta: { pagination?: { page: number; pageSize: number; total: number } };
}

interface StrapiSingleResponse<T> {
  data: T;
  meta: Record<string, unknown>;
}

interface FetchOptions {
  filters?: Record<string, unknown>;
  populate?: string | string[];
  sort?: string | string[];
  pagination?: { page?: number; pageSize?: number };
  fields?: string[];
}

/**
 * Serializa recursivamente un valor de filtro a sintaxis Strapi v5:
 * - objetos anidados (relaciones): filters[recurso][slug][$eq]=x
 * - arrays ($in, $notIn): filters[estado][$in][0]=a&filters[estado][$in][1]=b
 * - escalares: filters[fecha][$gte]=2025-01-01
 */
function appendFilterValue(params: URLSearchParams, prefix: string, value: unknown): void {
  if (Array.isArray(value)) {
    value.forEach((v, i) => appendFilterValue(params, `${prefix}[${i}]`, v));
  } else if (typeof value === 'object' && value !== null) {
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      appendFilterValue(params, `${prefix}[${k}]`, v);
    }
  } else {
    params.set(prefix, String(value));
  }
}

function buildQueryString(opts: FetchOptions): string {
  const params = new URLSearchParams();

  if (opts.filters) {
    for (const [key, value] of Object.entries(opts.filters)) {
      if (typeof value === 'object' && value !== null) {
        for (const [op, val] of Object.entries(value as Record<string, unknown>)) {
          appendFilterValue(params, `filters[${key}][${op}]`, val);
        }
      } else {
        params.set(`filters[${key}][$eq]`, String(value));
      }
    }
  }

  if (opts.populate) {
    if (Array.isArray(opts.populate)) {
      opts.populate.forEach((p) => params.append('populate[]', p));
    } else {
      params.set('populate', opts.populate);
    }
  }

  if (opts.sort) {
    const sorts = Array.isArray(opts.sort) ? opts.sort : [opts.sort];
    sorts.forEach((s) => params.append('sort[]', s));
  }

  if (opts.pagination) {
    if (opts.pagination.page) params.set('pagination[page]', String(opts.pagination.page));
    if (opts.pagination.pageSize) params.set('pagination[pageSize]', String(opts.pagination.pageSize));
  }

  if (opts.fields) {
    opts.fields.forEach((f) => params.append('fields[]', f));
  }

  const qs = params.toString();
  return qs ? `?${qs}` : '';
}

function getHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (STRAPI_TOKEN) {
    headers['Authorization'] = `Bearer ${STRAPI_TOKEN}`;
  }
  return headers;
}

async function cacheGet(key: string): Promise<string | null> {
  try {
    const redis = getRedis();
    if (!redis) return null;
    return await redis.get(key);
  } catch {
    return null;
  }
}

async function cacheSet(key: string, value: string, ttl: number): Promise<void> {
  try {
    const redis = getRedis();
    if (!redis) return;
    await redis.set(key, value, 'EX', ttl);
  } catch {
    // silently ignore cache write failures
  }
}

export async function strapiFetch<T>(
  contentType: string,
  opts: FetchOptions = {},
  cacheKey?: string,
  ttl = 60
): Promise<StrapiResponse<T>> {
  const fullKey = cacheKey ? `strapi:${cacheKey}` : undefined;

  if (fullKey) {
    const cached = await cacheGet(fullKey);
    if (cached) return JSON.parse(cached);
  }

  const qs = buildQueryString(opts);
  const url = `${STRAPI_URL}/api/${contentType}${qs}`;
  const res = await fetch(url, { headers: getHeaders() });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Strapi error ${res.status} on ${contentType}: ${body}`);
  }

  const json: StrapiResponse<T> = await res.json();

  if (fullKey) {
    await cacheSet(fullKey, JSON.stringify(json), ttl);
  }

  return json;
}

export async function strapiSingle<T>(contentType: string): Promise<StrapiSingleResponse<T>> {
  const url = `${STRAPI_URL}/api/${contentType}?populate=*`;
  const res = await fetch(url, { headers: getHeaders() });

  if (!res.ok) {
    throw new Error(`Strapi error ${res.status} on single ${contentType}`);
  }

  return res.json();
}

export async function strapiCreate<T>(contentType: string, data: Record<string, unknown>): Promise<{ data: T }> {
  const url = `${STRAPI_URL}/api/${contentType}`;
  const res = await fetch(url, {
    method: 'POST',
    headers: getHeaders(),
    body: JSON.stringify({ data }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Strapi create error ${res.status} on ${contentType}: ${body}`);
  }

  return res.json();
}

export async function strapiUpdate<T>(
  contentType: string,
  documentId: string,
  data: Record<string, unknown>
): Promise<{ data: T }> {
  const url = `${STRAPI_URL}/api/${contentType}/${documentId}`;
  const res = await fetch(url, {
    method: 'PUT',
    headers: getHeaders(),
    body: JSON.stringify({ data }),
  });

  if (!res.ok) {
    const body = await res.text();
    throw new Error(`Strapi update error ${res.status} on ${contentType}/${documentId}: ${body}`);
  }

  return res.json();
}

export async function strapiDelete(contentType: string, documentId: string): Promise<void> {
  const url = `${STRAPI_URL}/api/${contentType}/${documentId}`;
  const res = await fetch(url, { method: 'DELETE', headers: getHeaders() });

  if (!res.ok) {
    throw new Error(`Strapi delete error ${res.status} on ${contentType}/${documentId}`);
  }
}

export async function strapiAction<T>(
  route: string,
  method: 'GET' | 'POST' | 'PUT',
  data?: Record<string, unknown>,
): Promise<T> {
  const normalizedRoute = route.replace(/^\/+|\/+$/g, '');
  const response = await fetch(`${STRAPI_URL}/api/${normalizedRoute}`, {
    method,
    headers: getHeaders(),
    ...(data ? { body: JSON.stringify(data) } : {}),
    cache: 'no-store',
  });

  const rawBody = await response.text();
  let payload: unknown = null;
  if (rawBody) {
    try {
      payload = JSON.parse(rawBody);
    } catch {
      throw new Error(`Strapi devolvió una respuesta no JSON en ${normalizedRoute}.`);
    }
  }
  if (!response.ok) {
    const error = payload && typeof payload === 'object' && 'error' in payload
      ? JSON.stringify((payload as Record<string, unknown>).error)
      : `HTTP ${response.status}`;
    throw new Error(`Strapi error ${response.status} en ${normalizedRoute}: ${error}`);
  }
  return payload as T;
}

export async function invalidateCache(pattern: string): Promise<void> {
  try {
    const redis = getRedis();
    if (!redis) return;
    const keys = await redis.keys(`strapi:${pattern}*`);
    if (keys.length > 0) {
      await redis.del(...keys);
    }
  } catch {
    // silently ignore
  }
}
