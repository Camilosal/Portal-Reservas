export const ECOSYSTEM_CLASSIFICATIONS: readonly string[];
export const ROUTE_ELIGIBLE_CLASSIFICATIONS: readonly string[];

export function hasFormacionLink(input?: Record<string, unknown>): boolean;
export function suggestEcosystemClassification(input?: Record<string, unknown>): string;
export function validateEcosystemClassificationInvariant(
  payload?: Record<string, unknown>,
  options?: { requireExplicit?: boolean },
): {
  ok: boolean;
  code: string | null;
  error: string | null;
  clasificacion_ecosistema: string | null;
  inferred?: boolean;
};
export function isEligibleForKnowledgeRoutes(recurso?: Record<string, unknown>): boolean;
