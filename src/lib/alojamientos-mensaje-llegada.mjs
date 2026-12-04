function medida(property, slug) {
  return (property?.senales_verificadas || []).find((item) => item.estado === 'certificada' && item.senal?.slug === slug);
}

function regla(property, tipo) {
  return (property?.reglas_propietario || []).find((item) => item.activa !== false && item.tipo === tipo);
}

function valorRegla(item) {
  if (!item) return '';
  if (typeof item.valor === 'string' || typeof item.valor === 'number') return String(item.valor);
  if (item.valor && typeof item.valor === 'object') return String(item.valor.max ?? item.valor.valor ?? '');
  return '';
}

export function crearMensajeLlegada({ nombre = 'Hola', intencion, propiedad }) {
  const mbps = medida(propiedad, 'mbps_bajada')?.valor_numero;
  const escritorio = medida(propiedad, 'escritorio')?.valor_booleano === true;
  const aforo = medida(propiedad, 'aforo_max')?.valor_numero || valorRegla(regla(propiedad, 'grupo_max'));
  const horaRuido = valorRegla(regla(propiedad, 'ruido_hasta_hora'));
  const ruta = medida(propiedad, 'ruta_sugerida')?.valor_texto;
  const paquete = (propiedad?.paquetes_habilitados || []).find((item) => item.habilitado && item.paquete?.activo && (!item.paquete?.intencion?.slug || item.paquete.intencion.slug === intencion))?.paquete?.titulo;
  const nombreSeguro = String(nombre).trim().slice(0, 100) || 'Hola';

  const mensajes = {
    desaparecer: `${nombreSeguro}, tu estadía está lista. Te dejamos todo para entrar por tu cuenta y no te escribiremos más, salvo que nos necesites. Descansa.`,
    pareja: `${nombreSeguro}, todo está preparado para su estadía. Si quieren sumar algo al plan, respóndannos y confirmaremos qué está disponible.`,
    trabajar: mbps && escritorio
      ? `${nombreSeguro}, tu internet fue medido en ${mbps} Mbps. El escritorio está junto a la ventana. Si necesitas algo para la jornada, escríbenos.`
      : `${nombreSeguro}, si necesitas confirmar conectividad o un espacio de trabajo antes de llegar, responde a este mensaje y lo revisamos contigo.`,
    celebrar: aforo && horaRuido
      ? `${nombreSeguro}, recuerda el aforo de ${aforo} personas y el horario de ruido hasta las ${horaRuido}. Si tienes dudas sobre las reglas o el acceso, respóndenos antes de organizar la reunión.`
      : `${nombreSeguro}, antes de organizar una reunión, confirma con nosotros las condiciones y el aforo del alojamiento. Si necesitas apoyo, responde a este mensaje.`,
    experiencia: paquete
      ? `${nombreSeguro}, puedes complementar tu estadía con ${paquete}. Responde a este mensaje y te ayudamos a coordinarlo.`
      : `${nombreSeguro}, si quieres sumar una experiencia local a tu estadía, responde a este mensaje y revisamos las opciones disponibles.`,
    naturaleza: `${nombreSeguro}, prepara ropa cómoda para disfrutar el entorno. Si quieres saber qué recorridos y actividades están disponibles, responde a este mensaje.`,
    probar_finca: `${nombreSeguro}, si quieres conocer las actividades de finca disponibles durante tu visita, responde a este mensaje y te contamos cuáles están activas.`,
    explorar: ruta
      ? `${nombreSeguro}, te dejamos esta ruta sugerida para explorar el territorio: ${ruta}. Escríbenos y la ajustamos a tu tiempo.`
      : `${nombreSeguro}, si quieres una ruta para explorar el Tolima durante tu estadía, responde a este mensaje y te ayudamos a planearla.`,
  };

  return { asunto: 'Tu llegada · Iwagé Alojamientos', texto: mensajes[intencion] || `${nombreSeguro}, tu estadía está próxima. Si necesitas confirmar algún detalle de llegada, responde a este mensaje y te ayudamos.` };
}
