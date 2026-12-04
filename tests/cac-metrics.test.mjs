import test from 'node:test';
import assert from 'node:assert/strict';
import { calculateCacMetrics } from '../src/lib/cac-metrics.mjs';

test('calculates blended CAC from allocated campaign costs and unique closed buyers', () => {
  const result = calculateCacMetrics({
    from: '2026-10-01', to: '2026-10-31',
    leads: [
      { id: 1, name: 'Ana', email: 'ANA@example.com', phone: '3001234567', created_at: '2026-10-02', first_touch_source: 'instagram', first_touch_campaign: 'territorio', lead_stage: 'cliente', land_sale_closed: true, land_sale_date: '2026-11-02' },
      { id: 2, name: 'Ana duplicada', email: 'ana@example.com', phone: '3001234567', created_at: '2026-10-05', lead_stage: 'calificado' },
    ],
    costs: [{ cost_type: 'adquisicion', channel: 'instagram', campaign: 'territorio', amount: 1000000, period_start: '2026-10-01', period_end: '2026-10-31', tierras_share: 50 }],
    experienceBookings: [],
  });
  assert.equal(result.buyers, 1);
  assert.equal(result.investment, 500000);
  assert.equal(result.grossCac, 500000);
  assert.equal(result.campaigns[0].buyers, 1);
  assert.equal(result.campaigns[0].cac, 500000);
});

test('does not credit reservation revenue without a direct cost and excludes visits after sale', () => {
  const result = calculateCacMetrics({
    from: '2026-10-01', to: '2026-10-31',
    leads: [{ id: 3, email: 'buyer@example.com', phone: '3101112233', created_at: '2026-10-01', lead_stage: 'cliente', land_sale_closed: true, land_sale_date: '2026-10-20' }],
    costs: [
      { cost_type: 'adquisicion', amount: 600000, period_start: '2026-10-01', period_end: null, tierras_share: 100 },
      { cost_type: 'costo_experiencia', resource_slug: 'visita', amount: 40000, period_start: '2026-10-01', period_end: null, unit_basis: 'por_persona' },
    ],
    experienceBookings: [
      { email: 'buyer@example.com', phone: '3101112233', paid_at: '2026-10-10', resource_slug: 'visita', revenue: 100000, quantity: 2 },
      { email: 'buyer@example.com', phone: '3101112233', paid_at: '2026-10-15', resource_slug: 'tour-sin-costo', revenue: 90000, quantity: 1 },
      { email: 'buyer@example.com', phone: '3101112233', paid_at: '2026-10-25', resource_slug: 'visita', revenue: 100000, quantity: 2 },
      { email: 'other@example.com', phone: '', paid_at: '2026-10-11', resource_slug: 'visita', revenue: 100000, quantity: 1 },
    ],
  });
  assert.equal(result.linkedExperienceBookings, 2);
  assert.equal(result.bookingsWithoutDirectCost, 1);
  assert.equal(result.experienceContribution, 20000);
  assert.equal(result.netCac, 580000);
});

test('reports CAC as unavailable when no completed land sale exists', () => {
  const result = calculateCacMetrics({
    from: '2026-10-01', to: '2026-10-31',
    leads: [{ id: 4, email: 'lead@example.com', created_at: '2026-10-03', lead_stage: 'visita' }],
    costs: [{ cost_type: 'adquisicion', amount: 200000, period_start: '2026-10-01', tierras_share: 100 }],
    experienceBookings: [],
  });
  assert.equal(result.buyers, 0);
  assert.equal(result.grossCac, null);
  assert.equal(result.netCac, null);
});
