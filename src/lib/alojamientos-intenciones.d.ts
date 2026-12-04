export interface LiquidacionIntencionFila {
  mes: string;
  intencion_slug: string;
  total_reservas: number;
  noches_reservadas: number;
  total_bruto: number;
}
export function resumirEstanciasPorIntencion(reservas: Array<Record<string, any>>): LiquidacionIntencionFila[];
