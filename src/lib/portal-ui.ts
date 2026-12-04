import type { PortalRol } from './portal-auth';

export interface OrigenMeta {
  label: string;
  image: string;
  url: string;
}

export const ORIGEN_META: Record<string, OrigenMeta> = {
  iwage_tierras: {
    label: 'Iwagé Tierras',
    image: '/images/portal/hero-tierras.webp',
    url: 'https://tierras.iwage.co',
  },
  iwage_gestion: {
    label: 'Iwagé Hospeda',
    image: '/images/portal/hero-hospeda.webp',
    url: 'https://hospeda.iwage.co',
  },
  iwage_hospeda: {
    label: 'Iwagé Hospeda',
    image: '/images/portal/hero-hospeda.webp',
    url: 'https://hospeda.iwage.co',
  },
  iwage_naturaleza: {
    label: 'Iwagé Naturaleza',
    image: '/images/portal/hero-naturaleza.webp',
    url: 'https://naturaleza.iwage.co',
  },
  iwage_cafe: {
    label: 'Iwagé Café',
    image: '/images/portal/hero-cafe.webp',
    url: 'https://cafe.iwage.co',
  },
  iwage_meliponas: {
    label: 'Iwagé Meliponas',
    image: '/images/portal/hero-meliponas.webp',
    url: 'https://meliponas.iwage.co',
  },
  iwage_granja: {
    label: 'Iwagé Granja',
    image: '/images/portal/hero-granja.webp',
    url: 'https://granja.iwage.co',
  },
  iwage_complementos: {
    label: 'Iwagé Complementos',
    image: '/images/portal/frente-investigacion.webp',
    url: 'https://iwage.co',
  },
  marca_personal: {
    label: 'Iwagé Ecosistema',
    image: '/images/portal/hero-ecosistema.webp',
    url: 'https://iwage.co',
  },
  espacios_plus: {
    label: 'Espacios Plus',
    image: '/images/portal/hero-tierras.webp',
    url: 'https://espaciosplus.com',
  },
};

export const PORTAL_DEFAULT_IMAGE = '/images/portal/hero-ecosistema.webp';

