export interface FormacionTarget {
  programaSlug: string;
  programaDocumentId: string | null;
  recursoSlug: string | null;
  recursoDocumentId: string | null;
  offerCode: string | null;
  edicionCodigo: string | null;
  edicionDocumentId: string | null;
  releaseReady: boolean | null;
  disponibilidadComercial: string | null;
}

export interface FormacionOutboxEventPayload {
  eventId: string;
  eventType: string;
  occurredAt: string;
  origenActivacion: string;
  reference: string;
  offerCode?: string;
  amountInCents?: number;
  currency?: string;
  recursos: Array<Record<string, any>>;
  cliente: {
    email: string;
    nombre: string;
    telefono: string | null;
    reservasUserId?: string | null;
    reservasClienteId?: string | null;
    iwagranjaUserId?: string | null;
  };
}

export interface FormacionDeliveryOutcome {
  ok: boolean;
  classification: 'accepted' | 'review_required' | 'retryable' | 'integration_error';
  status: number;
  error: string | null;
  retryAfterMs: number | null;
  paymentStatus: string | null;
}

export function extractFormacionTarget(recurso: any): FormacionTarget | null;
export function assertFormacionResourceEligibleForCheckout(recurso: any): {
  eligible: boolean;
  status: number;
  code?: string;
  error?: string;
};
export function signFormacionCanonical(input: {
  secret: string;
  timestamp?: string | number;
  method: string;
  pathAndQuery: string;
  rawBody: string;
}): { timestamp: string; signature: string };
export function buildOutboxEventForFormacion(input: Record<string, any>): FormacionOutboxEventPayload | null;
export function buildOutboxEventsFromSnapshot(input: {
  snapshot: Record<string, any>;
  ordenCodigo: string;
  eventType?: string;
  cliente?: Record<string, any>;
  origenActivacion?: string;
  occurredAt?: string;
}): Array<Record<string, any>>;
export function deliverFormacionOutboxPayload(
  payload: FormacionOutboxEventPayload,
  options?: { fetchImpl?: typeof fetch; baseUrl?: string; secret?: string },
): Promise<FormacionDeliveryOutcome>;
