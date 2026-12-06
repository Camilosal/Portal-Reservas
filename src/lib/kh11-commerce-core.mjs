import { createHash, createHmac, timingSafeEqual } from 'node:crypto';

export const KH11_QUOTE_SCHEMA_VERSION = 'kh11.quote.v1';
export const KH11_EVENT_SCHEMA_VERSION = 'kh11.event.v2';
export const KH11_COMPONENT_TYPES = ['contenido', 'acompanamiento', 'edicion', 'paquete'];

export function isKh11FlagEnabled(flagName, env = process.env) {
  const key = String(flagName || '').trim();
  if (!key || !env || typeof env !== 'object') return false;
  return String(env[key] || '').trim().toLowerCase() === 'true';
}

function isNonNegativeInt(val) {
  return typeof val === 'number' && Number.isInteger(val) && val >= 0;
}

function isPositiveInt(val) {
  return typeof val === 'number' && Number.isInteger(val) && val >= 1;
}

export function validateAndPriceComponents(rawComponents = []) {
  if (!Array.isArray(rawComponents) || rawComponents.length === 0) {
    return { ok: false, errors: ['Se requiere al menos un componente por línea.'], components: [], totalMinor: 0 };
  }

  const errors = [];
  const components = [];
  let totalMinor = 0;

  for (let i = 0; i < rawComponents.length; i++) {
    const raw = rawComponents[i];
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push(`componente[${i}] debe ser un objeto.`);
      continue;
    }

    const componenteId = String(raw.componente_id || '').trim();
    const tipoComponente = String(raw.tipo_componente || '').trim();
    const recursoId = String(raw.recurso_id || '').trim();
    const versionId = String(raw.version_id || '').trim();
    const skuId = String(raw.sku_id || '').trim();
    const skuRevision = Number(raw.sku_revision ?? 1);
    const beneficiarioSubjectKey = String(raw.beneficiario_subject_key || '').trim();
    const cantidadComercial = Number(raw.cantidad_comercial ?? 1);
    const participantes = Number(raw.participantes ?? 1);
    const unidadesPrestacion = Number(raw.unidades_prestacion ?? 0);
    const precioUnitarioMinor = Number(raw.precio_unitario_minor);
    const descuentoMinor = Number(raw.descuento_minor ?? 0);
    const impuestoMinor = Number(raw.impuesto_minor ?? 0);
    const autorizadoMontoCero = raw.autorizado_monto_cero === true;

    if (!componenteId) errors.push(`componente[${i}].componente_id requerido`);
    if (!KH11_COMPONENT_TYPES.includes(tipoComponente)) {
      errors.push(`componente[${i}].tipo_componente inválido: ${tipoComponente}`);
    }
    if (!recursoId) errors.push(`componente[${i}].recurso_id requerido`);
    if (!versionId) errors.push(`componente[${i}].version_id requerido`);
    if (!skuId) errors.push(`componente[${i}].sku_id requerido`);
    if (!isPositiveInt(skuRevision)) errors.push(`componente[${i}].sku_revision debe ser entero >= 1`);
    if (!beneficiarioSubjectKey) errors.push(`componente[${i}].beneficiario_subject_key requerido`);
    if (!isPositiveInt(cantidadComercial)) errors.push(`componente[${i}].cantidad_comercial debe ser entero >= 1`);
    if (!isPositiveInt(participantes)) errors.push(`componente[${i}].participantes debe ser entero >= 1`);
    if (!isNonNegativeInt(unidadesPrestacion)) errors.push(`componente[${i}].unidades_prestacion debe ser entero >= 0`);
    if (!isNonNegativeInt(precioUnitarioMinor)) errors.push(`componente[${i}].precio_unitario_minor debe ser entero >= 0`);
    if (!isNonNegativeInt(descuentoMinor)) errors.push(`componente[${i}].descuento_minor debe ser entero >= 0`);
    if (!isNonNegativeInt(impuestoMinor)) errors.push(`componente[${i}].impuesto_minor debe ser entero >= 0`);

    if (isPositiveInt(cantidadComercial) && isNonNegativeInt(precioUnitarioMinor) && isNonNegativeInt(descuentoMinor) && isNonNegativeInt(impuestoMinor)) {
      const subtotalMinor = precioUnitarioMinor * cantidadComercial;
      if (descuentoMinor > subtotalMinor) {
        errors.push(`componente[${i}].descuento_minor excede subtotal_minor`);
      } else {
        const compTotalMinor = subtotalMinor - descuentoMinor + impuestoMinor;
        if (compTotalMinor === 0 && !autorizadoMontoCero) {
          errors.push(`componente[${i}] con importe cero requiere autorizado_monto_cero=true`);
        }
        totalMinor += compTotalMinor;
        components.push({
          componente_id: componenteId,
          tipo_componente: tipoComponente,
          recurso_id: recursoId,
          ...(raw.recurso_slug ? { recurso_slug: String(raw.recurso_slug).trim() } : {}),
          version_id: versionId,
          sku_id: skuId,
          sku_revision: skuRevision,
          beneficiario_subject_key: beneficiarioSubjectKey,
          cantidad_comercial: cantidadComercial,
          participantes,
          unidades_prestacion: unidadesPrestacion,
          precio_unitario_minor: precioUnitarioMinor,
          subtotal_minor: subtotalMinor,
          descuento_minor: descuentoMinor,
          impuesto_minor: impuestoMinor,
          total_minor: compTotalMinor,
          autorizado_monto_cero: autorizadoMontoCero,
          ...(raw.condiciones_ref ? { condiciones_ref: String(raw.condiciones_ref).trim() } : {}),
        });
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    components,
    totalMinor,
  };
}

export function canonicalizeJson(value) {
  if (value === null || typeof value !== 'object') {
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    return `[${value.map((item) => canonicalizeJson(item)).join(',')}]`;
  }
  const keys = Object.keys(value)
    .filter((k) => value[k] !== undefined)
    .sort();
  return `{${keys.map((k) => `${JSON.stringify(k)}:${canonicalizeJson(value[k])}`).join(',')}}`;
}

export function buildAcquisitionQuoteSnapshot({
  snapshotId,
  issuedAt = new Date().toISOString(),
  expiresAt,
  moneda = 'COP',
  emisor = 'formacion',
  destino = 'reservas',
  lineas = [],
  politicasRef = null,
  atribucionRef = null,
}) {
  const cleanSnapId = String(snapshotId || '').trim();
  const cleanMoneda = String(moneda || 'COP').trim().toUpperCase();
  const cleanIssued = String(issuedAt || '').trim();
  const cleanExpires = String(expiresAt || '').trim();

  const errors = [];
  if (!cleanSnapId) errors.push('snapshot_id requerido');
  if (!cleanIssued || !Number.isFinite(Date.parse(cleanIssued))) errors.push('issued_at inválido');
  if (!cleanExpires || !Number.isFinite(Date.parse(cleanExpires))) errors.push('expires_at inválido');
  if (cleanMoneda !== 'COP') errors.push(`moneda no soportada en v1: ${cleanMoneda}`);
  if (!Array.isArray(lineas) || lineas.length === 0) errors.push('lineas debe contener al menos una línea');

  const seenTriples = new Set();
  const normalizedLines = [];
  let subtotalMinor = 0;
  let descuentoMinor = 0;
  let impuestoMinor = 0;
  let totalMinor = 0;

  for (let idx = 0; idx < (Array.isArray(lineas) ? lineas.length : 0); idx++) {
    const line = lineas[idx];
    const lineaId = String(line?.linea_id || '').trim();
    if (!lineaId) {
      errors.push(`linea[${idx}].linea_id requerido`);
      continue;
    }
    const priced = validateAndPriceComponents(line?.componentes || []);
    if (!priced.ok) {
      errors.push(...priced.errors.map((e) => `linea[${idx}].${e}`));
      continue;
    }

    let lineSubtotal = 0;
    let lineDiscount = 0;
    let lineTax = 0;
    let lineTotal = 0;

    for (const comp of priced.components) {
      const triple = `${lineaId}::${comp.componente_id}::${comp.beneficiario_subject_key}`;
      if (seenTriples.has(triple)) {
        errors.push(`Identidad duplicada en snapshot: ${triple}`);
      } else {
        seenTriples.add(triple);
      }
      lineSubtotal += comp.subtotal_minor;
      lineDiscount += comp.descuento_minor;
      lineTax += comp.impuesto_minor;
      lineTotal += comp.total_minor;
    }

    subtotalMinor += lineSubtotal;
    descuentoMinor += lineDiscount;
    impuestoMinor += lineTax;
    totalMinor += lineTotal;

    normalizedLines.push({
      linea_id: lineaId,
      ...(line?.oferta_codigo ? { oferta_codigo: String(line.oferta_codigo).trim() } : {}),
      ...(line?.titulo ? { titulo: String(line.titulo).trim() } : {}),
      componentes: priced.components,
      subtotal_minor: lineSubtotal,
      descuento_minor: lineDiscount,
      impuesto_minor: lineTax,
      total_minor: lineTotal,
    });
  }

  if (errors.length > 0) {
    return { ok: false, errors, snapshot: null };
  }

  return {
    ok: true,
    errors: [],
    snapshot: {
      schema_version: KH11_QUOTE_SCHEMA_VERSION,
      snapshot_id: cleanSnapId,
      emisor: String(emisor || 'formacion').trim(),
      destino: String(destino || 'reservas').trim(),
      issued_at: cleanIssued,
      expires_at: cleanExpires,
      moneda: cleanMoneda,
      lineas: normalizedLines,
      subtotal_minor: subtotalMinor,
      descuento_minor: descuentoMinor,
      impuesto_minor: impuestoMinor,
      total_minor: totalMinor,
      politicas_ref: politicasRef || null,
      atribucion_ref: atribucionRef || null,
    },
  };
}

export function signAcquisitionSnapshot(snapshot, secret) {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) throw new Error('Secreto HMAC requerido para firmar snapshot');
  if (!snapshot || typeof snapshot !== 'object') throw new Error('Snapshot requerido');
  const { firma: _ignoredSig, firma_alg: _ignoredAlg, ...unsigned } = snapshot;
  const canonical = canonicalizeJson(unsigned);
  const digest = createHash('sha256').update(canonical, 'utf8').digest('hex');
  const firma = createHmac('sha256', cleanSecret).update(digest, 'utf8').digest('hex');
  return {
    ...unsigned,
    firma_alg: 'hmac-sha256',
    firma,
  };
}

