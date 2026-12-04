import { randomUUID } from 'node:crypto';

export interface PaymentRetryLockClient {
  set(key: string, value: string, mode: 'EX', ttlSeconds: number, condition: 'NX'): Promise<string | null>;
  eval(script: string, keyCount: number, ...args: Array<string | number>): Promise<unknown>;
}

const RELEASE_LOCK_SCRIPT = "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

/** Acquires a distributed lease. The returned release function only deletes the caller's own lease. */
export async function acquirePaymentRetryLock(
  redis: PaymentRetryLockClient,
  key: string,
  ttlSeconds = 600,
  token = randomUUID(),
): Promise<(() => Promise<void>) | null> {
  const acquired = await redis.set(key, token, 'EX', ttlSeconds, 'NX');
  if (acquired !== 'OK') return null;

  let released = false;
  return async () => {
    if (released) return;
    released = true;
    await redis.eval(RELEASE_LOCK_SCRIPT, 1, key, token);
  };
}
