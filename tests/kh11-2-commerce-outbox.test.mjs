import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';
import {
  buildAcquisitionQuoteSnapshot,
  isKh11FlagEnabled,
  signAcquisitionSnapshot,
  verifyAcquisitionSnapshot,
} from '../src/lib/kh11-commerce-core.mjs';
import { buildOutboxEventsFromSnapshot } from '../src/lib/formacion-outbox-core.mjs';

const appRoot = dirname(dirname(fileURLToPath(import.meta.url)));
const readText = (rel) => readFileSync(join(appRoot, rel), 'utf8');

test('KH-11.2 verificación bilateral de snapshot firmado desde Formación', () => {
  const secret = 'secreto-bilateral-sintetico-kh11';
  const built = buildAcquisitionQuoteSnapshot({
    snapshotId: 'snp_bilateral_01',
    issuedAt: '2026-12-05T11:00:00Z',
    expiresAt: '2026-12-05T11:30:00Z',
    moneda: 'COP',
    lineas: [
      {
        linea_id: 'L-1',
        oferta_codigo: 'OF-CURSO-1',
        componentes: [
          {
            componente_id: 'C-CURSO',
            tipo_componente: 'contenido',
            recurso_id: 'rec_curso',
            recurso_slug: 'curso-base',
            version_id: 'ver_1',
            sku_id: 'sku_curso',
            sku_revision: 1,
            beneficiario_subject_key: 'sub_ben_1',
            cantidad_comercial: 1,
            participantes: 1,
            unidades_prestacion: 0,
            precio_unitario_minor: 12000000,
          },
          {
            componente_id: 'C-ACOMP-INC',
            tipo_componente: 'acompanamiento',
            recurso_id: 'rec_acomp',
            recurso_slug: 'mentoria-incluida',
            version_id: 'ver_1',
            sku_id: 'sku_mentoria',
            sku_revision: 1,
            beneficiario_subject_key: 'sub_ben_1',
            cantidad_comercial: 1,
            participantes: 1,
            unidades_prestacion: 2,
            precio_unitario_minor: 0,
            autorizado_monto_cero: true,
          },
        ],
      },
      {
        linea_id: 'L-2',
        oferta_codigo: 'OF-CURSO-1',
        componentes: [
          {
            componente_id: 'C-CURSO-2',
            tipo_componente: 'contenido',
            recurso_id: 'rec_curso',
            recurso_slug: 'curso-base',
            version_id: 'ver_1',
            sku_id: 'sku_curso',
            sku_revision: 1,
            beneficiario_subject_key: 'sub_ben_2',
            cantidad_comercial: 1,
            participantes: 1,
            unidades_prestacion: 0,
            precio_unitario_minor: 12000000,
          },
        ],
      },
    ],
  });

  assert.equal(built.ok, true);
  const signed = signAcquisitionSnapshot(built.snapshot, secret);
  const verified = verifyAcquisitionSnapshot(signed, { secret, now: '2026-12-05T11:10:00Z' });
  assert.equal(verified.ok, true);

  // Rechaza modificación de moneda o monto
  const tampered = { ...signed, moneda: 'USD' };
  assert.equal(verifyAcquisitionSnapshot(tampered, { secret, now: '2026-12-05T11:10:00Z' }).ok, false);
});

test('KH-11.2.04 buildOutboxEventsFromSnapshot separa líneas/componentes y respeta monto cero autorizado', () => {
  const secret = 'secreto-bilateral-sintetico-kh11';
  const built = buildAcquisitionQuoteSnapshot({
    snapshotId: 'snp_outbox_01',
    issuedAt: '2026-12-05T11:00:00Z',
    expiresAt: '2026-12-05T11:30:00Z',
    moneda: 'COP',
    lineas: [
      {
        linea_id: 'L-1',
        oferta_codigo: 'OF-PACK',
        componentes: [
          {
            componente_id: 'C-CONT',
            tipo_componente: 'contenido',
            recurso_id: 'rec_base',
            recurso_slug: 'recurso-compartido',
            version_id: 'ver_1',
            sku_id: 'sku_base',
            sku_revision: 1,
            beneficiario_subject_key: 'sub_1',
            cantidad_comercial: 1,
            participantes: 1,
            unidades_prestacion: 0,
            precio_unitario_minor: 20000000,
          },
          {
            componente_id: 'C-INC',
            tipo_componente: 'acompanamiento',
            recurso_id: 'rec_acomp',
            recurso_slug: 'recurso-compartido',
            version_id: 'ver_1',
            sku_id: 'sku_acomp',
            sku_revision: 1,
            beneficiario_subject_key: 'sub_1',
            cantidad_comercial: 1,
            participantes: 1,
            unidades_prestacion: 1,
            precio_unitario_minor: 0,
            autorizado_monto_cero: true,
          },
        ],
      },
      {
        linea_id: 'L-2',
        oferta_codigo: 'OF-PACK',
        componentes: [
          {
            componente_id: 'C-CONT-2',
            tipo_componente: 'contenido',
            recurso_id: 'rec_base',
            recurso_slug: 'recurso-compartido',
            version_id: 'ver_1',
            sku_id: 'sku_base',
            sku_revision: 1,
            beneficiario_subject_key: 'sub_1',
            cantidad_comercial: 1,
            participantes: 1,
            unidades_prestacion: 0,
            precio_unitario_minor: 20000000,
          },
        ],
      },
    ],
  });

  const signed = signAcquisitionSnapshot(built.snapshot, secret);
  const eventsA = buildOutboxEventsFromSnapshot({
    snapshot: signed,
    ordenCodigo: 'ORD-KH11-01',
    cliente: { email: 'persona@example.invalid', nombre: 'Persona Prueba' },
    occurredAt: '2026-12-05T11:05:00Z',
  });
  const eventsB = buildOutboxEventsFromSnapshot({
    snapshot: signed,
    ordenCodigo: 'ORD-KH11-01',
    cliente: { email: 'persona@example.invalid', nombre: 'Persona Prueba' },
    occurredAt: '2026-12-05T11:05:00Z',
  });

  assert.equal(eventsA.length, 3);
  const ids = new Set(eventsA.map((e) => e.eventId));
  assert.equal(ids.size, 3, 'Cada línea/componente debe generar un eventId v2 distinto');
  for (const id of ids) {
    assert.ok(id.startsWith('res_v2_'));
  }

  // Idempotente ante reintentos
  assert.deepEqual(
    eventsA.map((e) => e.eventId),
    eventsB.map((e) => e.eventId),
  );

  // Componente con monto cero autorizado NO recibe el total de la orden
  const zeroCompEvent = eventsA.find((e) => e.componenteId === 'C-INC');
  assert.equal(zeroCompEvent.amountInCents, 0);
  assert.equal(zeroCompEvent.autorizadoMontoCero, true);
  assert.equal(zeroCompEvent.snapshotTotalMinor, 40000000);

  // Guardas por defecto permanecen deshabilitadas
  assert.equal(isKh11FlagEnabled('KH11_CHECKOUT_ENABLED', {}), false);
  const ordenesSrc = readText('src/pages/api/ordenes/index.ts');
  assert.match(ordenesSrc, /kh11_checkout_disabled/);
});
