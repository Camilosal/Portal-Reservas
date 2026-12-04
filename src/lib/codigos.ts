/**
 * Códigos Amigo del laboratorio vivo (app_reservas).
 * Un código por línea de aporte (`aporte-<slug>`) con pago APROBADO.
 * Solo se guarda el hash SHA-256; el valor en claro se muestra al emitir
 * y se envía por correo, nunca se persiste.
 *
 * Tramos iniciales (propuesta H, se recalibran con costos reales):
 * el tramo de un código se calcula con el acumulado verificado del
 * aportante (email + experimento) en el momento de la emisión.
 */
import { createHash, randomBytes } from 'node:crypto';
import { strapiCreate, strapiFetch } from './strapi';
import { getPortalSession, getPortalToken, type PortalSession } from './portal-auth';
import { getSessionToken, validateSession } from './auth';

/** Sesión del portal (cookie portal_session) o null. */
export async function sesionPortal(request: Request): Promise<PortalSession | null> {
  try {
    return await getPortalSession(getPortalToken(request.headers.get('cookie')));
  } catch {
    return null;
  }
}

/** true si la request trae cookie de admin válida. */
export async function esAdmin(request: Request): Promise<boolean> {
  try {
    return await validateSession(getSessionToken(request.headers.get('cookie')));
  } catch {
    return false;
  }
}

/**
 * Tipo operativo del tramo: 'digital' se resuelve en minutos, 'fisico' se
 * agrupa por jornada (y dispara equivalente a los 60 días). El tramo 2 es
 * mixto (taza + acceso) pero cierra como fisico: la entrega solo cierra
 * cuando está todo entregado. H puede reclasificarlo a digital si el flujo
 * se parte en dos entregas.
 */
export const TRAMOS: Array<{ desde: number; reconocimiento: string; tipo: 'digital' | 'fisico' }> = [
  { desde: 20000, reconocimiento: 'Mención en la ficha + foto del avance', tipo: 'digital' },
  { desde: 50000, reconocimiento: 'Taza del meliponario + acceso anticipado a cosechas', tipo: 'fisico' },
  { desde: 100000, reconocimiento: 'Frasco de miel de Ambalá cuando hay cosecha, o visita guiada', tipo: 'fisico' },
  { desde: 200000, reconocimiento: 'Visita personalizada + placa de apadrinamiento', tipo: 'fisico' },
];

export const CODIGO_ALEATORIOS = 6;
const CODIGO_RE = /^IVG-[A-Z0-9]{1,8}-[0-9A-F]{6}$/;

/** Corto del experimento: 3 primeras letras del primer segmento del slug. */
export function cortoDeExperimento(slug: string): string {
  const primero = ((slug || '').split('-')[0] || '').replace(/[^a-z0-9]/gi, '').slice(0, 3).toUpperCase();
  return primero || 'EXP';
}

/** Formato: IVG + experimento corto + 6 aleatorios criptográficos. */
export function generarCodigo(experimentoSlug: string): string {
  const azar = randomBytes(4).toString('hex').toUpperCase().slice(0, CODIGO_ALEATORIOS);
  return `IVG-${cortoDeExperimento(experimentoSlug)}-${azar}`;
}

export function hashCodigo(codigo: string): string {
  return createHash('sha256').update(codigo).digest('hex');
}

export function esFormatoCodigo(codigo: string): boolean {
  return CODIGO_RE.test((codigo || '').trim().toUpperCase());
}

function aNumero(v: unknown): number {
  const n = typeof v === 'number' ? v : Number(v);
  return Number.isFinite(n) ? n : 0;
}

/** Tramo alcanzado con un acumulado verificado (n.º de umbrales cumplidos). */
export function tramoParaAcumulado(acumulado: number): { tramo: number; reconocimiento: string | null; tipo: 'digital' | 'fisico' | null } {
  let tramo = 0;
  let reconocimiento: string | null = null;
  let tipo: 'digital' | 'fisico' | null = null;
  TRAMOS.forEach((t, i) => {
    if (acumulado >= t.desde) {
      tramo = i + 1;
      reconocimiento = t.reconocimiento;
      tipo = t.tipo;
    }
  });
  return { tramo, reconocimiento, tipo };
}

/**
 * Suma verificada de un aportante (email + experimento): líneas de aporte
 * en órdenes con pago aprobado, menos los montos de códigos anulados.
 */
export async function acumuladoAportante(email: string, experimentoSlug: string): Promise<number> {
  const emailN = (email || '').trim().toLowerCase();
  if (!emailN || !experimentoSlug) return 0;
  const [ordenes, anulados] = await Promise.all([
    strapiFetch<Record<string, unknown>>('ordenes', {
      populate: ['pago', 'cliente'],
      pagination: { pageSize: 500 },
      sort: ['createdAt:desc'],
    }),
    strapiFetch<Record<string, unknown>>('codigos', {
      filters: { experimento_slug: { $eq: experimentoSlug }, estado: { $eq: 'anulado' }, email_aportante: { $eqi: emailN } },
      pagination: { pageSize: 500 },
    }),
  ]);
  let total = 0;
  for (const o of (ordenes as any).data || []) {
    const pago = (o as any).pago;
    if (!pago || pago.estado !== 'aprobado') continue;
    const cliEmail = (o as any).cliente?.email;
    if (!cliEmail || String(cliEmail).toLowerCase() !== emailN) continue;
    const items = (o as any).metadata?.items;
    if (!Array.isArray(items)) continue;
    for (const it of items) {
      if (it?.tipo === 'aporte' && it?.experimento_slug === experimentoSlug && aNumero(it?.monto) > 0) {
        total += Math.floor(aNumero(it.monto));
      }
    }
  }
  for (const c of (anulados as any).data || []) {
    if (aNumero((c as any).monto) > 0) total -= Math.floor(aNumero((c as any).monto));
  }
  return Math.max(0, total);
}

