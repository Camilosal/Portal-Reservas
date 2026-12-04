/**
 * Enlaces mágicos de seguimiento de pedidos (invitados, sin cuenta).
 * El token es una capability URL: quien lo tiene ve el pedido sin dar el email.
 * TTL 7 días, multi-uso (como un enlace de "ver mi pedido" del correo).
 */
import { nanoid } from 'nanoid';
import { getRedis } from './redis';

const ACCESO_TTL = 86_400 * 7; // 7 días
const PREFIX = 'orden_acceso:';

export interface AccesoOrden {
  codigo: string;
  email: string;
}

/** Crea un token de acceso para un pedido y devuelve el token. */
export async function crearAccesoOrden(codigo: string, email: string): Promise<string> {
  const redis = getRedis();
  if (!redis) throw new Error('Acceso no disponible (Redis)');
  const token = nanoid(48);
  await redis.set(
    `${PREFIX}${token}`,
    JSON.stringify({ codigo, email } satisfies AccesoOrden),
    'EX',
    ACCESO_TTL
  );
  return token;
}

/** Lee un token de acceso sin consumirlo (multi-uso dentro del TTL). */
export async function leerAccesoOrden(token: string | undefined): Promise<AccesoOrden | null> {
  if (!token) return null;
  const redis = getRedis();
  if (!redis) return null;
  const raw = await redis.get(`${PREFIX}${token}`);
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as AccesoOrden;
    if (!data?.codigo || !data?.email) return null;
    return data;
  } catch {
    return null;
  }
}
