#!/usr/bin/env node
import { suggestEcosystemClassification } from '../src/lib/kh12-ecosistema-classifier.mjs';

export function buildReservasSanitationAndBackfillPlan(rows = [], reservasCountByResourceId = new Map(), formacionPublishedSlugs = new Set()) {
  const bySlug = new Map(rows.map((r) => [String(r.slug || ''), r]));
  const actions = [];

  for (const r of rows) {
    const id = Number(r.id);
    const slug = String(r.slug || '');
    const origen = String(r.origen || '');
    const nombre = String(r.nombre || '');
    const url = String(r.url_publica || '').trim();
    const meta = r.metadata && typeof r.metadata === 'object' ? { ...r.metadata } : {};
    const numReservas = Number(reservasCountByResourceId.get(id) || 0);

    const isTest =
      slug.includes('zz-') ||
      slug.startsWith('test-') ||
      slug.includes('smoke-test') ||
      nombre.toLowerCase().startsWith('zz ');
    const isDemo = slug.startsWith('demo-') || nombre.toLowerCase().includes('[demo]');

    const clasificacion = suggestEcosystemClassification(r);
    let nextActivo = r.activo !== false;
    let nextEstado = String(r.estado_publicacion || 'publicado');
    let nextUrl = url || null;
    let hygieneReason = null;

    if (isTest) {
      nextActivo = false;
      nextEstado = 'pausado';
      meta.kh12_hygiene_status = 'test_smoke_paused';
      hygieneReason = 'test_smoke_paused';
    } else if (isDemo) {
      nextActivo = false;
      nextEstado = 'pausado';
      meta.kh12_hygiene_status = 'demo_excluded';
      hygieneReason = 'demo_excluded';
    } else if (url.toLowerCase().includes('catalogo-descargable') || url.toLowerCase().includes('camilosalazar.co/es/recursos/')) {
      const candidateSlug = origen === 'espacios_plus' ? `ep-${slug}` : slug;
      const canonicalSlug = formacionPublishedSlugs.has(candidateSlug)
        ? candidateSlug
        : formacionPublishedSlugs.has(slug)
          ? slug
          : slug === 'mp-5-principios-tecnologia-consciente' && formacionPublishedSlugs.has('mp-principios-tecnologia-consciente')
            ? 'mp-principios-tecnologia-consciente'
            : null;
      const frmMirror = canonicalSlug ? `frm-${canonicalSlug}` : null;
      if (frmMirror && bySlug.has(frmMirror)) {
        nextActivo = false;
        nextEstado = 'pausado';
        meta.kh12_hygiene_status = 'legacy_formacion_duplicate_paused';
        meta.kh12_canonical_slug = frmMirror;
        hygieneReason = 'legacy_formacion_duplicate_paused';
      } else if (canonicalSlug) {
        nextUrl = `https://formacion.iwage.co/p/${canonicalSlug}`;
        meta.formacion_recurso_slug = canonicalSlug;
        meta.kh12_legacy_normalized_from = url;
        hygieneReason = 'legacy_formacion_normalized';
      }
    } else if (origen === 'espacios_plus' && slug.startsWith('espacios-')) {
      const baseSlug = slug.slice('espacios-'.length);
      if (bySlug.has(baseSlug)) {
        nextActivo = false;
        nextEstado = 'pausado';
        meta.kh12_hygiene_status = 'espacios_duplicate_paused';
        meta.kh12_duplicate_of = baseSlug;
        hygieneReason = 'espacios_duplicate_paused';
      }
    }

    actions.push({
      id,
      document_id: r.document_id,
      slug,
      origen,
      tipo: r.tipo,
      num_reservas: numReservas,
      clasificacion_ecosistema: clasificacion,
      activo: nextActivo,
      estado_publicacion: nextEstado,
      url_publica: nextUrl,
      metadata: meta,
      hygieneReason,
    });
  }

  return actions;
}

