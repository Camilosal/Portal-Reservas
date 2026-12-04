import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import {
  buildOutboxEventForFormacion,
  extractFormacionTarget,
} from '../src/lib/formacion-outbox-core.mjs';

const require = createRequire(import.meta.url);
const ts = require('typescript');
const source = await readFile(new URL('../src/lib/disponibilidad.ts', import.meta.url), 'utf8');
const js = ts.transpileModule(source, {
  compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022 },
}).outputText;

function loadDisponibilidad() {
  const module = { exports: {} };
  const dependencies = {
    './strapi': {
      strapiFetch: async () => ({ data: [] }),
      strapiCreate: async () => ({ data: {} }),
      strapiUpdate: async () => ({ data: {} }),
      invalidateCache: async () => {},
    },
    './redis': { getRedis: () => null },
  };
  runInNewContext(js, {
    exports: module.exports,
    module,
    require: (id) => dependencies[id] || require(id),
  });
  return module.exports;
}

test('KH-06 generateSlotsForDate respeta ventanas fecha_desde y fecha_hasta de EventEdition', () => {
  const { generateSlotsForDate, parseConfig } = loadDisponibilidad();
  const cfg = parseConfig({
    dias_semana: [1, 2, 3, 4, 5, 6, 7],
    hora_apertura: '09:00',
    hora_cierre: '13:00',
    duracion_slot_minutos: 180,
    intervalo_entre_slots_minutos: 30,
    capacidad_por_slot: 10,
    fecha_desde: '2026-12-20',
    fecha_hasta: '2026-12-20',
    bloqueos: [],
  });

  assert.equal(generateSlotsForDate('2026-12-19', cfg).length, 0);
  const onDay = generateSlotsForDate('2026-12-20', cfg);
  assert.equal(onDay.length, 1);
  assert.equal(onDay[0].hora_inicio, '09:00:00.000');
  assert.equal(generateSlotsForDate('2026-12-21', cfg).length, 0);
});

test('KH-06 extractFormacionTarget y buildOutboxEventForFormacion soportan EventEdition sin programa', () => {
  const recursoEvento = {
    metadata: {
      formacion_recurso_id: 'rec_evt_standalone',
      formacion_recurso_slug: 'encuentro-campo-2026',
      formacion_edicion_id: 'ed_1',
      formacion_edicion_codigo: 'ENC-2026-01',
      formacion_tipo_evento: 'evento',
      formacion_offer_code: 'OF-EVT-01',
      formacion_release_ready: true,
    },
  };

  const target = extractFormacionTarget(recursoEvento);
  assert.ok(target);
  assert.equal(target.recursoSlug, 'encuentro-campo-2026');
  assert.equal(target.edicionCodigo, 'ENC-2026-01');
  assert.equal(target.tipoEvento, 'evento');

  const payload = buildOutboxEventForFormacion({
    eventType: 'enrollment.paid',
    reference: 'RSV-KH06-001',
    recurso: recursoEvento,
    cliente: { email: 'asistente@iwage.co', nombre: 'Ana Evento' },
    reservaSlot: { fecha: '2026-12-20', hora_inicio: '09:00:00.000' },
  });
  assert.equal(payload.eventType, 'grant.activated');
  assert.equal(payload.recursos[0].edicionCodigo, 'ENC-2026-01');
  assert.equal(payload.recursos[0].slot.fecha, '2026-12-20');
});

test('KH-06 getSlotsDisponibles filtra franjas fuera de ventana/inactivas y reconciliarSlotsRecurso cierra obsoletos sin cupo', async () => {
  const updates = [];
  const invalidated = [];
  const module = { exports: {} };
  let queryMode = 'draft_resource';
  const dependencies = {
    './strapi': {
      strapiFetch: async (contentType) => {
        if (contentType === 'recursos-reservables') {
          return {
            data: [
              queryMode === 'draft_resource'
                ? {
                    documentId: 'rec_1',
                    slug: 'nat-2027',
                    activo: false,
                    estado_publicacion: 'borrador',
                    tipo_disponibilidad: 'slot_horario',
                  }
                : {
                    documentId: 'rec_1',
                    slug: 'nat-2027',
                    activo: true,
                    estado_publicacion: 'publicado',
                    tipo_disponibilidad: 'slot_horario',
                    config_disponibilidad: {
                      dias_semana: [6],
                      fecha_desde: '2027-01-16',
                      fecha_hasta: '2027-01-16',
                      hora_apertura: '08:00',
                      hora_cierre: '15:00',
                      duracion_slot_minutos: 180,
                      intervalo_entre_slots_minutos: 60,
                      capacidad_por_slot: 12,
                      bloqueos: [],
                    },
                  },
            ],
          };
        }
        return {
          data: [
            { documentId: 'd_obsoleto', fecha: '2026-12-20', hora_inicio: '08:00:00.000', hora_fin: '11:00:00.000', capacidad_total: 12, capacidad_ocupada: 0 },
            { documentId: 'd_ocupado', fecha: '2026-12-21', hora_inicio: '08:00:00.000', hora_fin: '11:00:00.000', capacidad_total: 12, capacidad_ocupada: 2 },
            { documentId: 'd_valido', fecha: '2027-01-16', hora_inicio: '08:00:00.000', hora_fin: '11:00:00.000', capacidad_total: 12, capacidad_ocupada: 1 },
          ],
        };
      },
      strapiCreate: async () => ({ data: {} }),
      strapiUpdate: async (...args) => { updates.push(args); return { data: {} }; },
      invalidateCache: async (pattern) => { invalidated.push(pattern); },
    },
    './redis': { getRedis: () => null },
  };
  runInNewContext(js, {
    exports: module.exports,
    module,
    require: (id) => dependencies[id] || require(id),
  });

  // Recurso inactivo/borrador retorna 0 slots
  const draftSlots = await module.exports.getSlotsDisponibles('nat-2027', '2026-12-01', '2027-01-31');
  assert.equal(draftSlots.length, 0);

  // Recurso publicado solo devuelve franja de 2027-01-16
  queryMode = 'published_resource';
  const slots = await module.exports.getSlotsDisponibles('nat-2027', '2026-12-01', '2027-01-31');
  assert.equal(slots.length, 1);
  assert.equal(slots[0].documentId, 'd_valido');

  // Reconciliación cierra obsoletos con 0 ocupados, preserva ocupados y limpia caché
  const cfg = module.exports.parseConfig({
    dias_semana: [6],
    fecha_desde: '2027-01-16',
    fecha_hasta: '2027-01-16',
    bloqueos: [],
  });
  const closed = await module.exports.reconciliarSlotsRecurso('rec_1', 'nat-2027', cfg);
  assert.equal(closed, 1);
  assert.equal(updates.length, 1);
  assert.equal(updates[0][1], 'd_obsoleto');
  assert.equal(updates[0][2].estado, 'cancelado');
  assert.ok(invalidated.includes('disp:nat-2027:'));
});
