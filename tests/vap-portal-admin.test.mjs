import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { createHmac } from 'node:crypto';
import { createServer } from 'vite';

const server = await createServer({
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

const portalVap = await server.ssrLoadModule('/src/lib/portal-vap.ts');
const adminVap = await server.ssrLoadModule('/src/lib/admin-vap.ts');

after(async () => {
  await server.close();
});

test('portal-vap genera hash idéntico al algoritmo HMAC de app_iwage', () => {
  const secret = 'vap-shared-secret-2026';
  const expected =
    'acct_' +
    createHmac('sha256', secret).update('iwage-vap-owner:propietario@iwage.co').digest('hex');

  const actual = portalVap.calcularCuentaHashVap('  Propietario@Iwage.CO ', secret);
  assert.equal(actual, expected);
  assert.equal(portalVap.calcularCuentaHashVap('sin-arroba', secret), null);
});

test('estadoSimplePropietario traduce todos los estados del flujo a los 3 pasos simples', () => {
  const s1 = portalVap.estadoSimplePropietario({ ficha_inicial_validada: false, estado_proceso: 'ficha_inicial' });
  assert.equal(s1.paso, 1);

  const s2 = portalVap.estadoSimplePropietario({
    ficha_inicial_validada: true,
    carga_documental_habilitada: true,
    estado_proceso: 'en_documentacion',
  });
  assert.equal(s2.paso, 2);

  const sAjuste = portalVap.estadoSimplePropietario({
    ficha_inicial_validada: true,
    carga_documental_habilitada: true,
    solicitudes_ajuste: [{ id: 'aj1', mensaje: 'Falta plano', estado: 'pendiente' }],
  });
  assert.equal(sAjuste.paso, 3);
  assert.equal(sAjuste.requiereAtencion, true);
  assert.match(sAjuste.etiqueta, /1 aclaración/i);

  const sPub = portalVap.estadoSimplePropietario({
    publicado: true,
    estado_proceso: 'publicada',
    ficha_inicial_validada: true,
  });
  assert.equal(sPub.paso, 3);
  assert.equal(sPub.requiereAtencion, false);
});

test('verificarPropiedadFolio protege expedientes contra acceso cruzado entre cuentas', async () => {
  const prevUrl = process.env.IWAGE_STRAPI_URL;
  const prevToken = process.env.IWAGE_VAP_API_TOKEN;
  process.env.IWAGE_STRAPI_URL = 'http://iwage_strapi:1337';
  process.env.IWAGE_VAP_API_TOKEN = 'test-token-123';

  try {
    const duenaSession = {
      userId: 10,
      email: 'duena@finca.co',
      nombre: 'Ana Dueña',
      clienteId: 'cli-1',
      aliadoId: null,
      rol: 'cliente',
    };
    const intrusoSession = {
      userId: 11,
      email: 'otro@intruso.co',
      nombre: 'Otro Usuario',
      clienteId: 'cli-2',
      aliadoId: null,
      rol: 'cliente',
    };
    const duenaHash = portalVap.calcularCuentaHashVap(duenaSession.email, 'test-token-123');

    const mockFetch = async () =>
      new Response(
        JSON.stringify({
          data: {
            codigo: 'VAP-2026-0001',
            folio: 'folio-privado-1234',
            cuenta_propietario_hash: duenaHash,
          },
        }),
        { status: 200, headers: { 'Content-Type': 'application/json' } },
      );

    const okExp = await portalVap.verificarPropiedadFolio(duenaSession, 'folio-privado-1234', mockFetch);
    assert.equal(okExp.codigo, 'VAP-2026-0001');

    await assert.rejects(
      () => portalVap.verificarPropiedadFolio(intrusoSession, 'folio-privado-1234', mockFetch),
      (err) => err instanceof portalVap.PortalVapError && err.status === 403,
    );
  } finally {
    if (prevUrl === undefined) delete process.env.IWAGE_STRAPI_URL;
    else process.env.IWAGE_STRAPI_URL = prevUrl;
    if (prevToken === undefined) delete process.env.IWAGE_VAP_API_TOKEN;
    else process.env.IWAGE_VAP_API_TOKEN = prevToken;
  }
});

test('admin-vap enruta acciones del equipo al endpoint Strapi correcto con X-Vap-Token', async () => {
  const prevUrl = process.env.IWAGE_STRAPI_URL;
  const prevToken = process.env.IWAGE_VAP_API_TOKEN;
  process.env.IWAGE_STRAPI_URL = 'http://iwage_strapi:1337';
  process.env.IWAGE_VAP_API_TOKEN = 'op-secret-999';

  const calls = [];
  const mockFetch = async (url, init) => {
    calls.push({ url: String(url), method: init?.method, headers: init?.headers, body: init?.body });
    return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 });
  };

  try {
    await adminVap.obtenerBandejaEquipoVap({ filtro: 'por_validar_inicio', q: 'ibague' }, mockFetch);
    await adminVap.ejecutarAccionEquipoVap('VAP-2026-ABC', 'validar_ficha_inicial', { validador: 'Camilo' }, mockFetch);
    await adminVap.ejecutarAccionEquipoVap(
      'VAP-2026-ABC',
      'solicitar_ajustes_propietario',
      { validador: 'Camilo', solicitudes_ajuste: [{ bloque: 'B1', mensaje: 'Revisar área' }] },
      mockFetch,
    );
    await adminVap.ejecutarAccionEquipoVap('global', 'vencer_expiradas', {}, mockFetch);

    assert.equal(calls.length, 4);
    assert.match(calls[0].url, /\/api\/evaluaciones-vap\/bandeja-equipo\?filtro=por_validar_inicio&q=ibague$/);
    assert.equal(calls[0].headers['X-Vap-Token'], 'op-secret-999');
    assert.match(calls[1].url, /\/api\/evaluaciones-vap\/VAP-2026-ABC\/validar-ficha-inicial$/);
    assert.match(calls[2].url, /\/api\/evaluaciones-vap\/VAP-2026-ABC\/solicitar-ajustes$/);
    const bodySolicitar = JSON.parse(calls[2].body);
    assert.equal(bodySolicitar.validador, 'Camilo');
    assert.equal(bodySolicitar.solicitudes_ajuste[0].bloque, 'B1');
    assert.match(calls[3].url, /\/api\/evaluaciones-vap\/vencer-expiradas$/);

    const duenaSession = {
      userId: 10,
      email: 'duena@finca.co',
      nombre: 'Ana Dueña',
      clienteId: 'cli-1',
      aliadoId: null,
      rol: 'cliente',
    };
    const duenaHash = portalVap.calcularCuentaHashVap(duenaSession.email, 'op-secret-999');
    const portalCalls = [];
    const mockPortalFetch = async (url, init) => {
      portalCalls.push({ url: String(url), method: init?.method, body: init?.body });
      if (String(url).includes('/expediente/')) {
        return new Response(
          JSON.stringify({
            data: { codigo: 'VAP-2026-ABC', folio: 'folio-privado-1234', cuenta_propietario_hash: duenaHash },
          }),
          { status: 200 },
        );
      }
      return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 });
    };
    await portalVap.responderAjustesDesdePortal(
      duenaSession,
      'folio-privado-1234',
      [{ id: 'aj1', respuesta_propietario: 'Se adjuntó plano topográfico firmado.' }],
      mockPortalFetch,
    );
    assert.equal(portalCalls.length, 2);
    assert.match(portalCalls[1].url, /\/api\/evaluaciones-vap\/folio-privado-1234\/responder-ajustes$/);
    const bodyResponder = JSON.parse(portalCalls[1].body);
    assert.equal(bodyResponder.responsable, 'Ana Dueña');
    assert.equal(bodyResponder.respuestas_ajuste[0].id, 'aj1');
  } finally {
    if (prevUrl === undefined) delete process.env.IWAGE_STRAPI_URL;
    else process.env.IWAGE_STRAPI_URL = prevUrl;
    if (prevToken === undefined) delete process.env.IWAGE_VAP_API_TOKEN;
    else process.env.IWAGE_VAP_API_TOKEN = prevToken;
  }
});


