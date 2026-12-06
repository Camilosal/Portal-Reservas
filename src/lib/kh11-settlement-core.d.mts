export declare const ELIGIBLE_DELIVERY_STATES: string[];
export declare const NON_SETTLEABLE_BOOKING_STATES: string[];
export declare const GATEWAY_REFUND_CAPABILITIES: Record<
  string,
  { fullVoid: boolean; partialVoid: boolean; partialRequiresApprovedManualProcedure: boolean }
>;
export declare const APPROVED_PARTIAL_REFUND_METHODS: string[];
export declare const FORBIDDEN_FINANCE_FIELDS: string[];

export declare function allocateMinorByWeights(totalMinor: number, weights: number[]): number[];

export declare function computeFrozenEconomicAttribution(options?: {
  components?: Array<Record<string, any>>;
  descuentoTotalMinor?: number;
  rules?: Record<string, any>;
}): { ok: boolean; error: string | null; attribution: Record<string, any> | null };

export declare function computeSettlementItemId(options?: {
  ordenId?: string;
  lineaId?: string;
  componenteId?: string;
  prestacionId?: string;
  tipoPartida?: string;
}): string;

export declare function buildMonthlyKh11SettlementItems(options?: {
  periodo?: string;
  prestaciones?: Array<Record<string, any>>;
  comprasAcompanamiento?: Array<Record<string, any>>;
  alreadySettledIds?: string[];
}): { items: Array<Record<string, any>>; excluded: Array<Record<string, any>> };

export declare function evaluateRefundOperation(options?: {
  gateway?: string;
  paidTotalMinor?: number;
  requestedMinor?: number;
  affectedItems?: Array<Record<string, any>>;
  deliveredItems?: Array<Record<string, any>>;
  alreadySettledItemIds?: string[];
  approvedPartialProcedure?: Record<string, any> | null;
}): Record<string, any>;

export declare function evaluateEconomicException(options?: {
  tipoExcepcion?: string;
  politicaCongelada?: Record<string, any>;
  unitAttribution?: Record<string, any>;
  prestadorOriginalId?: string;
  prestadorSustitutoId?: string | null;
  alreadySettled?: boolean;
}): Record<string, any>;

export declare function sanitizeSettlementLineForFinance(rawLine: Record<string, any>): {
  sanitized: Record<string, any>;
  strippedSensitiveFields: string[];
};

export declare function reconcileFinanceReport(options?: {
  items?: Array<Record<string, any>>;
  refunds?: Array<Record<string, any>>;
  adjustments?: Array<Record<string, any>>;
}): Record<string, any>;
