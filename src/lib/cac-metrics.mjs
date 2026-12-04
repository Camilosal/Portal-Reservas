const QUALIFIED_STAGES = new Set(['calificado', 'visita', 'oferta', 'cliente']);
const EXPERIENCE_TYPES = new Set(['experiencia', 'taller', 'propiedad_visita', 'propiedad_estancia', 'paquete']);

function day(value) {
  if (!value) return null;
  const text = String(value).slice(0, 10);
  return /^\d{4}-\d{2}-\d{2}$/.test(text) ? text : null;
}

function tokens(row) {
  const out = [];
  const email = String(row.email || row.cliente?.email || '').trim().toLowerCase();
  const rawPhone = String(row.phone || row.telefono || row.cliente?.telefono || '').replace(/\D/g, '');
  const phone = rawPhone.length === 12 && rawPhone.startsWith('57') ? rawPhone.slice(2) : rawPhone;
  if (email) out.push('email:' + email);
  if (phone.length >= 7) out.push('phone:' + phone);
  return out;
}

function clusters(leads) {
  const parent = leads.map((_, index) => index);
  const find = (index) => {
    if (parent[index] !== index) parent[index] = find(parent[index]);
    return parent[index];
  };
  const join = (a, b) => {
    const ra = find(a); const rb = find(b);
    if (ra !== rb) parent[rb] = ra;
  };
  const seen = new Map();
  leads.forEach((lead, index) => {
    const keys = tokens(lead);
    if (!keys.length) keys.push('lead:' + String(lead.id));
    for (const key of keys) {
      if (seen.has(key)) join(index, seen.get(key));
      else seen.set(key, index);
    }
  });
  const groups = new Map();
  leads.forEach((lead, index) => {
    const root = find(index);
    if (!groups.has(root)) groups.set(root, { rows: [], keys: new Set() });
    const group = groups.get(root);
    group.rows.push(lead);
    tokens(lead).forEach((key) => group.keys.add(key));
  });
  return Array.from(groups.values());
}

function normalized(value) {
  return String(value || '').trim().toLowerCase() || 'sin dato';
}

function campaignKey(source, campaign) {
  return normalized(source) + '::' + normalized(campaign);
}

function overlapShare(cost, from, to) {
  const start = day(cost.period_start);
  const end = day(cost.period_end) || start;
  if (!start || !end) return 0;
  const overlapStart = start > from ? start : from;
  const overlapEnd = end < to ? end : to;
  if (overlapEnd < overlapStart) return 0;
  const dateNum = (text) => Date.parse(text + 'T00:00:00Z');
  const totalDays = Math.floor((dateNum(end) - dateNum(start)) / 86400000) + 1;
  const overlapDays = Math.floor((dateNum(overlapEnd) - dateNum(overlapStart)) / 86400000) + 1;
  return totalDays > 0 ? overlapDays / totalDays : 0;
}

function validCostForBooking(costs, booking) {
  const bookingDate = day(booking.paid_at);
  const slug = normalized(booking.resource_slug);
  return costs
    .filter((cost) => cost.cost_type === 'costo_experiencia'
      && normalized(cost.resource_slug) === slug
      && day(cost.period_start) && day(cost.period_start) <= bookingDate
      && (!day(cost.period_end) || day(cost.period_end) >= bookingDate))
    .sort((a, b) => String(b.period_start).localeCompare(String(a.period_start)))[0];
}