async function runCli() {
  const { default: pg } = await import('pg');
  const { Client } = pg;
  const apply = process.argv.includes('--apply');
  const databaseUrl = process.env.RESERVAS_DATABASE_URL || process.env.DATABASE_URL;
  const formacionUrl = process.env.FORMACION_DATABASE_URL;
  if (!databaseUrl) {
    console.error('Falta RESERVAS_DATABASE_URL o DATABASE_URL.');
    process.exit(1);
  }

  const reservasDb = new Client({ connectionString: databaseUrl });
  await reservasDb.connect();

  let formacionSlugs = new Set();
  if (formacionUrl) {
    const fDb = new Client({ connectionString: formacionUrl });
    await fDb.connect();
    const resF = await fDb.query('SELECT slug FROM recursos_conocimiento WHERE published_at IS NOT NULL');
    formacionSlugs = new Set(resF.rows.map((r) => String(r.slug || '')));
    await fDb.end();
  }

  try {
    const { rows } = await reservasDb.query(
      'SELECT id, document_id, origen, tipo, slug, nombre, origen_slug, url_publica, activo, estado_publicacion, metadata, clasificacion_ecosistema FROM recursos_reservables ORDER BY id ASC',
    );
    const { rows: lnkRows } = await reservasDb.query(
      'SELECT recurso_reservable_id, count(*)::int AS cnt FROM reservas_recurso_lnk GROUP BY recurso_reservable_id',
    );
    const reservasCountMap = new Map(lnkRows.map((x) => [Number(x.recurso_reservable_id), Number(x.cnt)]));

    const plan = buildReservasSanitationAndBackfillPlan(rows, reservasCountMap, formacionSlugs);
    const summary = {
      mode: apply ? 'apply' : 'dry-run',
      total: plan.length,
      byClassification: plan.reduce((acc, item) => {
        acc[item.clasificacion_ecosistema] = (acc[item.clasificacion_ecosistema] || 0) + 1;
        return acc;
      }, {}),
      byHygiene: plan.reduce((acc, item) => {
        if (item.hygieneReason) acc[item.hygieneReason] = (acc[item.hygieneReason] || 0) + 1;
        return acc;
      }, {}),
      pausedWithExistingReservations: plan.filter((x) => !x.activo && x.num_reservas > 0).length,
      hygienePausedWithExistingReservations: plan.filter((x) => x.hygieneReason && !x.activo && x.num_reservas > 0).length,
    };

    if (!apply) {
      console.log(JSON.stringify(summary, null, 2));
      return;
    }

    await reservasDb.query('BEGIN');
    for (const item of plan) {
      await reservasDb.query(
        `UPDATE recursos_reservables
         SET clasificacion_ecosistema = $1,
             activo = $2,
             estado_publicacion = $3,
             url_publica = $4,
             metadata = $5::jsonb,
             updated_at = NOW()
         WHERE id = $6`,
        [
          item.clasificacion_ecosistema,
          item.activo,
          item.estado_publicacion,
          item.url_publica,
          JSON.stringify(item.metadata),
          item.id,
        ],
      );
    }
    const verifyNulls = await reservasDb.query(
      'SELECT count(*)::int AS nulls FROM recursos_reservables WHERE clasificacion_ecosistema IS NULL',
    );
    if (Number(verifyNulls.rows[0]?.nulls || 0) !== 0) {
      throw new Error('Quedaron registros con clasificacion_ecosistema NULL tras el backfill.');
    }
    await reservasDb.query('COMMIT');
    console.log(JSON.stringify({ ...summary, committed: true, remainingNulls: 0 }, null, 2));
  } catch (err) {
    await reservasDb.query('ROLLBACK').catch(() => {});
    console.error(err);
    process.exit(1);
  } finally {
    await reservasDb.end();
  }
}

if (import.meta.url === `file://${process.argv[1]}`) {
  runCli();
}
