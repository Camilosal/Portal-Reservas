import type { PortalSession } from './portal-auth';
import { calcularCuentaHashVap } from './portal-vap';

const IWAGE_STRAPI_URL = (process.env.IWAGE_STRAPI_URL || '').replace(/\/$/, '');
const SYNC_TOKEN = process.env.SYNC_TOKEN || '';

function requireBridge() {
  if (!IWAGE_STRAPI_URL || !SYNC_TOKEN) {
    throw new Error('La conexión privada con Alojamientos no está configurada.');
  }
}

function ownerIdentity(session: PortalSession) {
  const aliadoDocumentId = session.rol === 'aliado' && session.aliadoId ? session.aliadoId : '';
  const cuentaPropietarioHash = calcularCuentaHashVap(session.email) || '';
  if (!aliadoDocumentId && !cuentaPropietarioHash) {
    throw new Error('Esta opción requiere iniciar sesión con un correo o cuenta de propietario.');
  }
  return { aliadoDocumentId, cuentaPropietarioHash };
}

function requireOwner(session: PortalSession) {
  if (session.rol !== 'aliado' || !session.aliadoId) {
    throw new Error('Esta opción solo está disponible para propietarios vinculados.');
  }
  requireBridge();
}

async function ownerRequest<T>(
  path: string,
  session: PortalSession,
  body?: Record<string, unknown>,
  options: { allowCuentaHashOnly?: boolean } = {},
): Promise<T> {
  if (options.allowCuentaHashOnly) requireBridge();
  else requireOwner(session);

  const { aliadoDocumentId, cuentaPropietarioHash } = ownerIdentity(session);
  const response = await fetch(IWAGE_STRAPI_URL + '/api/alojamientos-operacion/owner' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'Content-Type': 'application/json',
      'X-Sync-Token': SYNC_TOKEN,
    },
    ...(body
      ? {
          body: JSON.stringify({
            ...body,
            ...(aliadoDocumentId ? { aliadoDocumentId } : {}),
            ...(cuentaPropietarioHash ? { cuentaPropietarioHash } : {}),
          }),
        }
      : {}),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    const message = json?.error?.message || 'No fue posible consultar Alojamientos.';
    const error = new Error(message);
    (error as any).status = response.status;
    throw error;
  }
  return json.data as T;
}

export function listarAlojamientosPropios(session: PortalSession) {
  const { aliadoDocumentId, cuentaPropietarioHash } = ownerIdentity(session);
  const qs = new URLSearchParams();
  if (aliadoDocumentId) qs.set('aliadoDocumentId', aliadoDocumentId);
  if (cuentaPropietarioHash) qs.set('cuentaPropietarioHash', cuentaPropietarioHash);
  return ownerRequest<any[]>('/properties?' + qs.toString(), session, undefined, { allowCuentaHashOnly: true });
}

export function getAlojamientoPropio(session: PortalSession, documentId: string) {
  const { aliadoDocumentId, cuentaPropietarioHash } = ownerIdentity(session);
  const qs = new URLSearchParams();
  if (aliadoDocumentId) qs.set('aliadoDocumentId', aliadoDocumentId);
  if (cuentaPropietarioHash) qs.set('cuentaPropietarioHash', cuentaPropietarioHash);
  return ownerRequest<any>('/properties/' + encodeURIComponent(documentId) + '?' + qs.toString(), session, undefined, { allowCuentaHashOnly: true });
}

export function vincularFolioValoracionPropio(session: PortalSession, folio: string) {
  return ownerRequest<any>('/link-folio', session, { folio }, { allowCuentaHashOnly: true });
}

export async function vincularAliadoAPropiedadesIwage(params: {
  aliadoDocumentId: string;
  email?: string | null;
  propertyDocumentId?: string | null;
  folio?: string | null;
}) {
  requireBridge();
  const cuentaPropietarioHash = calcularCuentaHashVap(params.email) || '';
  const response = await fetch(IWAGE_STRAPI_URL + '/api/alojamientos-operacion/owner/link-aliado', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Sync-Token': SYNC_TOKEN },
    body: JSON.stringify({
      aliadoDocumentId: params.aliadoDocumentId,
      ...(cuentaPropietarioHash ? { cuentaPropietarioHash } : {}),
      ...(params.propertyDocumentId ? { propertyDocumentId: params.propertyDocumentId } : {}),
      ...(params.folio ? { folio: params.folio } : {}),
    }),
  });
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(json?.error?.message || 'No se pudo vincular la propiedad en Iwagé.');
  }
  return json.data;
}

