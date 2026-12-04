'use strict';

module.exports = {
  async up(knex) {
    if (!(await knex.schema.hasTable('pagos'))) return;

    for (const column of ['reference_id', 'idempotency_key']) {
      if (!(await knex.schema.hasColumn('pagos', column))) continue;

      const duplicate = await knex('pagos')
        .select(column)
        .whereNotNull(column)
        .groupBy(column)
        .havingRaw('COUNT(*) > 1')
        .first();

      if (duplicate) {
        throw new Error(
          'No se puede activar la unicidad de pagos: existen valores repetidos en ' +
            column +
            '. Concílialos antes de reiniciar Reservas.',
        );
      }
    }
  },

  // Strapi schema sync owns and creates the indexes after this preflight.
  async down() {},
};
