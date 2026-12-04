'use strict';

module.exports = {
  async up(knex) {
    if (!(await knex.schema.hasTable('pagos'))) return;
    if (!(await knex.schema.hasColumn('pagos', 'wompi_transaction_id'))) return;

    const blank = await knex('pagos')
      .select('id')
      .whereNotNull('wompi_transaction_id')
      .andWhereRaw("BTRIM(wompi_transaction_id) = ''")
      .first();

    if (blank) {
      throw new Error(
        'No se puede activar la unicidad de pagos: hay IDs Wompi vacíos. ' +
          'Concílialos antes de reiniciar Reservas; no se modificaron filas.',
      );
    }

    const malformed = await knex('pagos')
      .select('id')
      .whereNotNull('wompi_transaction_id')
      .andWhereRaw('wompi_transaction_id <> BTRIM(wompi_transaction_id)')
      .first();

    if (malformed) {
      throw new Error(
        'No se puede activar la unicidad de pagos: hay IDs Wompi con espacios iniciales o finales. ' +
          'Concílialos antes de reiniciar Reservas; no se modificaron filas.',
      );
    }

    const duplicate = await knex('pagos')
      .select('wompi_transaction_id')
      .whereNotNull('wompi_transaction_id')
      .groupBy('wompi_transaction_id')
      .havingRaw('COUNT(*) > 1')
      .first();

    if (duplicate) {
      throw new Error(
        'No se puede activar la unicidad de pagos: existen valores repetidos en wompi_transaction_id. ' +
          'Concílialos antes de reiniciar Reservas; no se modificaron filas.',
      );
    }
  },

  // Strapi schema sync owns the unique index. Strapi migrations have no down support;
  // rollback is documented as dropping only the index while preserving payment rows.
  async down() {},
};