export function calculateCacMetrics(input) {
  const from = day(input.from);
  const to = day(input.to);
  const leads = Array.isArray(input.leads) ? input.leads : [];
  const costs = Array.isArray(input.costs) ? input.costs : [];
  const bookings = Array.isArray(input.experienceBookings) ? input.experienceBookings : [];
  if (!from || !to || from > to) throw new Error('Rango de fechas inválido.');

  const groups = clusters(leads);
  const buyers = groups.map((group) => {
    const firstTouch = group.rows.slice().sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))[0];
    const acquisitionDate = day(firstTouch?.created_at);
    if (!acquisitionDate || acquisitionDate < from || acquisitionDate > to) return null;
    const closed = group.rows
      .filter((row) => row.land_sale_closed === true || row.land_sale_closed === 'true')
      .filter((row) => day(row.land_sale_date) && day(row.land_sale_date) >= acquisitionDate && day(row.land_sale_date) <= new Date().toISOString().slice(0, 10))
      .sort((a, b) => String(a.land_sale_date).localeCompare(String(b.land_sale_date)));
    if (!closed.length) return null;
    return { group, sale: closed[0], firstTouch };
  }).filter(Boolean);

  const acquisitionCosts = costs.filter((cost) => cost.cost_type === 'adquisicion');
  const spend = acquisitionCosts.reduce((sum, cost) => {
    const share = Math.max(0, Math.min(100, Number(cost.tierras_share ?? 100))) / 100;
    return sum + Number(cost.amount || 0) * share * overlapShare(cost, from, to);
  }, 0);

  const createdGroups = groups.filter((group) => {
    const first = group.rows.slice().sort((a, b) => String(a.created_at || '').localeCompare(String(b.created_at || '')))[0];
    const created = day(first?.created_at);
    return created && created >= from && created <= to;
  });
  const qualifiedGroups = createdGroups.filter((group) => group.rows.some((row) => QUALIFIED_STAGES.has(row.lead_stage)));

  const campaignMap = new Map();
  for (const cost of acquisitionCosts) {
    const share = Math.max(0, Math.min(100, Number(cost.tierras_share ?? 100))) / 100;
    const amount = Number(cost.amount || 0) * share * overlapShare(cost, from, to);
    if (!amount) continue;
    const source = String(cost.channel || 'Sin canal');
    const campaign = String(cost.campaign || 'Sin campaña');
    const key = campaignKey(source, campaign);
    const row = campaignMap.get(key) || { source, campaign, spend: 0, buyers: 0 };
    row.spend += amount;
    campaignMap.set(key, row);
  }

  let unattributedBuyers = 0;
  for (const buyer of buyers) {
    const source = String(buyer.firstTouch?.first_touch_source || buyer.firstTouch?.first_touch_channel || 'Sin atribución');
    const campaign = String(buyer.firstTouch?.first_touch_campaign || 'Sin campaña');
    if (normalized(source) === 'sin atribución') unattributedBuyers += 1;
    const key = campaignKey(source, campaign);
    const row = campaignMap.get(key) || { source, campaign, spend: 0, buyers: 0 };
    row.buyers += 1;
    campaignMap.set(key, row);
  }

  let contribution = 0;
  let linkedBookings = 0;
  let bookingsWithoutCost = 0;
  for (const buyer of buyers) {
    const saleDate = day(buyer.sale.land_sale_date);
    for (const booking of bookings) {
      const bookingKeys = tokens(booking);
      if (!bookingKeys.some((key) => buyer.group.keys.has(key))) continue;
      const paidDate = day(booking.paid_at);
      if (!paidDate || paidDate > saleDate) continue;
      linkedBookings += 1;
      const cost = validCostForBooking(costs, booking);
      if (!cost) {
        bookingsWithoutCost += 1;
        continue;
      }
      const units = cost.unit_basis === 'por_reserva' ? 1
        : cost.unit_basis === 'por_noche' ? Math.max(1, Number(booking.nights || 1))
          : Math.max(1, Number(booking.quantity || 1));
      contribution += Number(booking.revenue || 0) - (Number(cost.amount || 0) * units);
    }
  }

  const campaignRows = Array.from(campaignMap.values())
    .sort((a, b) => b.spend - a.spend || b.buyers - a.buyers || a.source.localeCompare(b.source));
  campaignRows.forEach((row) => { row.cac = row.buyers ? row.spend / row.buyers : null; });
  const buyersWithDate = buyers.map((buyer) => buyer.sale.land_sale_date);
  const lastUpdated = leads.reduce((latest, lead) => {
    const value = lead.updated_at || lead.created_at;
    return value && (!latest || String(value) > latest) ? String(value) : latest;
  }, null);

  return {
    period: { from, to },
    investment: spend,
    buyers: buyers.length,
    grossCac: buyers.length ? spend / buyers.length : null,
    netCac: buyers.length ? (spend - contribution) / buyers.length : null,
    qualifiedLeads: qualifiedGroups.length,
    newLeads: createdGroups.length,
    costPerQualifiedLead: qualifiedGroups.length ? spend / qualifiedGroups.length : null,
    attributedBuyers: buyers.length - unattributedBuyers,
    unattributedBuyers,
    experienceContribution: contribution,
    linkedExperienceBookings: linkedBookings,
    bookingsWithoutDirectCost: bookingsWithoutCost,
    campaigns: campaignRows,
    stageCounts: leads.reduce((out, lead) => {
      const stage = String(lead.lead_stage || 'nuevo');
      out[stage] = (out[stage] || 0) + 1;
      return out;
    }, {}),
    leads: leads.slice().sort((a, b) => String(b.created_at || '').localeCompare(String(a.created_at || ''))),
    costs: costs.slice().sort((a, b) => String(b.period_start || '').localeCompare(String(a.period_start || ''))),
    lastUpdated,
  };
}

export function isExperienceResource(resource) {
  return !!resource && EXPERIENCE_TYPES.has(String(resource.tipo || ''));
}
