import { createHash } from 'node:crypto';

export const ELIGIBLE_DELIVERY_STATES = ['prestada', 'completada_prestacion'];
export const NON_SETTLEABLE_BOOKING_STATES = [
  'pendiente',
  'confirmada',
  'reprogramada',
  'cancelada',
  'en_disputa',
  'en_revision',
];

export const GATEWAY_REFUND_CAPABILITIES = {
  wompi: {
    fullVoid: true,
    partialVoid: false,
    partialRequiresApprovedManualProcedure: true,
  },
  bold_legado: {
    fullVoid: false,
    partialVoid: false,
    partialRequiresApprovedManualProcedure: true,
  },
};

export const APPROVED_PARTIAL_REFUND_METHODS = [
  'transferencia_bancaria_conciliada',
  'nota_credito_aprobada',
];

export const FORBIDDEN_FINANCE_FIELDS = [
  'notas_restringidas',
  'notasRestringidas',
  'notas_compartidas',
  'notasCompartidas',
  'notas_administrativas',
  'notasAdministrativas',
  'contexto_beneficiario',
  'contextoBeneficiario',
  'objetivo_intervencion',
  'objetivoIntervencion',
  'evidencias_autorizadas_json',
  'evidenciasAutorizadasJson',
  'acuerdos_compartidos_json',
  'acuerdosCompartidosJson',
  'archivos_protegidos_json',
  'archivosProtegidosJson',
  'consentimiento_grabacion_json',
  'expediente',
  'expediente_privado',
];

const FORBIDDEN_FIELD_SET = new Set(FORBIDDEN_FINANCE_FIELDS);

function cleanStr(val) {
  return typeof val === 'string' ? val.trim() : val == null ? '' : String(val).trim();
}

function assertNonNegativeInt(val, label) {
  if (!Number.isInteger(val) || val < 0) {
    throw new Error(`${label} debe ser un entero >= 0 (minor units). Recibido: ${val}`);
  }
}

/**
 * Reparto entero determinístico mediante restos mayores (largest remainder / Hamilton).
 * Garantiza sum(partes) === totalMinor sin errores de redondeo flotante.
 */
export function allocateMinorByWeights(totalMinor, weights) {
  assertNonNegativeInt(totalMinor, 'totalMinor');
  if (!Array.isArray(weights) || weights.length === 0) {
    return [];
  }

  const intWeights = weights.map((w, idx) => {
    const num = Number(w);
    if (!Number.isFinite(num) || num < 0) {
      throw new Error(`Peso inválido en índice ${idx}: ${w}`);
    }
    return BigInt(Math.round(num));
  });

  const totalWeight = intWeights.reduce((acc, w) => acc + w, 0n);
  if (totalWeight === 0n) {
    if (totalMinor === 0) return weights.map(() => 0);
    // Reparto equitativo cuando todos los pesos son 0 pero totalMinor > 0
    const evenWeights = weights.map(() => 1);
    return allocateMinorByWeights(totalMinor, evenWeights);
  }

  const totalBig = BigInt(totalMinor);
  const items = intWeights.map((w, idx) => {
    const product = totalBig * w;
    const base = product / totalWeight;
    const remainder = product % totalWeight;
    return { idx, base: Number(base), remainder };
  });

  const allocatedSum = items.reduce((acc, item) => acc + item.base, 0);
  let remaining = totalMinor - allocatedSum;

  const sortedByRemainder = [...items].sort((a, b) => {
    if (b.remainder > a.remainder) return 1;
    if (b.remainder < a.remainder) return -1;
    return a.idx - b.idx;
  });

  for (let i = 0; i < remaining; i += 1) {
    sortedByRemainder[i % sortedByRemainder.length].base += 1;
  }

  const out = new Array(weights.length);
  for (const item of items) {
    out[item.idx] = item.base;
  }
  return out;
}

/**
 * KH-11.9.01 — Calcula y congela atribución económica exacta por componente, roles y unidad consumible.
 */
