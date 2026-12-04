/// <reference types="astro/client" />

declare namespace App {
  interface Locals {
    /** Sesión del portal de autogestión (/mi-cuenta), inyectada por el middleware */
    portalSession: import('./lib/portal-auth').PortalSession | null;
    /** Token firmado HMAC para acompañamiento de verificador en ficha de Hospeda */
    hospedaVerifier: import('./lib/hospeda-vtok').VerificadorHospedaToken | null;
    /** Identidad del administrador cuando opera desde sesión admin_session */
    adminActor: string | null;
  }
}