export interface CodigoEmitido {
  codigo: string;
  experimento_slug: string;
  monto: number;
  tramo: number;
  reconocimiento: string | null;
}

/**
 * Emite un código por cada línea de aporte de la orden.
 * Best-effort: los errores se loguean y nunca interrumpen al llamador.
 * El acumulado ya incluye el aporte actual (el pago está aprobado al llamar).
 */
export async function emitirCodigosParaOrden(
  orden: any,
  clienteEmail: string,
  clienteNombre?: string
): Promise<CodigoEmitido[]> {
  const emitidos: CodigoEmitido[] = [];
  const items = orden?.metadata?.items;
  if (!Array.isArray(items)) return emitidos;
  const email = (clienteEmail || '').trim().toLowerCase();
  if (!email) return emitidos;
  const ahora = new Date().toISOString();

  for (const it of items) {
    if (it?.tipo !== 'aporte' || !it?.experimento_slug || aNumero(it?.monto) <= 0) continue;
    const monto = Math.floor(aNumero(it.monto));
    try {
      const acumulado = await acumuladoAportante(email, it.experimento_slug).catch(() => 0);
      const { tramo, reconocimiento, tipo } = tramoParaAcumulado(acumulado);
      let codigo = '';
      let hash = '';
      for (let intento = 0; intento < 5; intento++) {
        const candidato = generarCodigo(it.experimento_slug);
        const h = hashCodigo(candidato);
        const existe = await strapiFetch<Record<string, unknown>>('codigos', {
          filters: { codigo_hash: { $eq: h } },
        }).catch(() => null);
        if (!existe || (existe as any).data.length === 0) {
          codigo = candidato;
          hash = h;
          break;
        }
      }
      if (!codigo) {
        console.warn(`[Codigos] Sin código único para ${it.experimento_slug} tras 5 intentos`);
        continue;
      }
      await strapiCreate<Record<string, unknown>>('codigos', {
        codigo_hash: hash,
        cola: codigo.slice(-4),
        experimento_slug: it.experimento_slug,
        monto,
        moneda: 'COP',
        email_aportante: email,
        nombre_aportante: (clienteNombre || '').slice(0, 120) || null,
        tramo,
        reconocimiento,
        tipo_reconocimiento: tipo,
        estado: 'activo',
        orden_codigo: orden?.codigo || null,
        emitida_en: ahora,
        verificada_en: ahora,
      });
      emitidos.push({ codigo, experimento_slug: it.experimento_slug, monto, tramo, reconocimiento });
    } catch (err: any) {
      console.warn(`[Codigos] Error emitiendo para ${it?.experimento_slug}: ${err?.message}`);
    }
  }
  return emitidos;
}

/** Busca un código por su valor en claro (vía hash). */
export async function buscarCodigo(codigo: string): Promise<any | null> {
  const limpio = (codigo || '').trim().toUpperCase();
  if (!limpio) return null;
  const res = await strapiFetch<Record<string, unknown>>('codigos', {
    filters: { codigo_hash: { $eq: hashCodigo(limpio) } },
  });
  return (res as any).data[0] || null;
}

export interface BonoVapRegistroInput {
  codigo: string;
  email_aportante: string;
  nombre_aportante?: string | null;
  codigo_vap?: string | null;
  beneficio?: string | null;
  valor_cop?: number | null;
}

/**
 * Sincroniza idempotente en Strapi (colección `codigos`) un Código Amigo emitido
 * al completar la ficha VAP en tierras.iwage.co.
 */
export async function sincronizarBonoVapEnStrapiReservas(
  input: BonoVapRegistroInput,
): Promise<{ ok: boolean; cola: string; existente?: boolean; emitido?: boolean }> {
  const codigo = String(input.codigo || '').trim().toUpperCase();
  const email = String(input.email_aportante || '').trim().toLowerCase();
  if (!esFormatoCodigo(codigo)) {
    throw new Error('Formato de Código Amigo inválido.');
  }
  if (!email || !email.includes('@')) {
    throw new Error('Correo de propietario inválido.');
  }
  const nombre = String(input.nombre_aportante || '').trim().slice(0, 120);
  const codigoVap = String(input.codigo_vap || '').trim().slice(0, 64);
  const beneficio = String(
    input.beneficio ||
      'Cortesía en Café o Meliponario Iwagé ($50.000) + prioridad en validación VAP.',
  )
    .trim()
    .slice(0, 240);
  const valorCop =
    Number.isFinite(Number(input.valor_cop)) && Number(input.valor_cop) > 0
      ? Math.floor(Number(input.valor_cop))
      : 50000;

  const hash = hashCodigo(codigo);
  const existente = await strapiFetch<Record<string, unknown>>('codigos', {
    filters: { codigo_hash: { $eq: hash } },
    pagination: { pageSize: 1 },
  });
  if (Array.isArray((existente as any)?.data) && (existente as any).data.length > 0) {
    return { ok: true, cola: codigo.slice(-4), existente: true };
  }

  const ahora = new Date().toISOString();
  await strapiCreate<Record<string, unknown>>('codigos', {
    codigo_hash: hash,
    cola: codigo.slice(-4),
    experimento_slug: 'ficha-vap-tierras',
    monto: valorCop,
    moneda: 'COP',
    email_aportante: email,
    nombre_aportante: nombre || null,
    tramo: 2,
    reconocimiento: beneficio,
    tipo_reconocimiento: 'fisico',
    estado: 'activo',
    orden_codigo: codigoVap || null,
    emitida_en: ahora,
    verificada_en: ahora,
  });
  return { ok: true, cola: codigo.slice(-4), emitido: true };
}
