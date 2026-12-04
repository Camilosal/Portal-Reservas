import type { APIRoute } from 'astro';
import { strapiAction } from '../../../../../../lib/strapi';

export const POST: APIRoute = async ({ params, request }) => {
  const id = params.id;
  if (!id) return new Response(null, { status: 302, headers: { Location: '/pagos/revisiones' } });

  try {
    const form = await request.formData();
    const resolution = String(form.get('resolution') || '').trim();
    const evidenceReference = String(form.get('evidenceReference') || '').trim();
    if (!resolution || !evidenceReference) {
      return new Response(null, {
        status: 302,
        headers: { Location: `/pagos/revisiones?error=${encodeURIComponent('Indica la resolución y su evidencia.')}` },
      });
    }
    await strapiAction(`pago-revisiones/${encodeURIComponent(id)}/resolve`, 'POST', {
      actor: process.env.ADMIN_USER || 'admin',
      resolution,
      evidenceReference,
    });
    return new Response(null, { status: 302, headers: { Location: '/pagos/revisiones?ok=caso-cerrado' } });
  } catch (error: any) {
    return new Response(null, {
      status: 302,
      headers: { Location: `/pagos/revisiones?error=${encodeURIComponent(error?.message || 'No se pudo cerrar el caso.')}` },
    });
  }
};
