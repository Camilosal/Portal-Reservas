/**
 * generate-token-strapi.js
 * 
 * Script que se ejecuta DENTRO del contenedor de Strapi para generar un token
 * usando los servicios internos de Strapi (garantiza compatibilidad con el hashing).
 * 
 * Uso: docker exec reservas_strapi node /tmp/generate-token-strapi.js
 */

const { createStrapi } = require('@strapi/strapi');

(async () => {
  try {
    console.log('Iniciando Strapi...');
    const strapi = await createStrapi().load();
    
    console.log('Generando token API...');
    const token = await strapi.admin.services.token.create({
      name: 'reservas-web-token-' + Date.now(),
      type: 'full-access',
      description: 'Token para integración con reservas_web (generado automáticamente)',
      lifespan: null,
    });
    
    console.log('TOKEN_GENERADO:' + token.accessKey);
    
    await strapi.destroy();
    process.exit(0);
  } catch (err) {
    console.error('ERROR:', err.message);
    process.exit(1);
  }
})();