test('portal-vap bloquea botón de aprobar publicación cuando completitud no está validada y emite bono en Reservas con auth', async () => {
  // Sin completitud validada: nunca devuelve "Aprobar para publicar" aunque carga_documental_habilitada=true
  const recienIniciado = portalVap.estadoSimplePropietario({
    ficha_inicial_validada: true,
    carga_documental_habilitada: true,
    estado_proceso: 'en_documentacion',
    completitud: {
      porcentaje: 0,
      pasos_completos: 0,
      pasos_total: 6,
      ficha_abierta_propietario: false,
      ficha_enviada_propietario: false,
      completitud_validada: false,
      puede_autorizar_publicacion: false,
      faltantes: ['Paso 1'],
    },
  });
  assert.equal(recienIniciado.paso, 2);
  assert.equal(recienIniciado.accionLabel, 'Completar ficha y documentos');

  // Ficha enviada por propietario esperando validación de completitud
  const esperandoValidacion = portalVap.estadoSimplePropietario({
    ficha_inicial_validada: true,
    carga_documental_habilitada: true,
    estado_proceso: 'en_revision',
    completitud: {
      porcentaje: 100,
      pasos_completos: 6,
      pasos_total: 6,
      ficha_abierta_propietario: true,
      ficha_enviada_propietario: true,
      completitud_validada: false,
      puede_autorizar_publicacion: false,
      faltantes: [],
    },
  });
  assert.equal(esperandoValidacion.paso, 3);
  assert.equal(esperandoValidacion.accionLabel, null);
  assert.equal(esperandoValidacion.requiereAtencion, false);

  // Completitud validada: desbloquea aprobación
  const listoParaAprobar = portalVap.estadoSimplePropietario({
    ficha_inicial_validada: true,
    carga_documental_habilitada: true,
    estado_proceso: 'en_revision',
    completitud: {
      porcentaje: 100,
      pasos_completos: 6,
      pasos_total: 6,
      ficha_abierta_propietario: true,
      ficha_enviada_propietario: true,
      completitud_validada: true,
      puede_autorizar_publicacion: true,
      faltantes: [],
    },
  });
  assert.equal(listoParaAprobar.paso, 3);
  assert.equal(listoParaAprobar.accionLabel, 'Aprobar para publicar');
  assert.equal(listoParaAprobar.requiereAtencion, true);

  // admin-vap valida completitud al endpoint Strapi correcto
  const prevUrl = process.env.IWAGE_STRAPI_URL;
  const prevToken = process.env.IWAGE_VAP_API_TOKEN;
  process.env.IWAGE_STRAPI_URL = 'http://iwage_strapi:1337';
  process.env.IWAGE_VAP_API_TOKEN = 'op-secret-999';
  const calls = [];
  try {
    await adminVap.ejecutarAccionEquipoVap(
      'VAP-2026-COMP1',
      'validar_completitud',
      { validador: 'Revisor Camilo' },
      async (url, init) => {
        calls.push({ url: String(url), body: JSON.parse(String(init?.body || '{}')) });
        return new Response(JSON.stringify({ data: { ok: true } }), { status: 200 });
      },
    );
    assert.equal(calls.length, 1);
    assert.match(calls[0].url, /\/api\/evaluaciones-vap\/VAP-2026-COMP1\/validar-completitud$/);
    assert.equal(calls[0].body.validador, 'Revisor Camilo');
  } finally {
    if (prevUrl === undefined) delete process.env.IWAGE_STRAPI_URL;
    else process.env.IWAGE_STRAPI_URL = prevUrl;
    if (prevToken === undefined) delete process.env.IWAGE_VAP_API_TOKEN;
    else process.env.IWAGE_VAP_API_TOKEN = prevToken;
  }
});

