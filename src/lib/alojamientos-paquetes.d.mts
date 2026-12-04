export interface CotizacionPaqueteAlojamiento {
  slug: string;
  titulo: string;
  intencion_slug: string | null;
  modalidad: 'por_noche' | 'por_persona' | 'fijo';
  precio_unitario: number;
  cantidad: number;
  precio_total: number;
  moneda: string;
}

export function calcularPrecioPaqueteAlojamiento(
  ficha: any,
  input: { slug: string; intencionSlug?: string; personas: number; noches: number },
): { quote?: CotizacionPaqueteAlojamiento | null; error?: string };

export function resolverTipoReserva(
  recurso: { requiere_pago?: boolean },
  paquete?: { precio_total?: number } | null,
): 'pagada' | 'gratuita';
