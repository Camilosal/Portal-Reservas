#!/usr/bin/env node
/**
 * regenerar-disponibilidad.mjs
 * Cron diario: genera slots para los próximos 30 días en todos los recursos activos
 * y marca como 'agotado' los slots pasados.
 *
 * Uso: node scripts/regenerar-disponibilidad.mjs
 * Cron sugerido: 0 2 * * * (2 AM diario)
 */

const RESERVAS_API = process.env.RESERVAS_API_URL || 'http://localhost:4326';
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

async function strapiPost(endpoint, data) {
  const res = await fetch(`${STRAPI_URL}/api/${endpoint}`, {
    method: 'POST',
    headers: headers(),
    body: JSON.stringify({ data }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Strapi POST ${res.status} on ${endpoint}`);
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

function addMinutes(time, minutes) {
  const [h, m] = time.split(':').map(Number);
  const total = h * 60 + m + minutes;
  return `${String(Math.floor(total / 60) % 24).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
}

function timeToMinutes(time) {
  const [h, m] = time.split(':').map(Number);
  return h * 60 + m;
}

const DEFAULT_CONFIG = {
  dias_semana: [1, 2, 3, 4, 5, 6],
  hora_apertura: '06:00',
  hora_cierre: '18:00',
  duracion_slot_minutos: 240,
  intervalo_entre_slots_minutos: 30,
  capacidad_por_slot: 8,
  anticipacion_minima_horas: 24,
  max_reservas_por_cliente: 3,
  bloqueos: [],
};

function generateSlotsForDate(fecha, config) {
  const dayOfWeek = new Date(fecha + 'T12:00:00').getDay();
  const isoDay = dayOfWeek === 0 ? 7 : dayOfWeek;
  if (!config.dias_semana.includes(isoDay)) return [];
  if (config.bloqueos?.some((b) => b.fecha === fecha)) return [];

  const slots = [];
  let current = config.hora_apertura;
  while (timeToMinutes(current) + config.duracion_slot_minutos <= timeToMinutes(config.hora_cierre)) {
    const fin = addMinutes(current, config.duracion_slot_minutos);
    slots.push({ hora_inicio: current, hora_fin: fin });
    current = addMinutes(current, config.duracion_slot_minutos + config.intervalo_entre_slots_minutos);
  }
  return slots;
}

async function main() {
  console.log('🔄 Regeneración diaria de disponibilidad');

  // 1. Get all active resources with slot-based availability
  const recursosRes = await strapiGet('recursos-reservables',
    'filters[activo][$eq]=true&pagination[pageSize]=100');
  const recursos = (recursosRes.data || []).filter(
    (r) => r.tipo_disponibilidad !== 'bajo_consulta' && r.tipo_disponibilidad !== 'inmediato'
  );
  console.log(`  ${recursos.length} recursos con disponibilidad programable`);

  const hoy = new Date().toISOString().split('T')[0];
  let totalCreados = 0;

  for (const recurso of recursos) {
    const config = { ...DEFAULT_CONFIG, ...(recurso.config_disponibilidad || {}) };

    // Get existing slots for this resource (next 30 days)
    const hasta = new Date(Date.now() + 31 * 86400000).toISOString().split('T')[0];
    const existingRes = await strapiGet('disponibilidades',
      `filters[recurso][slug][$eq]=${recurso.slug}&filters[fecha][$gte]=${hoy}&filters[fecha][$lte]=${hasta}&pagination[pageSize]=500&fields[0]=fecha&fields[1]=hora_inicio`);
    const existingKeys = new Set(
      (existingRes.data || []).map((d) => `${d.fecha}|${d.hora_inicio}`)
    );

    // Generate missing slots
    let creados = 0;
    for (let i = 1; i <= 30; i++) {
      const fecha = new Date(Date.now() + i * 86400000).toISOString().split('T')[0];
      const slots = generateSlotsForDate(fecha, config);
      for (const slot of slots) {
        const key = `${fecha}|${slot.hora_inicio}`;
        if (existingKeys.has(key)) continue;
        await strapiPost('disponibilidades', {
          recurso: recurso.documentId,
          fecha,
          hora_inicio: slot.hora_inicio,
          hora_fin: slot.hora_fin,
          capacidad_total: config.capacidad_por_slot,
          capacidad_ocupada: 0,
          estado: 'abierto',
        });
        creados++;
      }
    }
    if (creados > 0) console.log(`  ✓ ${recurso.nombre}: +${creados} slots`);
    totalCreados += creados;
  }

  // 2. Mark past slots as agotado
  const ayer = new Date(Date.now() - 86400000).toISOString().split('T')[0];
  const pastRes = await strapiGet('disponibilidades',
    `filters[fecha][$lt]=${hoy}&filters[estado][$eq]=abierto&pagination[pageSize]=200`);
  let expirados = 0;
  for (const d of pastRes.data || []) {
    await strapiPut('disponibilidades', d.documentId, { estado: 'agotado' });
    expirados++;
  }

  console.log(`\n✅ Completado: ${totalCreados} slots creados, ${expirados} slots pasados marcados agotado`);
}

main().catch((err) => { console.error('Fatal:', err); process.exit(1); });
