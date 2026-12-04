import test from 'node:test';
import assert from 'node:assert/strict';
import { redisRetryDelay } from '../src/lib/redis-retry.mjs';

test('Redis retries continue with a capped delay after transient failures', () => {
  assert.equal(redisRetryDelay(1), 1000);
  assert.equal(redisRetryDelay(5), 5000);
  assert.equal(redisRetryDelay(30), 30000);
  assert.equal(redisRetryDelay(100), 30000);
  assert.equal(redisRetryDelay(0), 1000);
});
