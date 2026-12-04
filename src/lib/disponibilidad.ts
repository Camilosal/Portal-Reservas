import { strapiFetch, strapiCreate, strapiUpdate, invalidateCache } from './strapi';
import { getRedis } from './redis';
import { randomUUID } from 'node:crypto';

export interface ConfigDisponibilidad {
  dias_semana: number[];
  hora_apertura: string;
  hora_cierre: string;
  horarios_por_dia?: Record<string, { hora_apertura: string; hora_cierre: string }>;
  duracion_slot_minutos: number;
  intervalo_entre_slots_minutos: number;
  capacidad_por_slot: number;
  anticipacion_minima_horas: number;
  max_reservas_por_cliente: number;
  fecha_desde?: string;
  fecha_hasta?: string;
  bloqueos: Array<{ fecha: string; motivo: string }>;
}

export interface SlotDisponible {
  documentId: string;
  fecha: string;
  hora_inicio: string;
  hora_fin: string;
  capacidad_total: number;
  capacidad_disponible: number;
  precio_override: number | null;
}

const DEFAULT_CONFIG: ConfigDisponibilidad = {
  dias_semana: [1, 2, 3, 4, 5, 6],
  hora_apertura: '06:00',
  hora_cierre: '18:00',
  duracion_slot_minutos: 240,
  intervalo_entre_slots_minutos: 30,
  capacidad_por_slot: 8,
  anticipacion_minima_horas: 24,
  max_reservas_por_cliente: 3,
  bloqueos: [],
};

const LIBERAR_LOCK_SLOT_SCRIPT = `
  if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
  end
  return 0
`;

const GENERATION_LOCK_WAIT_ATTEMPTS = 300;

async function withResourceGenerationLock<T>(
  recursoDocumentId: string,
  action: () => Promise<T>,
): Promise<T> {
  const redis = getRedis();
  if (!redis) return action();

  const lockKey = `lock:genslots:${recursoDocumentId}`;
  const lockToken = randomUUID();
  let lockAdquirido = false;

  for (let intento = 0; intento < GENERATION_LOCK_WAIT_ATTEMPTS; intento++) {
    const acquired = await redis.set(lockKey, lockToken, 'EX', 120, 'NX');
    if (acquired) {
      lockAdquirido = true;
      break;
    }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }

  if (!lockAdquirido) {
    throw new Error('Las franjas de este producto se están actualizando. Intenta de nuevo.');
  }

  try {
    return await action();
  } finally {
    await redis.eval(LIBERAR_LOCK_SLOT_SCRIPT, 1, lockKey, lockToken).catch(() => {});
  }
}

async function listResourceSlots(
  recursoDocumentId: string,
  desde: string,
  hasta: string,
): Promise<Array<{ fecha: string; hora_inicio: string }>> {
  const slots: Array<{ fecha: string; hora_inicio: string }> = [];
  for (let page = 1; page <= 20; page++) {
    const response = await strapiFetch<{ fecha: string; hora_inicio: string }>('disponibilidades', {
      filters: {
        recurso: { documentId: { $eq: recursoDocumentId } },
        fecha: { $gte: desde, $lte: hasta },
      },
      fields: ['fecha', 'hora_inicio'],
      pagination: { page, pageSize: 100 },
    });
    slots.push(...(response.data || []));
    if ((response.data || []).length < 100) break;
  }
  return slots;
}

function slotKey(fecha: string, horaInicio: string): string {
  return `${fecha}|${String(horaInicio).slice(0, 5)}`;
}

async function invalidarCacheDisponibilidad(recursoSlug?: string): Promise<void> {
  await invalidateCache(recursoSlug ? `disp:${recursoSlug}:` : 'disp:');
}

export function parseConfig(raw: unknown): ConfigDisponibilidad {
  if (!raw || typeof raw !== 'object') return DEFAULT_CONFIG;
  return { ...DEFAULT_CONFIG, ...(raw as Partial<ConfigDisponibilidad>) };
}

function addMinutes(time: string, minutes: number): string {
  const [h, m] = time.split(':').map(Number);
  const total = h * 60 + m + minutes;
  const newH = Math.floor(total / 60) % 24;
  const newM = total % 60;
  return `${String(newH).padStart(2, '0')}:${String(newM).padStart(2, '0')}`;
}

