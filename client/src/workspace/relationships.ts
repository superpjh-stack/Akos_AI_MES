import { navigation, type ScreenId } from "../navigation";

// Workflow relationships, not claims that records in different domains share IDs.
export const relatedScreens = {
  H01: ["D04", "T01", "T02", "Q05", "P01", "O01", "F01", "K01"],
  D01: ["O01", "O04", "O05", "K01", "D04"],
  D02: ["F01", "F02", "F04", "K02"],
  D03: ["O02", "F03", "M03"],
  D04: ["D01", "D02", "Q03", "P01", "T01"],
  Q01: ["Q03", "Q05", "T02"],
  Q02: ["Q03", "Q01", "Q04", "T05"],
  Q03: ["Q05", "Q02", "Q04", "D04"],
  Q04: ["Q03", "Q02", "D04", "T05"],
  Q05: ["Q03", "Q01", "Q02", "T02"],
  P01: ["P02", "P03", "P04", "P05"],
  P02: ["P01", "O01", "O04", "T02"],
  P03: ["P01", "P02", "P04", "P05", "A03"],
  P04: ["P01", "M03", "T01", "A03"],
  P05: ["P01", "P02", "P03", "P04", "A05"],
  F01: ["F02", "F04", "M01", "D02"],
  F02: ["F01", "F04", "F05", "K02"],
  F03: ["O02", "D03", "F01", "F05"],
  F04: ["F01", "M01", "F05"],
  F05: ["F01", "F02", "F03", "F04", "A05"],
  O01: ["O04", "O03", "P02", "D01", "K01"],
  O02: ["D03", "F03", "O01"],
  O03: ["M02", "O01", "O04"],
  O04: ["P02", "O01", "O03", "T02"],
  O05: ["O01", "O04", "K01", "A02"],
  S01: ["S02", "S03"],
  S02: ["S01", "S03", "S04"],
  S03: ["A04", "S01", "S02"],
  S04: ["S02", "T01", "T02", "T05"],
  M01: ["F01", "F04", "D02", "S02"],
  M02: ["O03", "O01", "T01"],
  M03: ["D03", "O01", "P04", "S02"],
  T01: ["T02", "D04", "M02", "P04"],
  T02: ["T01", "Q01", "Q05", "O04"],
  T03: ["T04", "T02", "O05", "K01", "K02"],
  T04: ["T03", "T02", "Q03"],
  T05: ["Q02", "Q04", "Q03", "D04"],
  A01: ["A05", "A02", "A03", "T02"],
  A02: ["D01", "D02", "O05", "K01", "K02", "A05"],
  A03: ["A04", "P03", "F01", "O01"],
  A04: ["A03", "S03", "P03", "F01", "D03"],
  A05: ["A01", "A02", "P05", "F05"],
  K01: ["D01", "O01", "O02", "O05", "K03"],
  K02: ["D02", "F01", "F02", "F04", "K03"],
  K03: ["K01", "K02", "S02"],
} satisfies Record<ScreenId, ScreenId[]>;

const screens = navigation.flatMap((group) => group.items);
const definition = (id: ScreenId) =>
  screens.find((screen) => screen.id === id)!;
const inList = (id: ScreenId, list: ScreenId[]) => list.includes(id);

// These screens interpret dates the same way. Other transitions deliberately
// clear dates, rather than treating receipt/creation/audit dates as production dates.
function dateBasis(id: ScreenId, params: URLSearchParams): string | undefined {
  if (inList(id, ["D02", "K02"])) return "first-test";
  if (inList(id, ["F01", "F02"])) return "individual-test";
  if (inList(id, ["P01", "P03"])) return "order-date";
  if (inList(id, ["T03", "T04"]))
    return `data-${params.get("area") || "purchases"}`;
  return undefined;
}

