import type { APIRoute } from 'astro';
import { getAliadoPropio } from '../../../lib/portal-data';
import { strapiUpdate } from '../../../lib/strapi';

const json = (data: unknown, status: number) =>
  new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

export const PUT: APIRoute = async ({ request, locals }) => {
  const session = locals.portalSession;
  if (!session) return json({ error: 'No autorizado.' }, 401);
  if (session.rol !== 'aliado' || !session.aliadoId) {
    return json({ error: 'Esta acción está disponible para perfiles de aliado.' }, 403);
  }

  try {
    const body = await request.json();
    const nombre = String(body.nombre || '').trim();
    const email = String(body.email || '').trim().toLowerCase();
    const telefono = String(body.telefono || '').trim();

    if (nombre.length < 2 || nombre.length > 120) {
      return json({ error: 'El nombre comercial debe tener entre 2 y 120 caracteres.' }, 400);
    }
    if (email && (email.length > 160 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))) {
      return json({ error: 'Escribe un correo de contacto válido.' }, 400);
    }
    if (telefono.length > 40) {
      return json({ error: 'El teléfono no puede superar 40 caracteres.' }, 400);
    }

    const aliado = await getAliadoPropio(session);
    if (!aliado) return json({ error: 'No encontramos el perfil comercial de este aliado.' }, 404);

    await strapiUpdate('aliados', aliado.documentId, {
      nombre,
      email: email || null,
      telefono: telefono || null,
    });

    return json({ data: { mensaje: 'Perfil comercial actualizado.' } }, 200);
  } catch (error: any) {
    console.error('[portal-aliado] No se pudo actualizar el perfil comercial:', error?.message || error);
    return json({ error: 'No se pudo guardar el perfil comercial. Intenta de nuevo.' }, 500);
  }
};
