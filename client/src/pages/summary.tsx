import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowRight, BookOpen, Search, FolderOpen } from "lucide-react";
import { visibleNavigation, type ScreenId } from "../navigation";

export const menuUses: Record<Exclude<ScreenId, "H01">, string> = {
  D01: "생산 실적과 진행 상태를 확인해 오늘의 작업 우선순위를 정합니다.",
  D02: "불합격·재검사 현황을 확인해 품질 대응 대상을 찾습니다.",
  D03: "설비 관측 상태와 최근 데이터 유무를 확인합니다.",
  D04: "프로젝트별 진행 현황을 비교하고 필요한 업무로 이동합니다.",
  Q01: "과거 유사 설비·프로젝트를 찾아 설계와 견적의 참고 사례를 확보합니다.",
  Q02: "저장된 견적의 원가·납기 예측을 실행하고 근거와 이력을 검토합니다.",
  Q03: "견적 내역과 버전을 작성·검토하고 확정 견적을 관리합니다.",
  Q04: "예상 수익과 위험 요인을 비교해 가격·납기 조건을 검토합니다.",
  Q05: "제품 요구조건과 과거 자료를 활용해 견적 작성 작업을 시작합니다.",
  P01: "발주 수량·필요일·약속 납기를 관리하고 입고 진행을 확인합니다.",
  P02: "입고 LOT와 공정 투입 이력을 연결해 자재의 사용처를 찾습니다.",
  P03: "납기 초과·지연 예상·납기 미확인 발주를 먼저 확인합니다.",
  P04: "대체 자재 후보와 적합 조건을 비교하고 검토 결과를 남깁니다.",
  P05: "지원되는 구매·조달 질문으로 관련 기록과 근거를 조회합니다.",
  F01: "FAT 시험 결과와 불합격 조치·재검사 기록을 관리합니다.",
  F02: "반복되는 불합격 항목을 찾아 개선 우선순위를 정합니다.",
  F03: "등록한 PLC·알람 로그에서 반복 문제와 설비 이상 단서를 찾습니다.",
  F04: "시험 이력을 바탕으로 확인할 점검 항목을 검토하고 관리합니다.",
  F05: "FAT 관련 질문으로 시험·문제 기록의 근거를 확인합니다.",
  O01: "공정별 생산 수량·작업 시간·LOT 실적을 기록합니다.",
  O02: "등록된 공정·설비 관측 데이터를 확인하고 이상 징후를 살펴봅니다.",
  O03: "작업표준과 연결된 공정 조건·설정값을 관리합니다.",
  O04: "LOT를 따라 공정 진행과 자재 투입 이력을 추적합니다.",
  O05: "작업 시간·생산·재작업 데이터를 비교해 개선 대상을 찾습니다.",
  S01: "계정의 역할·상태와 프로젝트 접근 권한을 배정합니다.",
  S02: "누가 어떤 데이터를 변경했는지 기록과 변경 전후를 확인합니다.",
  S03: "납기 지연·FAT 불합격·설비 미확인 알림 조건과 수신 역할을 정합니다.",
  S04: "서비스 상태와 목록 표시·설비 미확인·알림 조회 기준을 관리합니다.",
  M01: "검사일에 적용할 품질기준과 허용 범위·개정을 확인합니다.",
  M02: "작업 순서·조건·점검 항목을 작성하고 승인된 적용 표준을 조회합니다.",
  M03: "품목·공정·설비의 코드·명칭·규격·단위를 일관되게 관리합니다.",
  T01: "프로젝트별 과거 자료를 등록하고 유형·개정·추출·검수 상태를 관리합니다.",
  T02: "업무 데이터와 승인된 자료를 검색하고 출처·원문·근거 발췌를 확인합니다.",
  T03: "등록된 데이터를 지표와 기간별 차트로 비교합니다.",
  T04: "필요한 범위의 데이터를 선택해 내려받습니다.",
  T05: "모델 학습에 사용할 자료의 상태를 검토하고 학습 작업을 관리합니다.",
  A01: "지원되는 업무 질문을 선택해 데이터와 근거를 조회합니다.",
  A02: "생산·품질 지표를 비교하고 원인 검토에 필요한 기록을 확인합니다.",
  A03: "문제 유형별 데이터를 검토하고 대응 판단을 기록합니다.",
  A04: "조건에 맞는 알림·추천을 확인하고 담당자의 처리 상태를 관리합니다.",
  A05: "이전에 사용한 질문과 조회 이력을 찾아 다시 활용합니다.",
  K01: "생산성 지표를 기간별로 확인하고 작업 개선 효과를 비교합니다.",
  K02: "품질 지표를 확인해 불합격·재작업 개선 효과를 살펴봅니다.",
  K03: "KPI 정의와 목표값을 설정하고 변경 이력을 관리합니다.",
};
const workflows: {
  id: string;
  title: string;
  goal: string;
  steps: { title: string; body: string; menus: ScreenId[] }[];
}[] = [
  {
    id: "knowledge",
    title: "과거 자료를 찾아 견적에 활용",
    goal: "프로젝트 자료가 다음 견적의 근거로 이어지게 만드세요.",
    steps: [
      {
        title: "프로젝트별 자료 정리",
        body: "고객 요구사항, 도면, BOM, 견적서, 발주서, 시험·정산 자료를 해당 프로젝트에 등록합니다. 원본과 개정본을 구분하고 추출 내용을 검수·승인합니다.",
        menus: ["T01"],
      },
      {
        title: "필요한 근거 검색",
        body: "“500kg 자동차 부품 운반 설비 사양”처럼 질문하고, 현행 승인 원문과 출처를 확인합니다. 이전 가격의 작성 시점과 적용 조건도 확인하세요.",
        menus: ["T02", "Q01"],
      },
      {
        title: "견적 작성·검토",
        body: "유사 사례와 요구조건을 바탕으로 견적을 작성하고 원가·납기·수익성 위험을 검토합니다. 담당자가 확인한 뒤 확정합니다.",
        menus: ["Q05", "Q03", "Q02", "Q04"],
      },
    ],
  },
  {
    id: "procurement",
    title: "발주·입고·납기 문제 확인",
    goal: "지연 발주부터 확인하고 자재가 어디에 쓰였는지 따라가세요.",
    steps: [
      {
        title: "발주와 약속 납기 관리",
        body: "발주 수량·필요일·약속일을 등록하고 입고 진행을 확인합니다.",
        menus: ["P01"],
      },
      {
        title: "지연과 대체 방안 검토",
        body: "납기 초과·미확인 건을 먼저 확인하고 대체품의 규격·조건을 검토합니다.",
        menus: ["P03", "P04", "P05"],
      },
      {
        title: "입고 LOT와 투입 추적",
        body: "입고 LOT부터 공정 투입과 생산 이력까지 확인합니다.",
        menus: ["P02", "O04"],
      },
    ],
  },
  {
    id: "production",
    title: "제작·검사 업무 진행",
    goal: "적용 표준과 실제 작업·검사 기록을 함께 관리하세요.",
    steps: [
      {
        title: "작업 전 기준 확인",
        body: "작업일에 적용되는 승인 작업표준과 품질 허용 범위를 확인합니다.",
        menus: ["M02", "M01", "O03"],
      },
      {
        title: "작업과 관측 데이터 기록",
        body: "생산 수량·작업 시간·LOT를 기록하고 설비 관측 상태를 확인합니다.",
        menus: ["O01", "O02", "D03"],
      },
      {
        title: "시험·문제 조치",
        body: "FAT 결과와 재검사를 기록하고 반복 불합격·알람·사전점검 대상을 살펴봅니다.",
        menus: ["F01", "F02", "F03", "F04", "F05"],
      },
    ],
  },
  {
    id: "review",
    title: "성과 확인·다음 프로젝트 개선",
    goal: "실적과 문제 해결 결과를 다음 프로젝트의 참고 자료로 남기세요.",
    steps: [
      {
        title: "현황과 성과 확인",
        body: "프로젝트·생산·품질 현황과 KPI를 비교해 개선이 필요한 부분을 찾습니다.",
        menus: ["D04", "D01", "D02", "K01", "K02"],
      },
      {
        title: "근거 검토와 의사결정",
        body: "분석 결과·원자료·알림을 확인하고 담당자의 판단과 처리 내용을 기록합니다.",
        menus: ["O05", "A02", "A03", "A04"],
      },
      {
        title: "프로젝트 경험 축적",
        body: "정산·변경 사유·문제 조치 자료를 프로젝트에 등록합니다. 다음 자료 검색과 견적 검토의 근거로 재활용하세요.",
        menus: ["T01", "T03", "T04", "A05"],
      },
    ],
  },
];
export function Summary({ role }: { role: string }) {
  const [selected, setSelected] = useState("knowledge");
  const [query, setQuery] = useState("");
  const groups = visibleNavigation(role).filter((g) => g.id !== "H");
  const screens = groups.flatMap((g) => g.items);
  const byId = new Map(screens.map((s) => [s.id, s]));
  const flow = workflows.find((w) => w.id === selected)!;
  const matches = groups
    .map((g) => ({
      ...g,
      items: g.items.filter((s) =>
        (g.label + s.label + menuUses[s.id as keyof typeof menuUses])
          .toLowerCase()
          .includes(query.trim().toLowerCase()),
      ),
    }))
    .filter((g) => g.items.length);
  const link = (id: ScreenId) => {
    const s = byId.get(id);
    return s ? (
      <Link key={id} to={s.path}>
        {s.label}
        <ArrowRight size={14} aria-hidden="true" />
      </Link>
    ) : null;
  };
  return (
    <div className="summary-page">
      <section className="summary-hero">
        <div>
          <span className="summary-eyebrow">AKOS WORKSPACE GUIDE</span>
          <h1>Summary</h1>
          <h2>
            프로젝트의 경험을
            <br />
            다음 견적의 근거로.
          </h2>
          <p>
            오래된 자료를 프로젝트별로 정리하고 AI 검색으로 찾아보세요. 견적부터
            구매·제작·검사·성과까지, 지금 필요한 메뉴와 활용 순서를 안내합니다.
          </p>
          <div className="summary-hero-actions">
            {byId.has("T01") && (
              <Link to="/data/integration">
                <FolderOpen size={17} />
                프로젝트 자료부터 시작
              </Link>
            )}
            {byId.has("T02") && (
              <Link to="/data/search">
                <Search size={17} />
                자료 검색하기
              </Link>
            )}
          </div>
        </div>
        <aside>
          <span>아코스 활용의 핵심</span>
          <ol>
            <li>
              <strong>자료 축적</strong>
              <small>프로젝트 · 유형 · 개정 · 원본</small>
            </li>
            <li>
              <strong>근거 검색</strong>
              <small>현행 승인 자료 · 출처 확인</small>
            </li>
            <li>
              <strong>견적과 실행</strong>
              <small>담당자 검토 · 업무 기록</small>
            </li>
            <li>
              <strong>결과 재활용</strong>
              <small>정산 · 변경 사유 · 개선 경험</small>
            </li>
          </ol>
        </aside>
      </section>
      <section className="summary-workflow">
        <div className="summary-section-heading">
          <div>
            <span>업무별 활용 순서</span>
            <h2>지금 어떤 일을 하시나요?</h2>
          </div>
          <p>현재 계정에서 접근 가능한 메뉴로 연결합니다.</p>
        </div>
        <div className="summary-intents" aria-label="업무 목적 선택">
          {workflows.map((w) => (
            <button
              key={w.id}
              aria-pressed={selected === w.id}
              onClick={() => setSelected(w.id)}
            >
              {w.title}
            </button>
          ))}
        </div>
        <p className="summary-goal">{flow.goal}</p>
        <div className="summary-flow-steps">
          {flow.steps.map((step, i) => (
            <article key={step.title}>
              <span className="summary-step-no">0{i + 1}</span>
              <h3>{step.title}</h3>
              <p>{step.body}</p>
              <div className="summary-links">
                {step.menus.map(link)}
                {!step.menus.some((id) => byId.has(id)) && (
                  <small>
                    이 단계는 해당 업무 권한을 가진 담당자와 진행하세요.
                  </small>
                )}
              </div>
            </article>
          ))}
        </div>
      </section>
      <section className="summary-starter">
        <BookOpen size={25} aria-hidden="true" />
        <div>
          <h2>처음 사용한다면 이렇게 준비하세요</h2>
          <p>
            프로젝트와 담당 권한을 정하고, 코드·품질기준·작업표준을 준비한 다음
            자료와 업무 실적을 등록하세요. 관리자는 알림과 운영 기준도 설정할 수
            있습니다.
          </p>
          <div className="summary-links">
            {(["S01", "M03", "M01", "M02", "S03", "S04"] as ScreenId[]).map(
              link,
            )}
          </div>
        </div>
      </section>
      <section className="summary-search-note">
        <h2>AI 결과를 업무에 활용하는 방법</h2>
        <p>
          자료 검색은 승인 원문의 관련 구간과 출처를 찾는 기능입니다. 검색
          적합도는 정확도 확률이 아닙니다. AI Agent는 현재 지원되는 업무 질문과
          등록된 데이터 범위에서 근거를 조회합니다. 견적 금액·납기·대체품 적용은
          담당자가 원본과 조건을 검토한 뒤 결정하세요.
        </p>
        <Link to="/data/search?mode=semantic&kind=document&sample_only=true&include_synthetic=true&q=500kg%20자동차%20부품%20운반%20설비">
          샘플 자료로 AI 검색 체험 <ArrowRight size={14} />
        </Link>
      </section>
      <section className="summary-menu-guide">
        <div className="summary-section-heading">
          <div>
            <span>메뉴별 활용 사전</span>
            <h2>어느 메뉴를 써야 할지 찾기</h2>
          </div>
          <span>현재 계정의 업무 메뉴 {screens.length}개</span>
        </div>
        <label className="field">
          메뉴·업무 검색
          <input
            type="search"
            maxLength={100}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="예: LOT, 견적, 납기, 승인, KPI"
          />
        </label>
        <p className="muted">
          {matches.reduce((n, g) => n + g.items.length, 0)}개 메뉴 · 업무 그룹을
          펼쳐 활용 목적을 확인하세요.
        </p>
        {matches.map((g) => (
          <details
            key={g.id}
            className="summary-menu-group"
            open={query.trim() ? true : undefined}
          >
            <summary>
              {g.label}
              <span>{g.items.length}개 메뉴</span>
            </summary>
            <div>
              {g.items.map((s) => (
                <article key={s.id}>
                  <Link to={s.path}>
                    {s.label}
                    <ArrowRight size={15} />
                  </Link>
                  <p>{menuUses[s.id as keyof typeof menuUses]}</p>
                </article>
              ))}
            </div>
          </details>
        ))}
        {!matches.length && (
          <p className="empty">
            일치하는 메뉴가 없습니다. 다른 업무 용어로 검색해보세요.
          </p>
        )}
      </section>
    </div>
  );
}
