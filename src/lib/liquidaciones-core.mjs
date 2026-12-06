/**
 * Lógica pura compartida para cálculo de liquidaciones unificadas de aliados (KH-09.1):
 * combina reservas presenciales/experiencias y ventas/órdenes digitales por tasa base
 * del aliado o override opcional configurado en recurso-reservable / oferta-comercial.
 */

export function classifyReservationLineType(reserva) {
  const recurso = reserva?.recurso && typeof reserva.recurso === 'object' ? reserva.recurso : {};
  const tipo = String(recurso.tipo || '').trim().toLowerCase();
  const disp = String(recurso.tipo_disponibilidad || '').trim().toLowerCase();
  const hasDigitalFlag = Boolean(recurso?.metadata?.formacion_recurso_id && disp === 'inmediato');
  if (tipo === 'producto' || disp === 'inmediato' || hasDigitalFlag) {
    return 'orden_digital';
  }
  return 'reserva_presencial';
}

export function resolveEffectiveCommissionPct(recurso, defaultPct = 0) {
  const overrideRaw = recurso?.comision_override_pct;
  if (overrideRaw !== null && overrideRaw !== undefined && String(overrideRaw).trim() !== '') {
    const parsed = Number(overrideRaw);
    if (Number.isFinite(parsed) && parsed >= 0 && parsed <= 100) {
      return parsed;
    }
  }
  const base = Number(defaultPct);
  return Number.isFinite(base) && base >= 0 ? base : 0;
}

export function computePartnerLiquidationSummary({
  reservas = [],
  defaultCommissionPct = 0,
  filterRecursoSlug = '',
  fallbackPeriodo = '',
} = {}) {
  const groups = new Map();
  const cleanFilter = String(filterRecursoSlug || '').trim();
  const cleanFallbackPeriodo = String(fallbackPeriodo || '').trim();

  for (const r of Array.isArray(reservas) ? reservas : []) {
    if (!r || typeof r !== 'object') continue;
    const recursoSlug = String(r.recurso?.slug || '').trim();
    if (cleanFilter && recursoSlug !== cleanFilter) continue;

    const fechaBase = String(r.confirmada_en || r.fecha_reserva || r.createdAt || '');
    const mes = fechaBase.slice(0, 7) || cleanFallbackPeriodo;
    if (!mes) continue;

    const recursoId = String(r.recurso?.documentId || 'sin_recurso');
    const lineType = classifyReservationLineType(r);
    const pct = resolveEffectiveCommissionPct(r.recurso, defaultCommissionPct);
    const key = `${mes}|${recursoId}`;

    if (!groups.has(key)) {
      groups.set(key, {
        mes,
        recurso_id: recursoId,
        recurso_slug: recursoSlug || null,
        recurso_nombre: r.recurso?.nombre || '(sin recurso)',
        canal: lineType === 'orden_digital' ? 'digital' : 'presencial',
        comision_pct: pct,
        total_reservas: 0,
        total_reservas_presenciales: 0,
        total_ordenes: 0,
        total_bruto: 0,
        bruto_reservas: 0,
        bruto_ordenes: 0,
        comision: 0,
        neto: 0,
      });
    }

    const row = groups.get(key);
    const monto = Number(r.precio_total) || 0;
    const itemComision = Math.round(monto * pct) / 100;

    row.total_reservas += 1;
    row.total_bruto += monto;
    row.comision += itemComision;

    if (lineType === 'orden_digital') {
      row.total_ordenes += 1;
      row.bruto_ordenes += monto;
      if (row.total_reservas_presenciales > 0) row.canal = 'mixto';
    } else {
      row.total_reservas_presenciales += 1;
      row.bruto_reservas += monto;
      if (row.total_ordenes > 0) row.canal = 'mixto';
    }
  }

  const filas = [...groups.values()]
    .sort((a, b) => a.mes.localeCompare(b.mes) || a.recurso_nombre.localeCompare(b.recurso_nombre))
    .map((f) => ({
      ...f,
      comision: Math.round(f.comision * 100) / 100,
      neto: Math.round((f.total_bruto - f.comision) * 100) / 100,
    }));

  const totales = filas.reduce(
    (acc, f) => ({
      total_reservas: acc.total_reservas + f.total_reservas,
      total_reservas_presenciales: acc.total_reservas_presenciales + f.total_reservas_presenciales,
      total_ordenes: acc.total_ordenes + f.total_ordenes,
      total_bruto: acc.total_bruto + f.total_bruto,
      bruto_reservas: acc.bruto_reservas + f.bruto_reservas,
      bruto_ordenes: acc.bruto_ordenes + f.bruto_ordenes,
      comision: Math.round((acc.comision + f.comision) * 100) / 100,
      neto: Math.round((acc.neto + f.neto) * 100) / 100,
    }),
    {
      total_reservas: 0,
      total_reservas_presenciales: 0,
      total_ordenes: 0,
      total_bruto: 0,
      bruto_reservas: 0,
      bruto_ordenes: 0,
      comision: 0,
      neto: 0,
    },
  );

  return {
    comision_porcentaje: resolveEffectiveCommissionPct(null, defaultCommissionPct),
    filas,
    totales,
  };
}

/**
 * Excluye de la liquidación ordinaria las compras de acompañamiento prepagado KH-11 cuyo derecho
 * se liquida únicamente por prestación realizada (evita doble liquidación compra + sesión).
 */
export function excludeDeferredAcompanamientoPurchases(reservas = []) {
  const elegibles = [];
  const diferidas = [];

  for (const r of Array.isArray(reservas) ? reservas : []) {
    if (!r || typeof r !== 'object') continue;
    const isKh11Deferred =
      r?.metadata?.kh11_settlement_deferred === true ||
      r?.recurso?.metadata?.tipo_recurso_formacion === 'acompanamiento' ||
      r?.tipo_recurso === 'acompanamiento';

    if (isKh11Deferred && r.estado !== 'prestada') {
      diferidas.push(r);
      continue;
    }
    elegibles.push(r);
  }

  return { elegibles, diferidas };
}
