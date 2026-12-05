import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { buildOutboxEventForFormacion } from '../src/lib/formacion-outbox-core.mjs';

const base = {
  identityVersion: 'v2', reference: 'ORD-1', lineId: 'LINE-1', componentId: 'COMP-1', beneficiaryId: 'SUB-1',
  transactionId: 'TX-1', eventType: 'enrollment.paid',
  recurso: { metadata: { formacion_recurso_slug: 'recurso' } }, cliente: { email: 'ejemplo@example.invalid' },
};

test('v2 distingue línea, componente y beneficiario y mantiene idempotencia del reintento', () => {
  const original = buildOutboxEventForFormacion(base);
  assert.ok(original?.eventId.startsWith('res_v2_'));
  assert.equal(buildOutboxEventForFormacion({ ...base })?.eventId, original.eventId);
  for (const change of [{ lineId: 'LINE-2' }, { componentId: 'COMP-2' }, { beneficiaryId: 'SUB-2' }]) {
    assert.notEqual(buildOutboxEventForFormacion({ ...base, ...change })?.eventId, original.eventId);
  }
  assert.notEqual(buildOutboxEventForFormacion({ ...base, eventType: 'grant.revoked' })?.eventId, original.eventId);
});

test('v2 rechaza identidades incompletas y conserva el identificador legacy', () => {
  for (const field of ['reference', 'lineId', 'componentId', 'beneficiaryId']) {
    assert.equal(buildOutboxEventForFormacion({ ...base, [field]: '' }), null);
  }
  assert.equal(buildOutboxEventForFormacion({ ...base, identityVersion: 'v3' }), null);
  const legacy = buildOutboxEventForFormacion({ ...base, identityVersion: undefined });
  const digest = createHash('sha256').update('ORD-1:TX-1:grant.activated:recurso').digest('hex');
  assert.equal(legacy.eventId, `res_${digest}`);
  assert.equal(buildOutboxEventForFormacion({ ...base, identityVersion: 'legacy' })?.eventId, legacy.eventId);
  assert.equal(buildOutboxEventForFormacion({ ...base, identityVersion: undefined, lineId: 'LINE-2' })?.eventId, legacy.eventId);
});
