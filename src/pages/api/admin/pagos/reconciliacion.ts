import type { APIRoute } from 'astro';
import {
  compareIwaGranjaWithReservasPage,
  fetchIwaGranjaReconciliation,
} from '../../../../lib/iwagranja-reconciliation';
import { strapiAction } from '../../../../lib/strapi';

export const GET: APIRoute = async ({ url }) => {
  const params = new URLSearchParams();
  for (const key of ['pageSize', 'afterCreatedAt', 'afterDocumentId', 'deliveryStatus', 'environment', 'q']) {
    const value = url.searchParams.get(key)?.trim();
    if (value) params.set(key, value.slice(0, 200));
  }

  const externalFilters = Object.fromEntries(
    [
      'pageSize',
      'environment',
      'q',
      'paymentsAfterCreatedAt',
      'paymentsAfterId',
      'eventsAfterOccurredAt',
      'eventsAfterId',
    ].flatMap((key) => {
      const value = url.searchParams.get(key)?.trim();
      return value ? [[key, value.slice(0, key === 'q' ? 120 : 200)]] : [];
    }),
  );

  try {
    const query = params.toString();
    const result = await strapiAction<Record<string, unknown>>(
      `pago-eventos/reports/reconciliation${query ? `?${query}` : ''}`,
      'GET',
    );
    const iwagranjaResult = await fetchIwaGranjaReconciliation(externalFilters);
    const iwagranja = iwagranjaResult.status === 'connected'
      ? { status: iwagranjaResult.status, report: iwagranjaResult.report }
      : { status: iwagranjaResult.status };
    const localEvents = Array.isArray(result.data)
      ? result.data as Array<Record<string, unknown>>
      : [];
    const comparison = iwagranjaResult.status === 'connected'
      ? compareIwaGranjaWithReservasPage(localEvents, iwagranjaResult.report, externalFilters)
      : [];

    return new Response(JSON.stringify({ ...result, iwagranja, comparison }), {
      status: 200,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  } catch (error: any) {
    console.error('[Pagos] No se pudo consultar la conciliación IwaGranja:', error?.message || error);
    return new Response(JSON.stringify({ error: 'No se pudo consultar la conciliación.' }), {
      status: 503,
      headers: { 'Content-Type': 'application/json', 'Cache-Control': 'no-store' },
    });
  }
};
