import { createHmac, randomUUID } from 'node:crypto';
import type { PortalSession } from './portal-auth';

export class PortalVapError extends Error {
  status: number;
  constructor(message: string, status = 500) {
    super(message);
    this.name = 'PortalVapError';
    this.status = status;
  }
}

export interface ResumenPredioVap {
  id: number | null;
  documentId: string | null;
  folio: string | null;
  codigo: string | null;
  codigo_vap: string | null;
  cola_estado: string;
  estado_proceso: string;
  etapa_inscripcion: string;
  ficha_inicial_validada: boolean;
  carga_documental_habilitada: boolean;
  sello_vap: string | null;
  publicado: boolean;
  fase_actual: number;
  nivel_cobertura: number;
  items_aprobados: number;
  items_total: number;
  solicitudes_ajuste: Array<{
    id: string;
    bloque?: string;
    campo?: string;
    mensaje: string;
    solicitada_por?: string;
    solicitada_en?: string;
    estado: 'pendiente' | 'subsanada' | 'verificada';
    respuesta_propietario?: string | null;
    respondida_en?: string | null;
  }>;
  solicitudes_abiertas: number;
  aprobacion_propietario: {
    momento_actual: 1 | 2 | 3;
    estado: string;
    autoriza_publicacion: boolean;
    aprueba_ficha_publica: boolean;
    aprueba_precio_comercial: boolean;
    precio_aprobado_cop: number | null;
    aprobado_por_propietario_nombre: string | null;
    fecha_aprobacion_propietario: string | null;
    observaciones_propietario: string | null;
    ficha_completada_por_propietario?: boolean;
    completitud_validada?: boolean;
    ultimo_paso_wizard?: number;
  };
  completitud?: {
    porcentaje: number;
    pasos_completos: number;
    pasos_total: number;
    ficha_abierta_propietario: boolean;
    ficha_enviada_propietario: boolean;
    completitud_validada: boolean;
    puede_autorizar_publicacion: boolean;
    faltantes: string[];
  } | null;
  bono_amigo?: {
    emitido: boolean;
    codigo?: string | null;
    cola?: string | null;
    titulo?: string | null;
    beneficio?: string | null;
    valor_cop?: number | null;
    emitido_en?: string | null;
    canal_canje?: string | null;
  } | null;
  archivos_soporte_count: number;
  tiene_cuenta_vinculada: boolean;
  portal_etapa2?: { habilitado: boolean; ruta: string };
  updatedAt?: string | null;
  propiedad: {
    id: number | null;
    documentId: string | null;
    slug: string | null;
    titulo: string | null;
    ubicacion_municipio: string | null;
    vereda: string | null;
    ubicacion_departamento: string | null;
    tipo_propiedad: string | null;
    operacion: 'venta' | 'arriendo';
    precio: number | null;
    area_hectareas: number | null;
    publicado: boolean;
  } | null;
}

export interface EstadoSimplePropietario {
  paso: 1 | 2 | 3;
  etiqueta: string;
  descripcion: string;
  accionLabel: string | null;
  requiereAtencion: boolean;
  badgeClass: string;
}

function getVapBridgeConfig(): { baseUrl: string; token: string } {
  const baseUrl = (process.env.IWAGE_STRAPI_URL || '').trim().replace(/\/+$/, '');
  const token = (process.env.IWAGE_VAP_API_TOKEN || '').trim();
  if (!baseUrl || !token) {
    throw new PortalVapError('La conexión con los expedientes de Tierras no está configurada en este entorno.', 503);
  }
  return { baseUrl, token };
}

/**
 * Deriva exactamente el mismo identificador opaco `acct_<hmac_sha256>` que `app_iwage` sin enviar PII a Strapi.
 */
export function calcularCuentaHashVap(email: string | null | undefined, secret?: string): string | null {
  const cleanEmail = typeof email === 'string' ? email.trim().toLowerCase() : '';
  if (!cleanEmail || !cleanEmail.includes('@')) return null;
  const key = (secret ?? process.env.IWAGE_VAP_API_TOKEN ?? '').trim();
  if (!key) return null;
  const digest = createHmac('sha256', key)
    .update(`iwage-vap-owner:${cleanEmail}`)
    .digest('hex');
  return `acct_${digest}`;
}

