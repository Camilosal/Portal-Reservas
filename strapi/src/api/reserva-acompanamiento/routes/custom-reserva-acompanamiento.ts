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
  ],
};
