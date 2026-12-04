import test from 'node:test';
import assert from 'node:assert/strict';
import { calendarioMensual, moverMes } from '../src/lib/alojamientos-calendario.mjs';

test('el calendario comienza en lunes y conserva el 29 de febrero en años bisiestos', () => {
  const cells = calendarioMensual('2024-02');
  assert.equal(cells.length, 35);
  assert.deepEqual(cells.slice(0, 3), [null, null, null]);
  assert.equal(cells[3].fecha, '2024-02-01');
  assert.equal(cells[31].fecha, '2024-02-29');
});

test('marca inclusivamente bloqueos que atraviesan el inicio del mes', () => {
  const cells = calendarioMensual('2026-05', [
    { desde: '2026-04-30', hasta: '2026-05-02' },
    { desde: 'fecha-invalida', hasta: '2026-05-20' },
  ]);
  const byDate = new Map(cells.filter(Boolean).map((cell) => [cell.fecha, cell.bloqueado]));
  assert.equal(byDate.get('2026-05-01'), true);
  assert.equal(byDate.get('2026-05-02'), true);
  assert.equal(byDate.get('2026-05-03'), false);
});

test('la navegación entre meses resuelve cambios de año y rechaza entradas inválidas', () => {
  assert.equal(moverMes('2024-01', -1), '2023-12');
  assert.equal(moverMes('2024-12', 1), '2025-01');
  assert.throws(() => moverMes('2024-13', 1), /Mes de calendario/);
});