export function estadoSimplePropietario(exp: Partial<ResumenPredioVap>): EstadoSimplePropietario {
  const abiertas = Array.isArray(exp.solicitudes_ajuste)
    ? exp.solicitudes_ajuste.filter((s) => s && s.estado === 'pendiente')
    : [];

  if (exp.publicado && exp.estado_proceso === 'publicada') {
    return {
      paso: 3,
      etiqueta: 'Publicada con respaldo VAP',
      descripcion: 'Tu predio ya completó el proceso y aparece en línea con su ficha verificada.',
      accionLabel: 'Ver ficha publicada',
      requiereAtencion: false,
      badgeClass: 'badge-publicado',
    };
  }

  if (exp.estado_proceso === 'vencida') {
    return {
      paso: 3,
      etiqueta: 'Revisión vencida',
      descripcion: 'El periodo de vigencia venció. Puedes renovar la documentación con nuestro equipo.',
      accionLabel: 'Revisar expediente',
      requiereAtencion: true,
      badgeClass: 'badge-cancelada',
    };
  }

  if (abiertas.length > 0) {
    return {
      paso: 3,
      etiqueta: `Requiere ${abiertas.length} ${abiertas.length === 1 ? 'aclaración' : 'aclaraciones'}`,
      descripcion: 'El equipo técnico solicitó precisar un dato antes de aprobar y publicar la ficha.',
      accionLabel: 'Responder ajustes ahora',
      requiereAtencion: true,
      badgeClass: 'badge-pendiente_aprobacion',
    };
  }

  if (!exp.ficha_inicial_validada || exp.estado_proceso === 'ficha_inicial') {
    return {
      paso: 1,
      etiqueta: 'Paso 1 · Registro inicial recibido',
      descripcion: 'Nuestro equipo está revisando los datos básicos para habilitar tu ficha completa y carga de soportes.',
      accionLabel: null,
      requiereAtencion: false,
      badgeClass: 'badge-borrador',
    };
  }

  const puedeAutorizar = Boolean(exp.completitud?.puede_autorizar_publicacion);
  if (puedeAutorizar && !exp.aprobacion_propietario?.autoriza_publicacion) {
    return {
      paso: 3,
      etiqueta: 'Paso 3 · Listo para aprobar publicación',
      descripcion: 'Ya validamos la completitud de tu ficha y soportes. Confirma ficha pública y precio para autorizar la publicación.',
      accionLabel: 'Aprobar para publicar',
      requiereAtencion: true,
      badgeClass: 'badge-pendiente_aprobacion',
    };
  }

  const fichaEnviada =
    Boolean(exp.completitud?.ficha_enviada_propietario) ||
    ['en_revision', 'en_campo', 'en_cuarentena'].includes(String(exp.estado_proceso || ''));
  if (fichaEnviada) {
    return {
      paso: 3,
      etiqueta: 'Paso 3 · Validando completitud y revisión',
      descripcion: 'Recibimos tu ficha completa y soportes. Nuestro equipo está validando completitud para habilitar tu autorización final de publicación.',
      accionLabel: null,
      requiereAtencion: false,
      badgeClass: 'badge-pendiente_aprobacion',
    };
  }

  return {
    paso: 2,
    etiqueta: 'Paso 2 · Completa ficha y documentos',
    descripcion: 'Ya está habilitada la carga guiada paso a paso (identificación, construcciones, cultivos, acceso, agua y soportes por elemento).',
    accionLabel: 'Completar ficha y documentos',
    requiereAtencion: true,
    badgeClass: 'badge-pausado',
  };
}

async function fetchStrapiVap<T>(
  path: string,
  method: 'GET' | 'POST' = 'GET',
  body?: unknown,
  fetcher: typeof fetch = fetch,
): Promise<T> {
  const { baseUrl, token } = getVapBridgeConfig();
  const res = await fetcher(`${baseUrl}${path}`, {
    method,
    headers: {
      'Content-Type': 'application/json',
      'X-Vap-Token': token,
    },
    ...(body !== undefined ? { body: JSON.stringify(body) } : {}),
  });
  const json = await res.json().catch(() => ({}));
  if (!res.ok) {
    const msg = json?.error?.message || json?.error || `Error en servicio VAP (${res.status}).`;
    throw new PortalVapError(msg, res.status);
  }
  return (json?.data ?? json) as T;
}

export async function listarMisPrediosVap(
  session: PortalSession,
  fetcher: typeof fetch = fetch,
): Promise<ResumenPredioVap[]> {
  const cuentaHash = calcularCuentaHashVap(session.email);
  if (!cuentaHash) return [];
  const data = await fetchStrapiVap<ResumenPredioVap[]>(
    `/api/evaluaciones-vap/por-cuenta?cuenta_hash=${encodeURIComponent(cuentaHash)}`,
    'GET',
    undefined,
    fetcher,
  );
  return Array.isArray(data) ? data : [];
}

