import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { createServer } from 'vite';

const ROOT = path.resolve(import.meta.dirname, '..');

const server = await createServer({
  root: ROOT,
  server: { middlewareMode: true },
  appType: 'custom',
  logLevel: 'silent',
});

const portalUi = await server.ssrLoadModule('/src/lib/portal-ui.ts');

after(async () => {
  await server.close();
});

test('imagenDeRecurso valida URLs seguras y aplica respaldos fotográficos por origen', () => {
  assert.equal(
    portalUi.imagenDeRecurso({
      origen: 'iwage_naturaleza',
      metadata: { imagenes: ['https://cdn.iwage.co/foto1.webp'] },
    }),
    'https://cdn.iwage.co/foto1.webp',
  );

  assert.equal(
    portalUi.imagenDeRecurso({
      origen: 'iwage_cafe',
      metadata: { imagenes: ['javascript:alert(1)', 'data:text/html,xss'] },
    }),
    '/images/portal/hero-cafe.webp',
  );

  assert.equal(
    portalUi.imagenDeRecurso({ origen: 'iwage_tierras' }),
    '/images/portal/hero-tierras.webp',
  );

  assert.equal(portalUi.imagenDeRecurso(null), portalUi.PORTAL_DEFAULT_IMAGE);
});

test('estadoMeta produce etiquetas legibles en español sin guiones bajos', () => {
  const pendPago = portalUi.estadoMeta('pendiente_pago');
  assert.equal(pendPago.label, 'Pendiente de pago');
  assert.equal(pendPago.badgeClass, 'badge-pendiente_pago');

  const enRev = portalUi.estadoMeta('pendiente_aprobacion');
  assert.equal(enRev.label, 'En revisión');
  assert.equal(enRev.badgeClass, 'badge-pendiente_aprobacion');

  const noShow = portalUi.estadoMeta('no_show');
  assert.equal(noShow.label, 'No asistió');
  assert.ok(!noShow.label.includes('_'));

  const custom = portalUi.estadoMeta('estado_desconocido');
  assert.equal(custom.label, 'Estado desconocido');
  assert.equal(custom.badgeClass, 'badge-borrador');
});

test('inicialesNombre y saludoSegunHora devuelven formato consistente', () => {
  assert.equal(portalUi.inicialesNombre('Ana María Pérez'), 'AP');
  assert.equal(portalUi.inicialesNombre('Carlos'), 'CA');
  assert.equal(portalUi.inicialesNombre('   '), 'IW');

  assert.equal(portalUi.saludoSegunHora(new Date('2026-06-15T14:00:00Z')), 'Buenos días'); // 09:00 Bogota
  assert.equal(portalUi.saludoSegunHora(new Date('2026-06-15T20:00:00Z')), 'Buenas tardes'); // 15:00 Bogota
  assert.equal(portalUi.saludoSegunHora(new Date('2026-06-16T02:00:00Z')), 'Buenas noches'); // 21:00 Bogota
});

test('navItemsParaRol y isNavActive respetan roles y subrutas', () => {
  const clienteHrefs = portalUi.navItemsParaRol('cliente').map((i) => i.href);
  assert.ok(clienteHrefs.includes('/mi-cuenta/pedidos'));
  assert.ok(clienteHrefs.includes('/mi-cuenta/predios'));
  assert.ok(!clienteHrefs.includes('/mi-cuenta/alojamientos'));

  const aliadoHrefs = portalUi.navItemsParaRol('aliado').map((i) => i.href);
  assert.ok(aliadoHrefs.includes('/mi-cuenta/alojamientos'));
  assert.ok(aliadoHrefs.includes('/mi-cuenta/recursos'));
  assert.ok(aliadoHrefs.includes('/mi-cuenta/liquidaciones'));
  assert.ok(aliadoHrefs.includes('/mi-cuenta/pedidos'));
  assert.ok(!aliadoHrefs.includes('/vap-tierras'));

  assert.equal(portalUi.isNavActive('/mi-cuenta', '/mi-cuenta'), true);
  assert.equal(portalUi.isNavActive('/mi-cuenta/reservas', '/mi-cuenta'), false);
  assert.equal(portalUi.isNavActive('/mi-cuenta/reservas/RSV-1234', '/mi-cuenta/reservas'), true);
  assert.equal(portalUi.isNavActive('/mi-cuenta/recursos/nuevo', '/mi-cuenta/recursos'), true);
});

