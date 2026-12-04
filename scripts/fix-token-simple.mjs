#!/usr/bin/env node
/**
 * fix-token-simple.mjs
 * 
 * Soluciona el token mismatch generando un nuevo token e insertándolo directamente
 * en la base de datos de Strapi usando el mismo mecanismo de hasheado.
 * 
 * Uso: node scripts/fix-token-simple.mjs
 */

import { execSync } from 'child_process';
import { createHash, pbkdf2Sync, randomBytes } from 'crypto';
import fs from 'fs';

const STRAPI_CONTAINER = 'reservas_strapi';
const WEB_CONTAINER = 'reservas_web';
const DB_CONTAINER = 'sostenibilidad_db';
const ENV_FILE = '/home/ubuntu/negocio/.env';

console.log('🔧 Fix Token Mismatch (Método Directo)\n');

// Paso 1: Obtener el API_TOKEN_SALT del contenedor
console.log('1️⃣  Obteniendo API_TOKEN_SALT...');
const salt = execSync(
  `docker exec ${STRAPI_CONTAINER} printenv API_TOKEN_SALT`,
  { encoding: 'utf-8' }
).trim();
console.log(`   ✓ Salt: ${salt}\n`);

// Paso 2: Generar un nuevo token aleatorio
console.log('2️⃣  Generando nuevo token...');
const newToken = randomBytes(64).toString('hex');
console.log(`   ✓ Token: ${newToken.substring(0, 30)}... (${newToken.length} chars)\n`);

// Paso 3: Hashear el token usando el mismo mecanismo que Strapi
console.log('3️⃣  Hasheando token...');
// Strapi usa pbkdf2 con SHA-256, 10000 iteraciones, 64 bytes de salida
const hashedToken = pbkdf2Sync(newToken, salt, 10000, 64, 'sha256').toString('hex');
console.log(`   ✓ Hash: ${hashedToken.substring(0, 30)}... (${hashedToken.length} chars)\n`);

// Paso 4: Insertar el token en la base de datos
console.log('4️⃣  Insertando token en base de datos...');
const tokenName = `reservas-web-token-${Date.now()}`;
try {
  execSync(
    `docker exec ${DB_CONTAINER} psql -U admin -d reservas -c "
      INSERT INTO strapi_api_tokens (name, type, access_key, description, created_at, updated_at)
      VALUES ('${tokenName}', 'full-access', '${hashedToken}', 'Token para integración con reservas_web', NOW(), NOW())
      RETURNING id, name;
    "`,
    { encoding: 'utf-8', stdio: 'pipe' }
  );
  console.log(`   ✓ Token insertado como "${tokenName}"\n`);
} catch (err) {
  console.error('   ✗ Error insertando token:', err.message);
  process.exit(1);
}

// Paso 5: Actualizar el .env global
console.log('5️⃣  Actualizando STRAPI_RESERVAS_TOKEN en .env...');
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

// Paso 6: Reiniciar reservas_web
console.log('6️⃣  Reiniciando reservas_web...');
try {
  execSync(`docker restart ${WEB_CONTAINER}`, { stdio: 'pipe' });
  console.log('   ✓ Contenedor reiniciado\n');
} catch (err) {
  console.error('   ✗ Error reiniciando container:', err.message);
  process.exit(1);
}

// Paso 7: Esperar y verificar
console.log('7️⃣  Esperando a que reservas_web esté listo (5s)...');
setTimeout(() => {
  console.log('8️⃣  Verificando que el token funciona...');
  try {
    const testResult = execSync(
      `curl -s -H "Authorization: Bearer ${newToken}" "http://localhost:1339/api/recursos-reservables?pagination[pageSize]=1"`,
      { encoding: 'utf-8', stdio: ['pipe', 'pipe', 'pipe'] }
    );
    
    if (testResult.includes('"status":401') || testResult.includes('UnauthorizedError')) {
      console.error('   ✗ El token sigue sin funcionar (401)');
      console.error('   Respuesta:', testResult.substring(0, 200));
      process.exit(1);
    }
    
    console.log('   ✓ Token verificado correctamente\n');
    console.log('✅ Token mismatch resuelto. El nuevo token está activo.\n');
    console.log('⚠️  NOTA: El catálogo de recursos-reservables sigue vacío.');
    console.log('   Ejecuta: node scripts/seed-catalogo.mjs para poblar datos de prueba.\n');
  } catch (err) {
    console.error('   ✗ Error verificando token:', err.message);
    process.exit(1);
  }
}, 5000);
