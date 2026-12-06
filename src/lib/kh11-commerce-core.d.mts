export declare const KH11_QUOTE_SCHEMA_VERSION: string;
export declare const KH11_EVENT_SCHEMA_VERSION: string;
export declare const KH11_COMPONENT_TYPES: readonly string[];

export declare function isKh11FlagEnabled(flagName: string, env?: Record<string, string | undefined>): boolean;

export declare function validateAndPriceComponents(rawComponents?: Array<Record<string, any>>): {
  ok: boolean;
  errors: string[];
  components: Array<Record<string, any>>;
  totalMinor: number;
};

export declare function canonicalizeJson(value: unknown): string;

export declare function buildAcquisitionQuoteSnapshot(input: {
  snapshotId: string;
  issuedAt?: string;
  expiresAt: string;
  moneda?: string;
  emisor?: string;
  destino?: string;
  lineas: Array<Record<string, any>>;
  politicasRef?: unknown;
  atribucionRef?: unknown;
}): {
  ok: boolean;
  errors: string[];
  snapshot: Record<string, any> | null;
};

export declare function signAcquisitionSnapshot(
  snapshot: Record<string, any>,
  secret: string,
): Record<string, any>;

export declare function verifyAcquisitionSnapshot(
  signedSnapshot: unknown,
  options?: {
    secret?: string;
    expectedEmisor?: string;
    expectedDestino?: string;
    now?: Date | string | number;
  },
): {
  ok: boolean;
  code?: string;
  error?: string;
  snapshot?: Record<string, any>;
};
