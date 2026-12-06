import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import test from 'node:test';
import {
  allocateMinorByWeights,
  buildMonthlyKh11SettlementItems,
  computeFrozenEconomicAttribution,
  computeSettlementItemId,
  evaluateEconomicException,
  evaluateRefundOperation,
  GATEWAY_REFUND_CAPABILITIES,
  reconcileFinanceReport,
  sanitizeSettlementLineForFinance,
} from '../src/lib/kh11-settlement-core.mjs';
import { excludeDeferredAcompanamientoPurchases } from '../src/lib/liquidaciones-core.mjs';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const read = (rel) => readFileSync(join(ROOT, rel), 'utf8');

test('KH-11.9.01 atribución congelada en centavos COP distribuye descuentos, roles y unidades sin deriva de redondeo', () => {
  // 10_000_00 centavos ($100.000 COP) dividido en 3 sesiones + componente guía ($35.001 COP) con descuento $10.001 COP
  const parts = allocateMinorByWeights(100_000, [1, 1, 1]);
  assert.deepEqual(parts, [33_334, 33_333, 33_333]);
  assert.equal(parts.reduce((a, b) => a + b, 0), 100_000);

  const res = computeFrozenEconomicAttribution({
    components: [
      {
        componenteId: 'comp-guia',
        tipoComponente: 'contenido_digital',
        autorId: 'aut-1',
        aliadoId: 'ali-1',
        brutoMinor: 3_500_100,
        splitsBps: { plataformaBps: 2000, autorBps: 3000, aliadoBps: 5000, prestadorBps: 0 },
      },
      {
        componenteId: 'comp-sesiones-3',
        tipoComponente: 'acompanamiento_derecho',
        autorId: 'aut-1',
        aliadoId: 'ali-1',
        prestadorId: 'pres-1',
        brutoMinor: 10_000_000,
        sesionesIncluidas: 3,
        splitsBps: { plataformaBps: 1500, autorBps: 500, aliadoBps: 2000, prestadorBps: 6000 },
      },
    ],
    descuentoTotalMinor: 1_000_100,
  });

  assert.equal(res.ok, true);
  assert.equal(res.attribution.brutoTotalMinor, 13_500_100);
  assert.equal(res.attribution.descuentoTotalMinor, 1_000_100);
  assert.equal(res.attribution.netoTotalMinor, 12_500_000);

  const sumNetComponents = res.attribution.components.reduce((acc, c) => acc + c.netoMinor, 0);
  assert.equal(sumNetComponents, res.attribution.netoTotalMinor);

  for (const c of res.attribution.components) {
    assert.equal(c.plataformaMinor + c.autorMinor + c.aliadoMinor + c.prestadorMinor, c.netoMinor);
    if (c.sesionesIncluidas > 0) {
      assert.equal(c.unidades.length, c.sesionesIncluidas);
      const sumUnits = c.unidades.reduce((acc, u) => acc + u.netoMinor, 0);
      assert.equal(sumUnits, c.netoMinor);
      for (const u of c.unidades) {
        assert.equal(u.plataformaMinor + u.autorMinor + u.aliadoMinor + u.prestadorMinor, u.netoMinor);
      }
    }
  }
});

