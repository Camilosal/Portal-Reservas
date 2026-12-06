export declare function isValidIanaTimeZone(tz: unknown): boolean;

export declare function validateProviderCapacityContract(contract: unknown): {
  ok: boolean;
  errors: string[];
  normalized: Record<string, any> | null;
};

export declare function checkProviderIntervalConflict(input: {
  prestadorOperativoId: string;
  inicioIso: string;
  finIso: string;
  bufferAntesMin?: number;
  bufferDespuesMin?: number;
  existingIntervals?: Array<Record<string, any>>;
  capacidadSimultanea?: number;
}): {
  valid: boolean;
  conflict: boolean;
  overlappingCount?: number;
  error?: string;
  conflicts: Array<Record<string, any>>;
};

export declare function resolveProviderIdentityForResource(recurso: Record<string, any> | null | undefined): {
  prestadorOperativoId: string | null;
  aliadoId: string | null;
  recursoSlug: string | null;
};
