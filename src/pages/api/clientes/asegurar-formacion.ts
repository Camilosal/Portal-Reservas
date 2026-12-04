import type { APIRoute } from 'astro';
import { timingSafeEqual } from 'node:crypto';
import { findUserByEmail } from '../../../lib/portal-auth';
import { strapiCreate, strapiFetch } from '../../../lib/strapi';

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

function verifySyncToken(provided: string): boolean {
  const expected = (process.env.RESERVAS_SYNC_TOKEN || process.env.SYNC_TOKEN || '').trim();
  if (!expected || !provided) return false;
  const expBuf = Buffer.from(expected);
  const provBuf = Buffer.from(provided);
  return expBuf.length === provBuf.length && timingSafeEqual(expBuf, provBuf);
}

export const POST: APIRoute = async ({ request }) => {
  const json = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), {
      status,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });

  const syncToken = request.headers.get('x-sync-token') || '';
  if (!verifySyncToken(syncToken)) {
    return json({ ok: false, error: 'Token interno inválido' }, 401);
  }

  let body: Record<string, any>;
  try {
    body = await request.json();
  } catch {
    return json({ ok: false, error: 'JSON inválido' }, 400);
  }

  const email = typeof body?.email === 'string' ? body.email.trim().toLowerCase() : '';
  const nombre = typeof body?.nombre === 'string' ? body.nombre.trim() : '';
  const telefono = typeof body?.telefono === 'string' ? body.telefono.trim() : '';
  const origen = typeof body?.origen === 'string' && body.origen.trim() ? body.origen.trim() : 'directo';

  if (!EMAIL_RE.test(email)) {
    return json({ ok: false, error: 'Correo electrónico inválido' }, 400);
  }
  const resolvedNombre = nombre.length >= 2 ? nombre : email.split('@')[0];

  try {
    const [existingClientes, existingUser] = await Promise.all([
      strapiFetch<Record<string, any>>('clientes', {
        filters: { email: { $eqi: email } },
        pagination: { pageSize: 1 },
      }),
      findUserByEmail(email).catch(() => null),
    ]);

    let cliente = existingClientes.data?.[0] || null;
    let createdCliente = false;

    if (!cliente) {
      const created = await strapiCreate<Record<string, any>>('clientes', {
        nombre: resolvedNombre,
        email,
        telefono: telefono || null,
        origen,
      });
      cliente = created.data;
      createdCliente = true;
    }

    return json({
      ok: true,
      clienteId: cliente?.documentId || null,
      createdCliente,
      hasPortalAccount: Boolean(existingUser?.id),
    });
  } catch (err: any) {
    return json({ ok: false, error: err?.message || 'Error asegurando cliente en Reservas' }, 500);
  }
};