export function computeFrozenEconomicAttribution({
  components = [],
  descuentoTotalMinor = 0,
  rules = {},
} = {}) {
  if (!Array.isArray(components) || components.length === 0) {
    return { ok: false, error: 'Se requiere al menos un componente para atribuir.', attribution: null };
  }
  if (!Number.isInteger(descuentoTotalMinor) || descuentoTotalMinor < 0) {
    return { ok: false, error: 'descuentoTotalMinor debe ser un entero >= 0.', attribution: null };
  }

  const defaultSplits = rules?.defaultSplitsBps || {
    plataformaBps: Number(rules?.plataformaBps ?? 1500),
    autorBps: Number(rules?.autorBps ?? 1500),
    aliadoBps: Number(rules?.aliadoBps ?? 2000),
    prestadorBps: Number(rules?.prestadorBps ?? 5000),
  };

  let brutoTotalMinor = 0;
  for (let i = 0; i < components.length; i += 1) {
    const c = components[i];
    const bruto = Number(c?.brutoMinor ?? c?.bruto_minor);
    if (!Number.isInteger(bruto) || bruto < 0) {
      return { ok: false, error: `brutoMinor inválido en componente[${i}]`, attribution: null };
    }
    brutoTotalMinor += bruto;
  }

  if (descuentoTotalMinor > brutoTotalMinor) {
    return {
      ok: false,
      error: 'descuentoTotalMinor no puede exceder el total bruto de los componentes.',
      attribution: null,
    };
  }

  const weights = components.map((c) => Number(c.brutoMinor ?? c.bruto_minor));
  const descuentosPorComponente = allocateMinorByWeights(descuentoTotalMinor, weights);

  const attributedComponents = [];
  for (let i = 0; i < components.length; i += 1) {
    const c = components[i];
    const bruto = Number(c.brutoMinor ?? c.bruto_minor);
    const descuento = descuentosPorComponente[i];
    const neto = bruto - descuento;

    const sp = c.splitsBps && typeof c.splitsBps === 'object' ? c.splitsBps : defaultSplits;
    const platBps = Number(sp.plataformaBps ?? 0);
    const autBps = Number(sp.autorBps ?? 0);
    const aliBps = Number(sp.aliadoBps ?? 0);
    const presBps = Number(sp.prestadorBps ?? 0);
    const bpsSum = platBps + autBps + aliBps + presBps;

    if (
      !Number.isInteger(platBps) ||
      !Number.isInteger(autBps) ||
      !Number.isInteger(aliBps) ||
      !Number.isInteger(presBps) ||
      platBps < 0 ||
      autBps < 0 ||
      aliBps < 0 ||
      presBps < 0 ||
      bpsSum !== 10_000
    ) {
      return {
        ok: false,
        error: `Los basis points de distribución del componente ${cleanStr(c.componenteId) || i} deben sumar exactamente 10000 (recibido ${bpsSum}).`,
        attribution: null,
      };
    }

    const sesionesIncluidas = Number(c.sesionesIncluidas ?? c.sesiones_incluidas ?? 0);
    let plataformaMinor = 0;
    let autorMinor = 0;
    let aliadoMinor = 0;
    let prestadorMinor = 0;
    let unidades = [];
    if (sesionesIncluidas > 0) {
      if (!Number.isInteger(sesionesIncluidas)) {
        return { ok: false, error: 'sesionesIncluidas debe ser un entero positivo.', attribution: null };
      }
      const unitWeights = new Array(sesionesIncluidas).fill(1);
      const unitNets = allocateMinorByWeights(neto, unitWeights);

      unidades = unitNets.map((uNet, uIdx) => {
        const [uPlat, uAut, uAli, uPres] = allocateMinorByWeights(uNet, [
          platBps,
          autBps,
          aliBps,
          presBps,
        ]);
        plataformaMinor += uPlat;
        autorMinor += uAut;
        aliadoMinor += uAli;
        prestadorMinor += uPres;
        return {
          unidadIndex: uIdx + 1,
          netoMinor: uNet,
          plataformaMinor: uPlat,
          autorMinor: uAut,
          aliadoMinor: uAli,
          prestadorMinor: uPres,
        };
      });
    } else {
      [plataformaMinor, autorMinor, aliadoMinor, prestadorMinor] = allocateMinorByWeights(neto, [
        platBps,
        autBps,
        aliBps,
        presBps,
      ]);
    }

    attributedComponents.push({
      componenteId: cleanStr(c.componenteId || `comp-${i + 1}`),
      tipoComponente: cleanStr(c.tipoComponente || c.tipo || 'acompanamiento_derecho'),
      autorId: cleanStr(c.autorId) || null,
      aliadoId: cleanStr(c.aliadoId) || null,
      prestadorId: cleanStr(c.prestadorId) || null,
      brutoMinor: bruto,
      descuentoMinor: descuento,
      netoMinor: neto,
      plataformaMinor,
      autorMinor,
      aliadoMinor,
      prestadorMinor,
      sesionesIncluidas,
      unidades,
    });
  }

  return {
    ok: true,
    error: null,
    attribution: {
      brutoTotalMinor,
      descuentoTotalMinor,
      netoTotalMinor: brutoTotalMinor - descuentoTotalMinor,
      components: attributedComponents,
    },
  };
}

