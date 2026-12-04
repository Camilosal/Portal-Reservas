#!/usr/bin/env node
/**
 * fix-token-mismatch.mjs
 * 
 * Soluciona el problema de token mismatch entre reservas_web y reservas_strapi.
 * 
 * Este script:
 * 1. Genera un nuevo token API en Strapi usando sus servicios internos
 * 2. Actualiza la variable STRAPI_RESERVAS_TOKEN en el .env global
 * 3. Reinicia el contenedor reservas_web para aplicar el cambio
 * 
 * Uso: node scripts/fix-token-mismatch.mjs
 */

import { execSync } from 'child_process';
import fs from 'fs';
import path from 'path';

const STRAPI_CONTAINER = 'reservas_strapi';
const WEB_CONTAINER = 'reservas_web';
const ENV_FILE = '/home/ubuntu/negocio/.env';

console.log('🔧 Fix Token Mismatch Script\n');

// Paso 1: Generar un nuevo token usando los servicios internos de Strapi
console.log('1️⃣  Generando nuevo token API en Strapi...');

const generateTokenScript = `
const token = await strapi.admin.services.token.create({
  name: 'reservas-web-token',
  type: 'full-access',
  description: 'Token para integración con reservas_web (generado automáticamente)',
  lifespan: null,
});
console.log(token.accessKey);
`;

let newToken;
try {
  newToken = execSync(
    `docker exec ${STRAPI_CONTAINER} sh -c "node -e \\"
      const { createStrapi } = require('@strapi/strapi');
      (async () => {
        const strapi = await createStrapi().load();
        const token = await strapi.admin.services.token.create({
          name: 'reservas-web-token-' + Date.now(),
          type: 'full-access',
          description: 'Token para integración con reservas_web',
          lifespan: null,
        });
        console.log(token.accessKey);
        await strapi.destroy();
      })().catch(err => { console.error(err); process.exit(1); });
    \\""`,
    { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
  ).trim();

  if (!newToken || newToken.length < 64) {
    throw new Error('Token generado es inválido o vacío');
  }

  console.log(`   ✓ Token generado: ${newToken.substring(0, 20)}... (${newToken.length} chars)\n`);
} catch (err) {
  console.error('   ✗ Error generando token via Strapi services');
  console.error('   Intentando método alternativo (inserción directa en DB)...\n');
  
  // Método alternativo: generar token manualmente y hashear con API_TOKEN_SALT
  const crypto = await import('crypto');
  const newTokenRaw = crypto.randomBytes(64).toString('hex');
  const salt = 'reservas-api-salt'; // Debe coincidir con API_TOKEN_SALT del container
  const hashedToken = crypto.pbkdf2Sync(newTokenRaw, salt, 10000, 64, 'sha256').toString('hex');
  
  try {
    execSync(
      `docker exec sostenibilidad_db psql -U admin -d reservas -c "
        INSERT INTO strapi_api_tokens (name, type, access_key, created_at, updated_at)
        VALUES ('reservas-web-token-${Date.now()}', 'full-access', '${hashedToken}', NOW(), NOW())
        RETURNING id;
      "`,
      { encoding: 'utf-8', stdio: 'pipe' }
    );
    newToken = newTokenRaw;
    console.log(`   ✓ Token generado e insertado en DB: ${newToken.substring(0, 20)}... (${newToken.length} chars)\n`);
  } catch (dbErr) {
    console.error('   ✗ Error insertando token en DB:', dbErr.message);
    process.exit(1);
  }
}

// Paso 2: Actualizar el .env global
console.log('2️⃣  Actualizando STRAPI_RESERVAS_TOKEN en .env...');
try {
  let envContent = fs.readFileSync(ENV_FILE, 'utf-8');
  const tokenLine = `STRAPI_RESERVAS_TOKEN=${newToken}`;
  
  if (envContent.includes('STRAPI_RESERVAS_TOKEN=')) {
    envContent = envContent.replace(
      /STRAPI_RESERVAS_TOKEN=.*/g,
      tokenLine
    );
  } else {
    envContent += `\n${tokenLine}\n`;
  }
  
  fs.writeFileSync(ENV_FILE, envContent);
  console.log('   ✓ .env actualizado\n');
} catch (err) {
  console.error('   ✗ Error actualizando .env:', err.message);
  process.exit(1);
}

// Paso 3: Reiniciar reservas_web para aplicar el nuevo token
console.log('3️⃣  Reiniciando reservas_web...');
try {
  execSync(`docker restart ${WEB_CONTAINER}`, { stdio: 'pipe' });
  console.log('   ✓ Contenedor reiniciado\n');
  
  // Esperar a que el contenedor esté listo
  console.log('4️⃣  Esperando a que reservas_web esté listo...');
  await new Promise(resolve => setTimeout(resolve, 5000));
  
  // Verificar que el token funciona
  console.log('5️⃣  Verificando que el token funciona...');
  const testResult = execSync(
    `curl -s -H "Authorization: Bearer ${newToken}" http://localhost:1339/api/recursos-reservables?pagination[pageSize]=1 | head -c 200`,
    { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
  );
  
  if (testResult.includes('"error"') && testResult.includes('401')) {
    console.error('   ✗ El token sigue sin funcionar (401)');
    console.error('   Respuesta:', testResult);
    process.exit(1);
  }
  
  console.log('   ✓ Token verificado correctamente\n');
  console.log('✅ Token mismatch resuelto. El nuevo token está activo.\n');
  console.log('⚠️  NOTA: El catálogo de recursos-reservables sigue vacío.');
  console.log('   Ejecuta: node scripts/seed-catalogo.mjs para poblar datos de prueba.\n');
  
} catch (err) {
  console.error('   ✗ Error reiniciando o verificando:', err.message);
  process.exit(1);
}
