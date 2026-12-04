import type { APIRoute } from 'astro';
import { strapiAction } from '../../../../../../lib/strapi';

export const POST: APIRoute = async ({ params, request }) => {
  const id = params.id;
  if (!id) return new Response(null, { status: 302, headers: { Location: '/pagos/revisiones' } });

  try {
    const form = await request.formData();
    const reason = String(form.get('reason') || '').trim();
    const evidenceReference = String(form.get('evidenceReference') || '').trim();
    if (!reason || !evidenceReference) {
      return new Response(null, {
        status: 302,
        headers: { Location: `/pagos/revisiones?error=${encodeURIComponent('Indica el motivo del reenvío y su evidencia.')}` },
      });
    }
    await strapiAction(`pago-eventos/${encodeURIComponent(id)}/manual-resend`, 'POST', {
      actor: process.env.ADMIN_USER || 'admin',
      reason,
      evidenceReference,
    });
    return new Response(null, { status: 302, headers: { Location: '/pagos/revisiones?ok=evento-reenviado' } });
  } catch (error: any) {
    return new Response(null, {
      status: 302,
      headers: { Location: `/pagos/revisiones?error=${encodeURIComponent(error?.message || 'No se pudo reenviar el evento.')}` },
    });
  }
};