/**
 * Genera ID único determinístico por partida liquidable (KH-11.9.02).
 */
export function computeSettlementItemId({
  ordenId,
  lineaId = '',
  componenteId = '',
  prestacionId = '',
  tipoPartida = 'prestacion',
} = {}) {
  const raw = [
    cleanStr(tipoPartida),
    cleanStr(ordenId),
    cleanStr(lineaId),
    cleanStr(componenteId),
    cleanStr(prestacionId),
  ].join('|');
  if (!cleanStr(ordenId) && !cleanStr(prestacionId)) {
    throw new Error('ordenId o prestacionId requerido para calcular settlement_item_id.');
  }
  return `kh11_stl_${createHash('sha256').update(raw, 'utf8').digest('hex').slice(0, 24)}`;
}

/**
 * KH-11.9.02 — Construye partidas mensuales elegibles sin liquidar pendientes ni duplicar compra+sesión.
 */
export function buildMonthlyKh11SettlementItems({
  periodo,
  prestaciones = [],
  comprasAcompanamiento = [],
  alreadySettledIds = [],
} = {}) {
  const settledSet = new Set(
    (Array.isArray(alreadySettledIds) ? alreadySettledIds : []).map((id) => cleanStr(id)).filter(Boolean),
  );
  const seenInRun = new Set();

  const items = [];
  const excluded = [];

  for (const compra of Array.isArray(comprasAcompanamiento) ? comprasAcompanamiento : []) {
    if (!compra || typeof compra !== 'object') continue;
    const tipoComp = cleanStr(compra.tipoComponente || compra.tipo_componente || 'acompanamiento_derecho');
    if (tipoComp === 'acompanamiento_derecho' || tipoComp === 'acompanamiento') {
      excluded.push({
        sourceType: 'compra',
        ordenId: cleanStr(compra.ordenId || compra.orden_id) || null,
        componenteId: cleanStr(compra.componenteId || compra.componente_id) || null,
        reason: 'excluded_deferred_until_delivery',
      });
    }
  }

  for (const pres of Array.isArray(prestaciones) ? prestaciones : []) {
    if (!pres || typeof pres !== 'object') continue;
    const estado = cleanStr(pres.estado || pres.estado_prestacion || 'pendiente');
    const prestacionId = cleanStr(pres.prestacionId || pres.documentId || pres.reservaCodigo);
    const ordenId = cleanStr(pres.ordenId || pres.orden_id);
    const lineaId = cleanStr(pres.lineaId || pres.linea_id || '1');
    const componenteId = cleanStr(pres.componenteId || pres.componente_id || 'comp-1');
    const presPeriodo = cleanStr(pres.periodo || (pres.fechaPrestacion ? String(pres.fechaPrestacion).slice(0, 7) : ''));

    if (!ELIGIBLE_DELIVERY_STATES.includes(estado)) {
      excluded.push({
        sourceType: 'prestacion',
        prestacionId,
        estado,
        reason: NON_SETTLEABLE_BOOKING_STATES.includes(estado)
          ? 'pending_delivery_not_settleable'
          : `ineligible_state:${estado}`,
      });
      continue;
    }

    if (cleanStr(periodo) && presPeriodo !== cleanStr(periodo)) {
      excluded.push({
        sourceType: 'prestacion',
        prestacionId,
        estado,
        reason: 'outside_period',
      });
      continue;
    }

    const settlementItemId = computeSettlementItemId({
      ordenId,
      lineaId,
      componenteId,
      prestacionId,
      tipoPartida: cleanStr(pres.tipoPartida || 'prestacion'),
    });

    if (settledSet.has(settlementItemId) || seenInRun.has(settlementItemId)) {
      excluded.push({
        sourceType: 'prestacion',
        prestacionId,
        settlementItemId,
        reason: 'skipped_already_settled',
      });
      continue;
    }

    const netoMinor = Number(pres.netoMinor ?? pres.unidadAttribution?.netoMinor ?? 0);
    const plataformaMinor = Number(pres.plataformaMinor ?? pres.unidadAttribution?.plataformaMinor ?? 0);
    const autorMinor = Number(pres.autorMinor ?? pres.unidadAttribution?.autorMinor ?? 0);
    const aliadoMinor = Number(pres.aliadoMinor ?? pres.unidadAttribution?.aliadoMinor ?? 0);
    const prestadorMinor = Number(pres.prestadorMinor ?? pres.unidadAttribution?.prestadorMinor ?? 0);

    seenInRun.add(settlementItemId);
    items.push(
      sanitizeSettlementLineForFinance({
        settlementItemId,
        periodo: cleanStr(periodo || presPeriodo),
        tipoPartida: cleanStr(pres.tipoPartida || 'prestacion'),
        ordenId,
        lineaId,
        componenteId,
        prestacionId,
        ...(pres.derechoId ? { derechoId: cleanStr(pres.derechoId) } : {}),
        ...(pres.unidadConsumida ? { unidadConsumida: Number(pres.unidadConsumida) } : {}),
        ...(pres.fechaCompra ? { fechaCompra: cleanStr(pres.fechaCompra) } : {}),
        ...(pres.fechaReserva ? { fechaReserva: cleanStr(pres.fechaReserva) } : {}),
        ...(pres.fechaPrestacion ? { fechaPrestacion: cleanStr(pres.fechaPrestacion) } : {}),
        ...(pres.politicaCongelada ? { politicaCongelada: pres.politicaCongelada } : {}),
        prestadorId: cleanStr(pres.prestadorId || pres.prestador_operativo_id) || null,
        aliadoId: cleanStr(pres.aliadoId) || null,
        autorId: cleanStr(pres.autorId) || null,
        netoMinor,
        plataformaMinor,
        autorMinor,
        aliadoMinor,
        prestadorMinor,
        estadoLiquidacion: 'liquidable',
      }).sanitized,
    );
  }

  return { items, excluded };
}

