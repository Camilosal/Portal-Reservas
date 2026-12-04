/**
 * GET/PUT /api/portal/perfil
 * Datos de contacto del Cliente vinculado a la sesión.
 */
import type { APIRoute } from 'astro';
import { strapiUpdate } from '../../../lib/strapi';
import { getClientePropio } from '../../../lib/portal-data';
import { getPortalToken, refreshPortalSession } from '../../../lib/portal-auth';

const json = (data: unknown, status: number) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

export const GET: APIRoute = async ({ locals }) => {
  const session = locals.portalSession;
  if (!session) return json({ error: 'No autorizado' }, 401);

  try {
    const cliente = await getClientePropio(session);
    return json({
      data: {
        email: session.email,
        rol: session.rol,
        nombre: cliente?.nombre || session.nombre,
        telefono: cliente?.telefono || null,
        documento_tipo: cliente?.documento_tipo || null,
        documento_numero: cliente?.documento_numero || null,
      },
    }, 200);
  } catch (err: any) {
    return json({ error: err.message }, 500);
  }
};

export const PUT: APIRoute = async ({ request, locals }) => {
  const session = locals.portalSession;
  if (!session) return json({ error: 'No autorizado' }, 401);
  if (!session.clienteId) return json({ error: 'La cuenta no tiene perfil de cliente' }, 400);

  try {
    const body = await request.json();
    const nombre = (body.nombre || '').trim();
    const telefono = (body.telefono || '').trim();
    const documentoTipo = (body.documento_tipo || '').trim();
    const documentoNumero = (body.documento_numero || '').trim();

    if (nombre.length < 2) return json({ error: 'El nombre es requerido.' }, 400);

    await strapiUpdate('clientes', session.clienteId, {
      nombre,
      telefono: telefono || null,
      documento_tipo: documentoTipo || null,
      documento_numero: documentoNumero || null,
    });

    // Mantener el nombre de la sesión sincronizado
    const token = getPortalToken(request.headers.get('cookie'));
    if (token) await refreshPortalSession(token, { ...session, nombre }).catch(() => {});

    return json({ data: { mensaje: 'Perfil actualizado.' } }, 200);
  } catch (err: any) {
    return json({ error: err.message }, 500);
  }
};
