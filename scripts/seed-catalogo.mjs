#!/usr/bin/env node
/**
 * seed-catalogo.mjs
 * 
 * Siembra el catálogo de recursos-reservables y disponibilidades en Strapi.
 * 
 * Este script:
 * 1. Crea recursos-reservables de ejemplo (experiencias, talleres, consultas)
 * 2. Genera disponibilidades para los próximos 30 días
 * 3. Usa la API de Strapi directamente (requiere token válido)
 * 
 * Uso: node scripts/seed-catalogo.mjs
 * 
 * Variables de entorno opcionales:
 *   STRAPI_URL - URL de Strapi (default: http://localhost:1339)
 *   STRAPI_TOKEN - Token API (default: lee de .env global)
 */

import fs from 'fs';

const STRAPI_URL = process.env.STRAPI_URL || 'http://localhost:1339';
const ENV_FILE = '/home/ubuntu/negocio/.env';

// Leer token del .env si no se proporciona
let STRAPI_TOKEN = process.env.STRAPI_TOKEN;
if (!STRAPI_TOKEN) {
  const envContent = fs.readFileSync(ENV_FILE, 'utf-8');
  const match = envContent.match(/STRAPI_RESERVAS_TOKEN=(.+)/);
  if (match) STRAPI_TOKEN = match[1].trim();
}

if (!STRAPI_TOKEN) {
  console.error('❌ Error: No se encontró STRAPI_RESERVAS_TOKEN en .env');
  console.error('   Ejecuta primero: node scripts/fix-token-mismatch.mjs');
  process.exit(1);
}

const headers = {
  'Content-Type': 'application/json',
  'Authorization': `Bearer ${STRAPI_TOKEN}`,
};

// Datos de ejemplo para sembrar
const RECURSOS_SEED = [
  {
    nombre: 'Visita Guiada a Finca Cafetera',
    tipo: 'experiencia',
    origen: 'iwage_cafe',
    requiere_pago: true,
    precio_base: 150000,
    moneda: 'COP',
    capacidad_maxima: 8,
    duracion_minutos: 240,
    tipo_disponibilidad: 'slot_horario',
    activo: true,
    estado_publicacion: 'publicado',
    descripcion: 'Recorrido por finca cafetera orgánica con degustación incluida',
    config_disponibilidad: {
      dias_semana: [1, 2, 3, 4, 5, 6],
      hora_apertura: '08:00',
      hora_cierre: '16:00',
      duracion_slot_minutos: 240,
      intervalo_entre_slots_minutos: 60,
      capacidad_por_slot: 8,
      anticipacion_minima_horas: 24,
    },
  },
  {
    nombre: 'Taller de Apicultura Sostenible',
    tipo: 'taller',
    origen: 'iwage_meliponas',
    requiere_pago: true,
    precio_base: 200000,
    moneda: 'COP',
    capacidad_maxima: 12,
    duracion_minutos: 180,
    tipo_disponibilidad: 'slot_horario',
    activo: true,
    estado_publicacion: 'publicado',
    descripcion: 'Aprende sobre meliponicultura y producción de miel de abejas nativas',
    config_disponibilidad: {
      dias_semana: [2, 4, 6],
      hora_apertura: '09:00',
      hora_cierre: '15:00',
      duracion_slot_minutos: 180,
      intervalo_entre_slots_minutos: 0,
      capacidad_por_slot: 12,
      anticipacion_minima_horas: 48,
    },
  },
  {
    nombre: 'Consulta Gratuita de Sostenibilidad',
    tipo: 'consulta_gratuita',
    origen: 'espacios_plus',
    requiere_pago: false,
    precio_base: 0,
    moneda: 'COP',
    capacidad_maxima: 1,
    duracion_minutos: 60,
    tipo_disponibilidad: 'slot_horario',
    activo: true,
    estado_publicacion: 'publicado',
    descripcion: 'Asesoría gratuita inicial sobre estrategias de sostenibilidad para tu empresa',
    config_disponibilidad: {
      dias_semana: [1, 2, 3, 4, 5],
      hora_apertura: '10:00',
      hora_cierre: '17:00',
      duracion_slot_minutos: 60,
      intervalo_entre_slots_minutos: 30,
      capacidad_por_slot: 1,
      anticipacion_minima_horas: 24,
    },
  },
  {
    nombre: 'Paquete Ecoturismo Completo',
    tipo: 'paquete',
    origen: 'iwage_naturaleza',
    requiere_pago: true,
    precio_base: 450000,
    moneda: 'COP',
    capacidad_maxima: 6,
    duracion_minutos: 480,
    tipo_disponibilidad: 'fecha_completa',
    activo: true,
    estado_publicacion: 'publicado',
    descripcion: 'Día completo de ecoturismo: visita cafetera + taller apicultura + almuerzo',
    config_disponibilidad: {
      dias_semana: [6, 7],
      capacidad_por_slot: 6,
      anticipacion_minima_horas: 72,
    },
  },
];