/**
 * KH-11.9.03 — Evalúa devolución total o parcial según capacidad real de pasarela sin simular void parcial.
 */
export function evaluateRefundOperation({
  gateway = 'wompi',
  paidTotalMinor,
  requestedMinor,
  affectedItems = [],
  deliveredItems = [],
  alreadySettledItemIds = [],
  approvedPartialProcedure = null,
} = {}) {
  const gwKey = cleanStr(gateway || 'wompi').toLowerCase();
  const capabilities = GATEWAY_REFUND_CAPABILITIES[gwKey] || {
    fullVoid: false,
    partialVoid: false,
    partialRequiresApprovedManualProcedure: true,
  };

  if (!Number.isInteger(paidTotalMinor) || paidTotalMinor <= 0) {
    return {
      ok: false,
      status: 'invalid_amount',
      code: 'invalid_paid_total',
      gatewayCallAllowed: false,
      error: 'paidTotalMinor debe ser un entero > 0.',
      postSettlementAdjustments: [],
    };
  }

  if (!Number.isInteger(requestedMinor) || requestedMinor <= 0 || requestedMinor > paidTotalMinor) {
    return {
      ok: false,
      status: 'invalid_amount',
      code: 'invalid_refund_amount',
      gatewayCallAllowed: false,
      error: 'requestedMinor debe ser > 0 y <= paidTotalMinor.',
      postSettlementAdjustments: [],
    };
  }

  const affected = Array.isArray(affectedItems) ? affectedItems : [];
  const delivered = Array.isArray(deliveredItems) ? deliveredItems : [];
  const deliveredIds = new Set(delivered.map((d) => cleanStr(d.itemId || d.prestacionId || d.id)).filter(Boolean));

  for (const item of affected) {
    const id = cleanStr(item?.itemId || item?.prestacionId || item?.id);
    if (id && deliveredIds.has(id)) {
      return {
        ok: false,
        status: 'delivered_item_protected',
        code: 'cannot_refund_delivered_item_as_unrendered',
        gatewayCallAllowed: false,
        error: `El ítem ${id} corresponde a una prestación ya realizada y debe preservarse.`,
        postSettlementAdjustments: [],
      };
    }
  }

  const refundableSum = affected.reduce((acc, item) => acc + Number(item?.netoMinor ?? item?.montoMinor ?? 0), 0);
  if (affected.length > 0 && requestedMinor > refundableSum) {
    return {
      ok: false,
      status: 'exceeds_affected_items',
      code: 'refund_exceeds_affected_items',
      gatewayCallAllowed: false,
      error: 'El importe solicitado excede el valor atribuido a las líneas/unidades elegibles afectadas.',
      postSettlementAdjustments: [],
    };
  }

  const settledSet = new Set(
    (Array.isArray(alreadySettledItemIds) ? alreadySettledItemIds : []).map((id) => cleanStr(id)).filter(Boolean),
  );
  const postSettlementAdjustments = [];
  for (const item of affected) {
    const itemId = cleanStr(item?.settlementItemId || item?.itemId || item?.id);
    if (itemId && settledSet.has(itemId)) {
      const amt = Number(item?.netoMinor ?? item?.montoMinor ?? 0);
      postSettlementAdjustments.push({
        adjustmentId: `adj_refund_${itemId}`,
        originalSettlementItemId: itemId,
        tipo: 'ajuste_devolucion_post_liquidacion',
        deltaNetoMinor: -Math.abs(amt),
        deltaPrestadorMinor: -Math.abs(Number(item?.prestadorMinor ?? 0)),
        deltaAliadoMinor: -Math.abs(Number(item?.aliadoMinor ?? 0)),
        deltaAutorMinor: -Math.abs(Number(item?.autorMinor ?? 0)),
        deltaPlataformaMinor: -Math.abs(Number(item?.plataformaMinor ?? 0)),
        preservaLiquidacionHistorica: true,
      });
    }
  }

  const isPartial = requestedMinor < paidTotalMinor;
  if (isPartial) {
    if (capabilities.partialVoid) {
      return {
        ok: true,
        status: 'approved_gateway_partial',
        code: null,
        gatewayCallAllowed: true,
        executionMode: `${gwKey}_partial_void`,
        preservedDeliveredCount: delivered.length,
        affectedItemIds: affected.map((a) => cleanStr(a?.itemId || a?.id)).filter(Boolean),
        postSettlementAdjustments,
      };
    }

    const metodo = cleanStr(approvedPartialProcedure?.metodo);
    const aprobadoPor = cleanStr(approvedPartialProcedure?.aprobadoPor);
    const comprobanteRef = cleanStr(approvedPartialProcedure?.comprobanteRef);
    const hasApprovedManual =
      APPROVED_PARTIAL_REFUND_METHODS.includes(metodo) && Boolean(aprobadoPor) && Boolean(comprobanteRef);

    if (!hasApprovedManual) {
      return {
        ok: false,
        status: 'blocked_no_partial_void',
        code: `${gwKey}_partial_void_unsupported`,
        gatewayCallAllowed: false,
        error: `La pasarela ${gwKey} no soporta void parcial automático. Requiere procedimiento real aprobado (transferencia conciliada o nota crédito aprobada).`,
        postSettlementAdjustments: [],
      };
    }

    return {
      ok: true,
      status: 'approved_manual_partial_refund',
      code: null,
      gatewayCallAllowed: false,
      executionMode: metodo,
      aprobadoPor,
      comprobanteRef,
      preservedDeliveredCount: delivered.length,
      affectedItemIds: affected.map((a) => cleanStr(a?.itemId || a?.id)).filter(Boolean),
      postSettlementAdjustments,
    };
  }

  if (delivered.length > 0) {
    return {
      ok: false,
      status: 'blocked_delivered_items_present',
      code: 'partial_refund_required_for_delivered_items',
      gatewayCallAllowed: false,
      error: 'Existen prestaciones ya realizadas; no procede reembolso total automático.',
      postSettlementAdjustments: [],
    };
  }

  if (!capabilities.fullVoid) {
    return {
      ok: false,
      status: 'blocked_gateway_no_void',
      code: `${gwKey}_full_void_unsupported`,
      gatewayCallAllowed: false,
      error: `La pasarela ${gwKey} no soporta anulación automática.`,
      postSettlementAdjustments: [],
    };
  }

  return {
    ok: true,
    status: 'approved_gateway_full_void',
    code: null,
    gatewayCallAllowed: true,
    executionMode: `${gwKey}_full_void`,
    preservedDeliveredCount: 0,
    affectedItemIds: affected.map((a) => cleanStr(a?.itemId || a?.id)).filter(Boolean),
    postSettlementAdjustments,
  };
}

