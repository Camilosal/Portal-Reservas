// src/lib/roles-aliado.mjs
export const ROLES_ALIADO = Object.freeze(['titular', 'operador', 'anfitrion_guia', 'proveedor']);
const SET = new Set(ROLES_ALIADO);

const TIPO_A_ROL = { anfitrion: 'anfitrion_guia', proveedor: 'proveedor', operador: 'operador' };
// `iwage_hospeda` es alias de marca de `iwage_gestion`: ORIGEN_META (portal-ui.ts:12-24) les da
// idéntico label/imagen/URL y el spec §2 los declara mapeados (reservas-sync.ts:86).
const COMODIN_POR_ORIGEN = { iwage_gestion: 'titular', iwage_hospeda: 'titular', iwage_tierras: 'titular', iwage_naturaleza: 'anfitrion_guia' };
export const ORIGENES_MAPEADOS = Object.freeze(Object.keys(COMODIN_POR_ORIGEN));
const ORDEN_ROL = new Map(ROLES_ALIADO.map((r, i) => [r, i]));

export function normalizarRoles(entrada) {
  if (!Array.isArray(entrada)) return [];
  return [...new Set(entrada.map((r) => String(r || '').trim()).filter((r) => SET.has(r)))];
}

export function derivarRoles({ tipo, origenes = [], mismoLiquidador = false } = {}) {
  const directo = TIPO_A_ROL[tipo];
  if (directo) return { roles: [directo], pendiente: false };
  if (tipo !== 'aliado') return { roles: [], pendiente: true };

  // Acumulables, no excluyentes (spec §4.1): un aliado con recursos de dos marcas recibe los dos
  // roles. Se ordena por posicion del catalogo para que el backfill del Task 6 sea reproducibile
  // sin depender del orden del array `json` que devuelve Strapi.
  const roles = normalizarRoles(origenes.map((o) => COMODIN_POR_ORIGEN[String(o || '').trim()]));
  if (roles.length === 0) return { roles: [], pendiente: true };
  if (roles.includes('titular') && mismoLiquidador) roles.push('operador');
  return { roles: roles.sort((a, b) => ORDEN_ROL.get(a) - ORDEN_ROL.get(b)), pendiente: false };
}
