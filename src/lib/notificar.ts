const N8N_WEBHOOK_URL = process.env.N8N_RESERVA_WEBHOOK_URL || '';

interface NotificacionReserva {
  evento: 'reserva_creada' | 'reserva_confirmada' | 'reserva_cancelada' | 'pago_aprobado' | 'pago_rechazado' | 'orden_creada' | 'codigo_emitido';
  codigo: string;
  estado: string;
  recurso_nombre: string;
  cliente_nombre: string;
  cliente_telefono?: string;
  cliente_email?: string;
  cantidad_personas: number;
  precio_total: number;
  moneda: string;
  tipo_reserva: string;
  origen_url?: string;
  /** Códigos Amigo emitidos (solo evento codigo_emitido) */
  codigos?: string[];
  /** Enlace mágico de seguimiento (solo evento orden_creada con email) */
  acceso_url?: string;
  /** Contexto de la intención y el paquete, sin copiar datos del huésped a analítica. */
  intencion_declarada_slug?: string | null;
  paquete_slug?: string | null;
  paquete_nombre?: string | null;
  idempotency_key?: string;
  timestamp: string;
}

export async function notificarN8n(payload: NotificacionReserva): Promise<void> {
  if (!N8N_WEBHOOK_URL) {
    console.log('[Notificar] N8N_RESERVA_WEBHOOK_URL not set, skipping notification');
    return;
  }

  try {
    const res = await fetch(N8N_WEBHOOK_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Idempotency-Key': payload.idempotency_key || `${payload.evento}:${payload.codigo}`,
      },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      console.warn(`[Notificar] n8n webhook returned ${res.status}`);
    } else {
      console.log(`[Notificar] Notification sent: ${payload.evento} / ${payload.codigo}`);
    }
  } catch (err: any) {
    console.warn(`[Notificar] Failed to send notification: ${err.message}`);
  }
}

// ── Notificaciones de moderación de recursos (Fase 2) ─────────────────

interface NotificacionRecurso {
  evento: 'recurso_pendiente_aprobacion' | 'recurso_publicado' | 'recurso_rechazado';
  recurso_nombre: string;
  recurso_slug: string;
  aliado_nombre?: string;
  aliado_email?: string;
  /** Notas de moderación (solo recurso_rechazado) */
  notas?: string;
  timestamp: string;
}

export async function notificarRecursoN8n(payload: NotificacionRecurso): Promise<void> {
  if (!N8N_WEBHOOK_URL) {
    console.log('[Notificar] N8N_RESERVA_WEBHOOK_URL not set, skipping resource notification');
    return;
  }

  try {
    const res = await fetch(N8N_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      console.warn(`[Notificar] n8n webhook returned ${res.status}`);
    } else {
      console.log(`[Notificar] Resource notification sent: ${payload.evento} / ${payload.recurso_slug}`);
    }
  } catch (err: any) {
    console.warn(`[Notificar] Failed to send resource notification: ${err.message}`);
  }
}

// ── Notificaciones de autenticación del portal (/mi-cuenta) ───────────

const N8N_AUTH_WEBHOOK_URL = process.env.N8N_AUTH_WEBHOOK_URL || process.env.N8N_RESERVA_WEBHOOK_URL || '';

interface NotificacionAuth {
  evento: 'portal_registro' | 'portal_recuperar_password';
  email: string;
  nombre?: string;
  /** Enlace de restablecimiento (solo portal_recuperar_password) */
  reset_url?: string;
  timestamp: string;
}

export async function notificarAuthN8n(payload: NotificacionAuth): Promise<void> {
  if (!N8N_AUTH_WEBHOOK_URL) {
    console.log('[Notificar] N8N_AUTH_WEBHOOK_URL not set, skipping auth notification');
    return;
  }

  try {
    const res = await fetch(N8N_AUTH_WEBHOOK_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });

    if (!res.ok) {
      console.warn(`[Notificar] n8n auth webhook returned ${res.status}`);
    } else {
      console.log(`[Notificar] Auth notification sent: ${payload.evento} / ${payload.email}`);
    }
  } catch (err: any) {
    console.warn(`[Notificar] Failed to send auth notification: ${err.message}`);
  }
}