/**
 * KH-11.9.04 — Evalúa excepciones económicas preservando trazabilidad y políticas congeladas.
 */
export function evaluateEconomicException({
  tipoExcepcion,
  politicaCongelada = {},
  unitAttribution = {},
  prestadorOriginalId = '',
  prestadorSustitutoId = null,
  alreadySettled = false,
} = {}) {
  const tipo = cleanStr(tipoExcepcion).toLowerCase();
  const basePrestadorMinor = Number(unitAttribution?.prestadorMinor ?? 0);
  const origId = cleanStr(prestadorOriginalId) || null;
  const substId = cleanStr(prestadorSustitutoId) || null;

  if (tipo === 'cancelacion_tardia') {
    if (typeof politicaCongelada?.liquidarCancelacionTardia !== 'boolean') {
      return {
        ok: true,
        tipoExcepcion: tipo,
        settleable: false,
        status: 'en_revision_politica_no_definida',
        prestadorPayableMinor: 0,
        beneficiaryUnitAction: 'penalizar',
      };
    }
    const pay = politicaCongelada.liquidarCancelacionTardia ? basePrestadorMinor : 0;
    return {
      ok: true,
      tipoExcepcion: tipo,
      settleable: pay > 0,
      status: pay > 0 ? 'liquidable_por_cancelacion_tardia' : 'no_liquidable',
      prestadorId: origId,
      prestadorPayableMinor: pay,
      beneficiaryUnitAction: 'penalizar',
    };
  }

  if (tipo === 'inasistencia') {
    const liquidate = politicaCongelada?.liquidarNoShow === true;
    const pay = liquidate ? basePrestadorMinor : 0;
    return {
      ok: true,
      tipoExcepcion: tipo,
      settleable: liquidate && pay > 0,
      status: liquidate ? 'liquidable_por_inasistencia' : 'penalizada_sin_pago_prestador',
      prestadorId: origId,
      prestadorPayableMinor: pay,
      beneficiaryUnitAction: 'penalizar',
    };
  }

  if (tipo === 'sustitucion') {
    if (!substId) {
      return {
        ok: false,
        tipoExcepcion: tipo,
        code: 'substitute_provider_required',
        error: 'La sustitución requiere prestadorSustitutoId habilitado.',
      };
    }
    return {
      ok: true,
      tipoExcepcion: tipo,
      settleable: true,
      status: 'prestador_sustituido',
      prestadorOriginalId: origId,
      prestadorOriginalMinor: 0,
      prestadorSustitutoId: substId,
      prestadorSustitutoMinor: basePrestadorMinor,
      additionalChargeToBeneficiaryMinor: 0,
    };
  }

  if (tipo === 'expiracion') {
    return {
      ok: true,
      tipoExcepcion: tipo,
      settleable: false,
      status: 'expired_unrendered',
      prestadorId: origId,
      prestadorPayableMinor: 0,
      beneficiaryUnitAction: 'expirar',
    };
  }

  if (tipo === 'disputa') {
    return {
      ok: true,
      tipoExcepcion: tipo,
      settleable: false,
      status: alreadySettled ? 'hold_adjustment_pending' : 'en_disputa',
      prestadorId: origId,
      prestadorPayableMinor: 0,
      holdAmountMinor: basePrestadorMinor,
    };
  }

  return {
    ok: false,
    tipoExcepcion: tipo,
    code: 'unsupported_economic_exception',
    error: `Excepción económica no reconocida: ${tipo}`,
  };
}

