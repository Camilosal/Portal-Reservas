export interface CacMetricLead {
  id: number | string;
  name?: string;
  email?: string;
  phone?: string;
  created_at?: string;
  updated_at?: string;
  first_touch_source?: string;
  first_touch_channel?: string;
  first_touch_campaign?: string;
  lead_stage?: string;
  land_sale_closed?: boolean | string;
  land_sale_date?: string;
}
export interface CacMetricCost {
  id?: number | string;
  cost_type: 'adquisicion' | 'costo_experiencia';
  amount: number | string;
  channel?: string;
  campaign?: string;
  resource_slug?: string;
  period_start: string;
  period_end?: string | null;
  tierras_share?: number | string;
  unit_basis?: 'por_persona' | 'por_reserva' | 'por_noche' | null;
}
export interface CacExperienceBooking {
  email?: string;
  phone?: string;
  paid_at: string;
  resource_slug: string;
  revenue: number;
  quantity?: number;
  nights?: number;
}
export interface CacMetrics {
  period: { from: string; to: string };
  investment: number;
  buyers: number;
  grossCac: number | null;
  netCac: number | null;
  qualifiedLeads: number;
  newLeads: number;
  costPerQualifiedLead: number | null;
  attributedBuyers: number;
  unattributedBuyers: number;
  experienceContribution: number;
  linkedExperienceBookings: number;
  bookingsWithoutDirectCost: number;
  campaigns: Array<{ source: string; campaign: string; spend: number; buyers: number; cac: number | null }>;
  stageCounts: Record<string, number>;
  leads: CacMetricLead[];
  costs: CacMetricCost[];
  lastUpdated: string | null;
}
export function calculateCacMetrics(input: {
  from: string;
  to: string;
  leads: CacMetricLead[];
  costs: CacMetricCost[];
  experienceBookings: CacExperienceBooking[];
}): CacMetrics;
export function isExperienceResource(resource: { tipo?: string } | null | undefined): boolean;
