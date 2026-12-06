const INACTIVE_INTERVAL_STATES = new Set(['cancelada', 'expirada', 'liberada', 'rechazada']);

function cleanStr(val) {
  return typeof val === 'string' ? val.trim() : val == null ? '' : String(val).trim();
}

function isHhmm(val) {
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(cleanStr(val));
}

export function isValidIanaTimeZone(tz) {
  const clean = cleanStr(tz);
  if (!clean) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: clean });
    return true;
  } catch {
    return false;
  }
}

export function validateProviderCapacityContract(contract) {
  if (contract === undefined || contract === null) {
    return { ok: true, errors: [], normalized: null };
  }
  if (typeof contract !== 'object' || Array.isArray(contract)) {
    return { ok: false, errors: ['capacidad_json debe ser un objeto JSON'], normalized: null };
  }

  const errors = [];
  const zonaHoraria = cleanStr(contract.zona_horaria || 'America/Bogota');
  if (!isValidIanaTimeZone(zonaHoraria)) {
    errors.push(`zona_horaria IANA inválida: ${zonaHoraria}`);
  }

  const bufferAntesMin = Number(contract.buffer_antes_min ?? 0);
  const bufferDespuesMin = Number(contract.buffer_despues_min ?? 0);
  const capacidadSimultanea = Number(contract.capacidad_simultanea ?? 1);

  if (!Number.isInteger(bufferAntesMin) || bufferAntesMin < 0 || bufferAntesMin > 240) {
    errors.push('buffer_antes_min debe ser entero entre 0 y 240');
  }
  if (!Number.isInteger(bufferDespuesMin) || bufferDespuesMin < 0 || bufferDespuesMin > 240) {
    errors.push('buffer_despues_min debe ser entero entre 0 y 240');
  }
  if (!Number.isInteger(capacidadSimultanea) || capacidadSimultanea < 1 || capacidadSimultanea > 50) {
    errors.push('capacidad_simultanea debe ser entero >= 1');
  }

  const bloques = [];
  if (contract.bloques_disponibilidad !== undefined && contract.bloques_disponibilidad !== null) {
    if (!Array.isArray(contract.bloques_disponibilidad)) {
      errors.push('bloques_disponibilidad debe ser un arreglo');
    } else {
      for (let i = 0; i < contract.bloques_disponibilidad.length; i++) {
        const b = contract.bloques_disponibilidad[i];
        const dia = Number(b?.dia_semana);
        const hi = cleanStr(b?.hora_inicio);
        const hf = cleanStr(b?.hora_fin);
        if (!Number.isInteger(dia) || dia < 1 || dia > 7) {
          errors.push(`bloques_disponibilidad[${i}].dia_semana debe estar entre 1 y 7`);
        }
        if (!isHhmm(hi) || !isHhmm(hf) || hi >= hf) {
          errors.push(`bloques_disponibilidad[${i}] requiere horas HH:MM con hora_fin > hora_inicio`);
        }
        bloques.push({ dia_semana: dia, hora_inicio: hi, hora_fin: hf });
      }
    }
  }

  const titularId = cleanStr(contract.titular_prestador_id);
  const sustitutos = [];
  if (contract.sustitutos_autorizados !== undefined && contract.sustitutos_autorizados !== null) {
    if (!Array.isArray(contract.sustitutos_autorizados)) {
      errors.push('sustitutos_autorizados debe ser un arreglo');
    } else {
      for (const s of contract.sustitutos_autorizados) {
        const cleanSub = cleanStr(s);
        if (!cleanSub) continue;
        if (titularId && cleanSub === titularId) {
          errors.push('Un prestador no puede figurar como su propio sustituto');
        }
        sustitutos.push(cleanSub);
      }
    }
  }

  return {
    ok: errors.length === 0,
    errors,
    normalized: {
      zona_horaria: zonaHoraria,
      buffer_antes_min: bufferAntesMin,
      buffer_despues_min: bufferDespuesMin,
      capacidad_simultanea: capacidadSimultanea,
      bloques_disponibilidad: bloques,
      sustitutos_autorizados: Array.from(new Set(sustitutos)),
    },
  };
}

export function checkProviderIntervalConflict({
  prestadorOperativoId,
  inicioIso,
  finIso,
  bufferAntesMin = 0,
  bufferDespuesMin = 0,
  existingIntervals = [],
  capacidadSimultanea = 1,
}) {
  const cleanPrestador = cleanStr(prestadorOperativoId);
  const startMs = Date.parse(cleanStr(inicioIso));
  const endMs = Date.parse(cleanStr(finIso));

  if (!cleanPrestador || !Number.isFinite(startMs) || !Number.isFinite(endMs) || endMs <= startMs) {
    return { valid: false, conflict: false, error: 'prestadorOperativoId e intervalo válido requeridos', conflicts: [] };
  }

  const winStart = startMs - Math.max(0, Number(bufferAntesMin || 0)) * 60_000;
  const winEnd = endMs + Math.max(0, Number(bufferDespuesMin || 0)) * 60_000;
  const conflicts = [];

  for (const item of Array.isArray(existingIntervals) ? existingIntervals : []) {
    if (!item || cleanStr(item.prestador_operativo_id) !== cleanPrestador) continue;
    const st = cleanStr(item.estado || 'confirmada').toLowerCase();
    if (INACTIVE_INTERVAL_STATES.has(st)) continue;

    const exStart = Date.parse(cleanStr(item.inicio_iso));
    const exEnd = Date.parse(cleanStr(item.fin_iso));
    if (!Number.isFinite(exStart) || !Number.isFinite(exEnd)) continue;

    const exWinStart = exStart - Math.max(0, Number(item.buffer_antes_min || 0)) * 60_000;
    const exWinEnd = exEnd + Math.max(0, Number(item.buffer_despues_min || 0)) * 60_000;

    if (winStart < exWinEnd && winEnd > exWinStart) {
      conflicts.push(item);
    }
  }

  const cap = Math.max(1, Number(capacidadSimultanea || 1));
  return {
    valid: true,
    conflict: conflicts.length >= cap,
    overlappingCount: conflicts.length,
    conflicts,
  };
}

/**
 * Resuelve la identidad operativa del prestador desde metadata sincronizada o relación de aliado,
 * distinguiendo el SKU comercial del recurso de la persona prestadora.
 */
export function resolveProviderIdentityForResource(recurso) {
  const meta = recurso?.metadata && typeof recurso.metadata === 'object' ? recurso.metadata : {};
  const prestadorOperativoId =
    cleanStr(meta.prestador_operativo_id) ||
    cleanStr(meta.prestador_id) ||
    null;
  const aliadoId = cleanStr(recurso?.aliado?.documentId || recurso?.aliado_document_id) || null;
  return {
    prestadorOperativoId,
    aliadoId,
    recursoSlug: cleanStr(recurso?.slug) || null,
  };
}
