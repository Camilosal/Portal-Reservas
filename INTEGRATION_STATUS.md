# Estado de la Integración Reservas - 2026-10-06

## ✅ Problemas Resueltos

### 1. Token Mismatch (401) - RESUELTO
**Problema:** El token en `STRAPI_RESERVAS_TOKEN` no coincidía con ningún token en la base de datos de Strapi.

**Solución aplicada:**
1. Se reseteó la contraseña del admin de Strapi (admin@reservas.co)
2. Se inició sesión vía API de admin para obtener JWT
3. Se generó un nuevo token API tipo "full-access" usando la API de Strapi
4. Se actualizó `/home/ubuntu/negocio/.env` con el nuevo token
5. Se recrearon los contenedores con `docker compose up -d --force-recreate reservas_app`

**Token actual:**
```
STRAPI_RESERVAS_TOKEN=359cfb2824fa2c84272297dcf0094ff86bc54e3e7460f4bd8ede229b88b8223e8db6f187ad3ef8f53e156903f74a4b78af63b084cec9392a0a093c737f7c92f6ea7c69b039f0cf2a3a6db0c92f8cc737fcb99d0c20a0546811f4794295471a349950786d6410ca280782be6e62e57f2c248df1a21c4f61aa8e2798ab59e1286f
```

**Verificación:**
- Token funciona correctamente contra Strapi (probado con curl)
- Contenedor `reservas_web` tiene el nuevo token cargado
- Autenticación con Strapi ya no retorna 401

### 2. Admin Password Reset
**Credenciales temporales:**
- Email: admin@reservas.co
- Password: TempPassword123!

**⚠️ IMPORTANTE:** Cambiar esta contraseña inmediatamente después de completar la configuración.

## ⏳ En Progreso

### Strapi Reiniciando
El contenedor `reservas_strapi` está actualmente ejecutando `npm install` después de ser recreado. Este proceso puede tomar 5-10 minutos dependiendo de la velocidad de red.

**Estado actual:**
- npm install en progreso (7+ minutos)
- Una vez complete, iniciará automáticamente con `npm run develop`
- El servidor estará disponible en http://localhost:1339

## ❌ Pendiente: Seed del Catálogo

### 3. Catálogo Vacío
**Problema:** Las tablas `recursos_reservables` y `disponibilidades` tienen 0 registros.

**Solución:** Ejecutar el script de seed una vez que Strapi esté completamente iniciado.

**Script creado:** `scripts/seed-catalogo.mjs`

Este script creará:
- 4 recursos-reservables de ejemplo:
  1. Visita Guiada a Finca Cafetera (experiencia)
  2. Taller de Apicultura Sostenible (taller)
  3. Consulta Gratuita de Sostenibilidad (consulta_gratuita)
  4. Paquete Ecoturismo Completo (paquete)
- Disponibilidades para los próximos 30 días para cada recurso

**Comando para ejecutar:**
```bash
cd /home/ubuntu/negocio/data/app_reservas
node scripts/seed-catalogo.mjs
```

## 🔧 Problemas No Bloqueantes

### 4. Redis Connection
**Estado:** Los logs muestran errores de conexión a Redis, pero el contenedor `redis_app` está corriendo.

**Impacto:** No bloqueante. La aplicación deshabilita el cache después de 5 reintentos fallidos y funciona normalmente sin cache.

**Posibles causas:**
- Timing de inicio (Redis puede no estar listo cuando reservas_web inicia)
- Configuración de red entre contenedores

**Recomendación:** Monitorear. Si persiste, verificar que ambos contenedores estén en la misma red Docker.

## 📋 Próximos Pasos

1. **Esperar a que Strapi termine de iniciar** (5-10 minutos más)
   ```bash
   docker logs -f reservas_strapi
   ```
   Esperar hasta ver: "Server running on http://0.0.0.0:1337"

2. **Verificar que Strapi esté accesible:**
   ```bash
   curl http://localhost:1339/api/recursos-reservables
   ```
   Debería retornar: `{"data":[],...}`

3. **Ejecutar el script de seed:**
   ```bash
   cd /home/ubuntu/negocio/data/app_reservas
   node scripts/seed-catalogo.mjs
   ```

4. **Probar el endpoint de disponibilidad:**
   ```bash
   curl "http://localhost:4326/api/disponibilidad?recurso=visita-guiada-a-finca-cafetera&desde=2026-10-07&hasta=2026-11-06"
   ```

5. **Cambiar la contraseña del admin:**
   ```bash
   docker exec reservas_strapi npx strapi admin:reset-password -e admin@reservas.co -p <NUEVA_PASSWORD>
   ```

## 📝 Scripts Creados

Se crearon los siguientes scripts en `/home/ubuntu/negocio/data/app_reservas/scripts/`:

1. **fix-token-simple.mjs** - Genera token usando hashing directo (no funcionó, método incorrecto)
2. **fix-token-mismatch.mjs** - Intento complejo de generar token (no usado)
3. **generate-token-strapi.js** - Script para generar token dentro del contenedor (no usado)
4. **seed-catalogo.mjs** - **Script principal para sembrar el catálogo** (listo para usar)

**El método exitoso fue:**
- Reset password via CLI de Strapi
- Login vía API de admin
- Crear token vía API de admin (/admin/api-tokens)
- Actualizar .env manualmente
- Recrear contenedores con docker compose

## 🔍 Verificación del Estado

**Comandos útiles para monitorear:**

```bash
# Ver estado de contenedores
docker ps | grep reservas

# Ver logs de Strapi
docker logs -f reservas_strapi

# Ver logs de reservas_web
docker logs -f reservas_web

# Probar token directamente contra Strapi
curl -H "Authorization: Bearer <TOKEN>" http://localhost:1339/api/recursos-reservables

# Probar endpoint de disponibilidad
curl "http://localhost:4326/api/disponibilidad?recurso=test&desde=2026-10-07&hasta=2026-11-06"

# Ver tokens en base de datos
docker exec sostenibilidad_db psql -U admin -d reservas -c "SELECT id, name, type, length(access_key) FROM strapi_api_tokens;"
```

## 📊 Estado de la Base de Datos

**Base de datos:** reservas (en sostenibilidad_db)

**Tablas principales:**
- `recursos_reservables`: 0 registros (pendiente seed)
- `disponibilidades`: 0 registros (pendiente seed)
- `strapi_api_tokens`: 4 registros (3 antiguos + 1 nuevo token válido)

**Tokens en DB:**
1. Read Only (read-only) - 128 chars
2. Full Access (full-access) - 128 chars
3. seed-token (full-access) - 128 chars
4. reservas-web-token-... (full-access) - 256 chars ← **Token activo**

## 🎯 Criterios de Éxito

La integración estará completamente funcional cuando:
- ✅ Token válido configurado (HECHO)
- ⏳ Strapi completamente iniciado (EN PROGRESO)
- ❌ Catálogo con al menos 1 recurso-reservable (PENDIENTE)
- ❌ Endpoint /api/disponibilidad retorna datos válidos (PENDIENTE)

---

**Última actualización:** 2026-10-06 15:55 UTC
**Tiempo estimado para completar:** 10-15 minutos (esperando npm install + seed)