test('KH-11.9.02 paquete parcial liquida solo sesiones prestadas, excluye compra diferida e impide doble liquidación', () => {
  const unitAttr = {
    netoMinor: 5_000_000,
    plataformaMinor: 750_000,
    autorMinor: 250_000,
    aliadoMinor: 1_000_000,
    prestadorMinor: 3_000_000,
  };

  const prestaciones = [
    { prestacionId: 'ses-1', ordenId: 'ORD-50', lineaId: 'L1', componenteId: 'C1', periodo: '2026-12', estado: 'prestada', prestadorId: 'pres-1', ...unitAttr },
    { prestacionId: 'ses-2', ordenId: 'ORD-50', lineaId: 'L1', componenteId: 'C1', periodo: '2026-12', estado: 'prestada', prestadorId: 'pres-1', ...unitAttr },
    { prestacionId: 'ses-3', ordenId: 'ORD-50', lineaId: 'L1', componenteId: 'C1', periodo: '2026-12', estado: 'confirmada', prestadorId: 'pres-1', ...unitAttr },
    { prestacionId: 'ses-4', ordenId: 'ORD-50', lineaId: 'L1', componenteId: 'C1', periodo: '2026-12', estado: 'reprogramada', prestadorId: 'pres-1', ...unitAttr },
  ];
  const comprasAcompanamiento = [{ ordenId: 'ORD-50', componenteId: 'C1', tipoComponente: 'acompanamiento_derecho' }];

  const pass1 = buildMonthlyKh11SettlementItems({
    periodo: '2026-12',
    prestaciones,
    comprasAcompanamiento,
  });
  assert.equal(pass1.items.length, 2);
  assert.equal(pass1.excluded.filter((e) => e.reason === 'excluded_deferred_until_delivery').length, 1);
  assert.equal(pass1.excluded.filter((e) => e.reason === 'pending_delivery_not_settleable').length, 2);

  // Repetición de liquidación en el mismo periodo no vuelve a incluir las ya liquidadas
  const alreadySettledIds = pass1.items.map((i) => i.settlementItemId);
  const pass2 = buildMonthlyKh11SettlementItems({
    periodo: '2026-12',
    prestaciones,
    comprasAcompanamiento,
    alreadySettledIds,
  });
  assert.equal(pass2.items.length, 0);
  assert.equal(pass2.excluded.filter((e) => e.reason === 'skipped_already_settled').length, 2);

  // excludeDeferredAcompanamientoPurchases en liquidaciones-core evita doble liquidación compra+sesión
  const filtered = excludeDeferredAcompanamientoPurchases([
    { codigo: 'R-COMPRA', metadata: { kh11_settlement_deferred: true }, estado: 'confirmada' },
    { codigo: 'R-HOTEL', tipo_recurso: 'alojamiento', estado: 'confirmada' },
  ]);
  assert.equal(filtered.diferidas.length, 1);
  assert.equal(filtered.elegibles.length, 1);
});

test('KH-11.9.03 reembolso respeta capacidad real de Wompi, bloquea void parcial simulado y genera ajuste post-liquidación', () => {
  assert.equal(GATEWAY_REFUND_CAPABILITIES.wompi.fullVoid, true);
  assert.equal(GATEWAY_REFUND_CAPABILITIES.wompi.partialVoid, false);

  // Reembolso parcial sin procedimiento real aprobado se bloquea (nunca simula void parcial)
  const blockedPartial = evaluateRefundOperation({
    gateway: 'wompi',
    paidTotalMinor: 20_000_000,
    requestedMinor: 10_000_000,
    affectedItems: [
      { itemId: 'ses-3', netoMinor: 5_000_000, prestadorMinor: 3_000_000 },
      { itemId: 'ses-4', netoMinor: 5_000_000, prestadorMinor: 3_000_000 },
    ],
    deliveredItems: [{ itemId: 'ses-1' }, { itemId: 'ses-2' }],
  });
  assert.equal(blockedPartial.ok, false);
  assert.equal(blockedPartial.code, 'wompi_partial_void_unsupported');
  assert.equal(blockedPartial.gatewayCallAllowed, false);

  // Reembolso parcial con procedimiento real aprobado (transferencia conciliada) y ajuste post-liquidación
  const stlId = computeSettlementItemId({ ordenId: 'ORD-50', prestacionId: 'ses-3' });
  const approvedPartial = evaluateRefundOperation({
    gateway: 'wompi',
    paidTotalMinor: 20_000_000,
    requestedMinor: 10_000_000,
    affectedItems: [
      { itemId: 'ses-3', settlementItemId: stlId, netoMinor: 5_000_000, prestadorMinor: 3_000_000, aliadoMinor: 1_000_000, autorMinor: 250_000, plataformaMinor: 750_000 },
      { itemId: 'ses-4', netoMinor: 5_000_000, prestadorMinor: 3_000_000, aliadoMinor: 1_000_000, autorMinor: 250_000, plataformaMinor: 750_000 },
    ],
    deliveredItems: [{ itemId: 'ses-1' }, { itemId: 'ses-2' }],
    alreadySettledItemIds: [stlId],
    approvedPartialProcedure: {
      metodo: 'transferencia_bancaria_conciliada',
      aprobadoPor: 'finanzas:director',
      comprobanteRef: 'TRX-BANCOL-9912',
    },
  });
  assert.equal(approvedPartial.ok, true);
  assert.equal(approvedPartial.gatewayCallAllowed, false);
  assert.equal(approvedPartial.preservedDeliveredCount, 2);
  assert.equal(approvedPartial.postSettlementAdjustments.length, 1);
  assert.equal(approvedPartial.postSettlementAdjustments[0].deltaNetoMinor, -5_000_000);
  assert.equal(approvedPartial.postSettlementAdjustments[0].preservaLiquidacionHistorica, true);

  // Reembolso total permitido con full void cuando no hay prestaciones realizadas
  const fullVoidOk = evaluateRefundOperation({
    gateway: 'wompi',
    paidTotalMinor: 10_000_000,
    requestedMinor: 10_000_000,
    affectedItems: [{ itemId: 'ses-1', netoMinor: 10_000_000 }],
    deliveredItems: [],
  });
  assert.equal(fullVoidOk.ok, true);
  assert.equal(fullVoidOk.gatewayCallAllowed, true);
  assert.equal(fullVoidOk.executionMode, 'wompi_full_void');
});

