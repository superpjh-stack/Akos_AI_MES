import type { Row } from "../api";
import { Integration } from "./data/integration";
import { SearchView } from "./data/search";
import { useDataFilters } from "./data/shared";
import { ExportView, Visualization } from "./data/output";

export function DataWorkspace({
  screen,
  user,
}: {
  screen: "T01" | "T02" | "T03" | "T04";
  user: Row;
}) {
  const state = useDataFilters();
  return (
    <>
      <h1>
        {
          {
            T01: "데이터 통합관리",
            T02: "데이터 조회",
            T03: "데이터 시각화",
            T04: "데이터 다운로드",
          }[screen]
        }
      </h1>
      {screen === "T01" && <Integration state={state} user={user} />}
      {screen === "T02" && <SearchView state={state} />}
      {screen === "T03" && <Visualization state={state} />}
      {screen === "T04" && <ExportView state={state} user={user} />}
    </>
  );
}
