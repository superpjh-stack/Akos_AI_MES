import type { Page } from "../../workspace/types";
import type { WorkGroup } from "./types";
export type Task = {
  id: number;
  project_id: number;
  project_code: string;
  project_name: string;
  process_code: string;
  operator: string | null;
  equipment_code: string | null;
  part_code: string | null;
  due_on: string;
  planned_quantity: number;
  planned_hours: number;
  completed: number;
  remaining: number;
  unit: string;
  status: "overdue" | "due" | "upcoming" | "complete";
  late_days: number;
  is_synthetic: boolean;
};
export type Activity = {
  id: number;
  project_id: number;
  project_code: string;
  project_name: string;
  plan_id: number | null;
  process_code: string;
  quantity: number;
  unit: string;
  hours: number;
  ended_at: string;
  lot: string | null;
  is_synthetic: boolean;
};
export type Workbench = {
  as_of: string;
  cutoff: string;
  summary: {
    overdue: number;
    due: number;
    open: number;
    recorded_results: number;
    actual_hours: number | null;
    registered_plans: number;
    registered_results: number;
  };
  tasks: Page<Task>;
  activity: Page<Activity>;
  groups: (WorkGroup & { project_code: string; project_name: string })[];
  process_choices: string[];
  selected_task: Task | null;
  linked_activity: Activity[];
  linked_total: number;
};
export const quantity = (n: number | null, unit = "") =>
  n == null
    ? "미입력"
    : `${n.toLocaleString("ko-KR", { maximumFractionDigits: 3 })}${unit ? ` ${unit}` : ""}`;
export const statusNames = {
  overdue: "기한 경과",
  due: "기준일 마감",
  upcoming: "예정",
  complete: "완료",
};