test('portal-ui usa Mis predios sin mencionar Proceso VAP y admin-vap firma enlaces de acompañamiento', async () => {
  const portalUi = await server.ssrLoadModule('/src/lib/portal-ui.ts');

  const navCliente = portalUi.navItemsParaRol('cliente');
  const prediosNav = navCliente.find((n) => n.href === '/mi-cuenta/predios');
  assert.equal(prediosNav?.label, 'Mis predios');

  const navGrupos = portalUi.portalNavGroups('cliente');
  const recursos = navGrupos.find((g) => g.title === 'Recursos');
  assert.equal(recursos?.items.find((n) => n.href === '/mi-cuenta/predios')?.label, 'Mis predios');
  assert.ok(recursos?.items.some((n) => n.href === '/mi-cuenta/aprendizaje'));
  assert.equal(portalUi.HERO_SECCIONES.predios.eyebrow, 'Iwagé Tierras');
  assert.ok(!/VAP/i.test(portalUi.HERO_SECCIONES.inicio.subtitulo));

  const token = adminVap.crearTokenAsistenciaVerificadorVap({
    ref: 'folio-abc-123',
    codigo: 'VAP-2026-9001',
    actor: 'Auditora Laura',
    secret: 'shared-secret-test',
    ahoraMs: 1_800_000_000_000,
  });
  assert.ok(token && token.includes('.'));
  const url = adminVap.crearEnlaceFichaVerificadorVap({
    tierrasPublicUrl: 'https://tierras.iwage.co',
    ref: 'folio-abc-123',
    codigo: 'VAP-2026-9001',
    actor: 'Auditora Laura',
    secret: 'shared-secret-test',
    ahoraMs: 1_800_000_000_000,
  });
  assert.match(url, /^https:\/\/tierras\.iwage\.co\/tierras\/herramientas\/expediente-vap\?/);
  assert.match(url, /codigo=VAP-2026-9001/);
  assert.match(url, /vtok=/);
});
