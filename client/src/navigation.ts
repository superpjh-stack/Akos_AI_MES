export type ScreenDefinition<ScreenId extends string = string> = {
  id: ScreenId;
  label: string;
  path: string;
  roles: string[];
  groupId: string;
};

export type MenuGroup<ScreenId extends string = string> = {
  id: string;
  label: string;
  items: ScreenDefinition<ScreenId>[];
};

const projectReaders = [
  "admin",
  "manager",
  "estimator",
  "buyer",
  "quality",
  "viewer",
];
const estimators = ["admin", "manager", "estimator"];
const administrators = ["admin"];

function group<ScreenId extends string>(
  id: string,
  label: string,
  rows: [id: ScreenId, label: string, path: string, roles?: string[]][],
  defaultRoles = projectReaders,
): MenuGroup<ScreenId> {
  return {
    id,
    label,
    items: rows.map(([screenId, screenLabel, path, roles = defaultRoles]) => ({
      id: screenId,
      label: screenLabel,
      path,
      roles,
      groupId: id,
    })),
  };
}

const groups = [
  group("H", "Summary", [["H01", "Summary", "/summary"]]),
  group("D", "AI 대시보드", [
    ["D01", "생산현황분석", "/dashboard/production"],
    ["D02", "품질현황분석", "/dashboard/quality"],
    ["D03", "설비상태 모니터링", "/dashboard/equipment"],
    ["D04", "프로젝트현황분석", "/dashboard/projects"],
  ]),
  group(
    "Q",
    "수주견적관리",
    [
      ["Q01", "유사프로젝트조회", "/estimating/similar"],
      ["Q02", "원가납기예측관리", "/estimating/predictions"],
      ["Q03", "견적데이터관리", "/estimating/quotes"],
      ["Q04", "수익성리스크분석", "/estimating/profitability"],
      ["Q05", "제품별 견적자동화AI", "/estimating/automation"],
    ],
    estimators,
  ),
  group("P", "구매조달관리", [
    ["P01", "발주관리", "/procurement/orders"],
    ["P02", "자재이력조회", "/procurement/materials"],
    ["P03", "납기리스크분석", "/procurement/risks"],
    ["P04", "대체품 추천", "/procurement/substitutes"],
    ["P05", "구매조달 AI Agent", "/procurement/assistant"],
  ]),
  group("F", "FAT관리", [
    ["F01", "FAT시험결과관리", "/fat/results"],
    ["F02", "반복Fail 분석", "/fat/failures"],
    ["F03", "PLC/알람로그분석", "/fat/alarms"],
    ["F04", "사전점검 추천", "/fat/prechecks"],
    ["F05", "FAT AI Agent", "/fat/assistant"],
  ]),
  group("O", "공정관리", [
    ["O01", "공정실적관리", "/process/results"],
    ["O02", "공정 데이터 모니터링", "/process/monitoring"],
    ["O03", "작업조건관리", "/process/conditions"],
    ["O04", "공정이력조회", "/process/history"],
    ["O05", "공정데이터분석", "/process/analytics"],
  ]),
  group(
    "S",
    "사용자/시스템관리",
    [
      ["S01", "사용자 관리", "/system/users"],
      ["S02", "로그 관리", "/system/logs"],
      ["S03", "알림 설정", "/system/notifications"],
      ["S04", "시스템 설정", "/system/settings"],
    ],
    administrators,
  ),
  group("M", "기준정보관리", [
    ["M01", "품질기준 관리", "/master/quality"],
    ["M02", "작업표준 관리", "/master/standards"],
    ["M03", "코드 관리", "/master/codes"],
  ]),
  group("T", "데이터관리시스템관리", [
    ["T01", "데이터 통합관리", "/data/integration"],
    ["T02", "데이터 조회", "/data/search"],
    ["T03", "데이터 시각화", "/data/visualization"],
    ["T04", "데이터 다운로드", "/data/exports"],
    ["T05", "AI 학습 데이터 관리", "/data/training", administrators],
  ]),
  group("A", "AI Agent 관리", [
    ["A01", "통합 AI 질의", "/agents/query"],
    ["A02", "생산/품질 분석", "/agents/analysis"],
    ["A03", "의사결정 지원", "/agents/decisions"],
    ["A04", "알림 및 추천", "/agents/recommendations"],
    ["A05", "사용자 질문이력", "/agents/history"],
  ]),
  group("K", "KPI 관리", [
    ["K01", "생산성 KPI 조회", "/kpi/productivity"],
    ["K02", "품질 KPI 조회", "/kpi/quality"],
    ["K03", "KPI 관리", "/kpi/settings", administrators],
  ]),
];

export type ScreenId = (typeof groups)[number]["items"][number]["id"];
export const navigation: MenuGroup<ScreenId>[] = groups;

export const visibleNavigation = (role: string): MenuGroup[] =>
  navigation
    .map((group) => ({
      ...group,
      items: group.items.filter((screen) => screen.roles.includes(role)),
    }))
    .filter((group) => group.items.length > 0);
