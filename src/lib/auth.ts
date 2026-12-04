import { nanoid } from 'nanoid';
import bcrypt from 'bcryptjs';
import { getRedis } from './redis';

const SESSION_TTL = 86_400; // 24 hours
const COOKIE_NAME = 'admin_session';

const ADMIN_USER = process.env.ADMIN_USER || 'admin';
const ADMIN_PASS_HASH = process.env.ADMIN_PASS_HASH || '';

export async function verifyCredentials(user: string, pass: string): Promise<boolean> {
  if (user !== ADMIN_USER) return false;
  if (!ADMIN_PASS_HASH) {
    // Fallback for dev: compare plain text if no hash configured
    return pass === (process.env.ADMIN_PASS || 'admin');
  }
  return bcrypt.compare(pass, ADMIN_PASS_HASH);
}

export async function createSession(): Promise<string> {
  const token = nanoid(48);
  const redis = getRedis();
  if (redis) {
    await redis.set(`session:${token}`, '1', 'EX', SESSION_TTL);
  }
  return token;
}

export async function validateSession(token: string | undefined): Promise<boolean> {
  if (!token) return false;
  const redis = getRedis();
  if (!redis) return false;
  const val = await redis.get(`session:${token}`);
  return val !== null;
}

export async function destroySession(token: string | undefined): Promise<void> {
  if (!token) return;
  const redis = getRedis();
  if (redis) {
    await redis.del(`session:${token}`);
  }
}

export function getSessionToken(cookieHeader: string | null): string | undefined {
  if (!cookieHeader) return undefined;
  const match = cookieHeader.match(new RegExp(`${COOKIE_NAME}=([^;]+)`));
  return match?.[1];
}

export function sessionCookie(token: string): string {
  return `${COOKIE_NAME}=${token}; HttpOnly; SameSite=Strict; Path=/; Max-Age=${SESSION_TTL}`;
}

export function clearCookie(): string {
  return `${COOKIE_NAME}=; HttpOnly; SameSite=Strict; Path=/; Max-Age=0`;
}
