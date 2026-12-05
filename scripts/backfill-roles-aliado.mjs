// scripts/backfill-roles-aliado.mjs
// KH-10.1: derivacion idempotente de aliado.roles desde tipo y origen de sus recursos.
// Uso: node scripts/backfill-roles-aliado.mjs            (dry-run, no escribe)
//      node scripts/backfill-roles-aliado.mjs --apply    (escribe)
import { pathToFileURL } from 'node:url';
import { derivarRoles, ORIGENES_MAPEADOS } from '../src/lib/roles-aliado.mjs';

// 1337 es el Strapi de marca_personal; reservas vive en 1339 (staging: 1352). Un default errado hace
// el dry-run (y el --apply) contra la instancia equivocada si nadie exporto STRAPI_URL.
const BASE = (process.env.STRAPI_URL || 'http://127.0.0.1:1339').replace(/\/+$/, '');
const TOKEN = process.env.STRAPI_TOKEN;
// strapi/config/api.ts fija maxLimit: 100 y clampa en silencio cualquier pageSize mayor.
const PAGE_SIZE = 100;

export async function traerTodos(api, coleccion, extra = '') {
  const filas = [];
  let page = 1;
  let pageCount = 1;
  let total = 0;
  do {
    const res = await api(`/api/${coleccion}?pagination[pageSize]=${PAGE_SIZE}&pagination[page]=${page}${extra}`);
    const meta = res?.meta?.pagination || {};
    filas.push(...(res?.data || []));
    total = Number(meta.total ?? filas.length);
    pageCount = Number(meta.pageCount ?? 1);
    page += 1;
  } while (page <= pageCount);
  if (filas.length !== total) {
    throw new Error(`${coleccion}: leidas ${filas.length} de ${total} filas. Revisar la paginacion.`);
  }
  return filas;
}

export function planificarBackfill(aliados, { origenesPorAliado }) {
  const cambios = [];
  let omitidos = 0;
  for (const a of aliados) {
    if (Array.isArray(a.roles) && a.roles.length) { omitidos += 1; continue; }
    const origenes = origenesPorAliado[a.documentId] || [];
    const { roles, pendiente } = derivarRoles({ tipo: a.tipo, origenes, mismoLiquidador: false });
    cambios.push({
      id: a.id,
      documentId: a.documentId,
      roles,
      pendiente,
      sinMapa: origenes.filter((o) => !ORIGENES_MAPEADOS.includes(o)),
    });
  }
  return { cambios, omitidos };
}

// PUT reemplaza la columna `json` completa: hay que leer-modificar-escribir.
export function cuerpoBackfill(cambio, aliado) {
  const bruto = aliado?.metadata;
  const editable = bruto === undefined || bruto === null || (typeof bruto === 'object' && !Array.isArray(bruto));
  const base = editable ? (bruto || {}) : {};
  const rolesAntes = Array.isArray(aliado?.roles) ? aliado.roles : [];
  const mismoRoles = rolesAntes.length === cambio.roles.length && rolesAntes.every((r, i) => r === cambio.roles[i]);
  if (mismoRoles && (base.clasificacion_pendiente === true) === cambio.pendiente) return null;
  const data = { roles: cambio.roles };
  if (cambio.pendiente) data.metadata = { ...base, clasificacion_pendiente: true };
  else if (editable && base.clasificacion_pendiente !== undefined) {
    data.metadata = { ...base };
    delete data.metadata.clasificacion_pendiente;
  }
  return { data };
}

export async function ejecutar({ api, escribir, aplicar, log = console.log }) {
  const aliados = await traerTodos(api, 'aliados');
  // ADR-008 §3.3: los roles se derivan de los recursos ACTIVOS; uno dado de baja derivaria roles para
  // siempre. Forma de query string porque la URL se arma a mano aqui, no con el cliente de Strapi.
  const recursos = await traerTodos(api, 'recursos-reservables', '&populate[0]=aliado&filters[activo][$eq]=true');
  const porAliado = {};
  for (const r of recursos) {
    const id = r?.aliado?.documentId;
    if (!id || !r?.origen) continue;
    (porAliado[id] ||= new Set()).add(r.origen);
  }
  const { cambios, omitidos } = planificarBackfill(aliados, {
    origenesPorAliado: Object.fromEntries(Object.entries(porAliado).map(([k, v]) => [k, [...v]])),
  });
  const pendientes = cambios.filter((c) => c.pendiente);
  const sinMapa = [...new Set(cambios.flatMap((c) => c.sinMapa))];
  log(`${aplicar ? 'APLICANDO' : 'DRY-RUN'}: ${cambios.length} cambios, ${omitidos} ya poblados, ${pendientes.length} pendientes`);
  for (const c of pendientes) log(`  pendiente  ${c.documentId} (id ${c.id})  sin mapa: ${c.sinMapa.join(', ') || 'ninguno'}`);
  if (sinMapa.length) log(`  origenes sin comodin: ${sinMapa.join(', ')}`);
  if (!aplicar) return { cambios, omitidos, escritos: 0, fallos: [] };

  let escritos = 0;
  const fallos = [];
  for (const cambio of cambios) {
    const cuerpo = cuerpoBackfill(cambio, aliados.find((a) => a.documentId === cambio.documentId));
    if (!cuerpo) continue;
    try {
      if (await escribir(cambio.documentId, cuerpo)) escritos += 1;
      else fallos.push(`${cambio.documentId} -> PUT rechazado`);
    } catch (err) {
      fallos.push(`${cambio.documentId} -> ${err?.message || err}`);
    }
  }
  log(`backfill: ${escritos} escritos, ${fallos.length} fallidos`);
  for (const f of fallos) log(`  fallo  ${f}`);
  return { cambios, omitidos, escritos, fallos };
}

if (import.meta.url === pathToFileURL(process.argv[1] || '').href) {
  if (!TOKEN) { console.error('STRAPI_TOKEN es obligatorio'); process.exit(1); }
  // Primera linea del CLI: la salida pegada en el acta debe identificar la instancia y el modo.
  console.log(`[backfill-roles] destino: ${BASE} modo: ${process.argv.includes('--apply') ? 'APPLY' : 'dry-run'}`);
  async function api(path) {
    const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${TOKEN}` } });
    if (!res.ok) throw new Error(`${res.status} ${path}`);
    return res.json();
  }
  const escribir = async (documentId, body) => {
    const res = await fetch(`${BASE}/api/aliados/${documentId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    return res.ok;
  };
  const { fallos } = await ejecutar({ api, escribir, aplicar: process.argv.includes('--apply') });
  if (fallos.length) process.exit(1);
}