function timeToMinutes(time: string): number {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

/** Las columnas time de Strapi v5 exigen formato HH:mm:ss.SSS. */
function toTimeDb(hhmm: string): string {
  return hhmm.length === 5 ? `${hhmm}:00.000` : hhmm;
}

const BOGOTA_YMD_FMT = new Intl.DateTimeFormat('en-CA', {
  timeZone: 'America/Bogota',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
});

function todayYmdBogota(): string {
  return BOGOTA_YMD_FMT.format(new Date());
}

function addDaysYmd(ymd: string, days: number): string {
  const d = new Date(`${ymd}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

function isFechaAllowedByConfig(fecha: string, config: ConfigDisponibilidad): boolean {
  if (config.fecha_desde && fecha < config.fecha_desde) return false;
  if (config.fecha_hasta && fecha > config.fecha_hasta) return false;
  const dayOfWeek = new Date(fecha + 'T12:00:00Z').getUTCDay();
  const isoDay = dayOfWeek === 0 ? 7 : dayOfWeek;
  if (!config.dias_semana.includes(isoDay)) return false;
  if (config.bloqueos.some((b) => b.fecha === fecha)) return false;
  return true;
}

export function generateSlotsForDate(
  fecha: string,
  config: ConfigDisponibilidad
): Array<{ hora_inicio: string; hora_fin: string }> {
  if (config.fecha_desde && fecha < config.fecha_desde) return [];
  if (config.fecha_hasta && fecha > config.fecha_hasta) return [];

  const dayOfWeek = new Date(fecha + 'T12:00:00').getDay();
  const isoDay = dayOfWeek === 0 ? 7 : dayOfWeek;

  if (!config.dias_semana.includes(isoDay)) return [];

  const isBlocked = config.bloqueos.some((b) => b.fecha === fecha);
  if (isBlocked) return [];

  const slots: Array<{ hora_inicio: string; hora_fin: string }> = [];
  const horarioDia = config.horarios_por_dia?.[String(isoDay)];
  let current = horarioDia?.hora_apertura || config.hora_apertura;
  const cierre = horarioDia?.hora_cierre || config.hora_cierre;

  while (timeToMinutes(current) + config.duracion_slot_minutos <= timeToMinutes(cierre)) {
    const fin = addMinutes(current, config.duracion_slot_minutos);
    slots.push({ hora_inicio: toTimeDb(current), hora_fin: toTimeDb(fin) });
    current = addMinutes(current, config.duracion_slot_minutos + config.intervalo_entre_slots_minutos);
  }

  return slots;
}

export async function generateSlotsForResource(
  recursoDocumentId: string,
  config: ConfigDisponibilidad,
  diasAdelante = 30
): Promise<number> {
  const hoyYmd = todayYmdBogota();
  let effectiveDays = diasAdelante;
  if (config.fecha_hasta && /^\d{4}-\d{2}-\d{2}$/.test(config.fecha_hasta)) {
    const targetMs = new Date(`${config.fecha_hasta}T23:59:59-05:00`).getTime();
    const hoyMs = new Date(`${hoyYmd}T00:00:00-05:00`).getTime();
    const diffDays = Math.ceil((targetMs - hoyMs) / 86_400_000);
    if (Number.isFinite(diffDays) && diffDays > effectiveDays) {
      effectiveDays = Math.min(120, diffDays);
    }
  }
  const fechas: string[] = [];
  for (let i = 1; i <= effectiveDays; i++) {
    const ymd = addDaysYmd(hoyYmd, i);
    if (config.fecha_desde && ymd < config.fecha_desde) continue;
    if (config.fecha_hasta && ymd > config.fecha_hasta) continue;
    fechas.push(ymd);
  }
  if (!fechas.length) return 0;

  return withResourceGenerationLock(recursoDocumentId, async () => {
    const existentes = await listResourceSlots(recursoDocumentId, fechas[0], fechas[fechas.length - 1]);
    const clavesExistentes = new Set(existentes.map((slot) => slotKey(slot.fecha, slot.hora_inicio)));
    let creados = 0;

    for (const fecha of fechas) {
      for (const slot of generateSlotsForDate(fecha, config)) {
        const clave = slotKey(fecha, slot.hora_inicio);
        if (clavesExistentes.has(clave)) continue;

        await strapiCreate('disponibilidades', {
          recurso: recursoDocumentId,
          fecha,
          hora_inicio: slot.hora_inicio,
          hora_fin: slot.hora_fin,
          capacidad_total: config.capacidad_por_slot,
          capacidad_ocupada: 0,
          estado: 'abierto',
        });
        clavesExistentes.add(clave);
        creados++;
      }
    }

    return creados;
  });
}

/**
 * Genera los slots iniciales (30 días) de un recurso slot_horario con config,
 * completa únicamente las franjas faltantes de los siguientes 30 días. Usado
 * por el sync de marcas y por la aprobación de recursos de aliados.
 */
export async function generarSlotsIniciales(recurso: any): Promise<number> {
  if (recurso?.tipo_disponibilidad !== 'slot_horario' || !recurso.config_disponibilidad) return 0;
  const config = parseConfig(recurso.config_disponibilidad);
  return generateSlotsForResource(recurso.documentId, config, 30);
}

/**
 * Self-healing de slots para recursos slot_horario: si el rango no tiene
 * registros o franjas faltantes, las crea según la config del recurso. Conserva
 * las franjas existentes (incluidos bloqueos y cupos ocupados) y serializa la
 * generación por recurso con Redis.
 */
export async function asegurarSlots(
  recursoSlug: string,
  desde: string,
  hasta: string
): Promise<number> {
  const recursoRes = await strapiFetch<Record<string, unknown>>('recursos-reservables', {
    filters: { slug: { $eq: recursoSlug } },
  });
  if (!recursoRes.data.length) return 0;

  const recurso: any = recursoRes.data[0];
  if (recurso.tipo_disponibilidad !== 'slot_horario' || !recurso.config_disponibilidad) return 0;

  return withResourceGenerationLock(recurso.documentId, async () => {
    const existentes = await listResourceSlots(recurso.documentId, desde, hasta);
    const clavesExistentes = new Set(existentes.map((slot) => slotKey(slot.fecha, slot.hora_inicio)));
    const config = parseConfig(recurso.config_disponibilidad);
    let creados = 0;

    const cursor = new Date(desde + 'T12:00:00');
    const fin = new Date(hasta + 'T12:00:00');
    while (cursor <= fin) {
      const fecha = fmtFecha(cursor);
      cursor.setDate(cursor.getDate() + 1);

      for (const slot of generateSlotsForDate(fecha, config)) {
        const clave = slotKey(fecha, slot.hora_inicio);
        if (clavesExistentes.has(clave)) continue;

        await strapiCreate('disponibilidades', {
          recurso: recurso.documentId,
          fecha,
          hora_inicio: slot.hora_inicio,
          hora_fin: slot.hora_fin,
          capacidad_total: config.capacidad_por_slot,
          capacidad_ocupada: 0,
          estado: 'abierto',
        });
        clavesExistentes.add(clave);
        creados++;
      }
    }

    return creados;
  });
}

/**
 * Reconcilia los slots futuros de un recurso `slot_horario` después de actualizar su config:
 * cierra slots futuros con `capacidad_ocupada === 0` que hayan quedado fuera de ventana/días/bloqueos,
 * preservando slots con reservas existentes e invalidando caché `disp:<slug>:`.
 */
export async function reconciliarSlotsRecurso(
  recursoDocumentId: string,
  recursoSlug: string,
  config: ConfigDisponibilidad,
): Promise<number> {
  if (!recursoDocumentId) return 0;

  const cerrados = await withResourceGenerationLock(recursoDocumentId, async () => {
    let closedCount = 0;
    for (let page = 1; page <= 20; page++) {
      const existing = await strapiFetch<{
        documentId: string;
        fecha: string;
        hora_inicio: string;
        capacidad_ocupada?: number;
        estado?: string;
      }>('disponibilidades', {
        filters: {
          recurso: { documentId: { $eq: recursoDocumentId } },
          estado: { $eq: 'abierto' },
        },
        fields: ['documentId', 'fecha', 'hora_inicio', 'capacidad_ocupada', 'estado'],
        pagination: { page, pageSize: 100 },
      });

      const rows = existing.data || [];
      for (const row of rows) {
        if ((row.capacidad_ocupada ?? 0) > 0) continue;
        if (isFechaAllowedByConfig(row.fecha, config)) continue;
        await strapiUpdate('disponibilidades', row.documentId, {
          estado: 'cancelado',
          notas: 'Cerrado automáticamente por actualización de agenda/cohorte',
        });
        closedCount++;
      }

      if (rows.length < 100) break;
    }
    return closedCount;
  });

  if (recursoSlug) {
    await invalidarCacheDisponibilidad(recursoSlug);
  }
  return cerrados;
}

export async function getSlotsDisponibles(
  recursoSlug: string,
  desde: string,
  hasta: string
): Promise<SlotDisponible[]> {
  const redis = getRedis();
  const cacheKey = `strapi:disp:${recursoSlug}:${desde}:${hasta}`;

  if (redis) {
    const cached = await redis.get(cacheKey);
    if (cached) return JSON.parse(cached);
  }

  const recursoRes = await strapiFetch<Record<string, any>>('recursos-reservables', {
    filters: { slug: { $eq: recursoSlug } },
    fields: ['documentId', 'slug', 'activo', 'estado_publicacion', 'tipo_disponibilidad', 'config_disponibilidad'],
    pagination: { pageSize: 1 },
  });
  const recurso = recursoRes.data?.[0];
  if (!recurso || recurso.activo === false || (recurso.estado_publicacion && recurso.estado_publicacion !== 'publicado')) {
    return [];
  }

  const effectiveConfig =
    recurso.tipo_disponibilidad === 'slot_horario' && recurso.config_disponibilidad
      ? parseConfig(recurso.config_disponibilidad)
      : null;

  const queryOpts = {
    filters: {
      recurso: { slug: { $eq: recursoSlug } },
      fecha: { $gte: desde, $lte: hasta },
      estado: { $eq: 'abierto' },
    },
    sort: ['fecha:asc', 'hora_inicio:asc'],
    pagination: { pageSize: 100 },
  };

  // Sin cacheKey en strapiFetch: la clave strapi:disp:* la gestiona esta
  // función con la forma de array filtrado (evita colisión de formas).
  let response = await strapiFetch<Record<string, unknown>>('disponibilidades', queryOpts);

  // Self-healing: recursos slot_horario sin slots (ej. sincronizados antes
  // del relleno automático) — generar al vuelo y re-consultar.
  if (!response.data.length) {
    const generados = await asegurarSlots(recursoSlug, desde, hasta);
    if (generados > 0) {
      response = await strapiFetch<Record<string, unknown>>('disponibilidades', queryOpts);
    }
  }

  const slots: SlotDisponible[] = response.data
    .filter((d: any) => {
      if ((d.capacidad_ocupada ?? 0) >= (d.capacidad_total ?? 1)) return false;
      if (effectiveConfig && !isFechaAllowedByConfig(d.fecha, effectiveConfig)) return false;
      return true;
    })
    .map((d: any) => ({
      documentId: d.documentId,
      fecha: d.fecha,
      hora_inicio: d.hora_inicio,
      hora_fin: d.hora_fin,
      capacidad_total: d.capacidad_total,
      capacidad_disponible: (d.capacidad_total ?? 1) - (d.capacidad_ocupada ?? 0),
      precio_override: d.precio_override ?? null,
    }));

  // Solo cachear resultados con datos: un vacío no debe ocultar slots
  // recién generados por otra petición.
  if (redis && slots.length > 0) {
    await redis.set(cacheKey, JSON.stringify(slots), 'EX', 60);
  }

  return slots;
}

export async function ocuparSlot(
  disponibilidadDocumentId: string,
  cantidadPersonas: number,
  exigirLockRedis = false,
  recursoSlugEsperado?: string,
): Promise<boolean> {
  let redis: ReturnType<typeof getRedis>;
  try {
    redis = getRedis();
  } catch {
    redis = null;
  }
  if (exigirLockRedis && !redis) throw new Error('Redis no está disponible para reservar esta franja.');

  const lockKey = `lock:disp:${disponibilidadDocumentId}`;
  const lockToken = randomUUID();

  if (redis) {
    const acquired = await redis.set(lockKey, lockToken, 'EX', 120, 'NX');
    if (!acquired) {
      throw new Error('Slot is being processed by another request');
    }
  }

  try {
    const filters: Record<string, unknown> = {
      documentId: { $eq: disponibilidadDocumentId },
    };
    if (recursoSlugEsperado) filters.recurso = { slug: { $eq: recursoSlugEsperado } };

    const response = await strapiFetch<Record<string, unknown>>('disponibilidades', {
      filters,
      populate: ['recurso'],
    });

    if (!response.data.length) {
      if (recursoSlugEsperado) return false;
      throw new Error('Disponibilidad not found');
    }

    const disp: any = response.data[0];
    const disponible = (disp.capacidad_total ?? 1) - (disp.capacidad_ocupada ?? 0);

    if (cantidadPersonas > disponible) {
      return false;
    }

    const nuevaOcupada = (disp.capacidad_ocupada ?? 0) + cantidadPersonas;
    const nuevoEstado = nuevaOcupada >= (disp.capacidad_total ?? 1) ? 'agotado' : 'abierto';

    await strapiUpdate('disponibilidades', disponibilidadDocumentId, {
      capacidad_ocupada: nuevaOcupada,
      estado: nuevoEstado,
    });
    await invalidarCacheDisponibilidad(recursoSlugEsperado || disp.recurso?.slug);

    return true;
  } finally {
    if (redis) {
      await redis.eval(LIBERAR_LOCK_SLOT_SCRIPT, 1, lockKey, lockToken).catch(() => {});
    }
  }
}

function fechaEnBogota(now: Date): string {
  const parts = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'America/Bogota',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(now);
  const get = (type: string) => parts.find((part) => part.type === type)?.value || '';
  return `${get('year')}-${get('month')}-${get('day')}`;
}

function sumarDias(fecha: string, dias: number): string {
  const [year, month, day] = fecha.split('-').map(Number);
  const date = new Date(Date.UTC(year, month - 1, day + dias));
  return date.toISOString().slice(0, 10);
}

/**
 * Reserva la primera franja futura con capacidad para este producto.
 * La fecha y hora se interpretan en la zona horaria de Café Iwagé (Ibagué).
 */
export async function ocuparSiguienteSlot(
  recursoSlug: string,
  cantidad: number,
  ahora = new Date(),
): Promise<SlotDisponible | null> {
  if (!Number.isInteger(cantidad) || cantidad < 1) {
    throw new Error('La cantidad del producto debe ser un entero mayor que cero.');
  }

  let redis: ReturnType<typeof getRedis>;
  try {
    redis = getRedis();
  } catch {
    redis = null;
  }
  if (!redis) throw new Error('No se pudo validar la franja temporalmente. Intenta de nuevo.');

  const desde = fechaEnBogota(ahora);
  const hasta = sumarDias(desde, 30);
  await asegurarSlots(recursoSlug, desde, hasta);

  const pageSize = 100;
  let page = 1;
  while (page <= 20) {
    const response = await strapiFetch<Record<string, unknown>>('disponibilidades', {
      filters: {
        recurso: { slug: { $eq: recursoSlug } },
        fecha: { $gte: desde, $lte: hasta },
        estado: { $eq: 'abierto' },
      },
      sort: ['fecha:asc', 'hora_inicio:asc'],
      pagination: { page, pageSize },
    });

    for (const raw of response.data || []) {
      const slot: any = raw;
      const fecha = String(slot.fecha || '').slice(0, 10);
      const horaInicio = String(slot.hora_inicio || '').slice(0, 5);
      const horaFin = String(slot.hora_fin || '').slice(0, 5);
      const capacidadTotal = Number(slot.capacidad_total ?? 1);
      const capacidadOcupada = Number(slot.capacidad_ocupada ?? 0);
      const inicioMs = Date.parse(`${fecha}T${horaInicio}:00-05:00`);
      if (!slot.documentId || !Number.isFinite(inicioMs) || inicioMs < ahora.getTime()) continue;
      if (capacidadTotal - capacidadOcupada < cantidad) continue;

      let ocupada = false;
      try {
        ocupada = await ocuparSlot(slot.documentId, cantidad, true, recursoSlug);
      } catch (err: any) {
        if (String(err?.message || '').includes('Slot is being processed')) continue;
        throw err;
      }
      if (!ocupada) continue;

      return {
        documentId: slot.documentId,
        fecha,
        hora_inicio: slot.hora_inicio,
        hora_fin: slot.hora_fin,
        capacidad_total: capacidadTotal,
        capacidad_disponible: capacidadTotal - capacidadOcupada - cantidad,
        precio_override: slot.precio_override ?? null,
      };
    }

    const total = response.meta?.pagination?.total;
    if (!response.data?.length || response.data.length < pageSize || (Number.isInteger(total) && page * pageSize >= Number(total))) break;
    page++;
  }

  return null;
}

export async function liberarSlot(
  disponibilidadDocumentId: string,
  cantidadPersonas: number
): Promise<void> {
  const redis = getRedis();
  if (!redis) throw new Error('Redis no está disponible para liberar esta franja.');
  const lockKey = `lock:disp:${disponibilidadDocumentId}`;
  const lockToken = randomUUID();
  const acquired = await redis.set(lockKey, lockToken, 'EX', 120, 'NX');
  if (!acquired) throw new Error('La franja está siendo procesada por otra solicitud.');

  try {
    const response = await strapiFetch<Record<string, unknown>>('disponibilidades', {
      filters: { documentId: { $eq: disponibilidadDocumentId } },
      populate: ['recurso'],
    });

    if (!response.data.length) return;

    const disp: any = response.data[0];
    const nuevaOcupada = Math.max(0, (disp.capacidad_ocupada ?? 0) - cantidadPersonas);

    await strapiUpdate('disponibilidades', disponibilidadDocumentId, {
      capacidad_ocupada: nuevaOcupada,
      estado: nuevaOcupada === 0 ? 'abierto' : disp.estado === 'agotado' ? 'abierto' : disp.estado,
    });
    await invalidarCacheDisponibilidad(disp.recurso?.slug);
  } finally {
    await redis.eval(LIBERAR_LOCK_SLOT_SCRIPT, 1, lockKey, lockToken).catch(() => {});
  }
}

// ── Modelo "abierto salvo bloqueo" para estancias (rango_fechas) ─────────
// Una fecha está ocupada si existe un registro disponibilidad con estado
// bloqueado o agotado ese día. No requiere slots pre-generados.

export interface ResultadoRango {
  disponible: boolean;
  fechas_bloqueadas: string[];
}

function fmtFecha(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

/** Noches de estadía entre checkin (inclusive) y checkout (exclusivo). */
export function nochesEntre(desde: string, hasta: string): number {
  const a = new Date(desde + 'T12:00:00');
  const b = new Date(hasta + 'T12:00:00');
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

/** Lista de fechas ocupadas por una estadía: [desde, hasta) — la noche de checkout no se ocupa. */
export function listarNoches(desde: string, hasta: string): string[] {
  const noches: string[] = [];
  const cursor = new Date(desde + 'T12:00:00');
  const fin = new Date(hasta + 'T12:00:00');
  while (cursor < fin) {
    noches.push(fmtFecha(cursor));
    cursor.setDate(cursor.getDate() + 1);
  }
  return noches;
}

/** Verifica si un recurso de rango está libre en [desde, hasta). */
export async function rangoDisponible(
  recursoSlug: string,
  desde: string,
  hasta: string
): Promise<ResultadoRango> {
  const response = await strapiFetch<Record<string, unknown>>('disponibilidades', {
    filters: {
      recurso: { slug: { $eq: recursoSlug } },
      fecha: { $gte: desde, $lt: hasta },
      estado: { $in: ['bloqueado', 'agotado'] },
    },
    pagination: { pageSize: 100 },
  });

  const fechas = (response.data || []).map((d: any) => d.fecha as string);
  return { disponible: fechas.length === 0, fechas_bloqueadas: fechas };
}

/**
 * Ocupa un rango de fechas creando un registro por noche (estado agotado).
 * Race-safe mediante lock en Redis. Devuelve los documentIds creados, o []
 * si el rango ya no está disponible.
 */
export async function ocuparRango(
  recursoDocumentId: string,
  recursoSlug: string,
  desde: string,
  hasta: string
): Promise<string[]> {
  const redis = getRedis();
  const lockKey = `lock:rango:${recursoSlug}:${desde}:${hasta}`;

  if (redis) {
    const acquired = await redis.set(lockKey, '1', 'EX', 15, 'NX');
    if (!acquired) {
      throw new Error('La solicitud está siendo procesada por otra petición');
    }
  }

  try {
    const { disponible } = await rangoDisponible(recursoSlug, desde, hasta);
    if (!disponible) return [];

    const ids: string[] = [];
    for (const fecha of listarNoches(desde, hasta)) {
      const created = await strapiCreate<Record<string, unknown>>('disponibilidades', {
        recurso: recursoDocumentId,
        fecha,
        capacidad_total: 1,
        capacidad_ocupada: 1,
        estado: 'agotado',
        notas: 'Reserva de estancia (rango de fechas)',
      });
      ids.push((created.data as any).documentId);
    }
    return ids;
  } finally {
    if (redis) {
      await redis.del(lockKey);
    }
  }
}

/** Libera un rango ocupado marcando cada registro como cancelado. */
export async function liberarRango(disponibilidadIds: string[]): Promise<void> {
  for (const id of disponibilidadIds) {
    try {
      await strapiUpdate('disponibilidades', id, { estado: 'cancelado' });
    } catch {
      // ignore individual failures — best effort
    }
  }
}
