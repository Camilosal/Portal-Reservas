import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizarSolicitudResena } from '../src/lib/alojamientos-resena.mjs';

const input = { ideal_para: ['pareja', 'naturaleza'], cumplio_expectativa: 'parcialmente' };

test('acepta una reseña post-estadía con intención y resultado intermedio', () => {
  assert.deepEqual(normalizarSolicitudResena(input), {
    value: { idealPara: ['pareja', 'naturaleza'], cumplioExpectativa: 'parcialmente' },
  });
});

test('rechaza intenciones ajenas al catálogo y respuestas distintas de sí/parcialmente/no', () => {
  assert.equal('error' in normalizarSolicitudResena({ ...input, ideal_para: ['inventada'] }), true);
  assert.equal('error' in normalizarSolicitudResena({ ...input, cumplio_expectativa: 'tal_vez' }), true);
  assert.equal('error' in normalizarSolicitudResena({ ...input, ideal_para: [] }), true);
});
