import type { APIRoute } from 'astro';
import { strapiCreate, strapiFetch } from '../../../lib/strapi';

export const POST: APIRoute = async ({ request }) => {
  try {
    const body = await request.json();
    const { nombre, email, telefono, documento_tipo, documento_numero, origen } = body;

    if (!nombre) {
      return new Response(JSON.stringify({ error: 'nombre required' }), { status: 400 });
    }

    // Search existing by telefono or email
    const filters: Record<string, unknown> = {};
    if (telefono) filters.telefono = { $eq: telefono };
    else if (email) filters.email = { $eq: email };

    if (Object.keys(filters).length > 0) {
      const existing = await strapiFetch<Record<string, unknown>>('clientes', { filters });
      if (existing.data.length) {
        return new Response(JSON.stringify({ data: existing.data[0], created: false }), {
          status: 200,
          headers: { 'Content-Type': 'application/json' },
        });
      }
    }

    const created = await strapiCreate<Record<string, unknown>>('clientes', {
      nombre,
      email: email || null,
      telefono: telefono || null,
      documento_tipo: documento_tipo || null,
      documento_numero: documento_numero || null,
      origen: origen || 'directo',
    });

    return new Response(JSON.stringify({ data: created.data, created: true }), {
      status: 201,
      headers: { 'Content-Type': 'application/json' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err.message }), { status: 500 });
  }
};
