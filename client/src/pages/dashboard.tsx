import { ProductionWorkbench } from "./dashboard/production";
import { QualityWorkbench } from "./dashboard/quality";
import { EquipmentWorkbench } from "./dashboard/equipment";
import { ProjectWorkbench } from "./dashboard/projects";
type Domain = "production" | "quality" | "equipment" | "projects";

export function Dashboard(props: { domain: Domain; canCreate?: boolean }) {
  if (props.domain === "production")
    return <ProductionWorkbench canCreate={props.canCreate} />;
  if (props.domain === "quality")
    return <QualityWorkbench canCreate={props.canCreate} />;
  if (props.domain === "equipment")
    return <EquipmentWorkbench canCreate={props.canCreate} />;
  return <ProjectWorkbench canCreate={props.canCreate} />;
}
