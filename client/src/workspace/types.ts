export interface Filters {
  project_id?: number | null;
  start?: string | null;
  end?: string | null;
  include_synthetic: boolean;
  page: number;
  page_size: number;
}

export interface Page<T> {
  items: T[];
  total: number;
  page: number;
  page_size: number;
}

export interface Evidence {
  kind: string;
  id: number;
  project_id: number | null;
  label: string;
  href: string;
}

export interface Metric {
  key: string;
  label: string;
  value: number | null;
  unit: string;
  numerator?: number | null;
  denominator?: number | null;
  formula: string;
  unavailable_reason?: string | null;
}

export interface SeriesPoint {
  label: string;
  value: number | null;
}

export interface Analysis {
  as_of: string;
  filters: Filters;
  metrics: Metric[];
  series: Record<string, SeriesPoint[]>;
  missing_counts: Record<string, number>;
  evidence: Evidence[];
}