export function crearBloqueoPropio(session: PortalSession, documentId: string, body: Record<string, unknown>) {
  return ownerRequest<any>('/properties/' + encodeURIComponent(documentId) + '/blocks', session, body);
}

export function guardarReglaPropia(session: PortalSession, documentId: string, body: Record<string, unknown>) {
  return ownerRequest<any>('/properties/' + encodeURIComponent(documentId) + '/rules', session, body);
}

export async function eliminarBloqueoPropio(session: PortalSession, documentId: string, blockId: string) {
  requireOwner(session);
  const response = await fetch(
    IWAGE_STRAPI_URL +
      '/api/alojamientos-operacion/owner/properties/' +
      encodeURIComponent(documentId) +
      '/blocks/' +
      encodeURIComponent(blockId) +
      '?aliadoDocumentId=' +
      encodeURIComponent(session.aliadoId || ''),
    {
      method: 'DELETE',
      headers: { 'X-Sync-Token': SYNC_TOKEN },
    },
  );
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(json?.error?.message || 'No se pudo cancelar el bloqueo.');
    (error as any).status = response.status;
    throw error;
  }
  return json.data;
}

export function proponerCambiosPublicados(session: PortalSession, documentId: string, body: Record<string, unknown>) {
  return ownerRequest<any>('/properties/' + encodeURIComponent(documentId) + '/draft-changes', session, body);
}

export function actualizarOportunidadPropia(session: PortalSession, documentId: string, estado: string) {
  return ownerRequest<any>('/recommendations/' + encodeURIComponent(documentId) + '/state', session, { estado });
}

export type FichaIdentity =
  | { session: PortalSession; verificadorActor?: never }
  | { verificadorActor: string; session?: PortalSession | null };

export async function getFichaAlojamiento(documentId: string, identity: FichaIdentity) {
  requireBridge();
  const qs = new URLSearchParams();
  if (identity.verificadorActor) {
    qs.set('verificadorActor', identity.verificadorActor);
  } else if (identity.session) {
    const { aliadoDocumentId, cuentaPropietarioHash } = ownerIdentity(identity.session);
    if (aliadoDocumentId) qs.set('aliadoDocumentId', aliadoDocumentId);
    if (cuentaPropietarioHash) qs.set('cuentaPropietarioHash', cuentaPropietarioHash);
  } else {
    throw new Error('Identidad requerida.');
  }

  const response = await fetch(
    IWAGE_STRAPI_URL + '/api/alojamientos-operacion/owner/properties/' + encodeURIComponent(documentId) + '/sheet?' + qs.toString(),
    { headers: { 'X-Sync-Token': SYNC_TOKEN } },
  );
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(json?.error?.message || 'No se pudo cargar la ficha del alojamiento.');
    (error as any).status = response.status;
    throw error;
  }
  return json.data;
}

export async function guardarFichaAlojamiento(
  documentId: string,
  identity: FichaIdentity,
  payload: { fields: Record<string, unknown>; enviarRevision?: boolean },
) {
  requireBridge();
  const body: Record<string, unknown> = {
    fields: payload.fields,
    enviarRevision: payload.enviarRevision === true,
  };
  if (identity.verificadorActor) {
    body.verificadorActor = identity.verificadorActor;
  } else if (identity.session) {
    const { aliadoDocumentId, cuentaPropietarioHash } = ownerIdentity(identity.session);
    if (aliadoDocumentId) body.aliadoDocumentId = aliadoDocumentId;
    if (cuentaPropietarioHash) body.cuentaPropietarioHash = cuentaPropietarioHash;
    body.actorLabel = identity.session.nombre || identity.session.email || 'propietario';
  } else {
    throw new Error('Identidad requerida.');
  }

  const response = await fetch(
    IWAGE_STRAPI_URL + '/api/alojamientos-operacion/owner/properties/' + encodeURIComponent(documentId) + '/sheet',
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', 'X-Sync-Token': SYNC_TOKEN },
      body: JSON.stringify(body),
    },
  );
  const json = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error(json?.error?.message || 'No se pudo guardar la ficha del alojamiento.');
    (error as any).status = response.status;
    throw error;
  }
  return json.data;
}
