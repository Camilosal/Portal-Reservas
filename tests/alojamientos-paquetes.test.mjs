import test from 'node:test';
import assert from 'node:assert/strict';
import { calcularPrecioPaqueteAlojamiento, resolverTipoReserva } from '../src/lib/alojamientos-paquetes.mjs';

const ficha = (link) => ({ moneda: 'COP', paquetes_habilitados: [link] });
const link = (overrides = {}) => ({
  habilitado: true,
  precio_override: null,
  paquete: {
    slug: 'cena-local', titulo: 'Cena local', activo: true, precio_base: 45000,
    modalidad: 'por_persona', intencion: { slug: 'pareja' },
  },
  ...overrides,
});

test('cotiza paquete por huésped con precio del CMS y aplica el override del activo', () => {
  const result = calcularPrecioPaqueteAlojamiento(ficha(link({ precio_override: '52000' })), {
    slug: 'cena-local', intencionSlug: 'pareja', personas: 2, noches: 2,
  });
  assert.deepEqual(result.quote, {
    slug: 'cena-local', titulo: 'Cena local', intencion_slug: 'pareja', modalidad: 'por_persona',
    precio_unitario: 52000, cantidad: 2, precio_total: 104000, moneda: 'COP',
  });
});

test('cotiza por noche y paquete fijo con sus unidades correspondientes', () => {
  const perNight = ficha(link({ paquete: { ...link().paquete, modalidad: 'por_noche' } }));
  assert.equal(calcularPrecioPaqueteAlojamiento(perNight, {
    slug: 'cena-local', intencionSlug: 'pareja', personas: 2, noches: 3,
  }).quote.precio_total, 135000);

  const fixed = ficha(link({ paquete: { ...link().paquete, modalidad: 'fijo' } }));
  assert.equal(calcularPrecioPaqueteAlojamiento(fixed, {
    slug: 'cena-local', intencionSlug: 'pareja', personas: 4, noches: 3,
  }).quote.precio_total, 45000);
});

test('no cotiza paquetes deshabilitados, inactivos o asignados a otra intención', () => {
  assert.match(calcularPrecioPaqueteAlojamiento(ficha(link({ habilitado: false })), {
    slug: 'cena-local', intencionSlug: 'pareja', personas: 2, noches: 2,
  }).error, /no está habilitado/);
  assert.match(calcularPrecioPaqueteAlojamiento(ficha(link({ paquete: { ...link().paquete, activo: false } })), {
    slug: 'cena-local', intencionSlug: 'pareja', personas: 2, noches: 2,
  }).error, /no está habilitado/);
  assert.match(calcularPrecioPaqueteAlojamiento(ficha(link()), {
    slug: 'cena-local', intencionSlug: 'naturaleza', personas: 2, noches: 2,
  }).error, /no corresponde/);
});

test('no cotiza paquete sin precio ni paquete nocturno sin noches', () => {
  assert.match(calcularPrecioPaqueteAlojamiento(ficha(link({ paquete: { ...link().paquete, precio_base: null } })), {
    slug: 'cena-local', intencionSlug: 'pareja', personas: 2, noches: 1,
  }).error, /precio configurado/);
  assert.match(calcularPrecioPaqueteAlojamiento(ficha(link({ paquete: { ...link().paquete, modalidad: 'por_noche' } })), {
    slug: 'cena-local', intencionSlug: 'pareja', personas: 2, noches: 0,
  }).error, /fechas válidas/);
});


test('reserva directa queda pagada cuando un paquete agrega un precio', () => {
  assert.equal(resolverTipoReserva({ requiere_pago: false }, { precio_total: 45000 }), 'pagada');
  assert.equal(resolverTipoReserva({ requiere_pago: true }, { precio_total: 0 }), 'pagada');
  assert.equal(resolverTipoReserva({ requiere_pago: false }, null), 'gratuita');
});
