import type { APIRoute } from 'astro';
import { listarAlojamientosAdmin } from '../../../../../lib/admin-hospeda';

export const GET: APIRoute = async () => {
  try {
    const data = await listarAlojamientosAdmin();
    return new Response(JSON.stringify({ data }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (err: any) {
    return new Response(JSON.stringify({ error: err?.message || 'Error consultando alojamientos.' }), {
      status: err?.status || 500,
      headers: { 'Content-Type': 'application/json' },
    });
  }
};
