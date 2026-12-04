import { randomUUID } from 'node:crypto';
import { getRedis } from './redis';
import { strapiFetch } from './strapi';

const PAGE_SIZE = 100;
const LOCK_TTL_SECONDS = 120;
const LOCK_KEY_PREFIX = 'lock:inventario-producto:';
const EXTEND_LOCK_SCRIPT = `
  if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('EXPIRE', KEYS[1], ARGV[2])
  end
  return 0
`;
const RELEASE_LOCK_SCRIPT = `
  if redis.call('GET', KEYS[1]) == ARGV[1] then
    return redis.call('DEL', KEYS[1])
  end
  return 0
`;

export class InventarioProductoError extends Error {
  status: number;

  constructor(message: string, status: number) {
    super(message);
    this.name = 'InventarioProductoError';
    this.status = status;
  }
}

interface RecursoProducto {
  documentId?: unknown;
  tipo?: unknown;
  origen?: unknown;
  metadata?: unknown;
  capacidad_maxima?: unknown;
}

/** True only for the two Iwagé catalogs approved for production on demand. */
export function esProduccionBajoPedido(recurso: RecursoProducto): boolean {
  const metadata = recurso.metadata && typeof recurso.metadata === 'object'
    ? recurso.metadata as Record<string, unknown>
    : null;
  return recurso.tipo === 'producto'
    && ['iwage_granja', 'iwage_meliponas'].includes(String(recurso.origen))
    && metadata?.modelo_abastecimiento === 'produccion_bajo_pedido';
}

/**
 * Creates a reservation for finite-stock products under a Redis lock. Approved
 * production-on-demand catalogs create the order reservation without consuming
 * a stock count; their route must first verify that the resource is published.
 */
export async function reservarInventarioProducto<T>(
  recurso: RecursoProducto,
  cantidad: unknown,
  crearReserva: () => Promise<T>
): Promise<T> {
  if (recurso.tipo !== 'producto') return crearReserva();

  if (!Number.isInteger(cantidad) || (cantidad as number) < 1) {
    throw new InventarioProductoError('La cantidad del producto debe ser un entero mayor que cero.', 400);
  }

  if (typeof recurso.documentId !== 'string' || !recurso.documentId) {
    throw new InventarioProductoError('No se pudo validar el inventario del producto.', 503);
  }

  // Estos catálogos no consumen stock físico: una orden crea el compromiso
  // de producción. Las rutas comprueban antes que el recurso siga publicado.
  if (esProduccionBajoPedido(recurso)) return crearReserva();

  const capacidad = recurso.capacidad_maxima;
  if (!Number.isInteger(capacidad) || (capacidad as number) < 0) {
    throw new InventarioProductoError('El inventario del producto no tiene una cantidad válida.', 503);
  }
  if ((capacidad as number) === 0) {
    throw new InventarioProductoError('No hay stock disponible para este producto.', 409);
  }

  let redis: ReturnType<typeof getRedis>;
  try {
    redis = getRedis();
  } catch {
    redis = null;
  }
  if (!redis) {
    throw new InventarioProductoError('No se pudo validar el inventario temporalmente. Intenta de nuevo.', 503);
  }

  const lockKey = `${LOCK_KEY_PREFIX}${recurso.documentId}`;
  const lockToken = randomUUID();
  let adquirido: string | null;
  try {
    adquirido = await redis.set(lockKey, lockToken, 'EX', LOCK_TTL_SECONDS, 'NX');
  } catch {
    throw new InventarioProductoError('No se pudo validar el inventario temporalmente. Intenta de nuevo.', 503);
  }
  if (adquirido !== 'OK') {
    throw new InventarioProductoError('El inventario se está confirmando. Intenta de nuevo en unos segundos.', 503);
  }

  try {
    let ocupadas = 0;
    let page = 1;
    while (true) {
      let response;
      try {
        response = await strapiFetch<Record<string, unknown>>('reservas', {
          filters: { recurso: { documentId: { $eq: recurso.documentId } } },
          fields: ['estado', 'cantidad_personas', 'expira_en'],
          pagination: { page, pageSize: PAGE_SIZE },
        });
      } catch {
        throw new InventarioProductoError('No se pudo consultar el inventario temporalmente. Intenta de nuevo.', 503);
      }

      for (const reserva of response.data || []) {
        const estado = reserva.estado;
        if (estado === 'cancelada' || estado === 'expirada') continue;
        if (estado === 'pendiente_pago' && typeof reserva.expira_en === 'string') {
          const expiracion = Date.parse(reserva.expira_en);
          if (Number.isFinite(expiracion) && expiracion <= Date.now()) continue;
        }

        const unidades = reserva.cantidad_personas;
        ocupadas += Number.isInteger(unidades) && (unidades as number) > 0
          ? (unidades as number)
          : 1;
      }

      const total = response.meta?.pagination?.total;
      if (Number.isInteger(total) && page * PAGE_SIZE >= (total as number)) break;
      if (!response.data || response.data.length < PAGE_SIZE) break;
      page++;
      if (page > 1000) {
        throw new InventarioProductoError('No se pudo completar la consulta de inventario.', 503);
      }
    }

    if (ocupadas + (cantidad as number) > (capacidad as number)) {
      throw new InventarioProductoError('No hay stock disponible para este producto.', 409);
    }

    let lockVigente = 0;
    try {
      lockVigente = Number(await redis.eval(
        EXTEND_LOCK_SCRIPT,
        1,
        lockKey,
        lockToken,
        String(LOCK_TTL_SECONDS)
      ));
    } catch {
      throw new InventarioProductoError('No se pudo validar el inventario temporalmente. Intenta de nuevo.', 503);
    }
    if (lockVigente !== 1) {
      throw new InventarioProductoError('No se pudo reservar el inventario. Intenta de nuevo.', 503);
    }

    return await crearReserva();
  } finally {
    try {
      await redis.eval(RELEASE_LOCK_SCRIPT, 1, lockKey, lockToken);
    } catch {
      // El TTL libera el lock si Redis no está disponible durante la salida.
    }
  }
}
