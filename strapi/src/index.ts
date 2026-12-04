/**
 * Punto de entrada de Strapi (reservas).
 * bootstrap: garantiza que existan los roles de portal `cliente` y `aliado`
 * en users-permissions. Los permisos de contenido quedan cerrados: todo acceso
 * a datos pasa por los endpoints server-side de reservas_app (BFF).
 * También hace backfill de `estado_publicacion` en recursos existentes (Fase 2).
 */

// Roles de portal que deben existir en users-permissions
const PORTAL_ROLES = [
  {
    name: 'Cliente',
    type: 'cliente',
    description: 'Cliente del portal: ve sus reservas, pedidos y perfil',
  },
  {
    name: 'Aliado',
    type: 'aliado',
    description: 'Operador/aliado del portal: ve reservas de sus recursos',
  },
];

export default {
  register() {},

  async bootstrap({ strapi }: { strapi: any }) {
    try {
      for (const role of PORTAL_ROLES) {
        const existing = await strapi.db
          .query('plugin::users-permissions.role')
          .findOne({ where: { type: role.type } });

        if (!existing) {
          await strapi.db.query('plugin::users-permissions.role').create({ data: role });
          strapi.log.info(`[bootstrap] Rol de portal creado: ${role.type}`);
        }
      }
    } catch (err: any) {
      strapi.log.warn(`[bootstrap] No se pudieron crear roles de portal: ${err.message}`);
    }

    // Backfill Fase 2: recursos previos al ciclo de publicación quedan publicados
    // para que los filtros públicos usen un simple $eq: 'publicado'.
    try {
      const actualizados = await strapi.db
        .query('api::recurso-reservable.recurso-reservable')
        .updateMany({
          where: { estado_publicacion: { $null: true } },
          data: { estado_publicacion: 'publicado' },
        });
      if (actualizados?.count) {
        strapi.log.info(`[bootstrap] estado_publicacion backfill: ${actualizados.count} recursos → publicado`);
      }
    } catch (err: any) {
      strapi.log.warn(`[bootstrap] Backfill estado_publicacion falló: ${err.message}`);
    }
  },
};
