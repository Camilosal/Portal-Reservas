function unwrap(value) {
  if (!value) return null;
  if (Array.isArray(value)) return value.map(unwrap).filter(Boolean);
  if (value.data !== undefined) return unwrap(value.data);
  if (value.attributes) return { ...value.attributes, documentId: value.documentId || value.id };
  return value;
}

function list(value) {
  const result = unwrap(value);
  if (!result) return [];
  return Array.isArray(result) ? result : [result];
}

/**
 * Cotiza un complemento usando exclusivamente los valores devueltos por Iwagé CMS.
 * No acepta precios enviados por el navegador.
 */
export function calcularPrecioPaqueteAlojamiento(ficha, { slug, intencionSlug, personas, noches }) {
  if (!slug) return { quote: null };
  const link = list(ficha?.paquetes_habilitados).find((candidate) => {
    const item = unwrap(candidate?.paquete);
    return candidate?.habilitado === true && item?.slug === slug && item?.activo === true;
  });
  if (!link) return { error: 'El paquete seleccionado no está habilitado para este alojamiento.' };

  const item = unwrap(link.paquete);
  const intention = unwrap(item?.intencion);
  const packageIntentionSlug = intention?.slug || null;
  if (packageIntentionSlug && packageIntentionSlug !== intencionSlug) {
    return { error: 'El paquete seleccionado no corresponde a la intención indicada.' };
  }
  if (packageIntentionSlug && !intencionSlug) {
    return { error: 'Selecciona la intención del viaje para usar este paquete.' };
  }

  const rawPrice = link.precio_override !== null && link.precio_override !== undefined
    ? link.precio_override
    : item.precio_base;
  const price = Number(rawPrice);
  if (rawPrice === null || rawPrice === undefined || !Number.isFinite(price) || price < 0) {
    return { error: 'El paquete no tiene un precio configurado.' };
  }

  const modality = item.modalidad || (item.precio_por_persona === true ? 'por_persona' : 'fijo');
  if (!['por_noche', 'por_persona', 'fijo'].includes(modality)) {
    return { error: 'El paquete tiene una modalidad de cobro no válida.' };
  }
  const guestCount = Number(personas);
  const nightCount = Number(noches);
  if (!Number.isInteger(guestCount) || guestCount < 1) return { error: 'Indica un número válido de huéspedes.' };
  if (modality === 'por_noche' && (!Number.isInteger(nightCount) || nightCount < 1)) {
    return { error: 'El paquete requiere fechas válidas de llegada y salida.' };
  }

  const quantity = modality === 'por_noche' ? nightCount : modality === 'por_persona' ? guestCount : 1;
  return {
    quote: {
      slug: item.slug,
      titulo: item.titulo,
      intencion_slug: packageIntentionSlug,
      modalidad: modality,
      precio_unitario: price,
      cantidad: quantity,
      precio_total: Math.round(price * quantity),
      moneda: ficha?.moneda || 'COP',
    },
  };
}


export function resolverTipoReserva(recurso, paquete) {
  return recurso?.requiere_pago === true || Number(paquete?.precio_total) > 0
    ? 'pagada'
    : 'gratuita';
}