/**
 * KH-11.9.05 — Elimina cualquier campo clínico/pedagógico antes de exponer partidas al área financiera.
 */
export function sanitizeSettlementLineForFinance(rawLine) {
  const input = rawLine && typeof rawLine === 'object' ? rawLine : {};
  const strippedSensitiveFields = [];
  const sanitized = {};

  for (const [k, v] of Object.entries(input)) {
    if (FORBIDDEN_FIELD_SET.has(k) || /^notas_/i.test(k) || /expediente/i.test(k)) {
      strippedSensitiveFields.push(k);
      continue;
    }
    sanitized[k] = v;
  }

  return { sanitized, strippedSensitiveFields };
}

/**
 * KH-11.9.05 — Consolida reporte de liquidaciones, devoluciones y ajustes verificando invariantes contables.
 */
export function reconcileFinanceReport({ items = [], refunds = [], adjustments = [] } = {}) {
  const errors = [];
  const safeItems = [];
  let netoTotalMinor = 0;
  let plataformaMinor = 0;
  let autorMinor = 0;
  let aliadoMinor = 0;
  let prestadorMinor = 0;

  for (let i = 0; i < (Array.isArray(items) ? items.length : 0); i += 1) {
    const { sanitized } = sanitizeSettlementLineForFinance(items[i]);
    const n = Number(sanitized.netoMinor ?? 0);
    const p = Number(sanitized.plataformaMinor ?? 0);
    const au = Number(sanitized.autorMinor ?? 0);
    const al = Number(sanitized.aliadoMinor ?? 0);
    const pr = Number(sanitized.prestadorMinor ?? 0);
    if (p + au + al + pr !== n) {
      errors.push(`descuadre_partida[${i}]:${p + au + al + pr}!=${n}`);
    }
    netoTotalMinor += n;
    plataformaMinor += p;
    autorMinor += au;
    aliadoMinor += al;
    prestadorMinor += pr;
    safeItems.push(sanitized);
  }

  const adjustmentsDeltaMinor = (Array.isArray(adjustments) ? adjustments : []).reduce(
    (acc, a) => acc + Number(a?.deltaNetoMinor ?? 0),
    0,
  );
  const refundsTotalMinor = (Array.isArray(refunds) ? refunds : []).reduce(
    (acc, r) => acc + Number(r?.requestedMinor ?? 0),
    0,
  );

  if (plataformaMinor + autorMinor + aliadoMinor + prestadorMinor !== netoTotalMinor) {
    errors.push('descuadre_total_roles_vs_neto');
  }

  return {
    reconciled: errors.length === 0,
    errors,
    itemCount: safeItems.length,
    totalsMinor: {
      netoItemsMinor: netoTotalMinor,
      plataformaMinor,
      autorMinor,
      aliadoMinor,
      prestadorMinor,
      adjustmentsDeltaMinor,
      netoConAjustesMinor: netoTotalMinor + adjustmentsDeltaMinor,
      refundsTotalMinor,
    },
    items: safeItems,
  };
}
