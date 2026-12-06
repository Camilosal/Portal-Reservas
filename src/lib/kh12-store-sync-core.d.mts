export function extractRutaContextFromSource(
  origenUrl?: string | null,
  metadata?: Record<string, any> | null,
): { rutaSlug: string | null; nodoCodigo: string | null };

export function resolveStoreNodeTargetState(
  clasificacion?: string | null,
  eventKind?: string | null,
): 'adquirido' | 'reservado' | 'realizado' | null;

export function buildStoreNodeSyncEvent(input?: {
  ordenCodigo?: string | null;
  reservaCodigo?: string | null;
  recurso?: Record<string, any> | null;
  eventKind?: string;
  rutaSlug?: string | null;
  nodoCodigo?: string | null;
  cliente?: Record<string, any>;
  occurredAt?: string | null;
}): Record<string, any> | null;