test('todas las imágenes y el favicon referenciados existen en public/', () => {
  assert.ok(fs.existsSync(path.join(ROOT, 'public/favicon.svg')));

  const paths = new Set([portalUi.PORTAL_DEFAULT_IMAGE]);
  for (const m of Object.values(portalUi.ORIGEN_META)) paths.add(m.image);
  for (const h of Object.values(portalUi.HERO_SECCIONES)) paths.add(h.image);
  for (const e of portalUi.ECOSISTEMA_ACCESOS) paths.add(e.image);

  for (const rel of paths) {
    assert.ok(rel.startsWith('/images/portal/'), `Ruta inesperada: ${rel}`);
    const full = path.join(ROOT, 'public', rel);
    assert.ok(fs.existsSync(full), `Falta imagen física: ${full}`);
  }
});

test('middleware expone /images/ como prefijo público y todas las vistas usan su layout unificado', () => {
  const middlewareSrc = fs.readFileSync(path.join(ROOT, 'src/middleware.ts'), 'utf8');
  assert.match(middlewareSrc, /PUBLIC_PREFIXES[\s\S]*'\/images\/'/);

  function collectAstro(dir) {
    const out = [];
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = path.join(dir, entry.name);
      if (entry.isDirectory()) out.push(...collectAstro(p));
      else if (entry.name.endsWith('.astro')) out.push(p);
    }
    return out;
  }

  const portalPages = collectAstro(path.join(ROOT, 'src/pages/mi-cuenta'));
  assert.ok(portalPages.length >= 16);
  for (const file of portalPages) {
    const content = fs.readFileSync(file, 'utf8');
    assert.match(content, /<PortalLayout\b/, `${path.relative(ROOT, file)} debe usar PortalLayout`);
  }

  for (const authName of ['login.astro', 'registro.astro', 'recuperar.astro', 'restablecer.astro']) {
    const content = fs.readFileSync(path.join(ROOT, 'src/pages/mi-cuenta', authName), 'utf8');
    assert.match(content, /authMode=\{true\}/, `${authName} debe activar authMode={true}`);
  }

  for (const pubRel of [
    'src/pages/confirmacion/[codigo].astro',
    'src/pages/rastrear.astro',
    'src/pages/rastrear/t/[token].astro',
    'src/pages/estado/[codigo].astro',
  ]) {
    const content = fs.readFileSync(path.join(ROOT, pubRel), 'utf8');
    assert.match(content, /<PublicPortalLayout\b/, `${pubRel} debe usar PublicPortalLayout`);
  }

  const alojamientosSrc = fs.readFileSync(path.join(ROOT, 'src/pages/mi-cuenta/alojamientos.astro'), 'utf8');
  const scriptBlock = alojamientosSrc.split('<script>').pop() || '';
  assert.match(scriptBlock, /const fmtDate\s*=/, 'alojamientos.astro debe definir fmtDate dentro de <script>');
});

test('AppShell y AdminLayout cubren todas las páginas operativas del panel admin', () => {
  const groups = portalUi.adminNavGroups();
  const flatHrefs = groups.flatMap((g) => g.items.map((i) => i.href));
  for (const reqHref of ['/', '/reservas', '/ordenes', '/pagos', '/calendario', '/vap-tierras', '/hospeda-admin', '/recursos?tipo=experiencia', '/aliados', '/recursos', '/cac', '/gestion-apoyo', '/clientes', '/configuracion']) {
    assert.ok(flatHrefs.includes(reqHref), `adminNavGroups debe incluir ${reqHref}`);
  }

  assert.equal(portalUi.isAdminNavActive('/', '/'), true);
  assert.equal(portalUi.isAdminNavActive('/reservas', '/'), false);
  assert.equal(portalUi.isAdminNavActive('/reservas/abc123', '/reservas'), true);

  for (const adminPage of [
    'src/pages/index.astro',
    'src/pages/reservas.astro',
    'src/pages/reservas/[id].astro',
    'src/pages/ordenes.astro',
    'src/pages/ordenes/[id].astro',
    'src/pages/pagos.astro',
    'src/pages/pagos/[id].astro',
    'src/pages/recursos.astro',
    'src/pages/recursos/nuevo.astro',
    'src/pages/recursos/[id].astro',
    'src/pages/hospeda-admin.astro',
    'src/pages/aliados.astro',
    'src/pages/calendario.astro',
    'src/pages/clientes.astro',
    'src/pages/clientes/[id].astro',
    'src/pages/cac.astro',
    'src/pages/vap-tierras.astro',
    'src/pages/gestion-apoyo.astro',
    'src/pages/configuracion.astro',
  ]) {
    const content = fs.readFileSync(path.join(ROOT, adminPage), 'utf8');
    assert.match(content, /<AdminLayout\b/, `${adminPage} debe usar AdminLayout`);
  }

  for (const standaloneFicha of [
    'src/pages/hospeda-admin/ficha.astro',
    'src/pages/recursos/ficha.astro',
  ]) {
    const content = fs.readFileSync(path.join(ROOT, standaloneFicha), 'utf8');
    assert.match(content, /<StandaloneFichaLayout\b/, `${standaloneFicha} debe usar StandaloneFichaLayout`);
  }
});

