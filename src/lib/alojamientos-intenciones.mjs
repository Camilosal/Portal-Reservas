function nochesEntre(checkin, checkout) {
  if (typeof checkin !== 'string' || typeof checkout !== 'string') return 0;
  const validDate = (value) => /^\d{4}-\d{2}-\d{2}$/.test(value)
    && !Number.isNaN(Date.parse(value + 'T00:00:00Z'))
    && new Date(value + 'T00:00:00Z').toISOString().slice(0, 10) === value;
  if (!validDate(checkin) || !validDate(checkout)) return 0;
  return Math.max(0, Math.round((Date.parse(checkout + 'T00:00:00Z') - Date.parse(checkin + 'T00:00:00Z')) / 86_400_000));
}

export function resumirEstanciasPorIntencion(reservas) {
  const grupos = new Map();
  for (const reserva of reservas || []) {
    if (reserva?.recurso?.tipo !== 'propiedad_estancia') continue;
    const fechaBase = reserva.confirmada_en || reserva.fecha_reserva || reserva.createdAt || '';
    const mes = String(fechaBase).slice(0, 7);
    if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(mes)) continue;

    const intencion_slug = reserva.intencion_declarada_slug || 'sin_declarar';
    const key = mes + '|' + intencion_slug;
    if (!grupos.has(key)) {
      grupos.set(key, { mes, intencion_slug, total_reservas: 0, noches_reservadas: 0, total_bruto: 0 });
    }
    const fila = grupos.get(key);
    fila.total_reservas += 1;
    fila.total_bruto += Number(reserva.precio_total) || 0;

    const storedNights = Number(reserva.metadata?.noches);
    const nights = Number.isFinite(storedNights) && storedNights > 0
      ? storedNights
      : nochesEntre(String(reserva.fecha_reserva || ''), String(reserva.metadata?.fecha_checkout || ''));
    fila.noches_reservadas += nights;
  }
  return [...grupos.values()].sort((a, b) => a.mes.localeCompare(b.mes) || a.intencion_slug.localeCompare(b.intencion_slug));
}
