export const INTENCIONES_RESENA = Object.freeze([
  'desaparecer', 'pareja', 'naturaleza', 'experiencia',
  'celebrar', 'trabajar', 'explorar', 'probar_finca',
]);

export function normalizarSolicitudResena(input) {
  if (!input || typeof input !== 'object') return { error: 'La reseña no tiene un formato válido.' };
  const selected = Array.isArray(input.ideal_para) ? [...new Set(input.ideal_para)] : [];
  if (selected.length < 1 || selected.length > INTENCIONES_RESENA.length || selected.some((slug) => !INTENCIONES_RESENA.includes(slug))) {
    return { error: 'Elige al menos una opción válida para describir tu estadía.' };
  }
  if (!['si', 'parcialmente', 'no'].includes(input.cumplio_expectativa)) {
    return { error: 'Cuéntanos si la estadía cumplió tus expectativas.' };
  }
  const comentario = typeof input.comentario === 'string'
    ? input.comentario.replace(/<[^>]*>/g, '').trim().slice(0, 800) || null
    : null;
  return {
    value: {
      idealPara: selected,
      cumplioExpectativa: input.cumplio_expectativa,
      ...(comentario ? { comentario } : {}),
    },
  };
}