export function verifyAcquisitionSnapshot(
  signedSnapshot,
  {
    secret,
    expectedEmisor = 'formacion',
    expectedDestino = 'reservas',
    now = new Date(),
  } = {},
) {
  const cleanSecret = String(secret || '').trim();
  if (!cleanSecret) return { ok: false, code: 'missing_secret', error: 'Secreto de verificación faltante' };
  if (!signedSnapshot || typeof signedSnapshot !== 'object' || Array.isArray(signedSnapshot)) {
    return { ok: false, code: 'invalid_snapshot', error: 'Snapshot inválido' };
  }

  if (signedSnapshot.schema_version !== KH11_QUOTE_SCHEMA_VERSION) {
    return { ok: false, code: 'unsupported_schema_version', error: 'Versión de esquema de snapshot no soportada' };
  }
  if (expectedEmisor && signedSnapshot.emisor !== expectedEmisor) {
    return { ok: false, code: 'invalid_emisor', error: 'Emisor de snapshot no autorizado' };
  }
  if (expectedDestino && signedSnapshot.destino !== expectedDestino) {
    return { ok: false, code: 'invalid_destino', error: 'Destino de snapshot no coincide' };
  }
  if (signedSnapshot.firma_alg !== 'hmac-sha256' || typeof signedSnapshot.firma !== 'string' || !signedSnapshot.firma.trim()) {
    return { ok: false, code: 'missing_signature', error: 'Firma del snapshot ausente' };
  }

  const nowMs = now instanceof Date ? now.getTime() : new Date(now).getTime();
  const expMs = Date.parse(String(signedSnapshot.expires_at || ''));
  if (!Number.isFinite(expMs) || expMs <= nowMs) {
    return { ok: false, code: 'snapshot_expired', error: 'La cotización firmada ha expirado' };
  }

  const { firma, firma_alg: _alg, ...unsigned } = signedSnapshot;
  const canonical = canonicalizeJson(unsigned);
  const digest = createHash('sha256').update(canonical, 'utf8').digest('hex');
  const expectedSig = createHmac('sha256', cleanSecret).update(digest, 'utf8').digest('hex');
  const providedSig = String(firma).trim().toLowerCase();

  if (providedSig.length !== expectedSig.length) {
    return { ok: false, code: 'signature_mismatch', error: 'Firma del snapshot inválida' };
  }
  if (!timingSafeEqual(Buffer.from(providedSig, 'utf8'), Buffer.from(expectedSig, 'utf8'))) {
    return { ok: false, code: 'signature_mismatch', error: 'Firma del snapshot inválida' };
  }

  const rebuilt = buildAcquisitionQuoteSnapshot({
    snapshotId: signedSnapshot.snapshot_id,
    issuedAt: signedSnapshot.issued_at,
    expiresAt: signedSnapshot.expires_at,
    moneda: signedSnapshot.moneda,
    emisor: signedSnapshot.emisor,
    destino: signedSnapshot.destino,
    lineas: signedSnapshot.lineas,
    politicasRef: signedSnapshot.politicas_ref,
    atribucionRef: signedSnapshot.atribucion_ref,
  });

  if (!rebuilt.ok || !rebuilt.snapshot) {
    return {
      ok: false,
      code: 'snapshot_integrity_error',
      error: `Snapshot inconsistente: ${rebuilt.errors.join('; ')}`,
    };
  }

  if (
    rebuilt.snapshot.subtotal_minor !== signedSnapshot.subtotal_minor ||
    rebuilt.snapshot.descuento_minor !== signedSnapshot.descuento_minor ||
    rebuilt.snapshot.impuesto_minor !== signedSnapshot.impuesto_minor ||
    rebuilt.snapshot.total_minor !== signedSnapshot.total_minor
  ) {
    return {
      ok: false,
      code: 'snapshot_total_mismatch',
      error: 'Los totales del snapshot no coinciden con la suma verificada de sus componentes',
    };
  }

  return {
    ok: true,
    snapshot: signedSnapshot,
  };
}