export function relatedHref(
  from: ScreenId,
  to: ScreenId,
  source: URLSearchParams,
) {
  const query = new URLSearchParams();
  const copy = (key: string, target = key) => {
    const value = source.get(key)?.trim();
    if (value) query.set(target, value);
  };
  const project = source.get("project_id");
  // Master data is global, and system settings/account pages do not accept a project scope.
  if (!/^[HMS]/.test(to) && project && /^[1-9]\d*$/.test(project))
    query.set("project_id", project);
  if (!/^[HS]/.test(to) && source.get("include_synthetic") === "true")
    query.set("include_synthetic", "true");

  if (
    dateBasis(from, source) &&
    dateBasis(from, source) === dateBasis(to, source)
  ) {
    copy("start");
    copy("end");
  }
  if (inList(to, ["D01", "D03", "O01", "O02", "O03", "O04", "O05", "K01"]))
    copy("process_code");
  if (inList(to, ["D03", "O01", "O02", "O03", "O04", "O05", "F03"]))
    copy("equipment_code");
  // Input and output LOTs are different. Cross-domain LOT matching belongs in history/search.
  if (inList(to, ["O04", "T02"])) copy("lot");
  if (inList(from, ["D02", "K02", "F01", "F02", "F04"])) {
    const key = inList(from, ["D02", "K02"]) ? "item_code" : "item";
    if (inList(to, ["D02", "K02"])) copy(key, "item_code");
    if (inList(to, ["F01", "F02", "F04"])) copy(key, "item");
  }
  if (
    inList(from, ["P01", "P02", "P03", "P04"]) &&
    inList(to, ["P01", "P02", "P03", "P04"])
  ) {
    copy("material");
    copy("supplier");
  }
  if (inList(to, ["Q01", "Q02", "Q05"])) copy("quote_id");
  if (inList(from, ["T03", "T04"]) && inList(to, ["T03", "T04"])) copy("area");
  if (to === "O01") query.set("tab", "results");
  if (to === "M03" && from === "D03") query.set("group", "equipment");
  if (to === "M03" && from === "P04") query.set("group", "item");
  // The first-test cohort period is not a filter for current/retested FAT records.
  if (to === "F01" && inList(from, ["D02", "K02"]))
    query.set("latest_only", "true");
  if (to === "S02" && from.startsWith("M")) {
    query.set("kind", "security");
    query.set("action", "master.");
  }
  const kind = source.get("query_type");
  if (kind && inList(from, ["A01", "A02", "A05", "P05", "F05"])) {
    if (
      to === "A01" ||
      (to === "A02" &&
        ["process_progress", "quality_summary"].includes(kind)) ||
      (to === "P05" && kind === "purchase_delays") ||
      (to === "F05" && kind === "fat_failures")
    )
      copy("query_type");
  }
  if (to === "A05") {
    const area =
      from === "P05" ? "purchase" : from === "F05" ? "fat" : source.get("area");
    if (area && ["purchase", "fat", "process", "quality"].includes(area))
      query.set("area", area);
  }
  const search = query.toString();
  return definition(to).path + (search ? `?${search}` : "");
}

export function relatedWork(
  from: ScreenId,
  role: string,
  params: URLSearchParams,
) {
  if (!definition(from).roles.includes(role)) return [];
  return relatedScreens[from]
    .map(definition)
    .filter((screen) => screen.roles.includes(role))
    .map((screen) => ({
      ...screen,
      href: relatedHref(from, screen.id, params),
    }));
}

export function relationshipContext(path: string, search: string) {
  const params = new URLSearchParams(search);
  const canonical = screens.find((screen) => screen.path === path);
  if (canonical) return { id: canonical.id, params };
  const project = path.match(/^\/projects\/(\d+)$/);
  if (project) params.set("project_id", project[1]);
  const quote = path.match(/^\/quotes\/(\d+)$/);
  if (quote) params.set("quote_id", quote[1]);
  const legacy: Record<string, ScreenId> = {
    "/": "D04",
    "/projects": "D04",
    "/quotes": "Q03",
    "/profitability": "Q04",
    "/purchases": "P01",
    "/fat": "F01",
    "/users": "S01",
    "/audit": "S02",
    "/models": "T05",
  };
  const id = project ? "D04" : quote ? "Q03" : legacy[path];
  return id ? { id, params } : null;
}
