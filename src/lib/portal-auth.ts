/**
 * Autenticación del portal de autogestión (/mi-cuenta).
 * Paralelo a auth.ts (panel admin) pero con cookie y sesiones propias.
 * La identidad vive en users-permissions del Strapi de reservas; la sesión
 * en Redis guarda el vínculo con Cliente y/o Aliado para filtrar por propiedad.
 */
import { nanoid } from 'nanoid';
import { getRedis } from './redis';
import { strapiFetch, strapiUpdate, strapiCreate } from './strapi';

const SESSION_TTL = 86_400 * 7; // 7 días
const RESET_TTL = 1_800; // 30 minutos
const COOKIE_NAME = 'portal_session';

const STRAPI_URL = process.env.STRAPI_URL || 'http://localhost:1337';
const STRAPI_TOKEN = process.env.STRAPI_TOKEN || '';

export type PortalRol = 'cliente' | 'aliado';

export interface PortalSession {
  userId: number;
  email: string;
  nombre: string;
  clienteId: string | null; // documentId del Cliente vinculado
  aliadoId: string | null; // documentId del Aliado vinculado
  rol: PortalRol;
}

interface StrapiAuthUser {
  id: number;
  username: string;
  email: string;
  confirmed?: boolean;
  blocked?: boolean;
}

interface StrapiAuthResponse {
  jwt: string;
  user: StrapiAuthUser;
}

function serviceHeaders(): Record<string, string> {
  const headers: Record<string, string> = { 'Content-Type': 'application/json' };
  if (STRAPI_TOKEN) headers['Authorization'] = `Bearer ${STRAPI_TOKEN}`;
  return headers;
}

// ── Strapi users-permissions ──────────────────────────────────────────

export async function strapiRegister(
  nombre: string,
  email: string,
  password: string
): Promise<StrapiAuthResponse> {
  const res = await fetch(`${STRAPI_URL}/api/auth/local/register`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ username: email, email, password }),
  });
  const json = await res.json();
  if (!res.ok) {
    const msg = json?.error?.message || 'No se pudo crear la cuenta';
    throw new Error(msg === 'Email or Username are already taken' ? 'Ya existe una cuenta con este email' : msg);
  }
  // Guardar el nombre visible en el usuario (best-effort)
  await updateUser(json.user.id, { username: email }).catch(() => {});
  return json;
}

export async function strapiLogin(email: string, password: string): Promise<StrapiAuthResponse> {
  const res = await fetch(`${STRAPI_URL}/api/auth/local`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ identifier: email, password }),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error('Email o contraseña incorrectos');
  }
  return json;
}

/** Actualiza un usuario de users-permissions con el token de servicio. */
export async function updateUser(userId: number, data: Record<string, unknown>): Promise<void> {
  const res = await fetch(`${STRAPI_URL}/api/users/${userId}`, {
    method: 'PUT',
    headers: serviceHeaders(),
    body: JSON.stringify(data),
  });
  if (!res.ok) {
    const body = await res.text();
    throw new Error(`No se pudo actualizar el usuario ${userId}: ${res.status} ${body}`);
  }
}

/** Busca un usuario por email con el token de servicio. */
export async function findUserByEmail(email: string): Promise<StrapiAuthUser | null> {
  const params = new URLSearchParams({ 'filters[email][$eqi]': email });
  const res = await fetch(`${STRAPI_URL}/api/users?${params}`, { headers: serviceHeaders() });
  if (!res.ok) return null;
  const json = await res.json();
  const users = Array.isArray(json) ? json : json?.data || [];
  return users[0] || null;
}

/** Asigna el rol de portal (cliente/aliado) al usuario. Best-effort. */
export async function assignPortalRole(userId: number, rolType: PortalRol): Promise<void> {
  try {
    const res = await fetch(`${STRAPI_URL}/api/users-permissions/roles`, { headers: serviceHeaders() });
    if (!res.ok) return;
    const json = await res.json();
    const role = (json?.roles || []).find((r: any) => r.type === rolType);
    if (role) await updateUser(userId, { role: role.id });
  } catch {
    // La autorización real se hace en la sesión del BFF, no en el rol de Strapi
  }
}

// ── Vinculación con Cliente / Aliado ──────────────────────────────────

/**
 * Vincula (o crea) el Cliente asociado a la cuenta.
 * Si existe un cliente histórico con el mismo email, se enlaza al usuario
 * para que vea sus reservas anteriores.
 */
export async function vincularCliente(
  userId: number,
  email: string,
  nombre: string,
  telefono?: string
): Promise<string> {
  const existing = await strapiFetch<Record<string, unknown>>('clientes', {
    filters: { email: { $eqi: email } },
    populate: ['usuario'],
  });

  if (existing.data.length) {
    const cliente: any = existing.data[0];
    if (!cliente.usuario || cliente.usuario.id === userId) {
      await strapiUpdate('clientes', cliente.documentId, { usuario: userId });
      return cliente.documentId;
    }
  }

  const created = await strapiCreate<Record<string, unknown>>('clientes', {
    nombre,
    email,
    telefono: telefono || null,
    origen: 'directo',
    usuario: userId,
  });
  return (created.data as any).documentId;
}