function esUrlImagenSegura(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const trimmed = value.trim();
  if (!trimmed) return false;
  if (/^\/images\/[^\s"'<>]+$/i.test(trimmed)) return true;
  if (/^https:\/\/[^\s"'<>]+$/i.test(trimmed)) return true;
  if (trimmed.startsWith('http://localhost') || trimmed.startsWith('http://127.0.0.1')) return true;
  return false;
}

/**
 * Obtiene una imagen segura y real para un recurso del portal.
 * Prioriza las imágenes registradas en metadata/imagen_url y usa el fallback
 * fotográfico de la marca de origen para garantizar riqueza visual sin enlaces rotos.
 */
export function imagenDeRecurso(recurso?: {
  metadata?: { imagenes?: unknown } | null;
  imagen_url?: unknown;
  origen?: string | null;
} | null): string {
  const imagenes = recurso?.metadata?.imagenes;
  if (Array.isArray(imagenes)) {
    for (const item of imagenes) {
      if (esUrlImagenSegura(item)) return item.trim();
    }
  }
  if (esUrlImagenSegura(recurso?.imagen_url)) {
    return recurso.imagen_url.trim();
  }
  const origenKey = String(recurso?.origen || '').trim();
  if (origenKey && ORIGEN_META[origenKey]) {
    return ORIGEN_META[origenKey].image;
  }
  return PORTAL_DEFAULT_IMAGE;
}

export function etiquetaOrigen(origen?: string | null): string {
  const key = String(origen || '').trim();
  return ORIGEN_META[key]?.label || 'Iwagé';
}

export interface EstadoMeta {
  label: string;
  badgeClass: string;
}

const ESTADO_LABELS: Record<string, string> = {
  confirmada: 'Confirmada',
  pendiente_pago: 'Pendiente de pago',
  pendiente: 'Pendiente',
  completada: 'Completada',
  cancelada: 'Cancelada',
  expirada: 'Expirada',
  reembolsada: 'Reembolsada',
  reembolsado: 'Reembolsado',
  no_show: 'No asistió',
  aprobado: 'Aprobado',
  pagado: 'Pagado',
  creado: 'Creado',
  rechazado: 'Rechazado',
  anulado: 'Anulado',
  error: 'Con error',
  publicado: 'Publicado',
  borrador: 'Borrador',
  pendiente_aprobacion: 'En revisión',
  pendiente_revision: 'Pendiente revisión',
  ajustes_solicitados: 'Ajustes solicitados',
  pausado: 'Pausado',
  emitido: 'Emitido',
  redimido: 'Redimido',
  entregado: 'Entregado',
};

const KNOWN_BADGE_STATES = new Set(Object.keys(ESTADO_LABELS));

export function estadoMeta(estado?: string | null): EstadoMeta {
  const raw = String(estado || '').trim().toLowerCase();
  if (!raw) {
    return { label: 'Sin estado', badgeClass: 'badge-borrador' };
  }
  const label =
    ESTADO_LABELS[raw] ||
    raw
      .replace(/_/g, ' ')
      .replace(/^\w/, (c) => c.toUpperCase());
  const badgeClass = KNOWN_BADGE_STATES.has(raw) ? `badge-${raw}` : 'badge-borrador';
  return { label, badgeClass };
}

export function inicialesNombre(nombre?: string | null): string {
  const clean = String(nombre || '')
    .trim()
    .replace(/\s+/g, ' ');
  if (!clean) return 'IW';
  const parts = clean.split(' ').filter(Boolean);
  if (parts.length === 1) {
    return parts[0].slice(0, 2).toUpperCase();
  }
  return (parts[0][0] + parts[parts.length - 1][0]).toUpperCase();
}

export function saludoSegunHora(date: Date = new Date()): string {
  const hourStr = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Bogota',
    hour: 'numeric',
    hour12: false,
  }).format(date);
  const hour = Number(hourStr);
  if (hour >= 5 && hour < 12) return 'Buenos días';
  if (hour >= 12 && hour < 19) return 'Buenas tardes';
  return 'Buenas noches';
}

export interface PortalNavItem {
  href: string;
  label: string;
  icon: string;
}

export function navItemsParaRol(rol?: PortalRol | string | null): PortalNavItem[] {
  const items: PortalNavItem[] = [
    { href: '/mi-cuenta', label: 'Inicio', icon: 'home' },
    { href: '/mi-cuenta/aprendizaje', label: 'Cursos y contenidos', icon: 'sparkles' },
    { href: '/mi-cuenta/predios', label: 'Mis predios', icon: 'map-pin' },
    { href: '/mi-cuenta/reservas', label: 'Mis reservas', icon: 'calendar' },
    { href: '/mi-cuenta/apoyo', label: 'Mis aportes', icon: 'flask' },
  ];

  if (rol === 'cliente' || rol === 'aliado') {
    items.push({ href: '/mi-cuenta/pedidos', label: 'Mis pedidos', icon: 'package' });
  }

  if (rol === 'aliado') {
    items.push(
      { href: '/mi-cuenta/alojamientos', label: 'Alojamientos', icon: 'bed' },
      { href: '/mi-cuenta/recursos', label: 'Mis recursos', icon: 'layers' },
      { href: '/mi-cuenta/liquidaciones', label: 'Liquidaciones', icon: 'receipt' },
    );
  }

  items.push({ href: '/mi-cuenta/perfil', label: 'Mi perfil', icon: 'user' });
  return items;
}

export function isNavActive(currentPath: string, href: string): boolean {
  const normalizedCurrent = currentPath.replace(/\/+$/, '') || '/mi-cuenta';
  const normalizedHref = href.replace(/\/+$/, '') || '/mi-cuenta';
  if (normalizedHref === '/mi-cuenta') {
    return normalizedCurrent === '/mi-cuenta';
  }
  return normalizedCurrent === normalizedHref || normalizedCurrent.startsWith(`${normalizedHref}/`);
}

export interface PortalNavGroup {
  title: string;
  items: PortalNavItem[];
}

export function portalNavGroups(rol?: PortalRol | string | null): PortalNavGroup[] {
  const espacio: PortalNavItem[] = [
    { href: '/mi-cuenta', label: 'Inicio', icon: 'home' },
    { href: '/mi-cuenta/reservas', label: 'Mis reservas', icon: 'calendar' },
  ];
  if (rol === 'cliente' || rol === 'aliado') {
    espacio.push({ href: '/mi-cuenta/pedidos', label: 'Mis pedidos', icon: 'package' });
  }

  const recursos: PortalNavItem[] = [
    { href: '/mi-cuenta/aprendizaje', label: 'Cursos y contenidos', icon: 'sparkles' },
    { href: '/mi-cuenta/predios', label: 'Mis predios', icon: 'map-pin' },
    { href: '/mi-cuenta/apoyo', label: 'Mis aportes', icon: 'flask' },
  ];

  if (rol === 'aliado') {
    recursos.push(
      { href: '/mi-cuenta/alojamientos', label: 'Mis alojamientos', icon: 'bed' },
      { href: '/mi-cuenta/recursos', label: 'Experiencias y recursos', icon: 'sparkles' },
    );
  }

  const groups: PortalNavGroup[] = [
    { title: 'Mi espacio', items: espacio },
    { title: 'Recursos', items: recursos },
  ];

  if (rol === 'aliado') {
    groups.push({
      title: 'Finanzas',
      items: [{ href: '/mi-cuenta/liquidaciones', label: 'Liquidaciones', icon: 'receipt' }],
    });
  }

  groups.push({
    title: 'Cuenta',
    items: [{ href: '/mi-cuenta/perfil', label: 'Mi perfil', icon: 'user' }],
  });

  return groups;
}

export function adminNavGroups(): PortalNavGroup[] {
  return [
    {
      title: 'Operación diaria',
      items: [
        { href: '/', label: 'Dashboard', icon: 'home' },
        { href: '/reservas', label: 'Reservas', icon: 'calendar' },
        { href: '/ordenes', label: 'Órdenes', icon: 'package' },
        { href: '/pagos', label: 'Pagos Wompi', icon: 'credit-card' },
        { href: '/calendario', label: 'Calendario', icon: 'clock' },
      ],
    },
    {
      title: 'Ecosistema y Tierras',
      items: [
        { href: '/vap-tierras', label: 'VAP Tierras', icon: 'shield-check' },
        { href: '/hospeda-admin', label: 'Hospeda Admin', icon: 'bed' },
        { href: '/recursos?tipo=experiencia', label: 'Experiencias', icon: 'sparkles' },
        { href: '/aliados', label: 'Aliados', icon: 'compass' },
        { href: '/recursos', label: 'Recursos', icon: 'layers' },
        { href: '/cac', label: 'CAC Tierras', icon: 'bar-chart' },
        { href: '/gestion-apoyo', label: 'Apoyo y Códigos', icon: 'flask' },
      ],
    },
    {
      title: 'Directorio y sistema',
      items: [
        { href: '/clientes', label: 'Clientes', icon: 'users' },
        { href: '/configuracion', label: 'Configuración', icon: 'sliders' },
      ],
    },
  ];
}

export function isAdminNavActive(currentPath: string, href: string): boolean {
  const normalizedCurrent = currentPath.replace(/\/+$/, '') || '/';
  const normalizedHref = href.replace(/\/+$/, '') || '/';
  if (normalizedHref === '/') {
    return normalizedCurrent === '/';
  }
  return normalizedCurrent === normalizedHref || normalizedCurrent.startsWith(`${normalizedHref}/`);
}

export interface EcosistemaAcceso {
  id: string;
  nombre: string;
  resumen: string;
  url: string;
  image: string;
}

export const ECOSISTEMA_ACCESOS: EcosistemaAcceso[] = [
  {
    id: 'tierras',
    nombre: 'Tierras',
    resumen: 'Compra, venta y validación técnica VAP de predios rurales en Tolima.',
    url: 'https://tierras.iwage.co/tierras',
    image: '/images/portal/linea-tierras.webp',
  },
  {
    id: 'hospeda',
    nombre: 'Hospeda',
    resumen: 'Estadías en fincas y casas rurales verificadas con operación transparente.',
    url: 'https://hospeda.iwage.co/hospeda',
    image: '/images/portal/linea-hospeda.webp',
  },
  {
    id: 'naturaleza',
    nombre: 'Naturaleza',
    resumen: 'Experiencias guiadas en bosque de niebla, senderos y biodiversidad local.',
    url: 'https://naturaleza.iwage.co/naturaleza',
    image: '/images/portal/linea-naturaleza.webp',
  },
  {
    id: 'cafe',
    nombre: 'Café',
    resumen: 'Café de especialidad cultivado y tostado en el cañón del Ambalá.',
    url: 'https://cafe.iwage.co/cafe',
    image: '/images/portal/linea-cafe.webp',
  },
  {
    id: 'meliponas',
    nombre: 'Meliponas',
    resumen: 'Miel de abejas nativas sin aguijón y colonias de polinización.',
    url: 'https://meliponas.iwage.co/meliponas',
    image: '/images/portal/linea-meliponas.webp',
  },
  {
    id: 'granja',
    nombre: 'Granja Iwagé',
    resumen: 'Laboratorio vivo de agroecología, datos abiertos e investigación en campo.',
    url: 'https://granja.iwage.co/granja',
    image: '/images/portal/linea-granja.webp',
  },
  {
    id: 'formacion',
    nombre: 'Formación Hub',
    resumen: 'Cursos, talleres presenciales, guías técnicas y certificados verificables del ecosistema.',
    url: 'https://formacion.iwage.co',
    image: '/images/portal/frente-investigacion.webp',
  },
];

export interface HeroSeccionConfig {
  eyebrow: string;
  image: string;
  alt: string;
  subtitulo: string;
}

export const HERO_SECCIONES: Record<string, HeroSeccionConfig> = {
  inicio: {
    eyebrow: 'Mi Cuenta · Ecosistema Iwagé',
    image: '/images/portal/hero-meliponas.webp',
    alt: 'Montañas andinas y meliponario Iwagé al amanecer en Tolima',
    subtitulo: 'Gestiona tus reservas, cursos, predios, pedidos y aportes en un solo lugar.',
  },
  aprendizaje: {
    eyebrow: 'Formación y Contenidos',
    image: '/images/portal/hero-granja.webp',
    alt: 'Aprendizaje aplicado, talleres y contenidos del Hub Iwagé',
    subtitulo: 'Accede directo a tus cursos inscritos, aulas virtuales, QR de asistencia y certificados verificables.',
  },
  predios: {
    eyebrow: 'Iwagé Tierras',
    image: '/images/portal/hero-tierras.webp',
    alt: 'Praderas, quebrada y cordillera rural en el Tolima',
    subtitulo: 'Sigue tus expedientes paso a paso, responde aclaraciones y autoriza la publicación.',
  },
  reservas: {
    eyebrow: 'Experiencias y estadías',
    image: '/images/portal/hero-naturaleza.webp',
    alt: 'Sendero entre bosque húmedo andino con luz natural',
    subtitulo: 'Consulta tus fechas confirmadas, estado de pagos con Wompi y detalles de ingreso.',
  },
  pedidos: {
    eyebrow: 'Compras y entregas',
    image: '/images/portal/hero-cafe.webp',
    alt: 'Café de especialidad recién preparado con granos tostados',
    subtitulo: 'Revisa el detalle de tus órdenes unificadas, productos y reservas asociadas.',
  },
  apoyo: {
    eyebrow: 'Laboratorio vivo',
    image: '/images/portal/frente-investigacion.webp',
    alt: 'Evaluación en campo junto al meliponario de investigación Iwagé',
    subtitulo: 'Tu historial de aportes verificados, Códigos Amigo y reconocimientos acumulados.',
  },
  alojamientos: {
    eyebrow: 'Iwagé Hospeda · Propietarios',
    image: '/images/portal/hero-hospeda.webp',
    alt: 'Casa campesina cafetera rodeada de montañas y jardín en Tolima',
    subtitulo: 'Administra reglas, bloqueos propios, demanda por intención y reportes mensuales.',
  },
  recursos: {
    eyebrow: 'Oferta del aliado',
    image: '/images/portal/hero-granja.webp',
    alt: 'Cultivos bajo el sol naciente en la granja rural',
    subtitulo: 'Crea, edita y publica tus experiencias, servicios o productos dentro del ecosistema.',
  },
  liquidaciones: {
    eyebrow: 'Balance informativo',
    image: '/images/portal/hero-granja.webp',
    alt: 'Paisaje agrícola y cultivos en el Tolima',
    subtitulo: 'Consulta los ingresos brutos, comisiones y neto por mes y por intención.',
  },
  perfil: {
    eyebrow: 'Seguridad y contacto',
    image: '/images/portal/hero-ecosistema.webp',
    alt: 'Ilustración de terrazas, río y montañas del ecosistema Iwagé',
    subtitulo: 'Mantén actualizados tus datos de contacto y protege el acceso a tu cuenta.',
  },
};

export interface BreadcrumbItem {
  label: string;
  href?: string;
}

/**
 * Construye migas de pan navegables para el AppShell a partir de los grupos de
 * navegación, la ruta activa y el posible enlace de retorno de una subpágina.
 */
export function buildBreadcrumbs(params: {
  mode: 'admin' | 'portal';
  groups: PortalNavGroup[];
  activeHref: string | null;
  titulo: string;
  volverHref?: string;
  volverLabel?: string;
}): BreadcrumbItem[] {
  const rootHref = params.mode === 'admin' ? '/' : '/mi-cuenta';
  const rootLabel = params.mode === 'admin' ? 'Panel Admin' : 'Mi Cuenta';
  const crumbs: BreadcrumbItem[] = [{ label: rootLabel, href: rootHref }];

  if (params.activeHref === rootHref && !params.volverHref) {
    crumbs.push({ label: params.mode === 'admin' ? 'Dashboard' : 'Inicio' });
    return crumbs;
  }

  const targetHref = params.volverHref || params.activeHref;
  let matchedGroup: PortalNavGroup | undefined;
  let matchedItem: PortalNavItem | undefined;

  if (targetHref) {
    for (const g of params.groups) {
      const found = g.items.find((it) => it.href === targetHref);
      if (found) {
        matchedGroup = g;
        matchedItem = found;
        break;
      }
    }
  }

  if (matchedGroup) {
    crumbs.push({ label: matchedGroup.title });
  }

  if (params.volverHref) {
    const parentLabel =
      matchedItem?.label ||
      (params.volverLabel || '').replace(/^Volver\s+(a|al)\s+/i, '').trim() ||
      'Listado';
    crumbs.push({ label: parentLabel, href: params.volverHref });
    crumbs.push({ label: params.titulo });
    return crumbs;
  }

  crumbs.push({ label: matchedItem?.label || params.titulo });
  return crumbs;
}
