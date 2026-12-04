const MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

function validarFecha(value) {
  if (typeof value !== 'string' || !DATE_RE.test(value)) return false;
  const parsed = new Date(value + 'T00:00:00Z');
  return !Number.isNaN(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
}

export function moverMes(monthKey, delta) {
  if (typeof monthKey !== 'string' || !MONTH_RE.test(monthKey) || !Number.isInteger(delta)) {
    throw new Error('Mes de calendario no válido.');
  }
  const [year, month] = monthKey.split('-').map(Number);
  const next = new Date(Date.UTC(year, month - 1 + delta, 1));
  return next.getUTCFullYear() + '-' + String(next.getUTCMonth() + 1).padStart(2, '0');
}

/** Monday-first monthly calendar with inclusive owner-block ranges and optional guest reservations. */
export function calendarioMensual(monthKey, blocks = [], reservations = []) {
  if (typeof monthKey !== 'string' || !MONTH_RE.test(monthKey)) {
    throw new Error('Mes de calendario no válido.');
  }
  const [year, month] = monthKey.split('-').map(Number);
  const first = new Date(Date.UTC(year, month - 1, 1));
  const leading = (first.getUTCDay() + 6) % 7;
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const validBlocks = (Array.isArray(blocks) ? blocks : []).filter((block) =>
    validarFecha(block?.desde) && validarFecha(block?.hasta) && block.hasta >= block.desde
  );
  const validRes = (Array.isArray(reservations) ? reservations : []).filter((r) =>
    validarFecha(r?.checkin) && (!r?.checkout || validarFecha(r?.checkout))
  );
  const cells = Array(leading).fill(null);
  for (let day = 1; day <= daysInMonth; day += 1) {
    const date = year + '-' + String(month).padStart(2, '0') + '-' + String(day).padStart(2, '0');
    const blocked = validBlocks.some((block) => date >= block.desde && date <= block.hasta);
    const matchedRes = validRes.find((r) => {
      const out = r.checkout && r.checkout > r.checkin ? r.checkout : r.checkin;
      return date >= r.checkin && (r.checkout && r.checkout > r.checkin ? date < out : date === r.checkin);
    });
    const cell = { fecha: date, dia: day, bloqueado: blocked };
    if (matchedRes) {
      cell.reservado = true;
      cell.reservaInfo = {
        estado: matchedRes.estado || 'confirmada',
        personas: matchedRes.personas || null,
        intencion: matchedRes.intencion || null,
      };
    }
    cells.push(cell);
  }
  const totalCells = Math.ceil(cells.length / 7) * 7;
  while (cells.length < totalCells) cells.push(null);
  return cells;
}
