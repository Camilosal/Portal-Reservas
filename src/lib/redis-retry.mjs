/** Retry forever with a capped delay so transient Redis/DNS failures recover in-process. */
export function redisRetryDelay(attempt) {
  const count = Math.max(1, Math.floor(Number(attempt) || 1));
  return Math.min(count * 1000, 30_000);
}