test('buildBreadcrumbs, alineación de iconos, lista/modal de recursos, configuración y precarga post-pago', () => {
  const adminGroups = portalUi.adminNavGroups();
  const crumbsRecurso = portalUi.buildBreadcrumbs({
    mode: 'admin',
    groups: adminGroups,
    activeHref: '/recursos',
    titulo: 'Recursos Reservables (10)',
  });
  assert.deepEqual(crumbsRecurso, [
    { label: 'Panel Admin', href: '/' },
    { label: 'Ecosistema y Tierras' },
    { label: 'Recursos' },
  ]);

  const crumbsDetalle = portalUi.buildBreadcrumbs({
    mode: 'admin',
    groups: adminGroups,
    activeHref: '/reservas',
    titulo: 'Reserva RSV-123',
    volverHref: '/reservas',
    volverLabel: 'Volver a reservas',
  });
  assert.deepEqual(crumbsDetalle, [
    { label: 'Panel Admin', href: '/' },
    { label: 'Operación diaria' },
    { label: 'Reservas', href: '/reservas' },
    { label: 'Reserva RSV-123' },
  ]);

  const appShell = fs.readFileSync(path.join(ROOT, 'src/components/portal/AppShell.astro'), 'utf8');
  assert.match(appShell, /aria-label="Migas de pan"/);
  assert.match(appShell, /id="shell-notif-btn"[\s\S]{0,180}w-9 h-9 inline-flex items-center justify-center/);
  assert.match(appShell, /id="portal-theme-toggle"[\s\S]{0,180}w-9 h-9 inline-flex items-center justify-center/);

  const configPage = fs.readFileSync(path.join(ROOT, 'src/pages/configuracion.astro'), 'utf8');
  assert.doesNotMatch(configPage, /<div class="max-w-3xl">/);
  assert.match(configPage, /<div class="w-full space-y-6">/);

  const adminRecPage = fs.readFileSync(path.join(ROOT, 'src/pages/recursos.astro'), 'utf8');
  assert.match(adminRecPage, /<table class="portal" id="admin-recursos-table">/);
  assert.match(adminRecPage, /rec-bullet-estado/);
  assert.match(adminRecPage, /id="modal-recurso-detalle"/);

  const portalRecPage = fs.readFileSync(path.join(ROOT, 'src/pages/mi-cuenta/recursos.astro'), 'utf8');
  assert.match(portalRecPage, /<table class="portal" id="aliado-recursos-table">/);
  assert.match(portalRecPage, /aliado-rec-bullet/);
  assert.match(portalRecPage, /id="modal-aliado-agenda"/);
  assert.match(portalRecPage, /\/mi-cuenta\/recursos\/\$\{encodeURIComponent\(r\.documentId\)\}/);

  const confPage = fs.readFileSync(path.join(ROOT, 'src/pages/confirmacion/[codigo].astro'), 'utf8');
  assert.match(confPage, /\/mi-cuenta\/registro\?/);
  assert.match(confPage, /Crear cuenta con mis datos/);

  const regPage = fs.readFileSync(path.join(ROOT, 'src/pages/mi-cuenta/registro.astro'), 'utf8');
  assert.match(regPage, /prefillNombre/);
  assert.match(regPage, /prefillEmail/);
  assert.match(regPage, /prefillTelefono/);
});
