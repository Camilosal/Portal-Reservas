/**
 * Capa de datos del portal de autogestión.
 * Regla de oro: el clienteId/aliadoId sale SIEMPRE de la sesión, jamás del request.
 * Compartida por las páginas SSR de /mi-cuenta y los endpoints /api/portal/*.
 */
import { strapiFetch } from './strapi';
import type { PortalSession } from './portal-auth';
import { resumirEstanciasPorIntencion } from './alojamientos-intenciones.mjs';
import { computePartnerLiquidationSummary } from './liquidaciones-core.mjs';

const PAGE_SIZE = 20;

export type ReservaPortalVista = 'todas' | 'como_huesped' | 'de_mis_recursos';

/** Filtro de reservas según las identidades y la vista elegida en la sesión. */
function ownerFilter(
  session: PortalSession,
  vista: ReservaPortalVista = 'todas',
): Record<string, unknown> {
  const filtroAliado = session.rol === 'aliado' && session.aliadoId
    ? { recurso: { aliado: { documentId: { $eq: session.aliadoId } } } }
    : null;
  const filtroCliente = session.clienteId
    ? { cliente: { documentId: { $eq: session.clienteId } } }
    : null;

  if (vista === 'como_huesped') {
    return filtroCliente || { documentId: { $eq: '__sin_vinculo__' } };
  }
  if (vista === 'de_mis_recursos') {
    return filtroAliado || { documentId: { $eq: '__sin_vinculo__' } };
  }

  const filters = [filtroAliado, filtroCliente].filter(Boolean) as Record<string, unknown>[];
  if (filters.length === 1) return filters[0];
  if (filters.length > 1) return { $or: filters };
  // Sesión sin vínculos: filtro imposible para no filtrar datos ajenos
  return { documentId: { $eq: '__sin_vinculo__' } };
}

export async function listarReservas(
  session: PortalSession,
  opts: { estado?: string; page?: number; vista?: ReservaPortalVista } = {}
): Promise<{ data: any[]; pagination: any }> {
  const filters: Record<string, unknown> = { ...ownerFilter(session, opts.vista) };
  if (opts.estado) filters.estado = { $eq: opts.estado };

  const res = await strapiFetch<Record<string, unknown>>('reservas', {
    filters,
    populate: session.rol === 'aliado' ? ['recurso', 'cliente', 'pago'] : ['recurso', 'pago'],
    sort: ['createdAt:desc'],
    pagination: { page: opts.page || 1, pageSize: PAGE_SIZE },
  });
  return { data: res.data, pagination: res.meta.pagination || {} };
}

/** Devuelve la reserva por código SOLO si pertenece a la sesión. */
export async function getReservaPropia(session: PortalSession, codigo: string): Promise<any | null> {
  const res = await strapiFetch<Record<string, unknown>>('reservas', {
    filters: { codigo: { $eq: codigo }, ...ownerFilter(session) },
    populate: ['recurso', 'recurso.aliado', 'cliente', 'pago', 'orden', 'disponibilidad'],
  });
  return res.data[0] || null;
}

/** Reserva que pertenece al perfil de cliente, para acciones de huésped como cancelar o reseñar. */
export async function getReservaComoCliente(session: PortalSession, codigo: string): Promise<any | null> {
  if (!session.clienteId) return null;
  const res = await strapiFetch<Record<string, unknown>>('reservas', {
    filters: { codigo: { $eq: codigo }, cliente: { documentId: { $eq: session.clienteId } } },
    populate: ['recurso', 'recurso.aliado', 'cliente', 'pago', 'orden', 'disponibilidad'],
  });
  return res.data[0] || null;
}

export async function listarOrdenes(
  session: PortalSession,
  opts: { page?: number } = {}
): Promise<{ data: any[]; pagination: any }> {
  if (!session.clienteId) return { data: [], pagination: {} };
  const res = await strapiFetch<Record<string, unknown>>('ordenes', {
    filters: { cliente: { documentId: { $eq: session.clienteId } } },
    populate: ['reservas', 'reservas.recurso', 'pago'],
    sort: ['createdAt:desc'],
    pagination: { page: opts.page || 1, pageSize: PAGE_SIZE },
  });
  return { data: res.data, pagination: res.meta.pagination || {} };
}

/** Devuelve la orden por código SOLO si pertenece al cliente de la sesión. */
export async function getOrdenPropia(session: PortalSession, codigo: string): Promise<any | null> {
  if (!session.clienteId) return null;
  const res = await strapiFetch<Record<string, unknown>>('ordenes', {
    filters: { codigo: { $eq: codigo }, cliente: { documentId: { $eq: session.clienteId } } },
    populate: ['reservas', 'reservas.recurso', 'pago'],
  });
  return res.data[0] || null;
}

/** Perfil (Cliente) de la sesión. */
export async function getClientePropio(session: PortalSession): Promise<any | null> {
  if (!session.clienteId) return null;
  const res = await strapiFetch<Record<string, unknown>>('clientes', {
    filters: { documentId: { $eq: session.clienteId } },
  });
  return res.data[0] || null;
}