/** Busca el Cliente vinculado a un usuario. */
export async function findClienteByUser(userId: number): Promise<any | null> {
  const res = await strapiFetch<Record<string, unknown>>('clientes', {
    filters: { usuario: { id: { $eq: userId } } },
  });
  return res.data[0] || null;
}

/** Busca el Aliado activo vinculado a un usuario (define el rol de la sesión). */
export async function findAliadoByUser(userId: number): Promise<any | null> {
  const res = await strapiFetch<Record<string, unknown>>('aliados', {
    filters: { usuario: { id: { $eq: userId } }, activo: { $eq: true } },
  });
  return res.data[0] || null;
}

/** Construye la sesión de portal a partir del usuario autenticado. */
export async function buildPortalSession(user: StrapiAuthUser, nombre?: string): Promise<PortalSession> {
  const [cliente, aliado] = await Promise.all([
    findClienteByUser(user.id),
    findAliadoByUser(user.id),
  ]);
  return {
    userId: user.id,
    email: user.email,
    nombre: nombre || cliente?.nombre || aliado?.nombre || user.username || user.email,
    clienteId: cliente?.documentId || null,
    aliadoId: aliado?.documentId || null,
    rol: aliado ? 'aliado' : 'cliente',
  };
}

// ── Sesiones en Redis ─────────────────────────────────────────────────

export async function createPortalSession(session: PortalSession): Promise<string> {
  const token = nanoid(48);
  const redis = getRedis();
  if (!redis) throw new Error('Sesiones no disponibles (Redis)');
  await redis.set(`portal_session:${token}`, JSON.stringify(session), 'EX', SESSION_TTL);
  return token;
}

export async function getPortalSession(token: string | undefined): Promise<PortalSession | null> {
  if (!token) return null;
  const redis = getRedis();
  if (!redis) return null;
  const raw = await redis.get(`portal_session:${token}`);
  if (!raw) return null;
  try {
    const session = JSON.parse(raw) as PortalSession;
    // Aliados también pueden comprar y reservar. Vincula su perfil de cliente
    // al cargar sesiones antiguas que se crearon antes de habilitar esa opción.
    if (session.rol === 'aliado' && session.aliadoId && !session.clienteId) {
      try {
        session.clienteId = await vincularCliente(session.userId, session.email, session.nombre);
        await refreshPortalSession(token, session);
      } catch (error: any) {
        console.warn('[portal-auth] No se pudo vincular el perfil cliente del aliado:', error?.message || error);
      }
    }
    return session;
  } catch {
    return null;
  }
}

/** Reescribe la sesión existente (ej. tras actualizar el perfil). */
export async function refreshPortalSession(token: string, session: PortalSession): Promise<void> {
  const redis = getRedis();
  if (!redis) return;
  const ttl = await redis.ttl(`portal_session:${token}`);
  await redis.set(`portal_session:${token}`, JSON.stringify(session), 'EX', ttl > 0 ? ttl : SESSION_TTL);
}

export async function destroyPortalSession(token: string | undefined): Promise<void> {
  if (!token) return;
  const redis = getRedis();
  if (redis) await redis.del(`portal_session:${token}`);
}

// ── Recuperación de contraseña (token en Redis + notificación n8n) ────

export async function createResetToken(userId: number, email: string): Promise<string> {
  const token = nanoid(48);
  const redis = getRedis();
  if (!redis) throw new Error('Recuperación no disponible (Redis)');
  await redis.set(`portal_reset:${token}`, JSON.stringify({ userId, email }), 'EX', RESET_TTL);
  return token;
}

export async function consumeResetToken(token: string): Promise<{ userId: number; email: string } | null> {
  const redis = getRedis();
  if (!redis) return null;
  const key = `portal_reset:${token}`;
  const raw = await redis.get(key);
  if (!raw) return null;
  await redis.del(key);
  try {
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

// ── Cookies ───────────────────────────────────────────────────────────

export function getPortalToken(cookieHeader: string | null): string | undefined {
  if (!cookieHeader) return undefined;
  const match = cookieHeader.match(new RegExp(`${COOKIE_NAME}=([^;]+)`));
  return match?.[1];
}

export function portalCookie(token: string): string {
  // SameSite=Lax: permite llegar autenticado desde enlaces en iwage.co
  return `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Lax; Secure; Path=/; Max-Age=${SESSION_TTL}`;
}

export function clearPortalCookie(): string {
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Lax; Secure; Path=/; Max-Age=0`;
}
