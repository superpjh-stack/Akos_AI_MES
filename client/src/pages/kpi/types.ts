import type { Analysis, Page, SeriesPoint } from "../../workspace/types";

export type Domain = "productivity" | "quality";
export type Direction = "higher" | "lower";
export interface Definition {
  id: number;
  key: string;
  name: string;
  formula_key: string;
  unit: string;
  direction: Direction;
  active: boolean;
  version: number;
}
export interface Formula {
  key: string;
  unit: string | null;
  label: string;
  domain: Domain;
}
export type Catalog = { items: Definition[]; formulas: Formula[] };
export interface Target {
  id: number;
  definition_id: number;
  process_code: string | null;
  project_id: number | null;
  target: number;
  valid_from: string;
  valid_to: string | null;
  owner: string;
  revision: number;
  previous_id: number | null;
  revised: boolean;
  is_synthetic: boolean;
  updated_by: string;
}
export interface Comparison {
  day?: string;
  valid_from: string | null;
  valid_to: string | null;
  project_id: number | null;
  process_code: string | null;
  definition_id: number;
  name: string;
  unit: string;
  actual: number | null;
  target: number | null;
  revision: number | null;
  direction: Direction;
  status: "met" | "unmet" | "provisional" | "unavailable";
  target_is_synthetic: boolean | null;
  achievement: number | null;
  reason: string | null;
}
export interface Report extends Analysis {
  rows: Page<unknown>;
  synthetic_count: number;
  trends: { key: string; unit: string; points: SeriesPoint[] }[];
  comparisons: Comparison[];
  target_trend: Comparison[];
}
