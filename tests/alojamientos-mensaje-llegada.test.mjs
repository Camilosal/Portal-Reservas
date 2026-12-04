import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crearMensajeLlegada } from '../src/lib/alojamientos-mensaje-llegada.mjs';

test('personaliza llegada con silencio para quien busca desconectarse', () => {
  const result = crearMensajeLlegada({ nombre: 'Camila', intencion: 'desaparecer' });
  assert.match(result.texto, /entrar por tu cuenta/);
  assert.match(result.texto, /no te escribiremos más/);
});

test('no afirma mediciones que no estén certificadas', () => {
  const result = crearMensajeLlegada({ nombre: 'Camila', intencion: 'trabajar', propiedad: { senales_verificadas: [] } });
  assert.doesNotMatch(result.texto, /Mbps/);
  assert.match(result.texto, /conectividad/);
});

test('solo menciona una ruta cuando el CMS la registra como certificada', () => {
  const result = crearMensajeLlegada({ nombre: 'Camila', intencion: 'explorar', propiedad: { senales_verificadas: [{ estado: 'certificada', senal: { slug: 'ruta_sugerida' }, valor_texto: 'Ambalá y La Martinica' }] } });
  assert.match(result.texto, /Ambalá y La Martinica/);
});
