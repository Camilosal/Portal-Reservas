import Redis from 'ioredis';
import { redisRetryDelay } from './redis-retry.mjs';

const REDIS_URL = process.env.REDIS_URL || 'redis://localhost:6379';

let client: Redis | null = null;
let lastErrorLoggedAt = 0;

export function getRedis(): Redis | null {
  if (client) return client;

  try {
    client = new Redis(REDIS_URL, {
      // Commands fail promptly during an outage; the connection itself keeps retrying.
      maxRetriesPerRequest: 3,
      retryStrategy: redisRetryDelay,
      connectTimeout: 5000,
      enableOfflineQueue: true,
    });

    client.on('error', (err) => {
      const now = Date.now();
      if (now - lastErrorLoggedAt >= 10_000) {
        console.warn('[Redis] Error:', err.message);
        lastErrorLoggedAt = now;
      }
    });

    client.on('ready', () => {
      lastErrorLoggedAt = 0;
      console.log('[Redis] Connected');
    });
  } catch {
    client = null;
    return null;
  }

  return client;
}
