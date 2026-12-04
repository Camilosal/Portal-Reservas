import type { APIRoute } from 'astro';
import { getWompiTransaction } from '../../../lib/wompi';
import { strapiFetch } from '../../../lib/strapi';
import { buildIwaGranjaReturnFallback, buildIwaGranjaReturnUrl } from '../../../lib/payment-intents';

function allowedIwaGranjaOrigins(): string[] {
  const configured = (process.env.IWAGRANJA_RETURN_ORIGINS || 'https://biocorral.iwage.co')
    .split(',').map((origin) => origin.trim()).filter(Boolean);
  return configured;
}

function redirectTo(location: string, status = 302): Response {
  return new Response(null, { status, headers: { Location: location, 'Cache-Control': 'no-store' } });
}

/**
 * Retorno informativo del Web Checkout de Wompi (`/api/pagos/callback?id=<tx_id>`).
 * No confirma el pago por sí solo: el webhook firmado es la única fuente de verdad.
 */
export const GET: APIRoute = async ({ url }) => {
  const txId = (url.searchParams.get('id') || '').trim();
  if (!txId) {
    return redirectTo('https://iwage.co');
  }

  try {
    const tx = await getWompiTransaction(txId);
    const reference = typeof tx?.reference === 'string' ? tx.reference.trim() : '';
    if (reference) {
      if (/^IWG-/i.test(reference)) {
        const origins = allowedIwaGranjaOrigins();
        const paymentResult = await strapiFetch<Record<string, any>>('pagos', {
          filters: { reference_id: { $eq: reference } },
          pagination: { page: 1, pageSize: 1 },
        });
        const payment = paymentResult.data[0];
        if (payment?.source_app === 'iwagranja' && payment?.purpose === 'subscription') {
          const destination = buildIwaGranjaReturnUrl(payment.return_url, reference, txId, origins)
            || buildIwaGranjaReturnFallback(reference, txId, origins);
          if (!destination) return new Response('El retorno de BioCorral no está configurado.', { status: 503 });
          return redirectTo(destination);
        }
        return new Response('El pago no está asociado a una suscripción válida.', { status: 404 });
      }
      return new Response(null, {
        status: 302,
        headers: {
          Location: `/confirmacion/${encodeURIComponent(reference)}?tx=${encodeURIComponent(txId)}`,
          'Cache-Control': 'no-store',
        },
      });
    }
  } catch {
    /* Si la consulta transitoria a Wompi falla, redirigimos a la vista pendiente */
  }

  return new Response(null, {
    status: 302,
    headers: {
      Location: `/confirmacion/pendiente?tx=${encodeURIComponent(txId)}`,
      'Cache-Control': 'no-store',
    },
  });
};
