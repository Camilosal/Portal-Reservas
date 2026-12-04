export const INTENCIONES_RESENA: readonly string[];
export function normalizarSolicitudResena(input: unknown):
  | { error: string }
  | { value: { idealPara: string[]; cumplioExpectativa: 'si' | 'parcialmente' | 'no' } };