/** Recursos del aliado de la sesión. */
export async function listarRecursosAliado(session: PortalSession): Promise<any[]> {
  if (session.rol !== 'aliado' || !session.aliadoId) return [];
  const res = await strapiFetch<Record<string, unknown>>('recursos-reservables', {
    filters: { aliado: { documentId: { $eq: session.aliadoId } } },
    sort: ['nombre:asc'],
    pagination: { page: 1, pageSize: 100 },
  });
  return res.data;
}

/** Detalle de un recurso SOLO si pertenece al aliado de la sesión. */
export async function getRecursoAliado(session: PortalSession, id: string): Promise<any | null> {
  if (session.rol !== 'aliado' || !session.aliadoId) return null;
  const res = await strapiFetch<Record<string, unknown>>('recursos-reservables', {
    filters: {
      documentId: { $eq: id },
      aliado: { documentId: { $eq: session.aliadoId } },
    },
    populate: ['aliado'],
  });
  return res.data[0] || null;
}

/** Aliado de la sesión (incluye comision_porcentaje). */
export async function getAliadoPropio(session: PortalSession): Promise<any | null> {
  if (session.rol !== 'aliado' || !session.aliadoId) return null;
  const res = await strapiFetch<Record<string, unknown>>('aliados', {
    filters: { documentId: { $eq: session.aliadoId } },
  });
  return res.data[0] || null;
}

export interface LiquidacionFila {
  mes: string; // YYYY-MM
  recurso_id: string;
  recurso_nombre: string;
  total_reservas: number;
  total_bruto: number;
  comision: number;
  neto: number;
}

export interface LiquidacionIntencionFila {
  mes: string; // YYYY-MM de confirmación
  intencion_slug: string;
  total_reservas: number;
  noches_reservadas: number;
  total_bruto: number;
}

export interface LiquidacionAliado {
  desde: string; // YYYY-MM
  hasta: string; // YYYY-MM
  comision_porcentaje: number;
  filas: LiquidacionFila[];
  por_intencion: LiquidacionIntencionFila[];
  totales: { total_reservas: number; total_bruto: number; comision: number; neto: number };
}

/**
 * Reporte de liquidación del aliado: reservas confirmadas/completadas de sus
 * recursos en el rango [desde, hasta] (meses YYYY-MM), agrupadas por mes y recurso.
 * Informativo: comision = bruto × aliado.comision_porcentaje / 100.
 */
export async function liquidacionAliado(
  session: PortalSession,
  desde: string,
  hasta: string,
  recursoSlug?: string
): Promise<LiquidacionAliado | null> {
  if (session.rol !== 'aliado' || !session.aliadoId) return null;
  if (recursoSlug && !/^[a-z0-9][a-z0-9-]{0,119}$/.test(recursoSlug)) {
    throw new Error('El alojamiento del reporte no es válido.');
  }

  const aliado = await getAliadoPropio(session);
  if (!aliado) return null;
  const pct = Number(aliado.comision_porcentaje) || 0;

  // Límites del rango en fechas completas
  const fechaDesde = `${desde}-01`;
  const [hy, hm] = hasta.split('-').map(Number);
  const finMes = new Date(Date.UTC(hy, hm, 0)).getUTCDate(); // último día del mes 'hasta'
  const fechaHasta = `${hasta}-${String(finMes).padStart(2, '0')}`;

  const reservas: any[] = [];
  let page = 1;
  let pageCount = 1;
  do {
    const res = await strapiFetch<Record<string, unknown>>('reservas', {
      filters: {
        recurso: {
          aliado: { documentId: { $eq: session.aliadoId } },
          ...(recursoSlug ? { slug: { $eq: recursoSlug } } : {}),
        },
        estado: { $in: ['confirmada', 'completada'] },
        // Rango por fecha_reserva; si no tiene (gratuitas/bajo consulta), por confirmada_en
        $or: [
          { fecha_reserva: { $gte: fechaDesde, $lte: fechaHasta } },
          {
            fecha_reserva: { $null: true },
            confirmada_en: { $gte: `${fechaDesde}T00:00:00.000Z`, $lte: `${fechaHasta}T23:59:59.999Z` },
          },
        ],
      },
      populate: ['recurso'],
      sort: ['confirmada_en:asc'],
      pagination: { page, pageSize: 100 },
    });
    reservas.push(...res.data);
    pageCount = res.meta.pagination?.total
      ? Math.ceil(res.meta.pagination.total / 100)
      : 1;
    page++;
  } while (page <= pageCount);

  const summary = computePartnerLiquidationSummary({
    reservas,
    defaultCommissionPct: pct,
    filterRecursoSlug: recursoSlug || '',
  });
  const por_intencion = resumirEstanciasPorIntencion(reservas);

  return {
    desde,
    hasta,
    comision_porcentaje: summary.comision_porcentaje,
    filas: summary.filas,
    por_intencion,
    totales: summary.totales,
  };
}

