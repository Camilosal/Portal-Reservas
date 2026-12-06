export default {
  routes: [
    {
      method: 'POST',
      path: '/reservas-acompanamiento/prepagada',
      handler: 'api::reserva-acompanamiento.reserva-acompanamiento.reservarPrepagada',
    },
    {
      method: 'POST',
      path: '/reservas-acompanamiento/consultar-operacion',
      handler: 'api::reserva-acompanamiento.reserva-acompanamiento.consultarOperacion',
    },
    {
      method: 'POST',
      path: '/reservas-acompanamiento/reprogramar',
      handler: 'api::reserva-acompanamiento.reserva-acompanamiento.reprogramar',
    },
    {
      method: 'POST',
      path: '/reservas-acompanamiento/cancelar',
      handler: 'api::reserva-acompanamiento.reserva-acompanamiento.cancelar',
    },
    {
      method: 'POST',
      path: '/reservas-acompanamiento/prestacion',
      handler: 'api::reserva-acompanamiento.reserva-acompanamiento.registrarPrestacion',
    },
    {
      method: 'POST',
      path: '/reservas-acompanamiento/sustituir',
      handler: 'api::reserva-acompanamiento.reserva-acompanamiento.sustituir',
    },
    {
      method: 'POST',
      path: '/reservas-acompanamiento/listar',
      handler: 'api::reserva-acompanamiento.reserva-acompanamiento.listar',
    },
    {
      method: 'POST',
      path: '/reservas-acompanamiento/marcar-evento',
      handler: 'api::reserva-acompanamiento.reserva-acompanamiento.marcarEvento',
    },
  ],
};
