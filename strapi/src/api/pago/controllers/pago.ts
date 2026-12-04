import { factories } from '@strapi/strapi';

function isUniqueConstraintViolation(error: unknown): boolean {
  const seen = new Set<object>();
  let current: unknown = error;

  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const candidate = current as {
      code?: unknown;
      cause?: unknown;
      original?: unknown;
      parent?: unknown;
    };
    if (candidate.code === '23505') return true;
    current = candidate.cause ?? candidate.original ?? candidate.parent;
  }

  return false;
}

function isWompiTransactionUniqueViolation(error: unknown): boolean {
  const seen = new Set<object>();
  let current: unknown = error;

  while (current && typeof current === 'object' && !seen.has(current)) {
    seen.add(current);
    const candidate = current as {
      code?: unknown;
      constraint?: unknown;
      cause?: unknown;
      original?: unknown;
      parent?: unknown;
    };
    if (candidate.code === '23505' && candidate.constraint === 'pagos_wompi_transaction_id_unique_idx') return true;
    current = candidate.cause ?? candidate.original ?? candidate.parent;
  }

  return false;
}

export default factories.createCoreController('api::pago.pago', () => ({
  async create(ctx) {
    try {
      return await super.create(ctx);
    } catch (error) {
      if (isUniqueConstraintViolation(error)) {
        return ctx.conflict('Ya existe un pago con esta referencia o clave de idempotencia.');
      }
      throw error;
    }
  },

  async update(ctx) {
    try {
      return await super.update(ctx);
    } catch (error) {
      if (isWompiTransactionUniqueViolation(error)) {
        return ctx.conflict('wompi_transaction_unique_conflict');
      }
      if (isUniqueConstraintViolation(error)) {
        return ctx.conflict('Ya existe un valor único asociado a este pago.');
      }
      throw error;
    }
  },
}));
