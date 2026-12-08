import type { Analysis, Page } from "../../workspace/types";
import type { states } from "../fat/event-editor";

export const statusNames: Record<string, string> = {
  quote: "견적",
  active: "진행",
  done: "완료",
};
export const riskNames = {
  overdue: "납기 초과",
  on_time: "기한 내",
  unknown: "미확인",
};

export interface Report<T> extends Analysis {
  rows: Page<T>;
  evidence_total: number;
  synthetic_count: number;
}
type Source = { id: number; project_id: number; is_synthetic: boolean };
export type WorkGroup = {
  project_id: number;
  process_code: string;
  unit: string;
  planned: number | null;
  completed: number | null;
  actual_hours: number | null;
  progress_percent: number | null;
  delayed_plans: number;
  synthetic_count: number;
};
type Work = Source & {
  kind: "plan" | "result" | "prior_result";
  day: string;
  unit: string;
  planned: number | null;
  completed: number | null;
  linked_completed: number | null;
  actual_hours: number | null;
  delayed: boolean | null;
};
export type Production = Report<Work> & { groups: WorkGroup[] };
type Outcome = Source & {
  root_id: number;
  first_day: string;
  tested_on: string;
  item_code: string;
  first_result: string;
  final_result: string;
  retests: number;
};
export type Quality = Report<Outcome>;
type State = keyof typeof states;
type Observation = Source & {
  observed_at: string;
  equipment_code: string;
  state: State;
  source: string;
  recorded_by: string;
  work_hours: number | null;
};
type Device = {
  project_count: number;
  equipment_code: string;
  project_id: number | null;
  observed_at: string | null;
  current_state: State;
  state: State | null;
  stale: boolean | null;
  is_synthetic: boolean;
};
export type Equipment = Report<Observation> & {
  equipment: Page<Device>;
  synthetic_equipment: number;
  stale_minutes: number;
};
export type Project = Source & {
  project_code: string;
  name: string;
  status: string;
  customer: string;
  risk: keyof typeof riskNames;
  due_on: string | null;
  delivered_date: string | null;
  progress: WorkGroup[];
  chains: number;
  final_pass_rate: number | null;
  budget_cost?: number | null;
  actual_cost?: number | null;
};
export type Projects = Report<Project>;
