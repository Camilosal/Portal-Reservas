import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildStoreNodeSyncEvent,
  extractRutaContextFromSource,
  resolveStoreNodeTargetState,
} from '../src/lib/kh12-store-sync-core.mjs';

test('KH-12.7 extractRutaContextFromSource extrae ruta_slug y nodo_codigo desde origen_url o metadata', () => {
  const fromUrl = extractRutaContextFromSource(
    'https://meliponas.iwage.co/tienda/caja?utm_source=formacion&ruta_slug=implementar-mi-meliponario&nodo_codigo=meli-n-caja',
  );
  assert.deepEqual(fromUrl, {
    rutaSlug: 'implementar-mi-meliponario',
    nodoCodigo: 'meli-n-caja',
  });

  const fromMeta = extractRutaContextFromSource(null, {
    ruta_context: { rutaSlug: 'otra-ruta', nodoCodigo: 'n-2' },
  });
  assert.deepEqual(fromMeta, { rutaSlug: 'otra-ruta', nodoCodigo: 'n-2' });
});

test('KH-12.7 buildStoreNodeSyncEvent genera eventos deterministas solo para 2a/2b y mapea estados', () => {
  assert.equal(resolveStoreNodeTargetState('bien_fisico_tienda', 'payment.approved'), 'adquirido');
  assert.equal(resolveStoreNodeTargetState('servicio_fisico_tienda', 'payment.approved'), 'reservado');
  assert.equal(resolveStoreNodeTargetState('servicio_fisico_tienda', 'reservation.completed'), 'realizado');
  assert.equal(resolveStoreNodeTargetState('asociado_formacion', 'payment.approved'), null);

  const ev1 = buildStoreNodeSyncEvent({
    ordenCodigo: 'ORD-TIENDA-1',
    reservaCodigo: 'RSV-1',
    recurso: { slug: 'meliponas-caja-af-estandar', clasificacion_ecosistema: 'bien_fisico_tienda' },
    eventKind: 'payment.approved',
    rutaSlug: 'implementar-mi-meliponario',
    nodoCodigo: 'meli-n-caja',
    cliente: { email: 'ANA@example.invalid', nombre: 'Ana', documentId: 'cli-1' },
    occurredAt: '2026-12-06T21:00:00Z',
  });

  const ev1Dup = buildStoreNodeSyncEvent({
    ordenCodigo: 'ORD-TIENDA-1',
    reservaCodigo: 'RSV-1',
    recurso: { slug: 'meliponas-caja-af-estandar', clasificacion_ecosistema: 'bien_fisico_tienda' },
    eventKind: 'payment.approved',
    rutaSlug: 'implementar-mi-meliponario',
    nodoCodigo: 'meli-n-caja',
    cliente: { email: 'ana@example.invalid', nombre: 'Ana' },
    occurredAt: '2026-12-06T21:05:00Z',
  });

  assert.ok(ev1);
  assert.equal(ev1.schemaVersion, 'kh12.store-sync.v1');
  assert.equal(ev1.estadoDestino, 'adquirido');
  assert.equal(ev1.eventId, ev1Dup.eventId);

  const ignoredFormacion = buildStoreNodeSyncEvent({
    ordenCodigo: 'ORD-FRM-1',
    recurso: { slug: 'frm-curso', clasificacion_ecosistema: 'asociado_formacion' },
    eventKind: 'payment.approved',
    cliente: { email: 'ana@example.invalid' },
  });
  assert.equal(ignoredFormacion, null);
});
