import test from 'node:test';
import assert from 'node:assert/strict';
import { resumirEstanciasPorIntencion } from '../src/lib/alojamientos-intenciones.mjs';

test('agrupa estancias por mes e intención y suma reservas, noches e ingresos', () => {
  const result = resumirEstanciasPorIntencion([
    { recurso: { tipo: 'propiedad_estancia' }, confirmada_en: '2026-10-03T12:00:00Z', intencion_declarada_slug: 'pareja', precio_total: 250000, metadata: { noches: 2 } },
    { recurso: { tipo: 'propiedad_estancia' }, confirmada_en: '2026-10-17T12:00:00Z', intencion_declarada_slug: 'pareja', precio_total: 180000, fecha_reserva: '2026-10-20', metadata: { fecha_checkout: '2026-10-21' } },
  ]);
  assert.deepEqual(result, [
    { mes: '2026-10', intencion_slug: 'pareja', total_reservas: 2, noches_reservadas: 3, total_bruto: 430000 },
  ]);
});

test('conserva la intención no declarada y excluye recursos que no son alojamientos', () => {
  const result = resumirEstanciasPorIntencion([
    { recurso: { tipo: 'propiedad_estancia' }, fecha_reserva: '2026-09-01', precio_total: 100000 },
    { recurso: { tipo: 'experiencia' }, fecha_reserva: '2026-09-01', precio_total: 50000, intencion_declarada_slug: 'naturaleza' },
  ]);
  assert.deepEqual(result, [
    { mes: '2026-09', intencion_slug: 'sin_declarar', total_reservas: 1, noches_reservadas: 0, total_bruto: 100000 },
  ]);
});

test('ignora meses inválidos y evita sumar noches a partir de fechas inválidas', () => {
  const result = resumirEstanciasPorIntencion([
    { recurso: { tipo: 'propiedad_estancia' }, confirmada_en: 'fecha-invalida', fecha_reserva: '2026-02-31', precio_total: 100000, metadata: { fecha_checkout: '2026-03-02' } },
    { recurso: { tipo: 'propiedad_estancia' }, confirmada_en: '2026-02-05T12:00:00Z', fecha_reserva: '2026-02-31', precio_total: 100000, metadata: { fecha_checkout: '2026-03-02' } },
  ]);
  assert.deepEqual(result, [
    { mes: '2026-02', intencion_slug: 'sin_declarar', total_reservas: 1, noches_reservadas: 0, total_bruto: 100000 },
  ]);
});
