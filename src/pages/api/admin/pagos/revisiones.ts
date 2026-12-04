import type { APIRoute } from 'astro';
import { strapiAction } from '../../../../lib/strapi';

export const GET: APIRoute = async ({ url }) => {
  const params = new URLSearchParams();
  for (const key of ['status', 'q', 'pageSize', 'afterOpenedAt', 'afterDocumentId']) {
    const value = url.searchParams.get(key)?.trim();
    if (value) params.set(key, value.slice(0, 200));
  }

  try {
    const query = params.toString();
    const result = await strapiAction<Record<string, unknown>>(
      `pago-revisiones/operaciones/search${query ? `?${query}` : ''}`,
      'GET',
    );
    return new Response(JSON.stringify(result), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (error: any) {
    console.error('[Pagos] No se pudieron consultar los casos de revisión:', error?.message || error);
    return new Response(JSON.stringify({ error: 'No se pudieron consultar los casos de revisión.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
};
