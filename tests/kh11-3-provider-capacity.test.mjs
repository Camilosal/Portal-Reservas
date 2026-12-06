import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  checkProviderIntervalConflict,
  isValidIanaTimeZone,
  resolveProviderIdentityForResource,
  validateProviderCapacityContract,
} from '../src/lib/kh11-provider-capacity.mjs';

test('KH-11.3 calendario compartido por prestador detecta conflicto transversal entre marcas y excluye canceladas', () => {
  assert.equal(isValidIanaTimeZone('America/Bogota'), true);
  assert.equal(isValidIanaTimeZone('Invalid/Zone'), false);

  const capCheck = validateProviderCapacityContract({
    zona_horaria: 'America/Bogota',
    buffer_antes_min: 10,
    buffer_despues_min: 10,
    capacidad_simultanea: 1,
    bloques_disponibilidad: [{ dia_semana: 1, hora_inicio: '09:00', hora_fin: '17:00' }],
    sustitutos_autorizados: ['prest_backup_02'],
    titular_prestador_id: 'prest_01',
  });
  assert.equal(capCheck.ok, true);

  const existingIntervals = [
    {
      reserva_codigo: 'RSV-MARCA-A',
      marca: 'iwage_granja',
      sku_id: 'sku_granja_1',
      prestador_operativo_id: 'prest_01',
      inicio_iso: '2026-12-15T14:00:00Z',
      fin_iso: '2026-12-15T15:00:00Z',
      buffer_antes_min: 10,
      buffer_despues_min: 10,
      estado: 'confirmada',
    },
    {
      reserva_codigo: 'RSV-CANCELADA',
      marca: 'iwage_cafe',
      sku_id: 'sku_cafe_2',
      prestador_operativo_id: 'prest_01',
      inicio_iso: '2026-12-15T16:00:00Z',
      fin_iso: '2026-12-15T17:00:00Z',
      estado: 'cancelada',
    },
  ];

  // Mismo prestador, otro SKU/marca en franja ocupada -> conflicto
  const hit = checkProviderIntervalConflict({
    prestadorOperativoId: 'prest_01',
    inicioIso: '2026-12-15T14:30:00Z',
    finIso: '2026-12-15T15:30:00Z',
    existingIntervals,
  });
  assert.equal(hit.conflict, true);
  assert.equal(hit.conflicts[0].reserva_codigo, 'RSV-MARCA-A');

  // Franja donde solo había una reserva cancelada -> libre
  const freeSlot = checkProviderIntervalConflict({
    prestadorOperativoId: 'prest_01',
    inicioIso: '2026-12-15T16:00:00Z',
    finIso: '2026-12-15T17:00:00Z',
    existingIntervals,
  });
  assert.equal(freeSlot.conflict, false);

  // Otro prestador en la misma hora -> sin conflicto
  const otherProvider = checkProviderIntervalConflict({
    prestadorOperativoId: 'prest_02',
    inicioIso: '2026-12-15T14:30:00Z',
    finIso: '2026-12-15T15:30:00Z',
    existingIntervals,
  });
  assert.equal(otherProvider.conflict, false);

  const resolved = resolveProviderIdentityForResource({
    slug: 'frm-mentoria-suelos',
    aliado: { documentId: 'aliado_org_1' },
    metadata: { prestador_operativo_id: 'prest_01' },
  });
  assert.deepEqual(resolved, {
    prestadorOperativoId: 'prest_01',
    aliadoId: 'aliado_org_1',
    recursoSlug: 'frm-mentoria-suelos',
  });
});