export async function iniciarPredioVapDesdePortal(
  session: PortalSession,
  input: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
) {
  const cuentaHash = calcularCuentaHashVap(session.email);
  if (!cuentaHash) {
    throw new PortalVapError('No pudimos asociar tu sesión de correo a la cuenta.', 400);
  }
  const titulo = String(input.titulo || '').trim();
  const municipio = String(input.ubicacion_municipio || input.municipio || '').trim();
  const departamento = String(input.ubicacion_departamento || input.departamento || 'Tolima').trim() || 'Tolima';
  const vereda = String(input.vereda || '').trim();
  const tipo_propiedad = String(input.tipo_propiedad || 'finca').trim();
  const operacion = String(input.operacion || 'venta') === 'arriendo' ? 'arriendo' : 'venta';
  const areaNum = Number(String(input.area || '').replace(',', '.'));
  const area_unidad = ['hectareas', 'm2', 'fanegadas'].includes(String(input.area_unidad || ''))
    ? String(input.area_unidad)
    : 'hectareas';
  const precioNum = input.precio ? Number(String(input.precio).replace(/\D/g, '')) : undefined;

  if (titulo.length < 3) throw new PortalVapError('Escribe un nombre para identificar el predio (mínimo 3 caracteres).', 400);
  if (municipio.length < 2) throw new PortalVapError('Indica el municipio del predio.', 400);
  if (!Number.isFinite(areaNum) || areaNum <= 0) throw new PortalVapError('Indica un área aproximada mayor a cero.', 400);

  const folio = randomUUID();
  return await fetchStrapiVap<Record<string, unknown>>(
    '/api/evaluaciones-vap/radicar-ficha-inicial',
    'POST',
    {
      folio,
      radicado_por: 'propietario',
      cuenta_propietario_hash: cuentaHash,
      propiedad: {
        titulo,
        ubicacion_municipio: municipio,
        ubicacion_departamento: departamento,
        ...(vereda ? { vereda } : {}),
        tipo_propiedad,
        operacion,
        area: areaNum,
        area_unidad,
        ...(precioNum && precioNum > 0 ? { precio: precioNum } : {}),
        ...(typeof input.descripcion === 'string' && input.descripcion.trim()
          ? { descripcion: input.descripcion.trim().slice(0, 1500) }
          : {}),
      },
    },
    fetcher,
  );
}

export async function vincularFolioVapEnPortal(
  session: PortalSession,
  folioRaw: string,
  fetcher: typeof fetch = fetch,
): Promise<ResumenPredioVap> {
  const cuentaHash = calcularCuentaHashVap(session.email);
  if (!cuentaHash) {
    throw new PortalVapError('La sesión no tiene un correo válido para vincular predios.', 400);
  }
  const folio = String(folioRaw || '').trim();
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(folio) || /^VAP-[A-Z0-9-]+$/i.test(folio) || /^\d+$/.test(folio)) {
    throw new PortalVapError('Ingresa el folio privado de propietario (no el código público VAP-XXXX).', 400);
  }
  return await fetchStrapiVap<ResumenPredioVap>(
    `/api/evaluaciones-vap/${encodeURIComponent(folio)}/vincular-cuenta`,
    'POST',
    { cuenta_propietario_hash: cuentaHash },
    fetcher,
  );
}

export async function verificarPropiedadFolio(
  session: PortalSession,
  folioRaw: string,
  fetcher: typeof fetch = fetch,
): Promise<Record<string, any>> {
  const cuentaHash = calcularCuentaHashVap(session.email);
  if (!cuentaHash) {
    throw new PortalVapError('Sesión inválida.', 401);
  }
  const folio = String(folioRaw || '').trim();
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(folio) || /^VAP-[A-Z0-9-]+$/i.test(folio) || /^\d+$/.test(folio)) {
    throw new PortalVapError('Folio de expediente inválido.', 400);
  }

  const expediente = await fetchStrapiVap<Record<string, any>>(
    `/api/evaluaciones-vap/expediente/${encodeURIComponent(folio)}`,
    'GET',
    undefined,
    fetcher,
  );

  if (!expediente?.cuenta_propietario_hash || expediente.cuenta_propietario_hash !== cuentaHash) {
    throw new PortalVapError('Este expediente no pertenece a tu cuenta. Vincúlalo primero con su folio.', 403);
  }
  return expediente;
}

export async function responderAjustesDesdePortal(
  session: PortalSession,
  folio: string,
  respuestas: Array<{ id: string; respuesta_propietario: string }>,
  fetcher: typeof fetch = fetch,
) {
  await verificarPropiedadFolio(session, folio, fetcher);
  return await fetchStrapiVap<Record<string, any>>(
    `/api/evaluaciones-vap/${encodeURIComponent(folio.trim())}/responder-ajustes`,
    'POST',
    {
      responsable: session.nombre,
      respuestas_ajuste: respuestas,
    },
    fetcher,
  );
}

export async function aprobarFichaDesdePortal(
  session: PortalSession,
  folio: string,
  body: Record<string, unknown>,
  fetcher: typeof fetch = fetch,
) {
  await verificarPropiedadFolio(session, folio, fetcher);
  return await fetchStrapiVap<Record<string, any>>(
    `/api/evaluaciones-vap/${encodeURIComponent(folio.trim())}/aprobar-ficha-propietario`,
    'POST',
    {
      propietario_nombre: session.nombre,
      autoriza_publicacion: Boolean(body.autoriza_publicacion),
      aprueba_ficha_publica: body.aprueba_ficha_publica !== false,
      aprueba_precio_comercial: Boolean(body.aprueba_precio_comercial),
      ...(body.precio_aprobado_cop ? { precio_aprobado_cop: Number(body.precio_aprobado_cop) } : {}),
      ...(typeof body.observaciones_propietario === 'string' && body.observaciones_propietario.trim()
        ? { observaciones_propietario: body.observaciones_propietario.trim().slice(0, 600) }
        : {}),
    },
    fetcher,
  );
}
