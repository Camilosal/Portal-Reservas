// scripts/backfill-roles-aliado.mjs
// KH-10.1: derivacion idempotente de aliado.roles desde tipo y origen de sus recursos.
// Uso: node scripts/backfill-roles-aliado.mjs            (dry-run, no escribe)
//      node scripts/backfill-roles-aliado.mjs --apply    (escribe)
import { derivarRoles } from '../src/lib/roles-aliado.mjs';

const BASE = (process.env.STRAPI_URL || 'http://127.0.0.1:1337').replace(/\/+$/, '');
const TOKEN = process.env.STRAPI_TOKEN;

async function api(path) {
  const res = await fetch(`${BASE}${path}`, { headers: { Authorization: `Bearer ${TOKEN}` } });
  if (!res.ok) throw new Error(`${res.status} ${path}`);
  return res.json();
}

export function planificarBackfill(aliados, { origenesPorAliado }) {
  const cambios = [];
  let omitidos = 0;
  for (const a of aliados) {
    if (Array.isArray(a.roles) && a.roles.length) { omitidos += 1; continue; }
    const { roles, pendiente } = derivarRoles({
      tipo: a.tipo,
      origenes: origenesPorAliado[a.documentId] || [],
      mismoLiquidador: false,
    });
    cambios.push({ id: a.id, documentId: a.documentId, roles, pendiente });
  }
  return { cambios, omitidos };
}

if (process.argv[1] && process.argv[1].endsWith('backfill-roles-aliado.mjs')) {
  if (!TOKEN) { console.error('STRAPI_TOKEN es obligatorio'); process.exit(1); }
  const aplicar = process.argv.includes('--apply');
  const aliados = (await api('/api/aliados?pagination[pageSize]=200&populate=*')).data || [];
  const recursos = (await api('/api/recursos-reservables?pagination[pageSize]=1000&populate[0]=aliado')).data || [];
  const origenesPorAliado = {};
  for (const r of recursos) {
    const id = r?.aliado?.documentId || r?.aliado?.id;
    if (!id) continue;
    (origenesPorAliado[id] ||= new Set()).add(r.origen);
  }
  const { cambios, omitidos } = planificarBackfill(aliados, {
    origenesPorAliado: Object.fromEntries(Object.entries(origenesPorAliado).map(([k, v]) => [k, [...v]])),
  });
  console.log(`${aplicar ? 'APLICANDO' : 'DRY-RUN'}: ${cambios.length} cambios, ${omitidos} ya poblados, ${cambios.filter((c) => c.pendiente).length} pendientes de clasificacion`);
  for (const c of cambios.filter((x) => x.pendiente)) console.log(`  pendiente  aliado ${c.id}`);
  if (!aplicar) process.exit(0);
  let escritos = 0;
  const fallos = [];
  for (const c of cambios) {
    const body = c.pendiente
      ? { data: { roles: c.roles, metadata: { ...(aliados.find((a) => a.documentId === c.documentId)?.metadata || {}), clasificacion_pendiente: true } } }
      : { data: { roles: c.roles } };
    const res = await fetch(`${BASE}/api/aliados/${c.documentId}`, {
      method: 'PUT',
      headers: { Authorization: `Bearer ${TOKEN}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!res.ok) fallos.push(`${c.documentId} -> ${res.status}`); else escritos += 1;
  }
  console.log(`backfill: ${escritos} escritos, ${fallos.length} fallidos`);
  for (const f of fallos) console.log(`  fallo  ${f}`);
  if (fallos.length) process.exit(1);
}
