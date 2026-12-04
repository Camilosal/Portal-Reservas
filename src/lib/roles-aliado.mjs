// src/lib/roles-aliado.mjs
export const ROLES_ALIADO = Object.freeze(['titular', 'operador', 'anfitrion_guia', 'proveedor']);
const SET = new Set(ROLES_ALIADO);

const TIPO_A_ROL = { anfitrion: 'anfitrion_guia', proveedor: 'proveedor', operador: 'operador' };
const COMODIN_POR_ORIGEN = { iwage_gestion: 'titular', iwage_tierras: 'titular', iwage_naturaleza: 'anfitrion_guia' };

export function normalizarRoles(entrada) {
  if (!Array.isArray(entrada)) return [];
  return [...new Set(entrada.map((r) => String(r || '').trim()).filter((r) => SET.has(r)))];
}

export function derivarRoles({ tipo, origenes = [], mismoLiquidador = false } = {}) {
  const directo = TIPO_A_ROL[tipo];
  if (directo) return { roles: [directo], pendiente: false };
  if (tipo !== 'aliado') return { roles: [], pendiente: true };

  const rol = origenes.map((o) => COMODIN_POR_ORIGEN[o]).find(Boolean) || null;
  if (!rol) return { roles: [], pendiente: true };
  const roles = rol === 'titular' && mismoLiquidador ? [rol, 'operador'] : [rol];
  return { roles, pendiente: false };
}