test('KH-11.9.04 excepciones económicas cubren cancelación tardía, inasistencia, sustitución, expiración y disputa', () => {
  const unitAttribution = { prestadorMinor: 3_000_000 };

  const lateUndefined = evaluateEconomicException({
    tipoExcepcion: 'cancelacion_tardia',
    unitAttribution,
    prestadorOriginalId: 'pres-1',
  });
  assert.equal(lateUndefined.status, 'en_revision_politica_no_definida');
  assert.equal(lateUndefined.settleable, false);

  const noShowPay = evaluateEconomicException({
    tipoExcepcion: 'inasistencia',
    politicaCongelada: { liquidarNoShow: true },
    unitAttribution,
    prestadorOriginalId: 'pres-1',
  });
  assert.equal(noShowPay.settleable, true);
  assert.equal(noShowPay.prestadorPayableMinor, 3_000_000);

  const sub = evaluateEconomicException({
    tipoExcepcion: 'sustitucion',
    unitAttribution,
    prestadorOriginalId: 'pres-1',
    prestadorSustitutoId: 'pres-2',
  });
  assert.equal(sub.ok, true);
  assert.equal(sub.prestadorOriginalMinor, 0);
  assert.equal(sub.prestadorSustitutoMinor, 3_000_000);
  assert.equal(sub.additionalChargeToBeneficiaryMinor, 0);

  const exp = evaluateEconomicException({
    tipoExcepcion: 'expiracion',
    unitAttribution,
    prestadorOriginalId: 'pres-1',
  });
  assert.equal(exp.settleable, false);
  assert.equal(exp.prestadorPayableMinor, 0);

  const disp = evaluateEconomicException({
    tipoExcepcion: 'disputa',
    unitAttribution,
    prestadorOriginalId: 'pres-1',
    alreadySettled: true,
  });
  assert.equal(disp.settleable, false);
  assert.equal(disp.status, 'hold_adjustment_pending');
});

test('KH-11.9.05 aislamiento financiero elimina campos clínicos del expediente y concilia reporte', () => {
  const contaminatedLine = {
    settlementItemId: 'stl-1',
    netoMinor: 5_000_000,
    plataformaMinor: 750_000,
    autorMinor: 250_000,
    aliadoMinor: 1_000_000,
    prestadorMinor: 3_000_000,
    notas_restringidas: 'Diagnóstico privado confidencial',
    notas_compartidas: 'Acuerdo pedagógico',
    expediente: { objetivo_intervencion: 'Privado' },
  };

  const { sanitized, strippedSensitiveFields } = sanitizeSettlementLineForFinance(contaminatedLine);
  assert.equal('notas_restringidas' in sanitized, false);
  assert.equal('notas_compartidas' in sanitized, false);
  assert.equal('expediente' in sanitized, false);
  assert.ok(strippedSensitiveFields.includes('notas_restringidas'));

  const report = reconcileFinanceReport({
    items: [contaminatedLine],
    adjustments: [{ deltaNetoMinor: -1_000_000 }],
  });
  assert.equal(report.reconciled, true);
  assert.equal(report.totalsMinor.netoConAjustesMinor, 4_000_000);
  assert.equal('notas_restringidas' in report.items[0], false);

  const endpoint = read('src/pages/api/admin/liquidaciones/kh11-reconciliacion.ts');
  assert.match(endpoint, /validateSession/);
  assert.match(endpoint, /sanitizeSettlementLineForFinance/);
  assert.match(endpoint, /evaluateRefundOperation/);
});
