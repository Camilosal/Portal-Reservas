export default {
  routes: [
    {
      method: 'POST',
      path: '/pago-eventos/import-legacy',
      handler: 'api::pago-evento.pago-evento.importLegacyResult',
    },
    {
      method: 'POST',
      path: '/pago-eventos/wompi/process',
      handler: 'api::pago-evento.pago-evento.processWompiResult',
    },
    {
      method: 'POST',
      path: '/pago-eventos/claim-due',
      handler: 'api::pago-evento.pago-evento.claimDue',
    },
    {
      method: 'POST',
      path: '/pago-eventos/complete-delivery',
      handler: 'api::pago-evento.pago-evento.completeDelivery',
    },
    {
      method: 'POST',
      path: '/pago-eventos/:documentId/manual-resend',
      handler: 'api::pago-evento.pago-evento.manualResend',
    },
    {
      method: 'POST',
      path: '/pago-revisiones/:documentId/resolve',
      handler: 'api::pago-evento.pago-evento.resolveReview',
    },
    {
      method: 'POST',
      path: '/pago-revisiones/operaciones/record-reservas-event',
      handler: 'api::pago-evento.pago-evento.recordSharedPaymentReview',
    },
    {
      method: 'GET',
      path: '/pago-eventos/reports/reconciliation',
      handler: 'api::pago-evento.pago-evento.reconciliation',
    },
    {
      method: 'GET',
      path: '/pago-revisiones/operaciones/search',
      handler: 'api::pago-evento.pago-evento.listReviews',
    },
    {
      method: 'POST',
      path: '/pago-eventos/enqueue-formacion',
      handler: 'api::pago-evento.pago-evento.enqueueFormacionEvent',
    },
    {
      method: 'GET',
      path: '/pago-eventos/formacion/outbox',
      handler: 'api::pago-evento.pago-evento.listFormacionOutbox',
    },
  ],
};
