/**
 * provision-staging-token.js
 *
 * Provisiona o rota un API Token granular (type: 'custom', con expiración 90d)
 * para el BFF de staging (reservas_staging_app), evitando tokens full-access.
 *
 * Uso dentro del contenedor Strapi de staging:
 *   node /app/scripts/provision-staging-token.js
 */
'use strict';

const { createStrapi } = require('@strapi/strapi');

const TOKEN_NAME = 'reservas-staging-bff-granular';
const NINETY_DAYS_MS = 90 * 24 * 60 * 60 * 1000;

const REQUIRED_ACTIONS = [
  'api::aliado.aliado.find',
  'api::aliado.aliado.findOne',
  'api::aliado.aliado.create',
  'api::aliado.aliado.update',
  'api::cliente.cliente.find',
  'api::cliente.cliente.findOne',
  'api::cliente.cliente.create',
  'api::cliente.cliente.update',
  'api::codigo.codigo.find',
  'api::codigo.codigo.findOne',
  'api::codigo.codigo.create',
  'api::codigo.codigo.update',
  'api::configuracion.configuracion.find',
  'api::configuracion.configuracion.update',
  'api::disponibilidad.disponibilidad.find',
  'api::disponibilidad.disponibilidad.findOne',
  'api::disponibilidad.disponibilidad.create',
  'api::disponibilidad.disponibilidad.update',
  'api::disponibilidad.disponibilidad.delete',
  'api::liquidacion-aliado.liquidacion-aliado.find',
  'api::liquidacion-aliado.liquidacion-aliado.findOne',
  'api::liquidacion-aliado.liquidacion-aliado.create',
  'api::liquidacion-aliado.liquidacion-aliado.update',
  'api::orden.orden.find',
  'api::orden.orden.findOne',
  'api::orden.orden.create',
  'api::orden.orden.update',
  'api::pago.pago.find',
  'api::pago.pago.findOne',
  'api::pago.pago.create',
  'api::pago.pago.update',
  'api::recurso-reservable.recurso-reservable.find',
  'api::recurso-reservable.recurso-reservable.findOne',
  'api::recurso-reservable.recurso-reservable.create',
  'api::recurso-reservable.recurso-reservable.update',
  'api::reserva.reserva.find',
  'api::reserva.reserva.findOne',
  'api::reserva.reserva.create',
  'api::reserva.reserva.update',
  'api::pago-revision.pago-revision.find',
  'api::pago-revision.pago-revision.findOne',
  'api::pago-revision.pago-revision.create',
  'api::pago-revision.pago-revision.update',
  'api::pago-evento.pago-evento.find',
  'api::pago-evento.pago-evento.findOne',
  'api::pago-evento.pago-evento.create',
  'api::pago-evento.pago-evento.update',
  'api::pago-evento.pago-evento.importLegacyResult',
  'api::pago-evento.pago-evento.processWompiResult',
  'api::pago-evento.pago-evento.claimDue',
  'api::pago-evento.pago-evento.completeDelivery',
  'api::pago-evento.pago-evento.manualResend',
  'api::pago-evento.pago-evento.resolveReview',
  'api::pago-evento.pago-evento.recordSharedPaymentReview',
  'api::pago-evento.pago-evento.reconciliation',
  'api::pago-evento.pago-evento.listReviews',
  'api::pago-evento.pago-evento.enqueueFormacionEvent',
  'api::pago-evento.pago-evento.listFormacionOutbox',
  'plugin::users-permissions.user.find',
  'plugin::users-permissions.user.findOne',
  'plugin::users-permissions.user.create',
  'plugin::users-permissions.user.update',
  'plugin::upload.content-api.upload',
  'plugin::upload.content-api.find',
  'plugin::upload.content-api.findOne',
];

(async () => {
  const strapi = await createStrapi({ distDir: './dist' }).load();
  try {
    const tokenService = strapi.service('admin::api-token') || strapi.admin?.services?.token;
    if (!tokenService) {
      throw new Error('No se pudo resolver admin::api-token en Strapi');
    }

    const availableKeys = new Set(strapi.contentAPI.permissions.providers.action.keys());
    const validPermissions = REQUIRED_ACTIONS.filter((action) => availableKeys.has(action));
    const missingPermissions = REQUIRED_ACTIONS.filter((action) => !availableKeys.has(action));
    if (missingPermissions.length > 0) {
      throw new Error(`Permisos no registrados en Strapi contentAPI: ${missingPermissions.join(', ')}`);
    }

    const existingTokens = await strapi.db.query('admin::api-token').findMany({});
    for (const tok of existingTokens) {
      if (tok.name === TOKEN_NAME || tok.type === 'full-access') {
        await tokenService.revoke(tok.id);
      }
    }

    const created = await tokenService.create({
      name: TOKEN_NAME,
      description: 'Token granular 90d para reservas_staging_app (sandbox)',
      kind: 'content-api',
      type: 'custom',
      lifespan: NINETY_DAYS_MS,
      permissions: validPermissions,
    });

    if (!created?.accessKey) {
      throw new Error('Strapi no devolvió accessKey al crear el token granular');
    }

    console.log(
      JSON.stringify({
        ok: true,
        id: created.id,
        name: created.name,
        type: created.type,
        expiresAt: created.expiresAt,
        permissionsCount: Array.isArray(created.permissions) ? created.permissions.length : validPermissions.length,
      }),
    );
    console.log(`TOKEN_GENERADO:${created.accessKey}`);
    await strapi.destroy();
    process.exit(0);
  } catch (err) {
    console.error('ERROR_PROVISION_TOKEN:', err?.message || err);
    try {
      await strapi.destroy();
    } catch {}
    process.exit(1);
  }
})();