async function strapiPost(endpoint, data) {
  const res = await fetch(`${STRAPI_URL}/api/${endpoint}`, {
    method: 'POST',
    headers,
    body: JSON.stringify({ data }),
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) {
    const error = await res.text();
    throw new Error(`Strapi POST ${res.status} on ${endpoint}: ${error}`);
  }
  return res.json();
}

async function strapiGet(endpoint, params = '') {
  const res = await fetch(`${STRAPI_URL}/api/${endpoint}?${params}`, {
    headers,
    signal: AbortSignal.timeout(10000),
  });
  if (!res.ok) throw new Error(`Strapi ${res.status} on ${endpoint}`);
  return res.json();
}

function addMinutes(time, minutes) {
  const [h, m] = time.split(':').map(Number);
  const total = h * 60 + m + minutes;
  const newH = String(Math.floor(total / 60) % 24).padStart(2, '0');
  const newM = String(total % 60).padStart(2, '0');
  return `${newH}:${newM}:00.000`;
}

function timeToMinutes(time) {
  const parts = time.split(':');
  const h = parseInt(parts[0], 10);
  const m = parseInt(parts[1], 10);
  return h * 60 + m;
}

function formatTime(h, m) {
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00.000`;
}

function generateSlotsForDate(fecha, config) {
  const dayOfWeek = new Date(fecha + 'T12:00:00').getDay();
  const isoDay = dayOfWeek === 0 ? 7 : dayOfWeek;
  if (!config.dias_semana.includes(isoDay)) return [];

  const slots = [];
  let currentH = parseInt(config.hora_apertura.split(':')[0], 10);
  let currentM = parseInt(config.hora_apertura.split(':')[1], 10);
  const closeH = parseInt(config.hora_cierre.split(':')[0], 10);
  const closeM = parseInt(config.hora_cierre.split(':')[1], 10);
  const closeTotal = closeH * 60 + closeM;

  while (true) {
    const currentTotal = currentH * 60 + currentM;
    if (currentTotal + config.duracion_slot_minutos > closeTotal) break;
    
    const finTotal = currentTotal + config.duracion_slot_minutos;
    const finH = Math.floor(finTotal / 60);
    const finM = finTotal % 60;
    
    slots.push({
      hora_inicio: formatTime(currentH, currentM),
      hora_fin: formatTime(finH, finM),
    });
    
    const nextTotal = finTotal + config.intervalo_entre_slots_minutos;
    currentH = Math.floor(nextTotal / 60);
    currentM = nextTotal % 60;
  }
  return slots;
}

async function main() {
  console.log('🌱 Seed Catálogo de Recursos-Reservables\n');

  // Verificar que el token funciona
  console.log('1️⃣  Verificando token...');
  try {
    await strapiGet('recursos-reservables', 'pagination[pageSize]=1');
    console.log('   ✓ Token válido\n');
  } catch (err) {
    console.error('   ✗ Token inválido:', err.message);
    console.error('   Ejecuta primero: node scripts/fix-token-mismatch.mjs');
    process.exit(1);
  }

  // Crear recursos
  console.log('2️⃣  Creando recursos-reservables...');
  const recursosCreados = [];
  for (const recurso of RECURSOS_SEED) {
    try {
      const result = await strapiPost('recursos-reservables', recurso);
      recursosCreados.push(result.data);
      console.log(`   ✓ ${recurso.nombre} (ID: ${result.data.documentId})`);
    } catch (err) {
      console.error(`   ✗ Error creando ${recurso.nombre}:`, err.message);
    }
  }
  console.log(`   Total: ${recursosCreados.length} recursos creados\n`);

  // Generar disponibilidades
  console.log('3️⃣  Generando disponibilidades para los próximos 30 días...');
  let totalSlots = 0;
  const hoy = new Date();

  for (const recurso of recursosCreados) {
    if (recurso.tipo_disponibilidad === 'bajo_consulta' || recurso.tipo_disponibilidad === 'inmediato') {
      continue;
    }

    const config = {
      dias_semana: [1, 2, 3, 4, 5, 6],
      hora_apertura: '06:00',
      hora_cierre: '18:00',
      duracion_slot_minutos: 240,
      intervalo_entre_slots_minutos: 30,
      capacidad_por_slot: 8,
      ...(recurso.config_disponibilidad || {}),
    };

    let slotsCreados = 0;
    for (let i = 1; i <= 30; i++) {
      const fecha = new Date(hoy.getTime() + i * 86400000).toISOString().split('T')[0];
      const slots = generateSlotsForDate(fecha, config);

      for (const slot of slots) {
        try {
          await strapiPost('disponibilidades', {
            recurso: recurso.documentId,
            fecha,
            hora_inicio: slot.hora_inicio,
            hora_fin: slot.hora_fin,
            capacidad_total: config.capacidad_por_slot,
            capacidad_ocupada: 0,
            estado: 'abierto',
          });
          slotsCreados++;
        } catch (err) {
          console.error(`   ✗ Error creando slot ${fecha} ${slot.hora_inicio}:`, err.message);
        }
      }
    }

    console.log(`   ✓ ${recurso.nombre}: ${slotsCreados} slots`);
    totalSlots += slotsCreados;
  }

  console.log(`\n✅ Seed completado:`);
  console.log(`   - ${recursosCreados.length} recursos-reservables`);
  console.log(`   - ${totalSlots} disponibilidades (slots)`);
  console.log(`\n🎉 El catálogo está listo para usar.`);
  console.log(`   Prueba: curl "http://localhost:4326/api/disponibilidad?recurso=<slug>&desde=2026-10-07&hasta=2026-11-06"\n`);
}

main().catch((err) => {
  console.error('\n❌ Error fatal:', err.message);
  process.exit(1);
});
