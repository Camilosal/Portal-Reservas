#!/usr/bin/env node
/**
 * expirar-reservas.mjs
 * Cron cada 5 minutos: expira reservas y órdenes pendiente_pago cuyo expira_en ya pasó
 * y libera los slots ocupados.
 *
 * Uso: node scripts/expirar-reservas.mjs
 * Cron sugerido: */5 * * * *
 */

const STRAPI_URL = process.env.STRAPI_URL || 'http://localhost:1339';
const STRAPI_TOKEN = process.env.STRAPI_TOKEN || '';

function headers() {
  const h = { 'Content-Type': 'application/json' };
  if (STRAPI_TOKEN) h['Authorization'] = `Bearer ${STRAPI_TOKEN}`;
  return h;
}

async function strapiGet(endpoint, params = '') {
  const res = await fetch(`${STRAPI_URL}/api/${endpoint}?${params}`, {
    headers: headers(),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Strapi ${res.status} on ${endpoint}`);
  return res.json();
}

async function strapiPut(endpoint, docId, data) {
  const res = await fetch(`${STRAPI_URL}/api/${endpoint}/${docId}`, {
    method: 'PUT',
    headers: headers(),
    body: JSON.stringify({ data }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Strapi PUT ${res.status} on ${endpoint}/${docId}`);
  return res.json();
}

async function liberarSlot(disponibilidadDocId, cantidadPersonas) {
  const res = await strapiGet('disponibilidades',
    `filters[documentId][$eq]=${disponibilidadDocId}`);
  if (!res.data?.length) return;
  const disp = res.data[0];
  const nuevaOcupada = Math.max(0, (disp.capacidad_ocupada ?? 0) - cantidadPersonas);
  await strapiPut('disponibilidades', disponibilidadDocId, {
    capacidad_ocupada: nuevaOcupada,
    estado: nuevaOcupada === 0 ? 'abierto' : disp.estado === 'agotado' ? 'abierto' : disp.estado,
  });
}

async function expirarReservas(now) {
  // Find expired pending standalone reservations (not grouped in an orden)
  const res = await strapiGet('reservas',
    `filters[estado][$eq]=pendiente_pago&filters[expira_en][$lt]=${now}&populate[0]=disponibilidad&pagination[pageSize]=50`);

  const expired = res.data || [];
  if (expired.length === 0) {
    console.log('  Sin reservas expiradas.');
    return 0;
  }

  console.log(`  ${expired.length} reservas expiradas encontradas`);
  let processed = 0;

  for (const reserva of expired) {
    try {
      if (reserva.disponibilidad?.documentId) {
        await liberarSlot(reserva.disponibilidad.documentId, reserva.cantidad_personas || 1);
      }
      await strapiPut('reservas', reserva.documentId, { estado: 'expirada' });
      console.log(`  ✓ ${reserva.codigo} → expirada`);
      processed++;
    } catch (err) {
      console.error(`  ✗ ${reserva.codigo}: ${err.message}`);
    }
  }

  return processed;
}

async function expirarOrdenes(now) {
  // Find expired pending orders (unified cart) and release their reservations' slots
  const res = await strapiGet('ordenes',
    `filters[estado][$eq]=pendiente_pago&filters[expira_en][$lt]=${now}&populate[0]=reservas.disponibilidad&pagination[pageSize]=50`);

  const expired = res.data || [];
  if (expired.length === 0) {
    console.log('  Sin órdenes expiradas.');
    return 0;
  }

  console.log(`  ${expired.length} órdenes expiradas encontradas`);
  let processed = 0;

  for (const orden of expired) {
    try {
      for (const reserva of (orden.reservas || [])) {
        if (reserva.disponibilidad?.documentId) {
          await liberarSlot(reserva.disponibilidad.documentId, reserva.cantidad_personas || 1);
        }
        await strapiPut('reservas', reserva.documentId, { estado: 'expirada' });
      }
      await strapiPut('ordenes', orden.documentId, { estado: 'expirada' });
      console.log(`  ✓ ${orden.codigo} → expirada (${(orden.reservas || []).length} reservas)`);
      processed++;
    } catch (err) {
      console.error(`  ✗ ${orden.codigo}: ${err.message}`);
    }
  }

  return processed;
}

async function main() {
  const now = new Date().toISOString();
  console.log(`⏰ Expiración de reservas/órdenes pendientes (ahora: ${now})`);

  const r = await expirarReservas(now);
  const o = await expirarOrdenes(now);

  console.log(`\n✅ ${r} reservas y ${o} órdenes expiradas procesadas`);
}

main().catch((err) => { console.error('Fatal:', err); process.exit(1); });
